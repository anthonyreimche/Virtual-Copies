// Virtual Copies through a fake host: a catalogue store, settings and notices,
// with the grid menu item driven directly. Run: node --test "test/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { activate, deactivate } from "../index.js";

const manifest = JSON.parse(readFileSync(new URL("../safelight.json", import.meta.url), "utf8"));
const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");

function makeMaster(overrides = {}) {
  return {
    id: "master-1",
    filename: "IMG_0001.NEF",
    relPath: "IMG_0001.NEF",
    folder: "",
    directoryHandle: { name: "dir" },
    fileHandle: { name: "IMG_0001.NEF" },
    thumbnailBlob: null,
    thumbnailUrl: null,
    width: 6000,
    height: 4000,
    fileSize: 60_000_000,
    mimeType: "image/x-nikon-nef",
    rating: 3,
    colorLabel: "red",
    flag: "pick",
    rotation: 0,
    keywords: ["trip"],
    dateCreated: 1000,
    dateImported: 2000,
    exif: { cameraModel: "Z6" },
    ...overrides,
  };
}

const twoStepEdit = {
  photoId: "master-1",
  stack: [
    { label: "Original", params: { exposure: 0 } },
    { label: "Exposure", params: { exposure: 1.5 } },
  ],
  currentIndex: 1,
};

function host({ photos = [makeMaster()], edits = { "master-1": twoStepEdit }, inheritEdits = true } = {}) {
  const state = {
    photos,
    selectedIds: new Set(),
    activePhotoId: null,
    selectAll(ids) {
      state.selectedIds = new Set(ids);
    },
    setActivePhoto(id) {
      state.activePhotoId = id;
    },
  };
  const calls = { addPhotos: [], putEditState: [], notify: [], order: [] };
  const fail = {};
  const registered = {};
  const api = {
    stores: { useCatalogStore: { getState: () => state } },
    settings: {
      get: (key, fallback) => (key === "inheritEdits" ? inheritEdits : fallback),
    },
    ui: {
      notify(notice) {
        const shown = { ...(typeof notice === "string" ? { message: notice } : notice), open: true };
        calls.notify.push(shown);
        return {
          update(next) {
            Object.assign(shown, next);
          },
          close() {
            shown.open = false;
          },
        };
      },
    },
    catalog: {
      async addPhotos(ps, opts) {
        calls.order.push("addPhotos");
        if (fail.addPhotos) throw fail.addPhotos;
        calls.addPhotos.push({ ps, opts });
        const idx = opts?.afterId ? state.photos.findIndex((p) => p.id === opts.afterId) : -1;
        state.photos =
          idx >= 0
            ? [...state.photos.slice(0, idx + 1), ...ps, ...state.photos.slice(idx + 1)]
            : [...state.photos, ...ps];
      },
      async getEditState(id) {
        calls.order.push("getEditState");
        if (fail.getEditState) throw fail.getEditState;
        return edits[id] ?? null;
      },
      photoDisplayName(photo) {
        if (!photo.copyName) return photo.filename;
        const dot = photo.filename.lastIndexOf(".");
        const [base, ext] =
          dot > 0 ? [photo.filename.slice(0, dot), photo.filename.slice(dot)] : [photo.filename, ""];
        return `${base}_${photo.copyName}${ext}`;
      },
      async putEditState(st) {
        calls.order.push("putEditState");
        if (fail.putEditState) throw fail.putEditState;
        calls.putEditState.push(st);
        edits[st.photoId] = st;
      },
    },
    i18n: {
      t: (key, values) =>
        key.replace(/\{(\w+)\}/g, (token, name) => (values?.[name] === undefined ? token : String(values[name]))),
    },
    registerGridMenuItem: (c) => (registered.menu = c),
    registerKeybinding: (c) => (registered.key = c),
    registerSettings: (c) => (registered.settings = c),
  };
  activate(api);
  const copyOf = async (ids) => {
    registered.menu.onClick(ids);
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  };
  return { api, state, calls, fail, registered, copyOf };
}

const quietly = async (run) => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    await run();
  } finally {
    console.warn = warn;
  }
};

test("registers its menu item, shortcut and settings", () => {
  const { registered } = host();
  assert.equal(typeof deactivate, "function");
  assert.equal(registered.key.defaultCombo, "Ctrl+'");
  assert.equal(registered.menu.label(["a"]), "Create virtual copy");
  assert.equal(registered.menu.label(["a", "b", "c"]), "Create virtual copies (3)");
});

test("a copy is a new record on the same file, selected, with the original untouched", async () => {
  const master = makeMaster();
  const snapshot = JSON.stringify({ ...master, directoryHandle: 1, fileHandle: 1 });
  const { calls, state, copyOf } = host({ photos: [master] });
  await copyOf(["master-1"]);

  const copy = calls.addPhotos[0].ps[0];
  assert.notEqual(copy.id, "master-1");
  assert.equal(copy.copyOf, "master-1");
  assert.equal(copy.copyName, "copy");
  assert.equal(copy.relPath, master.relPath);
  assert.equal(copy.fileHandle, master.fileHandle);
  assert.equal(copy.rating, 3);
  assert.equal(copy.colorLabel, "red");
  assert.ok(state.selectedIds.has(copy.id));
  assert.equal(state.activePhotoId, copy.id);
  assert.equal(JSON.stringify({ ...master, directoryHandle: 1, fileHandle: 1 }), snapshot);
});

test("a copy of a copy points at the root original and takes the next free name", async () => {
  const { calls, copyOf } = host();
  await copyOf(["master-1"]);
  const first = calls.addPhotos[0].ps[0];
  await copyOf([first.id]);
  const second = calls.addPhotos[1].ps[0];
  assert.equal(second.copyOf, "master-1");
  assert.equal(second.copyName, "copy 2");
});

test("with inheritance on, the copy gets the original's edits under its own id", async () => {
  const { calls, copyOf } = host();
  await copyOf(["master-1"]);
  const copy = calls.addPhotos[0].ps[0];
  assert.equal(calls.putEditState.length, 1);
  assert.equal(calls.putEditState[0].photoId, copy.id);
  assert.deepEqual(calls.putEditState[0].stack, twoStepEdit.stack);
  assert.equal(calls.putEditState[0].currentIndex, 1);
});

test("with inheritance off, no edits are written", async () => {
  const { calls, copyOf } = host({ inheritEdits: false });
  await copyOf(["master-1"]);
  assert.equal(calls.putEditState.length, 0);
});

test("steps undone on the original are not carried over as redo steps", async () => {
  const undone = {
    photoId: "master-1",
    stack: [
      { label: "Original", params: { exposure: 0 } },
      { label: "Exposure", params: { exposure: 1.5 } },
      { label: "Exposure", params: { exposure: -1 } },
    ],
    currentIndex: 1,
  };
  const { calls, copyOf } = host({ edits: { "master-1": undone } });
  await copyOf(["master-1"]);
  assert.deepEqual(calls.putEditState[0].stack, undone.stack.slice(0, 2));
  assert.equal(calls.putEditState[0].currentIndex, 1);
});

test("an unedited copy never shows a preview drawn with the original's edits", async () => {
  const blob = new Blob(["edited look"], { type: "image/jpeg" });
  const master = makeMaster({ thumbnailBlob: blob, thumbnailUrl: "blob:master", previewEdit: "fp-edited", previewRotation: 0 });
  const { calls, copyOf } = host({ photos: [master], inheritEdits: false });
  await copyOf(["master-1"]);
  const copy = calls.addPhotos[0].ps[0];
  assert.equal(copy.thumbnailBlob, null);
  assert.equal(copy.thumbnailUrl, null);
  assert.equal("previewEdit" in copy, false);
  assert.equal("previewRotation" in copy, false);
});

test("an unedited copy reuses a preview built from the file, under its own URL", async () => {
  const blob = new Blob(["as shot"], { type: "image/jpeg" });
  const master = makeMaster({ thumbnailBlob: blob, thumbnailUrl: "blob:master" });
  const { calls, copyOf } = host({ photos: [master], inheritEdits: false });
  await copyOf(["master-1"]);
  const copy = calls.addPhotos[0].ps[0];
  assert.equal(copy.thumbnailBlob, blob);
  assert.ok(copy.thumbnailUrl);
  assert.notEqual(copy.thumbnailUrl, "blob:master");
});

test("a copy that takes the edits reuses the original's edited preview and says which edit it shows", async () => {
  const blob = new Blob(["edited look"], { type: "image/jpeg" });
  const master = makeMaster({ thumbnailBlob: blob, thumbnailUrl: "blob:master", previewEdit: "fp-edited" });
  const { calls, copyOf } = host({ photos: [master] });
  await copyOf(["master-1"]);
  const copy = calls.addPhotos[0].ps[0];
  assert.equal(copy.thumbnailBlob, blob);
  assert.equal(copy.previewEdit, "fp-edited");
});

test("a new copy goes after the frame's existing copies, where the next open puts it", async () => {
  const photos = [
    makeMaster(),
    makeMaster({ id: "c1", copyOf: "master-1", copyName: "copy" }),
    makeMaster({ id: "c2", copyOf: "master-1", copyName: "portrait" }),
    makeMaster({ id: "other", filename: "IMG_0002.NEF", relPath: "IMG_0002.NEF" }),
  ];
  const { calls, state, copyOf } = host({ photos });
  await copyOf(["master-1"]);
  assert.equal(calls.addPhotos[0].opts.afterId, "c2");
  assert.deepEqual(
    state.photos.map((p) => p.copyName ?? p.id),
    ["master-1", "copy", "portrait", "copy 2", "other"],
  );
});

test("a failed catalogue write is reported on screen and changes nothing", async () => {
  await quietly(async () => {
    const { calls, fail, state, copyOf } = host();
    fail.addPhotos = new Error("simulated write failure (disk full)");
    await copyOf(["master-1"]);
    assert.equal(state.photos.length, 1);
    assert.equal(state.selectedIds.size, 0);
    assert.equal(calls.notify.length, 1);
    assert.equal(calls.notify[0].tone, "error");
    assert.match(calls.notify[0].message, /IMG_0001\.NEF/);
    assert.match(calls.notify[0].message, /couldn't be added to the catalogue/);
    assert.doesNotMatch(calls.notify[0].message, /disk full/);
  });
});

test("when the edits can't be read, no copy is made and the failure is reported", async () => {
  await quietly(async () => {
    const { calls, fail, state, copyOf } = host();
    fail.getEditState = new Error("unreadable");
    await copyOf(["master-1"]);
    assert.equal(state.photos.length, 1);
    assert.equal(calls.notify.length, 1);
    assert.match(calls.notify[0].message, /original's edits couldn't be read/);
    assert.doesNotMatch(calls.notify[0].message, /unreadable/);
  });
});

test("when the edits can't be written, no copy without them is left behind", async () => {
  await quietly(async () => {
    const { calls, fail, state, copyOf } = host();
    fail.putEditState = new Error("refused");
    await copyOf(["master-1"]);
    assert.equal(calls.addPhotos.length, 0);
    assert.equal(state.photos.length, 1);
    assert.equal(calls.notify.length, 1);
    assert.match(calls.notify[0].message, /copy's edits couldn't be saved/);
    assert.doesNotMatch(calls.notify[0].message, /refused/);
  });
});

test("several failures make one notice, and the copies that worked are still selected", async () => {
  await quietly(async () => {
    const photos = [
      makeMaster(),
      makeMaster({ id: "m2", filename: "IMG_0002.NEF", relPath: "IMG_0002.NEF" }),
      makeMaster({ id: "m3", filename: "IMG_0003.NEF", relPath: "IMG_0003.NEF" }),
    ];
    const { calls, state, api, copyOf } = host({ photos, edits: {} });
    const add = api.catalog.addPhotos;
    api.catalog.addPhotos = async (ps, opts) => {
      if (ps[0].copyOf !== "m2") throw new Error("disk full");
      return add(ps, opts);
    };
    await copyOf(["master-1", "m2", "m3"]);
    assert.equal(calls.notify.length, 1);
    assert.equal(
      calls.notify[0].message,
      "Couldn't create virtual copies of 2 photos, starting with IMG_0001.NEF: the copies couldn't be added to the catalogue. The other copy was made.",
    );
    assert.equal(state.selectedIds.size, 1);
    assert.equal(state.photos.find((p) => state.selectedIds.has(p.id)).copyOf, "m2");
  });
});

test("a copy's name in a notice is the copy's own name", async () => {
  await quietly(async () => {
    const photos = [makeMaster(), makeMaster({ id: "c1", copyOf: "master-1", copyName: "portrait" })];
    const { calls, fail, copyOf } = host({ photos });
    fail.addPhotos = new Error("disk full");
    await copyOf(["c1"]);
    assert.match(calls.notify[0].message, /IMG_0001_portrait\.NEF/);
  });
});

test("the setting is explained by its label alone, with no hint line under it", () => {
  const { registered } = host();
  for (const field of registered.settings.fields) assert.equal(field.hint, undefined);
});

test("the manifest asks for the core that has notices", () => {
  const [major, minor, patch] = manifest.minAppVersion.split(".").map(Number);
  assert.ok(major * 1e6 + minor * 1e3 + patch >= 3_002_008, manifest.minAppVersion);
});

// A new notice and a higher minimum app are a minor release over 1.0.1, not a patch.
test("the version is a minor bump over 1.0.1", () => {
  const [major, minor] = manifest.version.split(".").map(Number);
  assert.ok(major > 1 || (major === 1 && minor >= 1), manifest.version);
});

test("the README names only the places a copy's own name is shown", () => {
  assert.doesNotMatch(readme, /everywhere a name appears/);
});

test("a notice never shows the API's own error text", async () => {
  await quietly(async () => {
    const { calls, fail, copyOf } = host();
    fail.putEditState = new Error(
      "putEditState: not a valid edit state; it needs a photoId, a currentIndex and a stack of snapshots that are objects",
    );
    await copyOf(["master-1"]);
    const { message } = calls.notify[0];
    assert.doesNotMatch(message, /putEditState|photoId|currentIndex|snapshots/);
    assert.equal(
      message,
      "Couldn't create a virtual copy of IMG_0001.NEF: the copy's edits couldn't be saved. Nothing was changed.",
    );
  });
});

test("an unexpected failure still reads as plain words", async () => {
  await quietly(async () => {
    const { calls, api, copyOf } = host();
    api.catalog.getEditState = async () => ({
      stack: [{ label: "Original", params: {} }],
      get currentIndex() {
        throw new TypeError("Cannot read properties of undefined (reading 'currentIndex')");
      },
    });
    await copyOf(["master-1"]);
    assert.equal(calls.notify[0].message, "Couldn't create a virtual copy of IMG_0001.NEF. Nothing was changed.");
  });
});

test("a later failure replaces the earlier notice instead of stacking under it", async () => {
  await quietly(async () => {
    const { calls, fail, copyOf } = host();
    fail.addPhotos = new Error("disk full");
    await copyOf(["master-1"]);
    await copyOf(["master-1"]);
    await copyOf(["master-1"]);
    assert.equal(calls.notify.length, 3);
    assert.deepEqual(
      calls.notify.map((n) => n.open),
      [false, false, true],
    );
  });
});

test("a copy that works takes down the notice from an earlier failure", async () => {
  await quietly(async () => {
    const { calls, fail, copyOf } = host();
    fail.addPhotos = new Error("disk full");
    await copyOf(["master-1"]);
    delete fail.addPhotos;
    await copyOf(["master-1"]);
    assert.equal(calls.notify.length, 1);
    assert.equal(calls.notify[0].open, false);
  });
});

test("the manifest and README don't claim a copy costs no disk space", () => {
  const claims = /few hundred bytes|no disk space|essentially nothing|costing nothing/i;
  assert.doesNotMatch(manifest.description, claims);
  assert.doesNotMatch(readme, claims);
  assert.match(readme, /preview/i);
});

const threePhotos = () => [
  makeMaster(),
  makeMaster({ id: "m2", filename: "IMG_0002.NEF", relPath: "IMG_0002.NEF" }),
  makeMaster({ id: "m3", filename: "IMG_0003.NEF", relPath: "IMG_0003.NEF" }),
];

test("after a partial failure the notice says the other copy was made, not that nothing changed", async () => {
  await quietly(async () => {
    const { calls, state, api, copyOf } = host({ photos: threePhotos().slice(0, 2), edits: {} });
    const add = api.catalog.addPhotos;
    api.catalog.addPhotos = async (ps, opts) => {
      if (ps[0].copyOf === "master-1") throw new Error("disk full");
      return add(ps, opts);
    };
    await copyOf(["master-1", "m2"]);
    assert.equal(state.selectedIds.size, 1);
    assert.equal(
      calls.notify[0].message,
      "Couldn't create a virtual copy of IMG_0001.NEF: the copy couldn't be added to the catalogue. The other copy was made.",
    );
  });
});

test("a partial failure counts every copy that was made", async () => {
  await quietly(async () => {
    const { calls, api, copyOf } = host({ photos: threePhotos(), edits: {} });
    const add = api.catalog.addPhotos;
    api.catalog.addPhotos = async (ps, opts) => {
      if (ps[0].copyOf === "master-1") throw new Error("disk full");
      return add(ps, opts);
    };
    await copyOf(["master-1", "m2", "m3"]);
    assert.equal(
      calls.notify[0].message,
      "Couldn't create a virtual copy of IMG_0001.NEF: the copy couldn't be added to the catalogue. The other 2 copies were made.",
    );
  });
});

test("when every copy fails, the notice speaks of copies in the plural and says nothing changed", async () => {
  await quietly(async () => {
    const { calls, fail, state, copyOf } = host({ photos: threePhotos().slice(0, 2), edits: {} });
    fail.addPhotos = new Error("disk full");
    await copyOf(["master-1", "m2"]);
    assert.equal(state.selectedIds.size, 0);
    assert.equal(
      calls.notify[0].message,
      "Couldn't create virtual copies of 2 photos, starting with IMG_0001.NEF: the copies couldn't be added to the catalogue. Nothing was changed.",
    );
  });
});

test("failures for different reasons name no single reason for all of them", async () => {
  await quietly(async () => {
    const edits = { "master-1": twoStepEdit };
    const { calls, api, copyOf } = host({ photos: threePhotos().slice(0, 2), edits });
    api.catalog.putEditState = async () => {
      throw new Error("refused");
    };
    api.catalog.addPhotos = async () => {
      throw new Error("disk full");
    };
    await copyOf(["master-1", "m2"]);
    assert.equal(
      calls.notify[0].message,
      "Couldn't create virtual copies of 2 photos, starting with IMG_0001.NEF. Nothing was changed.",
    );
  });
});

test("a notice names the photo by core's display name", async () => {
  await quietly(async () => {
    const { calls, fail, api, copyOf } = host();
    api.catalog.photoDisplayName = (photo) => `core:${photo.filename}`;
    fail.addPhotos = new Error("disk full");
    await copyOf(["master-1"]);
    assert.match(calls.notify[0].message, /core:IMG_0001\.NEF/);
  });
});

test("the README names the sort orders by the labels in the sort menu", () => {
  assert.doesNotMatch(readme, /Import order|\*\*Date\*\*/);
  for (const label of ["Imported", "Captured", "Name"]) assert.match(readme, new RegExp(`\\*\\*${label}\\*\\*`));
});

test("the README and manifest spell the product name as the app does", () => {
  assert.doesNotMatch(readme, /SafeLight/);
  assert.doesNotMatch(manifest.description, /SafeLight/);
});

test("the README doesn't promise a reason the notice can leave out", () => {
  assert.doesNotMatch(readme, /a notice says why\./);
  assert.match(readme, /can't be made, a notice says so/);
});

test("the README's prose keeps its wrap outside table rows", () => {
  const long = readme
    .split(/\r?\n/)
    .map((line, i) => ({ line: i + 1, length: line.length, row: line.startsWith("|") }))
    .filter(({ length, row }) => !row && length > 90);
  assert.deepEqual(long, []);
});
