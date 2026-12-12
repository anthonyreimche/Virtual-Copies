// Virtual Copies in the interface's language (Safelight 3.2.11, #326). Its
// text is keyed by the English: the menu item and the notices read it through
// api.i18n, and what it registers (the shortcut's name, Preferences ▸ Virtual
// Copies) Safelight translates under the same keys. Every locale file
// translates every key the extension shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { activate } from "../index.js";

const manifest = JSON.parse(readFileSync(new URL("../safelight.json", import.meta.url), "utf8"));
const LOCALES = new URL("../locales/", import.meta.url);
const locale = (code) => JSON.parse(readFileSync(new URL(`${code}.json`, LOCALES), "utf8"));
const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const fill = (text, values) =>
  text.replace(/\{(\w+)\}/g, (token, name) => (values?.[name] === undefined ? token : String(values[name])));

const photo = (id) => ({ id, filename: `${id}.NEF`, thumbnailBlob: null });

/** A host whose catalogue fails each photo at the step `failAt` names for it
 *  ("read", "write", "add" or "odd" for an unexpected error), and records every
 *  key the extension asks api.i18n for. */
function host({ ids, failAt = {}, messages = {} }) {
  const asked = new Set();
  const notices = [];
  const registered = {};
  const state = {
    photos: ids.map(photo),
    selectedIds: new Set(),
    activePhotoId: null,
    selectAll(next) {
      state.selectedIds = new Set(next);
    },
    setActivePhoto(id) {
      state.activePhotoId = id;
    },
  };
  const failing = (step, id) => {
    if (failAt[id] === step) throw new Error(step);
  };
  const api = {
    stores: { useCatalogStore: { getState: () => state } },
    settings: { get: (_key, fallback) => fallback },
    ui: {
      notify(notice) {
        notices.push(notice);
        return { update() {}, close() {} };
      },
    },
    i18n: {
      t(key, values) {
        asked.add(key);
        return fill(messages[key] ?? key, values);
      },
    },
    catalog: {
      async getEditState(id) {
        failing("read", id);
        if (failAt[id] === "odd") return { stack: [{}], get currentIndex() { throw new TypeError("odd"); } };
        return { photoId: id, stack: [{ label: "Original", params: {} }], currentIndex: 0 };
      },
      async putEditState() {
        const id = [...ids].find((i) => failAt[i] === "write");
        if (id) throw new Error("write");
      },
      async addPhotos([copy]) {
        failing("add", copy.copyOf);
        state.photos = [...state.photos, copy];
      },
      photoDisplayName: (p) => p.filename,
    },
    registerGridMenuItem: (c) => (registered.menu = c),
    registerKeybinding: (c) => (registered.key = c),
    registerSettings: (c) => (registered.settings = c),
  };
  activate(api);
  const copy = async () => {
    registered.menu.onClick(ids);
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  };
  return { asked, notices, registered, copy };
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

/** Every key Virtual Copies shows: what it registers, the menu item's two
 *  labels, and every notice it can put up. */
async function shownKeys() {
  const keys = new Set([manifest.name]);
  const rig = host({ ids: ["a"] });
  keys.add(rig.registered.key.label);
  keys.add(rig.registered.settings.title);
  for (const f of rig.registered.settings.fields) keys.add(f.label);
  rig.registered.menu.label(["a"]);
  rig.registered.menu.label(["a", "b"]);
  for (const k of rig.asked) keys.add(k);

  const runs = [];
  for (const step of ["read", "write", "add", "odd"]) {
    runs.push({ ids: ["a"], failAt: { a: step } });
    runs.push({ ids: ["a", "b"], failAt: { a: step, b: step } });
  }
  runs.push({ ids: ["a", "b"], failAt: { a: "read", b: "add" } });
  runs.push({ ids: ["a", "b"], failAt: { a: "add" } });
  runs.push({ ids: ["a", "b", "c"], failAt: { a: "add" } });
  await quietly(async () => {
    for (const run of runs) {
      const r = host(run);
      await r.copy();
      assert.equal(r.notices.length, 1, JSON.stringify(run));
      for (const k of r.asked) keys.add(k);
    }
  });
  return keys;
}

test("declares the languages it ships, and needs the Safelight that reads them", () => {
  const files = readdirSync(LOCALES).map((f) => f.replace(/\.json$/, "")).sort();
  assert.deepEqual([...manifest.languages.available].sort(), files);
  assert.equal(manifest.minAppVersion, "3.2.11");
});

test("translates every key it shows, in every language, with the same placeholders", async () => {
  const keys = [...(await shownKeys())].sort();
  for (const code of manifest.languages.available) {
    const table = locale(code);
    assert.deepEqual(keys.filter((k) => !(k in table)), [], `${code} is missing`);
    assert.deepEqual(Object.keys(table).filter((k) => !keys.includes(k)), [], `${code} has unused`);
    for (const k of keys) assert.deepEqual(placeholders(table[k]), placeholders(k), `${code} ${k}`);
  }
});

test("names the menu item and words the notice in the language in use", async () => {
  const fr = locale("fr");
  await quietly(async () => {
    const rig = host({ ids: ["a", "b"], failAt: { a: "add" }, messages: fr });
    assert.equal(rig.registered.menu.label(["a", "b"]), "Créer des copies virtuelles (2)");
    await rig.copy();
    assert.equal(
      rig.notices[0].message,
      "Impossible de créer une copie virtuelle de a.NEF : la copie n'a pas pu être ajoutée au catalogue. L'autre copie a été créée.",
    );
  });
});
