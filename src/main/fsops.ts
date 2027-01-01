// Folder listings and the copy, move, delete and pack jobs behind F5, F6 and F8.
import { execFile } from 'node:child_process';
import { createReadStream, createWriteStream, type Dirent, existsSync } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readlink, realpath, rename, rm, rmdir, stat, statfs, symlink, unlink, utimes } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, parse, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { ARCHIVE_MARK, baseName as nameOf, isRemotePath, isZipName, join as joinAny, parent as parentOf, splitArchive, splitRemote } from '../shared/paths';
import { remoteChildren, remoteDelete, remoteDownload, remoteList, remoteMeasure, remoteMkdir, remoteRemove, remoteRename, remoteRmdir, remoteStat, remoteUpload } from './remote';
import type { ConflictAnswer, Entry, FileInfo, JobState, Listing, Op, Place } from '../shared/types';
import { extractZip, listZip, measureZip, packZip } from './zip';

const exec = promisify(execFile);
const WIN = process.platform === 'win32';

async function windowsHidden(dir: string): Promise<Set<string>> {
  // Node doesn't report the Windows "hidden" attribute. "dir /a:h /b" lists hidden names quickly.
  try {
    const { stdout } = await exec('cmd', ['/d', '/c', 'dir', '/a:h', '/b', dir], { windowsHide: true, maxBuffer: 1 << 26 });
    return new Set(stdout.split(/\r?\n/).filter(Boolean));
  } catch {
    return new Set();
  }
}

async function toEntry(dir: string, d: Dirent, hidden: Set<string> | null): Promise<Entry> {
  const path = join(dir, d.name);
  let isDir = d.isDirectory();
  let size = 0;
  let mtime = 0;
  try {
    const s = d.isSymbolicLink() ? await stat(path) : await lstat(path);
    isDir = s.isDirectory();
    size = isDir ? 0 : s.size;
    mtime = s.mtimeMs;
  } catch {
    // A broken link or a file we may not read: still list it.
  }
  return { name: d.name, path, isDir, isLink: d.isSymbolicLink(), size, mtime, hidden: d.name.startsWith('.') || !!hidden?.has(d.name) };
}

export async function list(path: string, showHidden: boolean): Promise<Listing> {
  if (isRemotePath(path)) return remoteList(path, showHidden);
  const a = splitArchive(path);
  try {
    if (a) return { path, parent: parentOf(path), entries: await listZip(a.zip, a.inner), archive: true };
    let dir = resolve(path);
    // On a Mac the startup disk is also listed under /Volumes as a link back to "/". Following it would
    // give paths like /Volumes/Macintosh HD/Volumes/Macintosh HD/…, so it is shown as what it is.
    for (let n = 0; n < 50 && process.platform === 'darwin'; n++) {
      const viaBoot = /^(\/Volumes\/[^/]+)(\/.*)?$/.exec(dir);
      if (!viaBoot || (await realpath(viaBoot[1]!).catch(() => '')) !== '/') break;
      dir = viaBoot[2] || '/';
    }
    const [dirents, hidden] = await Promise.all([readdir(dir, { withFileTypes: true }), WIN ? windowsHidden(dir) : null]);
    const entries: Entry[] = [];
    // In batches, so a folder with 50,000 files doesn't open 50,000 handles at once.
    for (let i = 0; i < dirents.length; i += 256) entries.push(...(await Promise.all(dirents.slice(i, i + 256).map((d) => toEntry(dir, d, hidden)))));
    const free = await statfs(dir).then((s) => s.bavail * s.bsize, () => undefined);
    return { path: dir, parent: parentOf(dir), entries: showHidden ? entries : entries.filter((e) => !e.hidden), archive: false, free };
  } catch (err) {
    return { path, parent: parentOf(path), entries: [], archive: !!a, error: explain(err) };
  }
}

export function explain(err: unknown): string {
  const e = err as NodeJS.ErrnoException;
  const what = e?.path ? ` (${basename(String(e.path))})` : '';
  switch (e?.code) {
    case 'ENOENT':
      return `That file or folder no longer exists${what}.`;
    case 'EACCES':
    case 'EPERM':
      return `You don't have permission to do that${what}.`;
    case 'EEXIST':
      return `Something with that name already exists${what}.`;
    case 'ENOTEMPTY':
      return `The folder isn't empty${what}.`;
    case 'ENOSPC':
      return "There isn't enough free disk space.";
    case 'EBUSY':
      return `The file is in use by another program${what}.`;
    case 'ENOTDIR':
      return `That isn't a folder${what}.`;
    default:
      return e?.message ? String(e.message) : 'Something went wrong.';
  }
}

const DRIVE_KIND: Record<number, string> = { 2: 'Removable drive', 3: 'Local disk', 4: 'Network drive', 5: 'CD or DVD drive', 6: 'RAM disk' };

/** Turns what Windows reports about its drives into the list shown in the app. */
export function parseWindowsDrives(json: string): Place[] {
  const data: unknown = JSON.parse(json || '[]');
  const list = (Array.isArray(data) ? data : [data]) as { DeviceID?: string; VolumeName?: string | null; ProviderName?: string | null; DriveType?: number }[];
  const out: Place[] = [];
  for (const d of list) {
    if (!d?.DeviceID || !/^[A-Za-z]:$/.test(d.DeviceID)) continue;
    const network = d.DriveType === 4 || !!d.ProviderName;
    // A network drive is known by the share it points at; other drives by the name they were given.
    const label = (network ? d.ProviderName || d.VolumeName : d.VolumeName) || DRIVE_KIND[d.DriveType ?? 0] || '';
    out.push({ name: d.DeviceID.toUpperCase(), path: `${d.DeviceID.toUpperCase()}\\`, kind: 'drive', label, network });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

let driveCache: { at: number; list: Place[] } | null = null;

/** Drive letters with their names. Asking Windows takes a moment, so the answer is kept for a few seconds. */
async function windowsDrives(): Promise<Place[]> {
  if (driveCache && Date.now() - driveCache.at < 5000) return driveCache.list;
  let list: Place[] = [];
  try {
    const script = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,VolumeName,ProviderName,DriveType | ConvertTo-Json -Compress';
    const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true, timeout: 15000, maxBuffer: 1 << 22 });
    list = parseWindowsDrives(stdout.trim());
  } catch {
    // Fall through to the plain list of letters.
  }
  if (!list.length) {
    for (let c = 65; c <= 90; c++) {
      const root = `${String.fromCharCode(c)}:\\`;
      if (existsSync(root)) list.push({ name: root.slice(0, 2), path: root, kind: 'drive' });
    }
  }
  driveCache = { at: Date.now(), list };
  return list;
}

const NETWORK_FS = new Set(['smbfs', 'nfs', 'afpfs', 'webdav', 'cifs', 'nfs4', 'ftp', 'fuse.sshfs', 'macfuse', 'osxfuse']);
const SKIP_FS = new Set(['devfs', 'autofs', 'proc', 'sysfs', 'tmpfs', 'devtmpfs', 'devpts', 'cgroup', 'cgroup2', 'overlay', 'squashfs', 'nullfs', 'lifs', 'securityfs', 'debugfs', 'tracefs', 'configfs', 'fusectl', 'mqueue', 'hugetlbfs', 'pstore', 'bpf', 'binfmt_misc', 'efivarfs', 'ramfs', 'fuse.portal', 'fuse.gvfsd-fuse', 'nsfs']);

/**
 * Turns what the "mount" command prints into the disks and shares worth listing: external and network
 * volumes wherever they are mounted, without the system's own internal ones.
 * macOS: "//me@nas/photos on /Volumes/photos (smbfs, nodev, nosuid, mounted by me)"
 * Linux: "//nas/photos on /mnt/photos type cifs (rw,relatime)"
 */
export function parseMounts(text: string, mac: boolean): Place[] {
  const out: Place[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = mac ? /^(.+?) on (\/.*?) \(([^,)]+)/.exec(line) : /^(.+?) on (\/.*?) type (\S+) \(/.exec(line);
    if (!m) continue;
    const [, source, path, type] = m as unknown as [string, string, string, string];
    if (path === '/' || SKIP_FS.has(type)) continue;
    if (/^\/(System|private|dev|proc|sys|run|boot|snap|var|etc|usr|tmp)(\/|$)/.test(path) || /^\/Library\/Developer\//.test(path) || path.includes('/.timemachine/')) continue;
    const network = NETWORK_FS.has(type) || source.startsWith('//') || /^[^/\s]+:\//.test(source);
    // A share is known by where it comes from, without the sign-in name: //nas/photos
    const label = network ? source.replace(/^\/\/[^@/]*@/, '//').replace(/%20/g, ' ') : '';
    out.push({ name: basename(path) || path, path, kind: 'drive', label, network });
  }
  return out;
}

/** Folders that sync with a cloud service (OneDrive, Dropbox, Google Drive, iCloud Drive) on a Mac. */
async function cloudFolders(home: string): Promise<Place[]> {
  const out: Place[] = [];
  const base = join(home, 'Library', 'CloudStorage');
  for (const n of await readdir(base).catch(() => [] as string[])) if (!n.startsWith('.')) out.push({ name: n.replace(/^(OneDrive|GoogleDrive|Dropbox|Box)-/, '$1 '), path: join(base, n), kind: 'folder', label: 'Cloud' });
  const icloud = join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
  if (existsSync(icloud)) out.push({ name: 'iCloud Drive', path: icloud, kind: 'folder', label: 'Cloud' });
  return out;
}

async function unixDrives(home: string): Promise<Place[]> {
  const mac = process.platform === 'darwin';
  const out: Place[] = [];
  const seen = new Set<string>(['/']);
  const add = (p: Place): void => {
    if (!seen.has(p.path)) out.push(p);
    seen.add(p.path);
  };
  // What is mounted right now, wherever it is mounted.
  const mounted = await exec(mac ? '/sbin/mount' : 'mount', [], { timeout: 5000, maxBuffer: 1 << 22 }).then((r) => parseMounts(r.stdout, mac), () => [] as Place[]);
  mounted.forEach(add);
  // Anything else in the usual folders. The startup disk also appears there as a link back to "/": it is
  // the "/" entry already, so it is left out.
  let bootName = '';
  for (const base of mac ? ['/Volumes'] : ['/media', '/mnt', `/media/${basename(home)}`, `/run/media/${basename(home)}`]) {
    for (const n of await readdir(base).catch(() => [] as string[])) {
      if (n.startsWith('.')) continue;
      const path = join(base, n);
      const real = await realpath(path).catch(() => path);
      if (real === '/') bootName = n;
      else if ((await stat(path).then((s) => s.isDirectory(), () => false)) && !mounted.some((m) => m.path.startsWith(`${path}/`))) add({ name: n, path, kind: 'drive' });
    }
  }
  const all: Place[] = [{ name: '/', path: '/', kind: 'drive', label: bootName || (mac ? 'Startup disk' : '') }, ...out.sort((a, b) => a.name.localeCompare(b.name))];
  return mac ? [...all, ...(await cloudFolders(home))] : all;
}

export async function places(): Promise<Place[]> {
  const home = homedir();
  const out: Place[] = [{ name: 'Home', path: home, kind: 'home' }];
  for (const n of ['Desktop', 'Documents', 'Downloads', 'Pictures']) if (existsSync(join(home, n))) out.push({ name: n, path: join(home, n), kind: 'folder' });
  if (WIN) {
    out.push(...(await windowsDrives()));
  } else {
    out.push(...(await unixDrives(home)));
  }
  return out;
}

export async function dirSize(path: string, signal?: AbortSignal): Promise<{ files: number; bytes: number }> {
  let files = 0;
  let bytes = 0;
  const walk = async (p: string): Promise<void> => {
    signal?.throwIfAborted();
    const s = await lstat(p).catch(() => null);
    if (!s) return;
    if (s.isDirectory()) {
      const names = await readdir(p).catch(() => [] as string[]);
      for (const n of names) await walk(join(p, n));
    } else {
      files++;
      bytes += s.size;
    }
  };
  await walk(path);
  return { files, bytes };
}

/** A free name beside `path`: "a.txt" becomes "a (2).txt". */
export function freeName(path: string): string {
  const ext = extname(path);
  const stem = path.slice(0, path.length - ext.length);
  for (let i = 2; ; i++) {
    const p = `${stem} (${i})${ext}`;
    if (!existsSync(p)) return p;
  }
}

const samePath = (a: string, b: string): boolean => (WIN || process.platform === 'darwin' ? a.toLowerCase() === b.toLowerCase() : a === b);
const isInside = (child: string, dir: string): boolean => {
  const c = WIN ? child.toLowerCase() : child;
  const d = WIN ? dir.toLowerCase() : dir;
  return c === d || c.startsWith(d.endsWith(sep) ? d : d + sep);
};

async function copyOneFile(src: string, dest: string, onBytes: (n: number) => void, signal: AbortSignal): Promise<void> {
  const s = await stat(src);
  if (s.size < 4 * 1024 * 1024) {
    await copyFile(src, dest);
    onBytes(s.size);
  } else {
    const input = createReadStream(src, { highWaterMark: 1 << 20 });
    input.on('data', (c) => onBytes(c.length));
    try {
      await pipeline(input, createWriteStream(dest), { signal });
    } catch (err) {
      await rm(dest, { force: true }).catch(() => {});
      throw err;
    }
  }
  await utimes(dest, s.atime, s.mtime).catch(() => {});
}

export interface JobHost {
  emit(state: JobState): void;
  trash(path: string): Promise<void>;
}

export class Job {
  readonly state: JobState;
  private controller = new AbortController();
  private policy: 'overwrite' | 'skip' | null = null;
  private waiting: ((a: ConflictAnswer) => void) | null = null;
  private lastEmit = 0;

  constructor(id: number, title: string, private ops: Op[], private host: JobHost, overwrite = false) {
    if (overwrite) this.policy = 'overwrite';
    this.state = { id, title, status: 'counting', current: '', doneBytes: 0, totalBytes: 0, doneFiles: 0, totalFiles: 0, fileBytes: 0, fileSize: 0, errors: [] };
  }

  cancel(): void {
    this.controller.abort();
    this.waiting?.('cancel');
  }

  answer(a: ConflictAnswer): void {
    this.waiting?.(a);
  }

  private emit(force = false): void {
    const now = Date.now();
    if (!force && now - this.lastEmit < 80) return;
    this.lastEmit = now;
    this.host.emit({ ...this.state, errors: [...this.state.errors] });
  }

  private get signal(): AbortSignal {
    return this.controller.signal;
  }

  private bytes = (n: number, name?: string): void => {
    this.state.doneBytes += n;
    this.state.fileBytes += n;
    if (name) this.state.current = name;
    this.emit();
  };

  /** Marks the start of one file, for the bar that shows the current file. */
  private startFile(size: number): void {
    this.state.fileBytes = 0;
    this.state.fileSize = size;
  }

  private fail(path: string, err: unknown): void {
    if (this.signal.aborted) return;
    if (this.state.errors.length < 200) this.state.errors.push(`${basename(path)}: ${explain(err)}`);
  }

  async run(): Promise<JobState> {
    this.emit(true);
    try {
      for (const op of this.ops) {
        if (op.type === 'pack') {
          for (const s of op.sources) await this.count(s);
        } else if (op.type === 'copy' || op.type === 'move') await this.count(op.src);
        else this.state.totalFiles++;
      }
      this.state.status = 'running';
      this.emit(true);
      for (const op of this.ops) {
        this.signal.throwIfAborted();
        try {
          if ((op.type === 'copy' || op.type === 'move') && (isRemotePath(op.src) || isRemotePath(op.dest))) await this.transferRemote(op.src, op.dest, op.type === 'move');
          else if (op.type === 'copy' || op.type === 'move') await this.transfer(op.src, op.dest, op.type === 'move');
          else if (op.type === 'pack') {
            this.state.current = basename(op.dest);
            try {
              await packZip(op.sources, op.dest, (n, name) => (this.state.doneFiles++, this.bytes(n, name)), this.signal);
            } catch (err) {
              await rm(op.dest, { force: true }).catch(() => {});
              throw err;
            }
          } else {
            this.state.current = basename(op.src);
            this.emit();
            if (isRemotePath(op.src)) await remoteRemove(op.src, this.signal);
            else if (op.type === 'trash') await this.host.trash(op.src);
            else await rm(op.src, { recursive: true, force: true, maxRetries: 2 });
            this.state.doneFiles++;
          }
        } catch (err) {
          if (this.signal.aborted) throw err;
          this.fail('src' in op ? op.src : op.dest, err);
        }
      }
      this.state.status = 'done';
    } catch (err) {
      this.state.status = this.signal.aborted ? 'cancelled' : 'done';
      if (!this.signal.aborted) this.state.errors.push(explain(err));
    }
    this.state.conflict = undefined;
    this.emit(true);
    return this.state;
  }

  private async count(src: string): Promise<void> {
    const a = splitArchive(src);
    if (isRemotePath(src)) {
      const r = await remoteMeasure(src, this.signal).catch(() => ({ files: 0, bytes: 0 }));
      this.state.totalFiles += r.files;
      this.state.totalBytes += r.bytes;
      return this.emit();
    }
    const n = a ? await measureZip(a.zip, a.inner).catch(() => ({ files: 0, bytes: 0 })) : await dirSize(src, this.signal);
    this.state.totalFiles += n.files;
    this.state.totalBytes += n.bytes;
    this.emit();
  }

  /** Decides where a file that would land on `dest` goes: `dest`, a new name beside it, or null to skip it. */
  private async place(src: FileInfo, dest: string): Promise<string | null> {
    const remote = isRemotePath(dest);
    const there = remote ? await remoteStat(dest) : await stat(dest).then((s) => ({ isDir: s.isDirectory(), size: s.size, mtime: s.mtimeMs }), () => null);
    if (!there) return dest;
    if (there.isDir) throw new Error(`A folder named "${nameOf(dest)}" is in the way.`);
    let answer: ConflictAnswer | null = this.policy;
    if (!answer) {
      this.state.status = 'conflict';
      this.state.conflict = { src, dest: { path: dest, size: there.size, mtime: there.mtime } };
      this.emit(true);
      answer = await new Promise<ConflictAnswer>((ok) => (this.waiting = ok));
      this.waiting = null;
      this.state.status = 'running';
      this.state.conflict = undefined;
      this.emit(true);
    }
    if (answer === 'cancel') {
      this.controller.abort();
      this.signal.throwIfAborted();
    }
    if (answer === 'overwriteAll') this.policy = answer = 'overwrite';
    if (answer === 'skipAll') this.policy = answer = 'skip';
    if (answer === 'keepBoth' && remote) {
      const dot = nameOf(dest).lastIndexOf('.');
      const cut = dot > 0 ? dest.length - (nameOf(dest).length - dot) : dest.length;
      for (let i = 2; ; i++) {
        const p = `${dest.slice(0, cut)} (${i})${dest.slice(cut)}`;
        if (!(await remoteStat(p))) return p;
      }
    }
    if (answer === 'keepBoth') return freeName(dest);
    return answer === 'overwrite' ? dest : null;
  }

  private async transfer(src: string, dest: string, move: boolean): Promise<void> {
    this.signal.throwIfAborted();
    const a = splitArchive(src);
    if (a) {
      await extractZip(
        a.zip,
        a.inner,
        dest,
        (target, item) => this.place({ path: `${a.zip}${ARCHIVE_MARK}${a.inner}`, size: item.size, mtime: item.mtime }, target).then((p) => (this.state.doneFiles++, p)),
        this.bytes,
        this.signal,
      );
      return;
    }
    const s = await lstat(src);
    this.state.current = basename(src);
    this.emit();
    if (s.isDirectory()) {
      if (isInside(resolve(dest), resolve(src))) throw new Error("A folder can't be copied or moved into itself.");
      const there = await stat(dest).catch(() => null);
      if (there && !there.isDirectory()) throw new Error(`A file named "${basename(dest)}" is in the way.`);
      if (move && !there && (await this.tryRename(src, dest))) {
        const n = await dirSize(dest).catch(() => ({ files: 0, bytes: 0 }));
        this.state.doneFiles += n.files;
        this.bytes(n.bytes);
        return;
      }
      await mkdir(dest, { recursive: true });
      for (const name of await readdir(src)) {
        try {
          await this.transfer(join(src, name), join(dest, name), move);
        } catch (err) {
          if (this.signal.aborted) throw err;
          this.fail(join(src, name), err);
        }
      }
      if (move) await rmdir(src).catch(() => {}); // stays when something in it was skipped
      else await utimes(dest, s.atime, s.mtime).catch(() => {});
      return;
    }
    if (samePath(resolve(src), resolve(dest))) {
      if (move) return;
      dest = freeName(dest); // copying a file onto itself makes a copy beside it
    }
    const target = await this.place({ path: src, size: s.size, mtime: s.mtimeMs }, dest);
    this.state.doneFiles++;
    if (!target) {
      this.bytes(s.size);
      return;
    }
    if (s.isSymbolicLink()) {
      await rm(target, { force: true });
      await symlink(await readlink(src), target);
      if (move) await unlink(src);
      return;
    }
    if (move) {
      if (target === dest && existsSync(target)) await rm(target, { force: true });
      if (await this.tryRename(src, target)) {
        this.bytes(s.size);
        return;
      }
    }
    this.startFile(s.size);
    await copyOneFile(src, target, this.bytes, this.signal);
    if (move) await unlink(src);
  }

  /** Copies or moves between this computer and a server, in either direction. */
  private async transferRemote(src: string, dest: string, move: boolean): Promise<void> {
    this.signal.throwIfAborted();
    const fromServer = isRemotePath(src);
    const toServer = isRemotePath(dest);
    if (splitArchive(src)) throw new Error('Copy the files out of the zip to this computer first, then to the server.');
    if (fromServer && toServer) {
      if (!move || splitRemote(src)?.root !== splitRemote(dest)?.root) throw new Error("Files can't go straight from one server folder to another. Copy them to this computer first.");
      await remoteRename(src, dest);
      this.state.doneFiles++;
      return this.emit();
    }
    const info = fromServer ? await remoteStat(src) : await lstat(src).then((s) => ({ isDir: s.isDirectory(), size: s.size, mtime: s.mtimeMs }));
    if (!info) throw new Error('That file or folder is not on the server.');
    this.state.current = nameOf(src);
    this.emit();
    if (info.isDir) {
      if (toServer) await remoteMkdir(dest, true);
      else await mkdir(dest, { recursive: true });
      for (const name of fromServer ? await remoteChildren(src) : await readdir(src)) {
        const from = fromServer ? joinAny(src, name) : join(src, name);
        try {
          await this.transferRemote(from, toServer ? joinAny(dest, name) : join(dest, name), move);
        } catch (err) {
          if (this.signal.aborted) throw err;
          this.fail(from, err);
        }
      }
      // The emptied folder goes too; it stays when something in it was skipped.
      if (move) await (fromServer ? remoteRmdir(src) : rmdir(src)).catch(() => {});
      return;
    }
    const target = await this.place({ path: src, size: info.size, mtime: info.mtime }, dest);
    this.state.doneFiles++;
    if (!target) return this.bytes(info.size);
    this.startFile(info.size);
    if (fromServer) await remoteDownload(src, target, this.bytes, this.signal);
    else await remoteUpload(src, target, this.bytes, this.signal);
    if (move) await (fromServer ? remoteDelete(src) : unlink(src));
  }

  /** A rename is instant, but only works within one drive. */
  private async tryRename(src: string, dest: string): Promise<boolean> {
    try {
      await rename(src, dest);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EXDEV') return false;
      throw err;
    }
  }
}

export async function makeDir(path: string): Promise<void> {
  if (isRemotePath(path)) return remoteMkdir(path);
  if (existsSync(path)) throw Object.assign(new Error(), { code: 'EEXIST', path });
  await mkdir(path, { recursive: true });
}

export async function renamePath(from: string, to: string): Promise<void> {
  if (isRemotePath(from)) return remoteRename(from, to);
  if (!samePath(from, to) && existsSync(to)) throw Object.assign(new Error(), { code: 'EEXIST', path: to });
  await mkdir(dirname(to), { recursive: true });
  await rename(from, to);
}

export const rootOf = (p: string): string => parse(p).root;
export { isZipName };
