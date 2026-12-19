'use strict';
const { Plugin, Notice, TFile, TFolder, Platform, PluginSettingTab, Setting, setIcon } = require('obsidian');

const OLD_KEY = 'personal-file-markers.v1';
const KEY = 'personal-file-markers.v2';
const DEVICE = /^[a-f0-9]{32}$/;
const MARK_FILE = /^marks-([a-f0-9]{32})(?:\.sync-conflict-[\w-]+)?\.json$/;
const deviceId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)),
  (byte) => byte.toString(16).padStart(2, '0')).join('');
const validMark = (row) => Array.isArray(row) && typeof row[0] === 'string' && row[0] &&
  [0, 1, 2, 3].includes(row[1]) && Number.isSafeInteger(row[2]) && row[2] >= 0;
const validRows = (rows) => Array.isArray(rows) && rows.every((r) => validMark(r) && r.length === 3);
const ROW = '.nav-file-title[data-path]';
const MARK = 'button.pfm-mark';
const ADD = 'button.pfm-add-note';
const ACTION = MARK + ', ' + ADD;
const isHTML = (path) => /\.html?$/i.test(path);
function localTimestamp(now, withSeconds = false) {
  const pad = (value) => String(value).padStart(2, '0');
  const date = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-');
  const time = withSeconds
    ? [pad(now.getHours()), pad(now.getMinutes()), pad(now.getSeconds())].join('-')
    : [pad(now.getHours()), pad(now.getMinutes())].join('-');
  return date + ' ' + time;
}
const SVG = 'http://www.w3.org/2000/svg';
const STATES = ['Unmarked', 'Checked', 'Red mark', 'In progress'];
const NEXT = ['Mark as in progress', 'Change to red mark', 'Clear mark', 'Mark as checked'];
const CYCLE = { 0: 3, 3: 1, 1: 2, 2: 0 };

// A small, native button stays outside the filename's editable element.
function buildButton(doc) {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'pfm-mark';
  button.draggable = false;
  const svg = doc.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  const disk = doc.createElementNS(SVG, 'circle');
  disk.setAttribute('cx', '10');
  disk.setAttribute('cy', '10');
  disk.setAttribute('r', '8.5');
  const tick = doc.createElementNS(SVG, 'path');
  tick.setAttribute('d', 'M5.7 10.2 8.6 13.1 14.5 6.9');
  svg.append(disk, tick);
  button.append(svg);
  return button;
}
function within(path, base, folder) {
  return path === base || (folder && path.startsWith(base + '/'));
}

class PersonalFileMarkersSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl).setName('Companion plugins & theme').setHeading();
    const links = [
      ['Mobile Tab Switch', 'Swipe between open tabs on mobile with smooth gestures.', 'https://github.com/Dnarts/mobile-tab-switch'],
      ['Vault HTML Browser', 'Open and annotate local HTML files directly inside Obsidian.', 'https://github.com/Dnarts/vault-html-browser'],
      ['Dnarts Theme', 'Swiss / Bauhaus theme with 6 Light/Dark palettes, embedded Hebrew fonts, and live scaling.', 'https://github.com/Dnarts/dnarts-theme'],
    ];
    for (const [name, desc, url] of links) {
      new Setting(containerEl)
        .setName(name)
        .setDesc(desc)
        .addExtraButton((button) => {
          button.setIcon('external-link').setTooltip('Open on GitHub').onClick(() => {
            window.open(url, '_blank', 'noopener,noreferrer');
          });
        });
    }
  }
}

module.exports = class PersonalFileMarkers extends Plugin {
  async onload() {
    this.alive = true;
    this.addSettingTab(new PersonalFileMarkersSettingTab(this.app, this));
    this.pending = Promise.resolve();
    this.syncing = Promise.resolve();
    this.roots = new Map();
    this.marks = new Map();
    this.own = new Map();
    this.latest = new Map();
    this.clock = 0;
    this.dir = this.manifest.dir || this.app.vault.configDir + '/plugins/' + this.manifest.id;
    // Paths handle all normal vault operations. On a local Mac, file identity
    // also permits matching a Finder move made while Obsidian was closed.
    if (Platform.isDesktopApp && typeof this.app.vault.adapter.getFullPath === 'function') {
      try {
        this.fileStat = require('node:fs').lstatSync;
      } catch {}
    }
    this.restore();
    await this.sync();
    if (!this.alive) return;
    this.identities = null;
    this.saveCache();
    const refresh = () => {
      if (this.alive && !document.hidden) this.sync();
    };
    this.registerDomEvent(document, 'visibilitychange', refresh);
    this.registerDomEvent(window, 'focus', refresh);
    this.registerInterval(window.setInterval(refresh, 15000));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => this.moved(file, oldPath)));
    this.registerEvent(this.app.vault.on('delete', (file) => this.deleted(file)));
    const refreshIdentity = (file) => {
      const mark = this.marks.get(file.path);
      if (mark && !mark.missing && file instanceof TFile) {
        const updated = this.record(file, mark.state);
        if (updated.id !== mark.id || updated.size !== mark.size) {
          this.marks.set(file.path, updated);
          this.scheduleSave();
        }
      }
    };
    this.registerEvent(this.app.vault.on('modify', refreshIdentity));
    this.registerEvent(this.app.vault.on('create', refreshIdentity));
    this.registerEvent(this.app.workspace.on('layout-change', () => this.attach()));
    if (Platform.isMobile) {
      // Also expose the actions through Obsidian's long-press menu, even
      // when a mobile theme replaces the built-in explorer rows.
      this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
        if (!(file instanceof TFile)) return;
        menu.addItem((item) => item.setTitle(NEXT[this.state(file.path)])
          .setIcon('check-circle').onClick(() => this.toggle(file.path)));
        menu.addItem((item) => item.setTitle('Create note with timestamp')
          .setIcon('plus').onClick(() => this.addNote(file.path)));
      }));
    }
    this.app.workspace.onLayoutReady(() => {
      if (!this.alive) return;
      this.attach();
      this.recover();
    });
  }

  restore() {
    // Preserve v1 as a rollback copy. A migrated mark has revision zero,
    // so it can never undo a newer edit, including a clear on another device.
    const cache = this.app.loadLocalStorage(KEY);
    if (cache && (typeof cache.device !== 'string' || !DEVICE.test(cache.device) || !validRows(cache.rows))) {
      new Notice('Local marker backup is corrupted. Kept untouched.');
      throw Error('Invalid Personal File Markers cache');
    }
    this.device = cache?.device || deviceId();
    this.output = this.dir + '/marks-' + this.device + '.json';
    const legacy = cache ? null : this.app.loadLocalStorage(OLD_KEY);
    this.identities = new Map();
    const saved = cache?.identities || legacy;
    for (const entry of Array.isArray(saved) ? saved : []) {
      if (!Array.isArray(entry)) continue;
      const [path, state, id, size] = entry;
      if (typeof path !== 'string' || !path || ![1, 2, 3].includes(state)) continue;
      if (typeof id === 'string' && this.fileStat) this.identities.set(path, { id, size });
      if (!cache) this.merge(path, state, 0, this.device);
    }
    for (const [path, state, at] of cache?.rows || []) this.merge(path, state, at, this.device);
    // Keep the last known peer decisions across a restart during a transfer.
    // Never re-export them as our own changes.
    if (Array.isArray(cache?.peers)) for (const row of cache.peers) {
      if (validMark(row) && row.length === 4 && DEVICE.test(row[3]) && row[3] !== this.device)
        this.merge(...row);
    }
  }
  merge(path, state, at, device) {
    // Each installation writes only its own file. Independent paths merge
    // offline, and concurrent edits of one path use a stable tie-breaker.
    if (device === this.device && at > (this.own.get(path)?.[2] ?? -1))
      this.own.set(path, [path, state, at]);
    this.clock = Math.max(this.clock, at);
    const previous = this.latest.get(path);
    if (previous && (previous.at > at || (previous.at === at && previous.device >= device)))
      return false;
    this.latest.set(path, { state, at, device });
    if (!state) this.marks.delete(path);
    else {
      const file = this.app.vault.getAbstractFileByPath(path);
      const mark = file instanceof TFile ? this.record(file, state) : { state };
      if (!mark.id && this.identities?.has(path)) Object.assign(mark, this.identities.get(path));
      this.marks.set(path, mark);
    }
    return true;
  }
  change(path, state) {
    this.merge(path, state, Math.max(Date.now(), this.clock + 1), this.device);
  }
  sync() {
    this.syncing = this.syncing.then(async () => {
      if (!this.alive) return;
      const adapter = this.app.vault.adapter;
      const { files } = await adapter.list(this.dir);
      let disk = null, failure = null, changed = false;
      for (const path of files) {
        const match = path.slice(this.dir.length + 1).match(MARK_FILE);
        if (!match) continue;
        try {
          const data = JSON.parse(await adapter.read(path));
          if (data.version !== 1 || !validRows(data.rows)) throw Error('Invalid marks: ' + path);
          if (path === this.output) disk = data.rows;
          for (const [key, state, at] of data.rows)
            if (this.merge(key, state, at, match[1])) changed = true;
        } catch (err) {
          failure = err;
        }
      }
      if (!this.alive) return;
      if (changed) {
        if (!this.identities) this.saveCache();
        this.redraw();
      }
      // Never overwrite unreadable data. Retry on the next refresh.
      if (this.own.size && (disk || !files.includes(this.output)) &&
          (disk?.length !== this.own.size || disk.some(([path, state, at]) => {
            const row = this.own.get(path);
            return !row || state !== row[1] || at !== row[2];
          }))) {
        await adapter.write(this.output, JSON.stringify({ version: 1, rows: [...this.own.values()] }));
      }
      if (failure) throw failure;
      this.syncError = false;
    }).catch((err) => {
      if (!this.syncError) {
        new Notice('Failed to sync markers. Will retry automatically.');
        console.warn('Personal File Markers', err);
      }
      this.syncError = true;
    });
    return this.syncing;
  }

  record(file, state) {
    const mark = { state, id: null, size: file.stat.size };
    if (this.fileStat && file instanceof TFile &&
        !file.path.split('/').some(part => !part || part === '.' || part === '..')) {
      try {
        const s = this.fileStat(this.app.vault.adapter.getFullPath(file.path), { bigint: true });
        if (s.isFile() && s.nlink === 1n && s.ino && s.birthtimeNs > 0n)
          mark.id = [s.dev, s.ino, s.birthtimeNs].join('/');
      } catch {}
    }
    return mark;
  }
  saveCache() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    try {
      // Keep Mac file identities and a retry copy of local edits off the wire.
      const identities = [];
      for (const [path, m] of this.marks)
        if (m.id) identities.push([path, m.state, m.id, m.size]);
      const peers = [];
      for (const [path, m] of this.latest)
        if (m.device !== this.device) peers.push([path, m.state, m.at, m.device]);
      const cache = { device: this.device, rows: [...this.own.values()], identities, peers };
      this.app.saveLocalStorage(KEY, cache);
      if (JSON.stringify(this.app.loadLocalStorage(KEY)) !== JSON.stringify(cache))
        throw Error('Local storage unavailable');
    } catch (err) {
      new Notice('Failed to save personal markers on this device. Check free space.');
      console.warn('Personal File Markers', err);
    }
  }
  save() {
    this.saveCache();
    this.sync();
  }
  scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveCache(), 300);
  }
  state(path) {
    const mark = this.marks.get(path);
    return mark && !mark.missing ? mark.state : 0;
  }
  toggle(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const next = CYCLE[this.state(path)] ?? 3;
    this.change(path, next);
    this.save();
    this.redraw();
  }
  addNote(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const now = new Date();
    // Serialize rapid presses so each sees the file created by the last one.
    this.pending = this.pending.then(() => this.createNote(file, now)).catch((err) => {
      console.warn('Personal File Markers', err);
      new Notice('Failed to create or open note for ' + file.name);
    });
  }
  async createNote(file, now) {
    const { vault, workspace } = this.app;
    if (!this.alive || vault.getAbstractFileByPath(file.path) !== file) return;
    const stem = file.extension ? file.path.slice(0, -(file.extension.length + 1)) : file.path;
    const exists = async (candidate) => Boolean(vault.getAbstractFileByPath(candidate) || await vault.adapter.exists(candidate));
    let path = stem + ' ' + localTimestamp(now) + '.md';
    if (await exists(path)) {
      let step = 0;
      do {
        const candidateTime = new Date(now.getTime() + step * 1000);
        path = stem + ' ' + localTimestamp(candidateTime, true) + '.md';
        step++;
      } while (await exists(path));
    }
    // Let Obsidian disambiguate same-named lessons and index the backlink.
    const link = this.app.fileManager.generateMarkdownLink(file, path);
    const note = await vault.create(path, link + '\n\n');
    if (!note) throw Error('Note creation failed');
    if (!this.alive) return;
    // Keep the visible lesson in place. Prefer a new tab in a neighbouring
    // editor group, and split only if the lesson is the only pane.
    const visible = [];
    if (Platform.isDesktopApp) workspace.iterateRootLeaves((leaf) => {
      if (leaf.view.containerEl.offsetWidth) visible.push(leaf);
    });
    const lesson = visible.find((leaf) => leaf.view.file === file);
    const beside = lesson && visible.find((leaf) =>
      leaf.parent !== lesson.parent && leaf.getRoot() === lesson.getRoot() &&
      leaf.view.getViewType() === 'markdown');
    let leaf;
    if (beside) leaf = workspace.createLeafInParent(beside.parent, beside.parent.children.length);
    else if (lesson) leaf = workspace.createLeafBySplit(lesson, 'vertical');
    else leaf = workspace.getLeaf('tab');
    await leaf.openFile(note, { active: true, state: { mode: 'source' } });
    if (Platform.isMobile) {
      workspace.leftSplit?.collapse();
      workspace.rightSplit?.collapse();
    }
    if (leaf.view.file === note && leaf.view.editor) {
      leaf.view.editor.setCursor({ line: 2, ch: 0 });
      if (workspace.activeLeaf === leaf) leaf.view.editor.focus();
    }
  }
  moved(file, oldPath) {
    const folder = file instanceof TFolder;
    const changes = [];
    for (const [path, m] of this.marks) {
      if (within(path, oldPath, folder)) changes.push([path, file.path + path.slice(oldPath.length), m]);
    }
    if (!changes.length) return;
    for (const [old] of changes) this.change(old, 0);
    for (const [, next, m] of changes) this.change(next, m.state);
    this.save();
    this.redraw();
  }
  deleted(file) {
    // Some desktop file watchers report a Finder move as delete + create.
    // Keep the old identity briefly, never display it on a replacement file.
    for (const [path, m] of this.marks) {
      if (within(path, file.path, file instanceof TFolder)) m.missing = true;
    }
    if (!Array.from(this.marks.values()).some((m) => m.missing)) return;
    clearTimeout(this.findTimer);
    this.findTimer = setTimeout(() => this.recover(), 1100);
    this.redraw();
  }
  async recover(retry = true) {
    const lost = new Map();
    const sizes = new Set();
    for (const [path, m] of this.marks) {
      if (m.missing || !(this.app.vault.getAbstractFileByPath(path) instanceof TFile)) {
        lost.set(path, m);
        if (m.id) sizes.add(m.size);
      }
    }
    if (!lost.size) return;
    const found = new Map();
    if (this.fileStat && sizes.size) {
      // Look up metadata only for possible matches. Never match by name,
      // timestamp or size alone, and never read or hash the file contents.
      let batch = 0;
      for (const f of this.app.vault.getFiles()) {
        if (!sizes.has(f.stat.size)) continue;
        if (++batch % 32 === 0) await new Promise((done) => setTimeout(done, 0));
        if (!this.alive) return;
        const { id } = this.record(f, 1);
        if (id) found.set(id, found.has(id) ? null : f.path);
      }
    }
    let pending = false, changed = false;
    for (const [old, m] of lost) {
      if (this.marks.get(old) !== m) continue;
      const next = found.get(m.id);
      if (!next && retry) {
        // The explorer can become ready before the last folder has appeared.
        pending = true;
        continue;
      }
      // The synced marks may arrive before the corresponding files.
      // Absence at startup alone must never publish a deletion.
      if (!next && !m.missing) continue;
      this.change(old, 0);
      if (next && !this.marks.has(next)) this.change(next, m.state);
      changed = true;
    }
    if (pending) {
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => this.recover(false), 3500);
    }
    if (changed) {
      this.save();
      this.redraw();
    }
  }

  paint(row) {
    const name = row.querySelector(':scope > .nav-file-title-content');
    row.classList.toggle('pfm-actions', !!name);
    if (!name) return;
    let button = row.querySelector(':scope > ' + MARK);
    if (!button) button = buildButton(row.ownerDocument);
    if (name.nextElementSibling !== button) name.after(button);
    const path = row.dataset.path;
    const state = this.state(path);
    if (button.dataset.state !== String(state)) {
      button.dataset.state = String(state);
      button.title = STATES[state] + ' · ' + NEXT[state];
    }
    const aria = path.split('/').pop() + ' · ' + button.title;
    if (button.getAttribute('aria-label') !== aria) button.setAttribute('aria-label', aria);
    let add = row.querySelector(':scope > ' + ADD);
    if (!add) {
      add = row.ownerDocument.createElement('button');
      add.type = 'button';
      add.className = 'pfm-add-note';
      add.draggable = false;
      add.title = 'Create note with timestamp';
      setIcon(add, 'plus');
    }
    if (button.nextElementSibling !== add) button.after(add);
    add.setAttribute('aria-label', add.title + ' · ' + path.split('/').pop());
  }
  redraw() {
    for (const root of this.roots.keys()) root.querySelectorAll(ROW).forEach((row) => this.paint(row));
  }
  attach() {
    if (!this.alive) return;
    const current = new Set(
      this.app.workspace
        .getLeavesOfType('file-explorer')
        .map((l) => l.view.containerEl)
        .filter(Boolean),
    );
    for (const [root, detach] of this.roots) {
      if (!current.has(root)) {
        detach();
        this.roots.delete(root);
      }
    }
    for (const root of current) {
      if (this.roots.has(root)) continue;
      const observer = new root.ownerDocument.defaultView.MutationObserver((records) => {
        const rows = new Set();
        for (const change of records) {
          const target = change.target;
          if (target.matches?.(ROW)) rows.add(target);
          for (const n of change.addedNodes) {
            if (n.nodeType !== 1 || n.matches(ACTION)) continue;
            if (n.matches(ROW)) rows.add(n);
            n.querySelectorAll(ROW).forEach((row) => rows.add(row));
          }
        }
        for (const row of rows) if (root.contains(row)) this.paint(row);
      });
      observer.observe(root, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['data-path'],
      });
      const handle = (e) => {
        const button = e.target.closest?.(ACTION);
        if (!button || !root.contains(button)) return;
        const row = button.closest(ROW);
        if (!row) return;
        if (e.type === 'keydown' || e.type === 'keyup') {
          if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
          return;
        }
        e.stopPropagation();
        if (
          e.type === 'mousedown' ||
          e.type === 'dragstart' ||
          e.type === 'dblclick' ||
          e.type === 'click'
        )
          e.preventDefault();
        if (e.type === 'click' && e.button === 0) {
          if (button.matches(ADD)) this.addNote(row.dataset.path);
          else this.toggle(row.dataset.path);
        }
      };
      const events = [
        'pointerdown',
        'pointerup',
        'touchstart',
        'touchend',
        'touchcancel',
        'mousedown',
        'mouseup',
        'click',
        'dblclick',
        'auxclick',
        'dragstart',
        'keydown',
        'keyup',
      ];
      for (const event of events) root.addEventListener(event, handle, true);
      this.roots.set(root, () => {
        observer.disconnect();
        root.querySelectorAll('.pfm-actions').forEach(row => row.classList.remove('pfm-actions'));
        for (const event of events) root.removeEventListener(event, handle, true);
        root.querySelectorAll(ACTION).forEach((el) => el.remove());
      });
      root.querySelectorAll(ROW).forEach((row) => this.paint(row));
    }
  }
  onunload() {
    this.alive = false;
    clearTimeout(this.retryTimer);
    clearTimeout(this.findTimer);
    if (this.saveTimer) this.saveCache();
    for (const detach of this.roots.values()) detach();
    this.roots.clear();
  }
};
