// Virtual Copies — create a second version of a photo that shares the original
// file but keeps its own edits. Licensed under the MIT License (see LICENSE).
//
// A virtual copy is the lightest possible "duplicate": no pixels are copied and
// no file is written. It is one extra catalogue record (a fresh id pointing at the
// SAME source file) plus its own develop recipe — a few hundred bytes. The host
// app re-attaches copies to their master's file on every project open, so they
// persist across reloads while costing nothing on disk.

const EXT_ID = "com.safelight.virtual-copies";

export function activate(api) {
  const { useCatalogStore } = api.stores;

  // Resolve targeted ids to live catalogue records, in catalogue order.
  function mastersFor(ids) {
    if (!ids || ids.length === 0) return [];
    const want = new Set(ids);
    return useCatalogStore.getState().photos.filter((p) => want.has(p.id));
  }

  // A copy-name not yet used by any sibling copy of the same master — "copy",
  // then "copy 2", "copy 3", … It's the user-facing distinguisher folded into
  // the displayed/exported name (the host renders "base_<copyName>.ext").
  function nextCopyName(rootId) {
    const used = new Set(
      useCatalogStore
        .getState()
        .photos.filter((p) => p.copyOf === rootId)
        .map((p) => p.copyName),
    );
    if (!used.has("copy")) return "copy";
    for (let n = 2; ; n++) {
      const name = `copy ${n}`;
      if (!used.has(name)) return name;
    }
  }

  // Clone one master into a virtual copy: a new id on the same file, a distinct
  // copy name, the same metadata, and (optionally) the same edits.
  async function copyOne(master, inheritEdits) {
    const copyId = crypto.randomUUID();
    // Always point at the ROOT master (the record that owns the file on disk),
    // so a copy-of-a-copy still re-attaches to a real file on reload.
    const rootId = master.copyOf ?? master.id;
    const copy = {
      ...master,
      id: copyId,
      copyOf: rootId,
      copyName: nextCopyName(rootId),
      // Reuse the master's in-memory preview — a copy looks identical at birth —
      // but give it its own object URL so revoking one never frees the other's.
      thumbnailBlob: master.thumbnailBlob ?? null,
      thumbnailUrl: master.thumbnailBlob
        ? URL.createObjectURL(master.thumbnailBlob)
        : null,
    };

    // Persist + insert right after the master so it stays adjacent in the grid.
    await api.catalog.addPhotos([copy], { afterId: master.id });

    if (inheritEdits) {
      const edit = await api.catalog.getEditState(master.id);
      if (edit && Array.isArray(edit.stack) && edit.stack.length > 0) {
        // Clone the saved develop stack verbatim onto the copy's id, so it opens
        // looking exactly like the master and diverges only when you edit it.
        await api.catalog.putEditState({
          photoId: copyId,
          stack: edit.stack,
          currentIndex: edit.currentIndex,
        });
      }
    }

    return copyId;
  }

  async function createCopies(ids) {
    const masters = mastersFor(ids);
    if (masters.length === 0) return;

    const inheritEdits = api.settings.get("inheritEdits", true);
    const created = [];
    for (const master of masters) {
      try {
        created.push(await copyOne(master, inheritEdits));
      } catch (err) {
        console.warn(`[${EXT_ID}] failed to copy ${master.filename}:`, err);
      }
    }

    // Surface the result: select the new copies and focus the first.
    if (created.length > 0) {
      const store = useCatalogStore.getState();
      store.selectAll(created);
      store.setActivePhoto(created[0]);
    }
  }

  // Right-click a photo (or a multi-selection) in the Library grid.
  api.registerGridMenuItem({
    id: `${EXT_ID}.create`,
    order: 10,
    label: (ids) =>
      ids.length > 1
        ? `Create virtual copies (${ids.length})`
        : "Create virtual copy",
    onClick: (ids) => void createCopies(ids),
  });

  // Keyboard shortcut (Lightroom's Ctrl+'), acting on the current selection.
  api.registerKeybinding({
    id: `${EXT_ID}.create`,
    label: "Create virtual copy",
    category: "Library",
    defaultCombo: "Ctrl+'",
    handler: () => {
      const s = useCatalogStore.getState();
      const ids =
        s.selectedIds.size > 0
          ? [...s.selectedIds]
          : s.activePhotoId
            ? [s.activePhotoId]
            : [];
      void createCopies(ids);
    },
  });

  api.registerSettings({
    title: "Virtual Copies",
    fields: [
      {
        key: "inheritEdits",
        label: "New copies inherit the original's edits",
        hint: "On: a copy opens looking identical to the original, then you edit it independently. Off: copies start from default settings.",
        type: "boolean",
        default: true,
      },
    ],
  });
}

export function deactivate() {
  // Nothing to tear down — the host sweeps the menu item, shortcut and settings
  // automatically, and existing copies stay in the catalogue on their own.
}
