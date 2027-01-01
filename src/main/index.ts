import { exec, spawn } from 'node:child_process';
import { type FSWatcher, watch } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { arch, homedir, release, type as osType } from 'node:os';
import { join, resolve } from 'node:path';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, type MenuItemConstructorOptions, shell } from 'electron';
import { APP_NAME, REPO_URL } from '../shared/about';
import type { AboutInfo, CmpOptions, ConnectRequest, ConflictAnswer, Op, SearchOptions, Settings, TextFile } from '../shared/types';
import type { UpdateAction } from '../shared/updates';
import { compareFolders } from './compare';
import { dirSize, explain, Job, list, makeDir, places, renamePath } from './fsops';
import { installerName } from './installers';
import { quickActionInstalled, setQuickAction } from './quickaction';
import { closeAll, connect, connected, disconnect, remoteDownload, remoteStat } from './remote';
import { baseName, isRemotePath } from '../shared/paths';
import { search } from './search';
import { SettingsStore } from './settings';
import { readTable } from './office';
import { nextDiff, readBytes, readText, writeText } from './textfile';
import { createUpdater } from './updates';

const MAC = process.platform === 'darwin';
// Tests give each run its own settings folder.
if (process.env.NEXA_USER_DATA) app.setPath('userData', process.env.NEXA_USER_DATA);

let win: BrowserWindow | null = null;
let dirty = false;
const send = (channel: string, ...args: unknown[]): void => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
};

if (!app.requestSingleInstanceLock()) app.quit();
// ---- "Compare with NexaCommander" from File Explorer or Finder ----
// Each right-click starts the app with one path (Windows starts it once per selected file), and Finder hands
// files over one by one. They are gathered for a moment and passed to the window together.
const asked: string[] = [];
let askTimer: ReturnType<typeof setTimeout> | null = null;
let windowReady = false;
function flushAsked(): void {
  if (!windowReady || !asked.length) return;
  send('shell:compare', asked.splice(0));
}
function askCompare(paths: string[]): void {
  for (const p of paths) if (p && !asked.includes(p)) asked.push(p);
  if (askTimer) clearTimeout(askTimer);
  askTimer = setTimeout(flushAsked, 700);
}
/** The paths after "--compare" on a command line. */
export function compareArgs(argv: string[]): string[] {
  const i = argv.indexOf('--compare');
  // When run from the source folder the app's own folder is on the command line too; that isn't a request.
  return i < 0 ? [] : argv.slice(i + 1).filter((a) => !a.startsWith('--') && (app.isPackaged || resolve(a) !== resolve(app.getAppPath())));
}
askCompare(compareArgs(process.argv));
app.on('open-file', (e, path) => {
  e.preventDefault();
  askCompare([path]);
});
app.on('second-instance', (_e, argv) => {
  askCompare(compareArgs(argv));
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

const updater = createUpdater({
  appName: APP_NAME,
  version: app.getVersion(),
  repoUrl: REPO_URL,
  platform: process.platform,
  installerName: (v) => installerName(v, process.platform, process.arch),
  downloadsDir: () => app.getPath('downloads'),
  fetch: (url, init) => fetch(url, init),
  openPath: (f) => shell.openPath(f),
  reveal: (f) => shell.showItemInFolder(f),
  onState: (s) => send('updates:state', s),
  saveHint: 'Save any open file first.',
});

function createWindow(settings: SettingsStore): void {
  windowReady = false;
  win = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 900,
    minHeight: 560,
    show: false,
    backgroundColor: '#0a0f1f',
    title: APP_NAME,
    icon: MAC ? undefined : join(process.resourcesPath, 'icon.png'),
    titleBarStyle: MAC ? 'hiddenInset' : 'default',
    // A click on a button counts even when it is the click that brings the window to the front.
    acceptFirstMouse: true,
    trafficLightPosition: { x: 14, y: 13 },
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.once('ready-to-show', () => win?.show());
  win.on('close', (e) => {
    if (!dirty || !win) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['Close Without Saving', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: 'You have unsaved changes.',
      detail: 'If you close now, your changes to open files will be lost.',
    });
    if (choice === 1) e.preventDefault();
  });
  win.on('closed', () => (win = null));
  // Links never open inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(__dirname, '../renderer/index.html'));
  void settings;
}

function buildMenu(): void {
  const cmd = (label: string, command: string, accelerator?: string): MenuItemConstructorOptions => ({ label, accelerator, click: () => send('menu', command) });
  const template: MenuItemConstructorOptions[] = [
    ...(MAC
      ? [
          {
            label: APP_NAME,
            submenu: [
              cmd(`About ${APP_NAME}`, 'about'),
              cmd('Check for Updates…', 'updates'),
              { type: 'separator' },
              cmd('Settings…', 'settings', 'Cmd+,'),
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          } as MenuItemConstructorOptions,
        ]
      : []),
    {
      label: 'File',
      submenu: [
        cmd('New Folder', 'mkdir', 'F7'),
        cmd('New File', 'newfile', 'Shift+F4'),
        { type: 'separator' },
        cmd('View', 'view', 'F3'),
        cmd('Edit', 'edit', 'F4'),
        cmd('Copy…', 'copy', 'F5'),
        cmd('Move…', 'move', 'F6'),
        cmd('Rename', 'rename', 'F2'),
        cmd('Rename Many…', 'bulkRename', 'Shift+F2'),
        cmd('Delete', 'delete', 'F8'),
        { type: 'separator' },
        cmd('Pack into Zip…', 'pack', 'Alt+F5'),
        cmd('Find Files…', 'find', 'Alt+F7'),
        cmd('Connect to Server…', 'connect', 'CmdOrCtrl+K'),
        ...(MAC ? [] : ([{ type: 'separator' }, cmd('Settings…', 'settings', 'Ctrl+,'), { type: 'separator' }, { role: 'quit' }] as MenuItemConstructorOptions[])),
      ],
    },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    {
      label: 'Compare',
      submenu: [
        cmd('Compare Panels or Selected Files', 'compare', 'F9'),
        cmd('Sync Folders…', 'sync', 'Shift+F9'),
        { type: 'separator' },
        cmd('New Folder Compare', 'new:folder'),
        cmd('New Text Compare', 'new:text'),
        cmd('New Three-Way Merge', 'new:merge'),
        cmd('New Table Compare', 'new:table'),
        cmd('New Picture Compare', 'new:picture'),
        cmd('New Hex Compare', 'new:hex'),
      ],
    },
    {
      label: 'View',
      submenu: [
        cmd('Refresh', 'refresh', 'CmdOrCtrl+R'),
        cmd('Show Hidden Files', 'hidden', 'CmdOrCtrl+H'),
        cmd('Swap Panels', 'swap', 'CmdOrCtrl+U'),
        cmd('Same Folder in Other Panel', 'mirror', 'CmdOrCtrl+E'),
        cmd('Quick Preview in Other Panel', 'quick', 'Ctrl+Q'),
        { type: 'separator' },
        cmd('Next Tab', 'nexttab', 'Ctrl+Tab'),
        cmd('Close Tab', 'closetab', 'CmdOrCtrl+W'),
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : ([{ role: 'toggleDevTools' }] as MenuItemConstructorOptions[])),
      ],
    },
    { role: 'windowMenu' },
    {
      label: 'Help',
      submenu: [
        cmd('Keyboard Shortcuts', 'help', 'F1'),
        cmd('Check for Updates…', 'updates'),
        { label: 'NexaCommander on GitHub', click: () => void shell.openExternal(REPO_URL) },
        ...(MAC ? [] : [cmd(`About ${APP_NAME}`, 'about')]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpc(settings: SettingsStore): void {
  const safe = async <T>(work: () => Promise<T>): Promise<string> => {
    try {
      await work();
      return '';
    } catch (err) {
      return explain(err);
    }
  };

  // ---- files ----
  ipcMain.handle('fs:list', (_e, path: string, hidden: boolean) => list(path, hidden));
  ipcMain.handle('fs:places', () => places());
  ipcMain.handle('fs:home', () => homedir());
  ipcMain.handle('fs:mkdir', (_e, path: string) => safe(() => makeDir(path)));
  ipcMain.handle('fs:newFile', (_e, path: string) => safe(() => writeFile(path, '', { flag: 'wx' })));
  ipcMain.handle('fs:rename', (_e, from: string, to: string) => safe(() => renamePath(from, to)));
  ipcMain.handle('fs:dirSize', (_e, path: string) => dirSize(path).then((r) => r.bytes, () => 0));
  ipcMain.handle('fs:stat', (_e, path: string) => isRemotePath(path) ? remoteStat(path).then((s) => (s ? { path, ...s } : null), () => null) : stat(path).then((s) => ({ path, size: s.size, mtime: s.mtimeMs, isDir: s.isDirectory() }), () => null));
  ipcMain.handle('fs:open', (_e, path: string) => shell.openPath(path));
  ipcMain.on('fs:reveal', (_e, path: string) => shell.showItemInFolder(path));
  ipcMain.on('fs:terminal', (_e, dir: string) => {
    const opts = { cwd: dir, detached: true, stdio: 'ignore' as const };
    if (MAC) spawn('open', ['-a', 'Terminal', dir], opts).unref();
    else if (process.platform === 'win32') spawn('cmd.exe', ['/c', 'start', 'powershell.exe', '-NoExit'], opts).unref();
    else spawn('x-terminal-emulator', [], opts).on('error', () => {}).unref();
  });
  ipcMain.handle(
    'fs:run',
    (_e, command: string, cwd: string) =>
      new Promise((done) => {
        exec(command, { cwd, timeout: 120_000, maxBuffer: 8 << 20, windowsHide: true }, (err, stdout, stderr) => {
          const output = `${stdout}${stderr}` || (err && err.code === undefined ? err.message : '');
          done({ output, code: err ? (typeof err.code === 'number' ? err.code : 1) : 0 });
        });
      }),
  );
  ipcMain.handle('fs:pick', async (_e, kind: 'file' | 'folder', start?: string) => {
    const r = await dialog.showOpenDialog(win!, { defaultPath: start || undefined, properties: [kind === 'folder' ? 'openDirectory' : 'openFile', 'createDirectory', 'showHiddenFiles'] });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
  ipcMain.handle('fs:pickSave', async (_e, start: string) => {
    const r = await dialog.showSaveDialog(win!, { defaultPath: start });
    return r.canceled ? null : (r.filePath ?? null);
  });

  // Servers. The keys of SFTP servers are remembered in the settings; passwords are not kept anywhere on disk.
  const hosts = { get: (h: string) => settings.get().knownHosts[h], set: (h: string, f: string) => void settings.update({ knownHosts: { ...settings.get().knownHosts, [h]: f } }) };
  ipcMain.handle('remote:connect', (_e, req: ConnectRequest) => connect(req, hosts));
  ipcMain.on('remote:disconnect', (_e, root: string) => disconnect(root));
  ipcMain.handle('remote:connected', () => connected());
  ipcMain.handle('remote:fetch', async (_e, url: string) => {
    const dir = await mkdtemp(join(app.getPath('temp'), 'nexacommander-view-'));
    const local = join(dir, baseName(url));
    await remoteDownload(url, local, () => {});
    return local;
  });

  // macOS: the Finder right-click entry is added or removed from Settings.
  const appBundle = (): string => app.getPath('exe').replace(/\/Contents\/MacOS\/[^/]+$/, '');
  ipcMain.handle('shell:quickActionState', () => (MAC ? quickActionInstalled() : null));
  ipcMain.handle('shell:setQuickAction', (_e, on: boolean) => safe(() => setQuickAction(on, appBundle())));
  // The window says when it can take compare requests; any that came in while it was starting follow at once.
  ipcMain.on('shell:ready', () => {
    windowReady = true;
    flushAsked();
  });

  ipcMain.handle('report:save', async (_e, name: string, html: string) => {
    const r = await dialog.showSaveDialog(win!, { title: 'Save the report', defaultPath: join(app.getPath('documents'), name), filters: [{ name: 'Web page', extensions: ['html'] }] });
    if (r.canceled || !r.filePath) return null;
    await writeFile(r.filePath, html, 'utf8');
    return r.filePath;
  });
  ipcMain.handle('report:print', async (_e, html: string) => {
    // The report is loaded in a window of its own that is never shown, and printed from there.
    const file = join(app.getPath('temp'), `nexacommander-report-${Date.now()}.html`);
    await writeFile(file, html, 'utf8');
    const page = new BrowserWindow({ show: false, parent: win ?? undefined, webPreferences: { sandbox: true, javascript: false } });
    try {
      await page.loadFile(file);
      return await new Promise<string>((done) => page.webContents.print({ printBackground: true }, (ok, reason) => done(ok || !reason || /cancel/i.test(reason) ? '' : reason)));
    } catch (e) {
      return explain(e);
    } finally {
      page.destroy();
      void rm(file, { force: true });
    }
  });

  const watchers = new Map<string, FSWatcher>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  ipcMain.on('fs:watch', (_e, panel: string, path: string) => {
    watchers.get(panel)?.close();
    watchers.delete(panel);
    try {
      const w = watch(path, { persistent: false }, () => {
        clearTimeout(timers.get(panel));
        timers.set(panel, setTimeout(() => send('fs:changed', panel), 400));
      });
      w.on('error', () => w.close());
      watchers.set(panel, w);
    } catch {
      // Zip files and folders that can't be watched just don't refresh on their own.
    }
  });

  // ---- jobs ----
  const jobs = new Map<number, Job>();
  let nextJob = 1;
  ipcMain.handle('job:start', (_e, title: string, ops: Op[], overwrite?: boolean) => {
    const id = nextJob++;
    const job = new Job(id, title, ops, {
      emit: (s) => {
        send('job:state', s);
        // The Dock icon and the taskbar button show the progress too, for when the window is behind others.
        const running = s.status === 'running' || s.status === 'conflict';
        if (win && !win.isDestroyed()) win.setProgressBar(running && s.totalBytes ? Math.min(1, s.doneBytes / s.totalBytes) : -1, { mode: s.status === 'conflict' ? 'paused' : 'normal' });
      },
      trash: (p) => shell.trashItem(p) }, overwrite);
    jobs.set(id, job);
    void job.run().finally(() => jobs.delete(id));
    return id;
  });
  ipcMain.on('job:answer', (_e, id: number, answer: ConflictAnswer) => jobs.get(id)?.answer(answer));
  ipcMain.on('job:cancel', (_e, id: number) => jobs.get(id)?.cancel());

  // ---- contents ----
  ipcMain.handle('file:readText', (_e, path: string) => readText(path));
  ipcMain.handle('file:writeText', (_e, f: Pick<TextFile, 'path' | 'text' | 'encoding' | 'eol'>) => safe(() => writeText(f.path, f.text, f.encoding, f.eol)));
  ipcMain.handle('file:readBytes', (_e, path: string, offset: number, length: number) => readBytes(path, offset, Math.min(length, 1 << 22)).catch(() => new Uint8Array()));
  ipcMain.handle('file:read', async (_e, path: string) => {
    const s = await stat(path);
    if (s.size > 256 * 1024 * 1024) throw new Error('The file is too big to open here.');
    return new Uint8Array(await readFile(path));
  });
  ipcMain.handle('file:readTable', (_e, path: string) => readTable(path));
  ipcMain.handle('file:nextDiff', (_e, a: string, b: string, from: number, back: boolean) => nextDiff(a, b, from, back).catch(() => -1));

  // ---- compare and search ----
  const running = new Map<string, AbortController>();
  const start = (key: string): AbortSignal => {
    running.get(key)?.abort();
    const c = new AbortController();
    running.set(key, c);
    return c.signal;
  };
  ipcMain.handle('cmp:folders', async (_e, id: number, left: string, right: string, options: CmpOptions) => {
    const signal = start(`cmp${id}`);
    try {
      return await compareFolders(left, right, options, signal, (n, cur) => send('cmp:progress', id, n, cur));
    } catch (err) {
      return { root: [], files: 0, folders: 0, error: signal.aborted ? 'Cancelled.' : explain(err) };
    }
  });
  ipcMain.on('cmp:cancel', (_e, id: number) => running.get(`cmp${id}`)?.abort());
  ipcMain.on('search:start', (_e, id: number, options: SearchOptions) => {
    const signal = start('search');
    void search(options, signal, (found, scanned) => send('search:event', { id, found, scanned, done: false })).then(() => send('search:event', { id, found: [], scanned: 0, done: true }));
  });
  ipcMain.on('search:cancel', () => running.get('search')?.abort());

  // ---- app ----
  ipcMain.handle('settings:get', () => settings.get());
  ipcMain.handle('settings:save', (_e, patch: Partial<Settings>) => settings.update(patch));
  ipcMain.handle('about:info', (): AboutInfo => {
    const os = MAC ? `macOS ${process.getSystemVersion()}` : process.platform === 'win32' ? `Windows ${release()}` : `${osType()} ${release()}`;
    return { name: APP_NAME, version: app.getVersion(), electron: process.versions.electron!, chrome: process.versions.chrome!, node: process.versions.node, os, arch: MAC ? (arch() === 'arm64' ? 'Apple silicon' : 'Intel') : arch() };
  });
  ipcMain.on('app:openExternal', (_e, url: string) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
  });
  ipcMain.on('app:copyText', (_e, text: string) => clipboard.writeText(text));
  ipcMain.on('app:quit', () => app.quit());
  ipcMain.on('app:dirty', (_e, d: boolean) => (dirty = d));
  ipcMain.handle('updates:get', () => updater.state());
  ipcMain.on('updates:act', (_e, action: UpdateAction) => {
    if (action === 'run') void updater.run();
    else if (action === 'cancel') updater.cancel();
    else app.quit();
  });
}

void app.whenReady().then(() => {
  const settings = new SettingsStore(join(app.getPath('userData'), 'settings.json'));
  registerIpc(settings);
  buildMenu();
  createWindow(settings);
  app.on('activate', () => {
    if (!win) createWindow(settings);
  });
});

app.on('window-all-closed', () => {
  closeAll();
  app.quit();
});
