// Smoke test for Virtual Copies. No build, no deps — run with: node smoke.mjs
// Mocks the SafelightAPI, drives activate() + the menu action, and checks that a
// copy clones the right fields, inherits edits, and never mutates the original.
import assert from "node:assert";

const master = {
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
};

let photos = [master];
let selectedIds = new Set();
let activePhotoId = null;
const calls = { addPhotos: [], getEditState: [], putEditState: [] };

const catalogState = {
  get photos() {
    return photos;
  },
  get selectedIds() {
    return selectedIds;
  },
  get activePhotoId() {
    return activePhotoId;
  },
  selectAll(ids) {
    selectedIds = new Set(ids);
  },
  setActivePhoto(id) {
    activePhotoId = id;
  },
};

const savedEdit = {
  photoId: "master-1",
  stack: [
    { label: "Original", params: { exposure: 0 } },
    { label: "Edit", params: { exposure: 1.5 } },
  ],
  currentIndex: 1,
};

const api = {
  stores: { useCatalogStore: { getState: () => catalogState } },
  settings: {
    _vals: { inheritEdits: true },
    get(k, fb) {
      return k in this._vals ? this._vals[k] : fb;
    },
  },
  catalog: {
    async addPhotos(ps, opts) {
      calls.addPhotos.push({ ps, opts });
      const idx = opts?.afterId
        ? photos.findIndex((p) => p.id === opts.afterId)
        : -1;
      photos =
        idx >= 0
          ? [...photos.slice(0, idx + 1), ...ps, ...photos.slice(idx + 1)]
          : [...photos, ...ps];
    },
    async getEditState(id) {
      calls.getEditState.push(id);
      if (id === "master-1") return savedEdit;
      const found = photos.find((p) => p.id === id);
      // a copy resolves to its own (cloned) edit in this fake
      return found && found.copyOf ? { ...savedEdit, photoId: id } : null;
    },
    async putEditState(st) {
      calls.putEditState.push(st);
    },
  },
  registered: {},
  registerGridMenuItem(c) {
    this.registered.menu = c;
  },
  registerKeybinding(c) {
    this.registered.key = c;
  },
  registerSettings(c) {
    this.registered.settings = c;
  },
};

const flush = () => new Promise((r) => setTimeout(r, 0));
const snapshot = JSON.stringify({ ...master, directoryHandle: 1, fileHandle: 1 });

const mod = await import("./index.js");
assert.equal(typeof mod.activate, "function", "exports activate()");
assert.equal(typeof mod.deactivate, "function", "exports deactivate()");

mod.activate(api);
assert.ok(api.registered.menu, "registered a grid menu item");
assert.ok(api.registered.key, "registered a keybinding");
assert.ok(api.registered.settings, "registered settings");
assert.equal(api.registered.key.defaultCombo, "Ctrl+'", "Lightroom shortcut");
assert.equal(api.registered.menu.label(["a"]), "Create virtual copy");
assert.equal(api.registered.menu.label(["a", "b", "c"]), "Create virtual copies (3)");

// Create a copy of the master
api.registered.menu.onClick(["master-1"]);
await flush();

const copy = calls.addPhotos[0].ps[0];
assert.equal(calls.addPhotos[0].opts.afterId, "master-1", "inserted after master");
assert.notEqual(copy.id, "master-1", "copy has a fresh id");
assert.equal(copy.copyOf, "master-1", "copy points at master via copyOf");
assert.equal(copy.relPath, master.relPath, "copy shares the source relPath");
assert.equal(copy.fileHandle, master.fileHandle, "copy shares the file handle");
assert.equal(copy.rating, 3, "copy inherits metadata");
assert.equal(copy.colorLabel, "red", "copy inherits metadata");
assert.equal(copy.copyName, "copy", "first copy is named 'copy'");
assert.equal(master.copyName, undefined, "master gets no copyName");

assert.equal(calls.putEditState.length, 1, "edit state written once");
assert.equal(calls.putEditState[0].photoId, copy.id, "edit under the copy's id");
assert.deepEqual(calls.putEditState[0].stack, savedEdit.stack, "edit stack cloned");
assert.equal(calls.putEditState[0].currentIndex, 1, "edit cursor preserved");

assert.ok(selectedIds.has(copy.id), "new copy is selected");
assert.equal(activePhotoId, copy.id, "new copy is active");

// The original was never mutated
assert.equal(
  JSON.stringify({ ...master, directoryHandle: 1, fileHandle: 1 }),
  snapshot,
  "original record untouched",
);

// Copy-of-a-copy points at the ROOT master
calls.addPhotos.length = 0;
api.registered.menu.onClick([copy.id]);
await flush();
assert.equal(calls.addPhotos[0].ps[0].copyOf, "master-1", "copy-of-copy -> root master");
assert.equal(calls.addPhotos[0].ps[0].copyName, "copy 2", "second copy is named 'copy 2'");

// inheritEdits = off → no edit clone
api.settings._vals.inheritEdits = false;
calls.putEditState.length = 0;
api.registered.menu.onClick(["master-1"]);
await flush();
assert.equal(calls.putEditState.length, 0, "no edits cloned when inheritance is off");

console.log("OK — all Virtual Copies smoke assertions passed");
