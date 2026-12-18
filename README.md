# Personal File Markers

Mark files in the file explorer with personal status indicators (in progress, checked, red) and create dated companion notes for any file on both desktop and mobile.

## Features

- **Four-state file markers**: cycle through **Blue (In progress) → Green (Checked) → Red → Unmarked** directly from the file explorer or mobile long-press context menu.
- **Dated companion notes**: quickly create a Markdown note linked to any file (HTML, PDF, images, notes, etc.) with a timestamp (`YYYY-MM-DD HH-MM`).
- **Conflict-free multi-device sync**: stores per-device marker logs (`marks-<deviceId>.json`) inside the plugin folder so Syncthing, iCloud, or other sync tools merge changes cleanly without overwriting.
- **Desktop & mobile support**: works on macOS, Windows, Linux, iOS, and Android.

## Installation

### From Community Plugins (once published)
1. Open **Settings → Community plugins → Browse**.
2. Search for **Personal File Markers**.
3. Click **Install**, then **Enable**.

### Manual Installation
1. Download `main.js`, `manifest.json`, and `styles.css` from the latest GitHub Release.
2. Place them into `<Vault>/.obsidian/plugins/personal-file-markers/`.
3. Reload Obsidian and enable **Personal File Markers** in **Settings → Community plugins**.

## Recovering marks after offline moves

On desktop the plugin uses Node's lstatSync to identify files by filesystem metadata. If a marked file is missing, it enumerates vault entries and checks identities for files of the same size. This recovery step does not read file contents. On mobile it uses vault events and saved paths.

## Build

Run `npm run build` with Node.js 22 or later to generate `main.js` from `src/`. No dependencies are required. Check the output with `git diff --exit-code -- main.js`. The stylesheet ships unchanged.
