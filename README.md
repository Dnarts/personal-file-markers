# Personal File Markers

Mark files in the file explorer with personal status indicators (in progress, checked, red) and create dated companion notes for any file on both desktop and mobile.

## Features

- **Four-state file markers**: cycle through **Blue (In progress) → Green (Checked) → Red → Unmarked** directly from the file explorer or mobile long-press context menu.
- **Dated companion notes**: quickly create a Markdown note linked to any file (HTML, PDF, images, notes, etc.) with today's date (`YYYY-MM-DD`).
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
