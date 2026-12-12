// Virtual Copies — create a second version of a photo that shares the original
// file but keeps its own edits. Licensed under the MIT License (see LICENSE).
//
// A virtual copy never duplicates the image file. It is one extra catalogue
// record (a fresh id pointing at the SAME source file) plus its own develop
// recipe; core keeps a small grid preview for it, as for any photo. The host app
// re-attaches copies to their master's file on every project open, so they
// persist across reloads.

const EXT_ID = "com.safelight.virtual-copies";

// The API's own error text is written for developers; the console keeps it, and
// the notice says which part of making the copy failed in a photographer's words.
// "none" is a failure with no one step worth naming.
const FAILED_ONE = {
  none: "Couldn't create a virtual copy of {name}.",
  read: "Couldn't create a virtual copy of {name}: the original's edits couldn't be read.",
  write: "Couldn't create a virtual copy of {name}: the copy's edits couldn't be saved.",
  add: "Couldn't create a virtual copy of {name}: the copy couldn't be added to the catalogue.",
};

const FAILED_MANY = {
  none: "Couldn't create virtual copies of {count} photos, starting with {name}.",
  read: "Couldn't create virtual copies of {count} photos, starting with {name}: the originals' edits couldn't be read.",
  write: "Couldn't create virtual copies of {count} photos, starting with {name}: the copies' edits couldn't be saved.",
  add: "Couldn't create virtual copies of {count} photos, starting with {name}: the copies couldn't be added to the catalogue.",
};

class CopyStepError extends Error {
  constructor(step, cause) {
    super(`the ${step} step failed`, { cause });
    this.step = step;
  }
}

async function inStep(step, run) {
  try {
    return await run();
  } catch (err) {
    throw new CopyStepError(step, err);
  }
}

const stepOf = (err) => (err instanceof CopyStepError ? err.step : null);

// Failures for different reasons share no one reason worth naming; the console
// keeps each photo's own.
function sharedStep(failures) {
  const steps = new Set(failures.map(({ err }) => stepOf(err)));
  if (steps.size !== 1) return "none";
  const [step] = steps;
  return step ?? "none";
}

function outcomeOf(t, madeCount) {
  if (madeCount === 0) return t("Nothing was changed.");
  return madeCount === 1 ? t("The other copy was made.") : t("The other {count} copies were made.", { count: madeCount });
}

export function activate(api) {
  const { useCatalogStore } = api.stores;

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

  // The project scan reopens a frame's copies after their original in the order
  // they were made, so a new copy goes after the last one to keep the grid steady.
  function lastVersionId(rootId, fallbackId) {
    const { photos } = useCatalogStore.getState();
    for (let i = photos.length - 1; i >= 0; i--) {
      if (photos[i].id === rootId || photos[i].copyOf === rootId) return photos[i].id;
    }
    return fallbackId;
  }

  // Undone steps belong to the photo they were undone on: a new copy has no redo.
  function withoutRedo({ stack, currentIndex }) {
    const inRange = Number.isInteger(currentIndex) && currentIndex >= 0 && currentIndex < stack.length;
    return { stack: inRange ? stack.slice(0, currentIndex + 1) : stack, currentIndex };
  }

  // The original's preview stands for the copy only when it shows the look the
  // copy opens with. One drawn with an edit (previewEdit names it) doesn't suit a
  // copy without that edit; with no preview, core builds the copy's own from the file.
  function withPreview(record, master, inheritEdits) {
    if (!inheritEdits && master.previewEdit !== undefined) {
      delete record.previewEdit;
      delete record.previewRotation;
      return { ...record, thumbnailBlob: null, thumbnailUrl: null };
    }
    const blob = master.thumbnailBlob ?? null;
    // Its own object URL, so revoking one never frees the other's.
    return { ...record, thumbnailBlob: blob, thumbnailUrl: blob ? URL.createObjectURL(blob) : null };
  }

  async function copyOne(master, inheritEdits) {
    const copyId = crypto.randomUUID();
    // Always point at the ROOT master (the record that owns the file on disk),
    // so a copy-of-a-copy still re-attaches to a real file on reload.
    const rootId = master.copyOf ?? master.id;
    const copy = withPreview(
      { ...master, id: copyId, copyOf: rootId, copyName: nextCopyName(rootId) },
      master,
      inheritEdits,
    );

    // The edits are stored before the record, so a failure leaves no copy behind
    // without them: an edit whose photo never arrives is dropped on the next open.
    if (inheritEdits) {
      const edit = await inStep("read", () => api.catalog.getEditState(master.id));
      if (edit && Array.isArray(edit.stack) && edit.stack.length > 0) {
        const own = { photoId: copyId, ...withoutRedo(edit) };
        await inStep("write", () => api.catalog.putEditState(own));
      }
    }

    const afterId = lastVersionId(rootId, master.id);
    await inStep("add", () => api.catalog.addPhotos([copy], { afterId }));
    return copyId;
  }

  // Error notices stay until dismissed, so only the latest run's failure is kept
  // up: an older one is stale once the person has tried again.
  let failureNotice = null;

  function clearFailure() {
    failureNotice?.close();
    failureNotice = null;
  }

  function reportFailures(failures, madeCount) {
    if (failures.length === 0) return;
    const t = (key, values) => api.i18n.t(key, values);
    const name = api.catalog.photoDisplayName(failures[0].master);
    const step = sharedStep(failures);
    const failure =
      failures.length === 1 ? t(FAILED_ONE[step], { name }) : t(FAILED_MANY[step], { count: failures.length, name });
    const message = t("{failure} {outcome}", { failure, outcome: outcomeOf(t, madeCount) });
    failureNotice = api.ui.notify({ message, tone: "error" });
  }

  async function createCopies(ids) {
    const masters = mastersFor(ids);
    if (masters.length === 0) return;
    clearFailure();

    const inheritEdits = api.settings.get("inheritEdits", true);
    const created = [];
    const failures = [];
    for (const master of masters) {
      try {
        created.push(await copyOne(master, inheritEdits));
      } catch (err) {
        console.warn(`[${EXT_ID}] failed to copy ${api.catalog.photoDisplayName(master)}:`, err instanceof CopyStepError ? err.cause : err);
        failures.push({ master, err });
      }
    }

    if (created.length > 0) {
      const store = useCatalogStore.getState();
      store.selectAll(created);
      store.setActivePhoto(created[0]);
    }
    reportFailures(failures, created.length);
  }

  api.registerGridMenuItem({
    id: `${EXT_ID}.create`,
    order: 10,
    label: (ids) =>
      ids.length > 1
        ? api.i18n.t("Create virtual copies ({count})", { count: ids.length })
        : api.i18n.t("Create virtual copy"),
    onClick: (ids) => void createCopies(ids),
  });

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
