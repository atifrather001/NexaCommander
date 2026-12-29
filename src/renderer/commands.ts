// Everything the function keys, menus and buttons do.
import { baseName, fileKind, isArchivePath, isRemotePath, isZipName, join, parent as parentOf } from '@shared/paths';
import type { Entry, Op, SessionKind } from '@shared/types';
import { closeTab, get, goUp, isUp, navigate, openTab, other, refresh, refreshBoth, saveSettings, targets, toast, type Side } from './store';

const api = window.api;
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
const describe = (items: Entry[]): string => (items.length === 1 ? `"${items[0]!.name}"` : plural(items.length, 'item'));

/** Runs a file job and refreshes both panels when it ends. */
export async function runJob(title: string, ops: Op[], overwrite = false): Promise<void> {
  const id = await api.startJob(title, ops, overwrite);
  await new Promise<void>((done) => {
    const off = api.onJob((j) => {
      if (j.id !== id || (j.status !== 'done' && j.status !== 'cancelled')) return;
      off();
      done();
    });
  });
  await refreshBoth();
}

/** Picks the right comparison for two files, looking inside when the name doesn't say. */
export async function compareFiles(left: string, right: string): Promise<void> {
  let kind: SessionKind;
  const kinds = [fileKind(baseName(left)), fileKind(baseName(right))];
  if (kinds.every((k) => k === 'image')) kind = 'picture';
  else if (kinds.every((k) => k === 'table')) kind = 'table';
  else if (kinds.includes('unknown')) {
    const heads = await Promise.all([api.readBytes(left, 0, 8192), api.readBytes(right, 0, 8192)]);
    kind = heads.some((h) => h.includes(0)) ? 'hex' : 'text';
  } else kind = kinds.includes('image') ? 'hex' : 'text';
  openTab(kind, left, right);
}

function needRealFolder(side: Side, what: string): boolean {
  if (!get().panels[side].archive) return true;
  toast(`Zip files are read-only here, so you can't ${what} inside one. Copy the files out first.`);
  return false;
}

/** For things that only work on this computer's own folders. */
function needLocal(side: Side, what: string): boolean {
  if (!isRemotePath(get().panels[side].path)) return true;
  toast(`This panel shows a folder on a server, where you can't ${what}. Copy the files to this computer first (F5).`);
  return false;
}

/** Brings a file down from a server and shows it. */
function viewRemote(e: Entry): void {
  toast(`Getting ${e.name} from the server…`);
  api.fetchRemote(e.path).then((local) => openTab('view', local), (err: Error) => toast(`It couldn't be opened: ${err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`));
}

function transfer(move: boolean): void {
  const s = get();
  const from = s.side;
  const items = targets(from);
  if (!items.length) return;
  if (move && !needRealFolder(from, 'move files')) return;
  if (!needRealFolder(other(from), move ? 'move files' : 'copy files')) return;
  const verb = move ? 'Move' : 'Copy';
  s.set({
    dialog: {
      type: 'prompt',
      title: `${verb} ${describe(items)}`,
      label: `${verb} to:`,
      value: s.panels[other(from)].path,
      ok: verb,
      note: items.length === 1 ? 'To give it a new name too, add the name to the end of the folder.' : undefined,
      onOk: async (value) => {
        let dest = value.trim();
        if (!dest) return;
        // A bare name means "here, under this name".
        if (!/[\\/]/.test(dest)) dest = join(s.panels[from].path, dest);
        const target = await api.stat(dest);
        const intoFolder = !!target?.isDir || items.length > 1 || /[\\/]$/.test(dest);
        const ops: Op[] = items.map((e) => ({ type: move ? 'move' : 'copy', src: e.path, dest: intoFolder ? join(dest.replace(/[\\/]+$/, '') || dest, e.name) : dest }));
        await runJob(`${move ? 'Moving' : 'Copying'} ${describe(items)}`, ops);
        get().setPanel(from, { selected: new Set() });
      },
    },
  });
}

function remove(permanent: boolean): void {
  const s = get();
  const side = s.side;
  const items = targets(side);
  if (!items.length || !needRealFolder(side, 'delete files')) return;
  // A server has no Trash: what is deleted there is gone.
  const trash = s.settings.useTrash && !permanent && !isRemotePath(s.panels[side].path);
  const go = (): void => void runJob(`Deleting ${describe(items)}`, items.map((e) => ({ type: trash ? 'trash' : 'delete', src: e.path })));
  const bin = api.platform === 'win32' ? 'Recycle Bin' : 'Trash';
  if (!s.settings.confirmDelete && trash) return go();
  s.set({
    dialog: {
      type: 'confirm',
      title: `Delete ${describe(items)}?`,
      message: trash ? `${items.length === 1 ? 'It' : 'They'} will be moved to the ${bin}.` : `${items.length === 1 ? 'It' : 'They'} will be deleted for good. This can't be undone.`,
      ok: trash ? `Move to ${bin}` : 'Delete for Good',
      danger: true,
      onOk: go,
    },
  });
}

function create(kind: 'folder' | 'file'): void {
  const s = get();
  const side = s.side;
  if (!needRealFolder(side, `make a ${kind}`) || (kind === 'file' && !needLocal(side, 'make a new file'))) return;
  s.set({
    dialog: {
      type: 'prompt',
      title: kind === 'folder' ? 'New folder' : 'New file',
      label: 'Name:',
      value: '',
      ok: 'Create',
      onOk: async (value) => {
        const name = value.trim();
        if (!name) return;
        const path = join(s.panels[side].path, name);
        const err = kind === 'folder' ? await api.mkdir(path) : await api.newFile(path);
        if (err) return toast(err);
        await navigate(side, s.panels[side].path, name.split(/[\\/]/)[0]);
        if (kind === 'file') openTab('edit', path);
      },
    },
  });
}

function rename(): void {
  const s = get();
  const side = s.side;
  const p = s.panels[side];
  const e = p.entries[p.cursor];
  if (!e || isUp(e) || !needRealFolder(side, 'rename files')) return;
  s.set({
    dialog: {
      type: 'prompt',
      title: `Rename "${e.name}"`,
      label: 'New name:',
      value: e.name,
      ok: 'Rename',
      selectStem: !e.isDir,
      onOk: async (value) => {
        const name = value.trim();
        if (!name || name === e.name) return;
        const err = await api.rename(e.path, join(p.path, name));
        if (err) return toast(err);
        await refreshBoth();
        await navigate(side, p.path, name);
      },
    },
  });
}

/** Rename every selected file by one rule. With one file or none selected, F2's simple rename is enough. */
function bulkRename(): void {
  const s = get();
  const side = s.side;
  const p = s.panels[side];
  if (!needRealFolder(side, 'rename files')) return;
  const items = p.entries.filter((e) => !isUp(e) && p.selected.has(e.name));
  if (items.length < 2) return toast('Select two or more files first (Insert or Ctrl+click), then rename them together.');
  s.set({ dialog: { type: 'bulkRename', side, dir: p.path, names: items.map((e) => e.name), others: p.entries.filter((e) => !isUp(e)).map((e) => e.name) } });
}

function pack(): void {
  const s = get();
  const side = s.side;
  const items = targets(side);
  if (!items.length || !needRealFolder(side, 'pack files') || !needRealFolder(other(side), 'make a zip') || !needLocal(side, 'pack files') || !needLocal(other(side), 'make a zip')) return;
  const name = `${items.length === 1 ? items[0]!.name.replace(/\.[^.]+$/, '') : baseName(s.panels[side].path) || 'Archive'}.zip`;
  s.set({
    dialog: {
      type: 'prompt',
      title: `Pack ${describe(items)} into a zip file`,
      label: 'Zip file:',
      value: join(s.panels[other(side)].path, name),
      ok: 'Pack',
      onOk: async (value) => {
        const dest = value.trim();
        if (!dest) return;
        if (await api.stat(dest)) return toast('A file with that name already exists.');
        await runJob(`Packing ${describe(items)}`, [{ type: 'pack', sources: items.map((e) => e.path), dest }]);
      },
    },
  });
}

/** Enter: open a folder or zip, or the file in its usual program. */
export function activate(side: Side, e: Entry): void {
  const p = get().panels[side];
  if (isUp(e)) return goUp(side);
  if (e.isDir) return void navigate(side, e.path);
  if (!p.archive && isZipName(e.name)) return void navigate(side, `${e.path}::`);
  if (p.archive) return toast('Copy the file out of the zip (F5) to open it.');
  if (isRemotePath(p.path)) return viewRemote(e);
  void api.openPath(e.path).then((err) => err && toast(`It couldn't be opened: ${err}`));
}

function viewOrEdit(kind: 'view' | 'edit'): void {
  const s = get();
  const p = s.panels[s.side];
  const e = p.entries[p.cursor];
  if (!e || isUp(e)) return;
  if (e.isDir) return void navigate(s.side, e.path);
  if (p.archive) return toast('Copy the file out of the zip (F5) to open it.');
  if (isRemotePath(p.path)) return kind === 'view' ? viewRemote(e) : toast('Files on a server open for viewing only (F3). To change one, copy it to this computer, edit it, and copy it back.');
  openTab(kind, e.path);
}

/** F9: two selected files, the files under both cursors, or else the two folders. */
function compare(): void {
  const s = get();
  const { left, right } = s.panels;
  if (left.archive || right.archive) return toast("Zip files can't be compared directly. Copy the files out first.");
  if (isRemotePath(left.path) || isRemotePath(right.path)) return toast("Folders on a server can't be compared directly yet. Copy them to this computer first (F5), then compare.");
  const here = targets(s.side);
  const there = targets(other(s.side));
  const cur = s.panels[s.side].entries[s.panels[s.side].cursor];
  const sel = s.panels[s.side].selected.size;
  // Two files picked in one panel: compare those two.
  if (sel === 2 && here.every((e) => !e.isDir)) return void compareFiles(here[0]!.path, here[1]!.path);
  if (sel === 3 && here.every((e) => !e.isDir)) return openTab('merge', here[0]!.path, here[2]!.path, here[1]!.path);
  const picked = sel || s.panels[other(s.side)].selected.size;
  if (cur && !isUp(cur) && here.length === 1 && there.length === 1 && here[0]!.isDir === there[0]!.isDir) {
    const [l, r] = s.side === 'left' ? [here[0]!, there[0]!] : [there[0]!, here[0]!];
    const go = (): void => (l.isDir ? openTab('folder', l.path, r.path) : void compareFiles(l.path, r.path));
    const sameFolder = left.path === right.path;
    if (l.path === r.path) {
      if (!l.isDir) return toast('Both panels are on the same file. Move to a different file in one panel, or select two files in one panel, then press F9.');
    } else if (picked || l.name === r.name || (sameFolder && !l.isDir)) return go();
    else if (!l.isDir) {
      // Two different files in two different folders: it could mean the files or the folders, so ask.
      return s.set({
        dialog: {
          type: 'choose',
          title: 'What would you like to compare?',
          options: [
            { label: `The two files: ${l.name} and ${r.name}`, onPick: go },
            { label: `The two folders: ${baseName(left.path) || left.path} and ${baseName(right.path) || right.path}`, onPick: () => openTab('folder', left.path, right.path) },
          ],
        },
      });
    }
  }
  if (left.path === right.path) return toast('Both panels show the same folder. To compare two files, put the cursor on one in each panel and press F9. To compare folders, open a different folder in one panel.');
  openTab('folder', left.path, right.path);
}

let lastCommand = '';
let lastTime = 0;

export function run(command: string): void {
  // A key can arrive both from the window and from the menu bar; act on it once.
  const now = Date.now();
  if (command === lastCommand && now - lastTime < 120) return;
  lastCommand = command;
  lastTime = now;

  const s = get();
  const tab = s.tabs.find((t) => t.id === s.active)!;
  if (command.startsWith('new:')) return openTab(command.slice(4) as SessionKind);
  switch (command) {
    case 'about':
    case 'settings':
    case 'help':
      return s.set({ overlay: command, dialog: null });
    case 'updates':
      s.set({ overlay: 'about', dialog: null });
      return api.updateAct('run');
    case 'nexttab': {
      const i = s.tabs.indexOf(tab);
      return s.set({ active: s.tabs[(i + 1) % s.tabs.length]!.id });
    }
    case 'closetab':
      return closeTab(tab.id);
    case 'quit':
      return api.quit();
    case 'launcher':
      return s.set({ dialog: { type: 'launcher' } });
  }
  // The rest belong to the file panels.
  if (tab.kind !== 'commander' || s.dialog || s.overlay) return;
  switch (command) {
    case 'view':
      return viewOrEdit('view');
    case 'edit':
      return viewOrEdit('edit');
    case 'copy':
      return transfer(false);
    case 'move':
      return transfer(true);
    case 'rename':
      return rename();
    case 'delete':
      return remove(false);
    case 'deleteForGood':
      return remove(true);
    case 'mkdir':
      return create('folder');
    case 'newfile':
      return create('file');
    case 'pack':
      return pack();
    case 'bulkRename':
      return bulkRename();
    case 'quick':
      return s.set({ quick: !s.quick });
    case 'find':
      if (!needLocal(s.side, 'search')) return;
      return s.set({ dialog: { type: 'find', dir: s.panels[s.side].path } });
    case 'connect':
      return s.set({ dialog: { type: 'connect', side: s.side } });
    case 'compare':
      return compare();
    case 'sync':
      if (s.panels.left.archive || s.panels.right.archive) return toast("Zip files can't be synced.");
      if (isRemotePath(s.panels.left.path) || isRemotePath(s.panels.right.path)) return toast("Folders on a server can't be synced directly yet.");
      return openTab('folder', s.panels.left.path, s.panels.right.path);
    case 'refresh':
      return void refreshBoth();
    case 'hidden':
      return void saveSettings({ showHidden: !s.settings.showHidden }).then(refreshBoth);
    case 'swap': {
      const { left, right } = s.panels;
      void Promise.all([navigate('left', right.path), navigate('right', left.path)]);
      return;
    }
    case 'mirror':
      return void navigate(other(s.side), s.panels[s.side].path);
    case 'terminal':
      if (isArchivePath(s.panels[s.side].path) || !needLocal(s.side, 'open a terminal')) return;
      return api.openTerminal(s.panels[s.side].path);
    case 'bookmark': {
      const path = s.panels[s.side].path;
      const has = s.settings.bookmarks.includes(path);
      void saveSettings({ bookmarks: has ? s.settings.bookmarks.filter((b) => b !== path) : [...s.settings.bookmarks, path] });
      return toast(has ? 'Removed from favourites.' : 'Added to favourites.');
    }
  }
}

/** The command line under the panels. "cd" moves the panel; anything else runs in the panel's folder. */
export async function runCommandLine(text: string): Promise<void> {
  const s = get();
  const side = s.side;
  const cwd = s.panels[side].path;
  const line = text.trim();
  if (!line) return;
  const cd = /^cd\s+(.+)$/i.exec(line);
  if (cd) {
    let to = cd[1]!.trim().replace(/^"(.*)"$/, '$1');
    if (to === '..') return goUp(side);
    if (to === '~') to = await api.home();
    else if (!/^([a-zA-Z]:|[\\/])/.test(to)) to = join(cwd, to);
    void navigate(side, to);
    return;
  }
  if (isArchivePath(cwd)) return toast("Commands can't run inside a zip file.");
  if (isRemotePath(cwd)) return toast("Commands run on this computer, so they can't run in a folder on a server.");
  s.set({ dialog: { type: 'message', title: line, message: 'Running…', mono: true } });
  const r = await api.run(line, cwd);
  if (get().dialog?.type === 'message') get().set({ dialog: { type: 'message', title: line, message: r.output.trimEnd() || (r.code ? `The command failed (exit code ${r.code}).` : 'Done. The command printed nothing.'), mono: true } });
  void refresh(side);
}

export { parentOf };

// ---- "Compare with NexaCommander" from File Explorer or Finder ----
let waiting: { path: string; isDir: boolean } | null = null;

/** One path is remembered as the left side; the next one, or a second in the same batch, is compared with it. */
export async function shellCompare(paths: string[]): Promise<void> {
  for (const path of paths) {
    const info = await api.stat(path);
    if (!info) {
      toast(`"${baseName(path)}" couldn't be found.`);
      continue;
    }
    const item = { path, isDir: info.isDir };
    if (!waiting) {
      waiting = item;
      continue;
    }
    if (waiting.path === item.path) continue;
    const left = waiting;
    waiting = null;
    if (left.isDir !== item.isDir) {
      toast("A file can't be compared with a folder. Pick two files, or two folders.");
      waiting = item;
    } else if (item.isDir) openTab('folder', left.path, item.path);
    else await compareFiles(left.path, item.path);
  }
  if (waiting) toast(`Left side: ${baseName(waiting.path)}. Now right-click the other ${waiting.isDir ? 'folder' : 'file'} and choose Compare with NexaCommander.`);
}
