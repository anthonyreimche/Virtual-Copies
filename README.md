# Virtual Copies

**One file, as many versions as you want.** This extension lets you right-click
any photo in your SafeLight Library and create a **virtual copy** — a second
catalogue entry that points at the *same* original file but carries its own edits,
crop, rating and metadata. Make a colour and a black-and-white from one RAW, try
two crops side by side, keep a "client" and a "portfolio" edit of the same frame
— without ever re-importing or duplicating a single pixel.

## Create one in a second

- **Right-click** a photo (or a multi-selection) in the Library grid → **Create
  virtual copy**.
- Or press **Ctrl+'** — the same shortcut Lightroom uses — to copy the current
  selection. Rebindable under *Preferences ▸ Shortcuts*.

The new copy appears right next to the original and is selected for you. By
default it opens looking **identical** to the original, then diverges the moment
you touch a slider. Edit the copy, edit the original — neither affects the other.

## Names that make sense

A copy is shown as `IMG_0001_copy.NEF` (then `_copy 2`, `_copy 3`, …) — distinct
from the original everywhere a name appears: the grid, the list view, the Develop
status bar and exported files.

- **Rename a copy** (right-click → Rename…) to give it a meaningful name like
  `IMG_0001_portrait.NEF`. This is display-only and **never touches the file on
  disk** — it just renames the copy.
- **Rename the original** and every copy follows automatically, keeping its own
  suffix: rename `IMG_0001` to `harbour` and the copy becomes `harbour_copy.NEF`.

## The lightest copy there is

A virtual copy doesn't decode, render, or write an image. It is one small catalogue
record — a fresh id pointing at the original's file — plus its own develop recipe.
That's a few hundred bytes. You can make a dozen versions of a 60 MB RAW and add
essentially nothing to your project.

Because the copy shares the original's source file, everything downstream just
works: open it in Develop, adjust it, export it at full resolution. Only the
**edits** are independent.

## Built to last across reloads

Copies are real catalogue entries, so they survive quitting and reopening the
project. When SafeLight reopens a folder it re-attaches every copy to its
original's file automatically. Remove the original from the catalogue and its
copies go with it; the file on disk is never touched either way.

## Settings

*Preferences ▸ Extensions ▸ Virtual Copies*

| Setting | What it does |
| --- | --- |
| **New copies inherit the original's edits** | On (default): a copy starts looking exactly like the original. Off: copies start from default/as-shot settings. |

## Tips

- Stack up alternates of one frame: select an original and press **Ctrl+'** a few
  times for several blank-canvas (or inherited) variations.
- A copy keeps the original's rating, colour label, flag and keywords at the
  moment it's made — change them on the copy freely afterward.
- Copies sit next to their original under the **Import order** and **Date** sort
  orders, so a frame and its versions stay grouped.

## How it works

The extension uses SafeLight's catalogue API to add a new photo record that reuses
the original's file handle and (optionally) a verbatim clone of its saved develop
stack. The host app's project scanner is virtual-copy aware: records that share a
master's source file are re-bound to that file on every open instead of being
collapsed into one. No file is written, nothing leaves your machine.

## Building & publishing

This is a single-file extension — `index.js` is the entire bundle and there is no
build step. To test it locally, copy `index.js` and `safelight.json` into
SafeLight's `plugins/<extension-id>/` directory (or install the repo from the
in-app Extensions store once it's tagged `safelight-extension`).

---

MIT licensed · by Anthony Reimche
