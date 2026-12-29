// Folders on other computers, reached by SFTP (over SSH) or FTP. A path there looks like
// "sftp://user@host/folder/file.txt". Passwords are kept in memory only, never written to disk.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, readFileSync } from 'node:fs';
import { mkdir, rm, stat, utimes } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Client as FtpClient, type FileInfo as FtpInfo } from 'basic-ftp';
import { Client as SshClient, type SFTPWrapper } from 'ssh2';
import { parent as parentOf, remoteRoot, splitRemote } from '../shared/paths';
import type { ConnectRequest, ConnectResult, Entry, Listing } from '../shared/types';

export interface RemoteInfo {
  isDir: boolean;
  size: number;
  mtime: number;
}
type Item = RemoteInfo & { name: string; isLink: boolean };

interface Conn {
  home(): Promise<string>;
  list(path: string): Promise<Item[]>;
  stat(path: string): Promise<RemoteInfo | null>;
  mkdir(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
  rmdir(path: string): Promise<void>;
  download(path: string, local: string, onBytes: (n: number) => void, signal?: AbortSignal): Promise<void>;
  upload(local: string, path: string, onBytes: (n: number) => void, signal?: AbortSignal): Promise<void>;
  close(): void;
}

export interface HostStore {
  get(host: string): string | undefined;
  set(host: string, fingerprint: string): void;
}

class NeedsTrust extends Error {
  constructor(readonly fingerprint: string, readonly changed: boolean) {
    super('The server is not trusted yet.');
  }
}

// ---- SFTP ----
function sftpConnect(req: ConnectRequest, hosts: HostStore): Promise<Conn> {
  return new Promise((resolve, reject) => {
    const ssh = new SshClient();
    const hostId = `${req.host}:${req.port}`;
    let failed: Error | null = null;
    // An unlocked key in the usual place signs in without a password, as the ssh command does.
    let privateKey: Buffer | undefined;
    for (const name of ['id_ed25519', 'id_ecdsa', 'id_rsa']) {
      const file = join(homedir(), '.ssh', name);
      if (!privateKey && existsSync(file)) {
        try {
          privateKey = readFileSync(file);
        } catch {
          // An unreadable key is skipped.
        }
      }
    }
    const agent = process.env.SSH_AUTH_SOCK || (process.platform === 'win32' ? '\\\\.\\pipe\\openssh-ssh-agent' : undefined);
    const settle = (err: Error): void => {
      failed ??= err;
      ssh.end();
      reject(failed);
    };
    ssh.on('keyboard-interactive', (_n, _i, _l, prompts, finish) => finish(prompts.map(() => req.password)));
    ssh.on('error', (err) => settle(failed ?? new Error(friendly(err, req))));
    ssh.on('ready', () => {
      ssh.sftp((err, sftp) => (err ? settle(new Error("The server accepted the sign-in but doesn't offer file transfer (SFTP).")) : resolve(new SftpConn(ssh, sftp))));
    });
    const options = {
      host: req.host,
      port: req.port,
      username: req.user,
      password: req.password || undefined,
      tryKeyboard: !!req.password,
      readyTimeout: 20000,
      keepaliveInterval: 15000,
      // The server proves who it is with a key. A new key must be accepted by the person; a changed one is refused.
      hostVerifier: (key: Buffer) => {
        const fingerprint = `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;
        const known = hosts.get(hostId);
        if (known === fingerprint) return true;
        if (!known && req.trust === fingerprint) {
          hosts.set(hostId, fingerprint);
          return true;
        }
        if (known && req.trust === fingerprint && req.replaceKey) {
          hosts.set(hostId, fingerprint);
          return true;
        }
        failed = new NeedsTrust(fingerprint, !!known);
        return false;
      },
    };
    const start = (withKey: boolean): void => {
      try {
        ssh.connect({ ...options, agent: agent && (process.platform !== 'win32' || existsSync(agent)) ? agent : undefined, privateKey: withKey ? privateKey : undefined, passphrase: withKey && req.password ? req.password : undefined });
      } catch (err) {
        // A key that needs a passphrase we don't have: carry on without it.
        if (withKey) start(false);
        else settle(new Error(friendly(err as Error, req)));
      }
    };
    start(!!privateKey);
  });
}

function friendly(err: Error & { level?: string; code?: string }, req: ConnectRequest): string {
  if (err.level === 'client-authentication') return `The server didn't accept the sign-in for ${req.user}. Check the user name and password.`;
  if (err.code === 'ENOTFOUND' || err.code === 'EAI_AGAIN') return `No server named ${req.host} was found.`;
  if (err.code === 'ECONNREFUSED') return `${req.host} refused the connection on port ${req.port}.`;
  if (err.code === 'ETIMEDOUT' || /timed out/i.test(err.message)) return `${req.host} didn't answer in time.`;
  return err.message || 'The connection failed.';
}

class SftpConn implements Conn {
  constructor(private ssh: SshClient, private sftp: SFTPWrapper) {}
  private call<T>(run: (cb: (err: Error | null | undefined, value?: T) => void) => void): Promise<T> {
    return new Promise((ok, no) => run((err, value) => (err ? no(sftpError(err)) : ok(value as T))));
  }
  home(): Promise<string> {
    return this.call<string>((cb) => this.sftp.realpath('.', cb));
  }
  async list(path: string): Promise<Item[]> {
    const raw = await this.call<{ filename: string; attrs: import('ssh2').Stats }[]>((cb) => this.sftp.readdir(path, cb as never));
    const out: Item[] = [];
    for (const f of raw) {
      if (f.filename === '.' || f.filename === '..') continue;
      const isLink = f.attrs.isSymbolicLink();
      let attrs = f.attrs;
      // A link is listed as what it points at, so a link to a folder opens like a folder.
      if (isLink) attrs = await this.call<import('ssh2').Stats>((cb) => this.sftp.stat(`${path.replace(/\/$/, '')}/${f.filename}`, cb)).catch(() => f.attrs);
      out.push({ name: f.filename, isDir: attrs.isDirectory(), isLink, size: attrs.isDirectory() ? 0 : attrs.size, mtime: attrs.mtime * 1000 });
    }
    return out;
  }
  stat(path: string): Promise<RemoteInfo | null> {
    return this.call<import('ssh2').Stats>((cb) => this.sftp.stat(path, cb)).then((a) => ({ isDir: a.isDirectory(), size: a.size, mtime: a.mtime * 1000 }), () => null);
  }
  mkdir(path: string): Promise<void> {
    return this.call<void>((cb) => this.sftp.mkdir(path, cb));
  }
  rename(from: string, to: string): Promise<void> {
    return this.call<void>((cb) => this.sftp.rename(from, to, cb));
  }
  unlink(path: string): Promise<void> {
    return this.call<void>((cb) => this.sftp.unlink(path, cb));
  }
  rmdir(path: string): Promise<void> {
    return this.call<void>((cb) => this.sftp.rmdir(path, cb));
  }
  async download(path: string, local: string, onBytes: (n: number) => void, signal?: AbortSignal): Promise<void> {
    const input = this.sftp.createReadStream(path, { highWaterMark: 1 << 18 });
    input.on('data', (c: Buffer) => onBytes(c.length));
    await pipeline(input, createWriteStream(local), { signal }).catch((e) => Promise.reject(sftpError(e as Error)));
  }
  async upload(local: string, path: string, onBytes: (n: number) => void, signal?: AbortSignal): Promise<void> {
    const input = createReadStream(local, { highWaterMark: 1 << 18 });
    input.on('data', (c) => onBytes(c.length));
    await pipeline(input, this.sftp.createWriteStream(path), { signal }).catch((e) => Promise.reject(sftpError(e as Error)));
    const s = await stat(local);
    await this.call<void>((cb) => this.sftp.utimes(path, s.atime, s.mtime, cb)).catch(() => {});
  }
  close(): void {
    this.ssh.end();
  }
}

function sftpError(err: Error & { code?: number | string }): Error {
  if (err.code === 2) return new Error('That file or folder is not on the server.');
  if (err.code === 3) return new Error("The server doesn't allow that (permission denied).");
  if (err.code === 4 && /fail/i.test(err.message)) return new Error('The server refused. The name may be taken, or the folder may not be empty.');
  return err;
}

// ---- FTP ----
/** The date in an old-style FTP listing: "Dec 29 17:59" (this past year) or "Dec 29 2024". */
export function listDate(raw: string, now = new Date()): number {
  const m = /^([A-Za-z]{3})\s+(\d{1,2})\s+(?:(\d{1,2}):(\d{2})|(\d{4}))$/.exec(raw.trim());
  const month = m ? 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[1]!.toLowerCase()) / 3 : -1;
  if (!m || month < 0 || !Number.isInteger(month)) return Date.parse(raw) || 0;
  if (m[5]) return new Date(Number(m[5]), month, Number(m[2])).getTime();
  const d = new Date(now.getFullYear(), month, Number(m[2]), Number(m[3]), Number(m[4]));
  // With no year given, a date that would be in the future belongs to last year.
  if (d.getTime() > now.getTime() + 86_400_000) d.setFullYear(d.getFullYear() - 1);
  return d.getTime();
}

class FtpConn implements Conn {
  private client = new FtpClient(30000);
  /** FTP does one thing at a time, so requests wait their turn. */
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private req: ConnectRequest) {}
  async open(): Promise<void> {
    this.client = new FtpClient(30000);
    try {
      await this.client.access({ host: this.req.host, port: this.req.port, user: this.req.user || 'anonymous', password: this.req.password || 'guest', secure: this.req.scheme === 'ftps' });
    } catch (err) {
      this.client.close();
      const e = err as Error & { code?: number | string };
      throw new Error(e.code === 530 ? `The server didn't accept the sign-in for ${this.req.user || 'anonymous'}. Check the user name and password.` : friendly(e as never, this.req));
    }
  }
  private run<T>(work: (c: FtpClient) => Promise<T>): Promise<T> {
    const next = this.queue.then(async () => {
      if (this.client.closed) await this.open();
      return work(this.client);
    });
    this.queue = next.catch(() => {});
    return next;
  }
  home(): Promise<string> {
    return this.run((c) => c.pwd());
  }
  private item = (f: FtpInfo): Item => ({ name: f.name, isDir: f.isDirectory, isLink: f.isSymbolicLink, size: f.isDirectory ? 0 : f.size, mtime: f.modifiedAt?.getTime() ?? listDate(f.rawModifiedAt) });
  list(path: string): Promise<Item[]> {
    return this.run(async (c) => (await c.list(path)).filter((f) => f.name !== '.' && f.name !== '..').map(this.item));
  }
  async stat(path: string): Promise<RemoteInfo | null> {
    if (path === '/' || path === '') return { isDir: true, size: 0, mtime: 0 };
    const name = path.replace(/\/+$/, '').split('/').pop()!;
    const dir = path.replace(/\/+$/, '').slice(0, -name.length) || '/';
    const found = (await this.list(dir).catch(() => [])).find((f) => f.name === name);
    return found ?? null;
  }
  mkdir(path: string): Promise<void> {
    return this.run(async (c) => void (await c.send(`MKD ${path}`)));
  }
  rename(from: string, to: string): Promise<void> {
    return this.run(async (c) => void (await c.rename(from, to)));
  }
  unlink(path: string): Promise<void> {
    return this.run(async (c) => void (await c.remove(path)));
  }
  rmdir(path: string): Promise<void> {
    return this.run(async (c) => void (await c.send(`RMD ${path}`)));
  }
  private tracked<T>(c: FtpClient, onBytes: (n: number) => void, signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T> {
    let seen = 0;
    c.trackProgress((info) => {
      onBytes(info.bytes - seen);
      seen = info.bytes;
    });
    // FTP has no polite way to stop half way: closing the connection is how a transfer is cancelled.
    const stop = (): void => c.close();
    signal?.addEventListener('abort', stop);
    return work().finally(() => {
      c.trackProgress();
      signal?.removeEventListener('abort', stop);
    });
  }
  download(path: string, local: string, onBytes: (n: number) => void, signal?: AbortSignal): Promise<void> {
    return this.run((c) => this.tracked(c, onBytes, signal, async () => void (await c.downloadTo(local, path))));
  }
  upload(local: string, path: string, onBytes: (n: number) => void, signal?: AbortSignal): Promise<void> {
    return this.run((c) => this.tracked(c, onBytes, signal, async () => void (await c.uploadFrom(local, path))));
  }
  close(): void {
    this.client.close();
  }
}

// ---- Connections in use ----
const open = new Map<string, Conn>();

export async function connect(req: ConnectRequest, hosts: HostStore): Promise<ConnectResult> {
  const root = remoteRoot(req);
  try {
    let conn: Conn;
    if (req.scheme === 'sftp') conn = await sftpConnect(req, hosts);
    else {
      const ftp = new FtpConn(req);
      await ftp.open();
      conn = ftp;
    }
    open.get(root)?.close();
    open.set(root, conn);
    const home = await conn.home().catch(() => '/');
    return { ok: true, root, home: home.startsWith('/') ? home : `/${home}` };
  } catch (err) {
    if (err instanceof NeedsTrust) return { ok: false, hostKey: { fingerprint: err.fingerprint, changed: err.changed } };
    return { ok: false, error: (err as Error).message || 'The connection failed.' };
  }
}

export function disconnect(root: string): void {
  open.get(root)?.close();
  open.delete(root);
}

export const connected = (): string[] => [...open.keys()];

function at(url: string): { conn: Conn; path: string; root: string } {
  const r = splitRemote(url);
  const conn = r && open.get(r.root);
  if (!r || !conn) throw new Error(`Not connected to ${r?.host ?? 'the server'}. Choose Connect to Server from the drives list to sign in.`);
  return { conn, path: r.path, root: r.root };
}

export async function remoteList(url: string, showHidden: boolean): Promise<Listing> {
  const parent = parentOf(url);
  try {
    const { conn, path, root } = at(url);
    const base = `${root}${path === '/' ? '' : path.replace(/\/+$/, '')}`;
    const entries: Entry[] = (await conn.list(path)).map((f) => ({ name: f.name, path: `${base}/${f.name}`, isDir: f.isDir, isLink: f.isLink, size: f.size, mtime: f.mtime, hidden: f.name.startsWith('.') }));
    return { path: base === root ? `${root}/` : base, parent, entries: showHidden ? entries : entries.filter((e) => !e.hidden), archive: false };
  } catch (err) {
    return { path: url, parent, entries: [], archive: false, error: (err as Error).message };
  }
}

export const remoteStat = (url: string): Promise<RemoteInfo | null> => {
  const { conn, path } = at(url);
  return conn.stat(path);
};

export async function remoteMkdir(url: string, okIfThere = false): Promise<void> {
  const { conn, path } = at(url);
  const there = await conn.stat(path);
  if (there) {
    if (okIfThere && there.isDir) return;
    throw new Error('Something with that name is already on the server.');
  }
  await conn.mkdir(path);
}

export async function remoteRename(from: string, to: string): Promise<void> {
  const a = at(from);
  const b = at(to);
  if (a.root !== b.root) throw new Error("A file can't be renamed from one server to another.");
  if (await b.conn.stat(b.path)) throw new Error('Something with that name is already on the server.');
  await a.conn.rename(a.path, b.path);
}

export async function remoteRemove(url: string, signal?: AbortSignal): Promise<void> {
  const { conn, path } = at(url);
  const walk = async (p: string, isDir: boolean): Promise<void> => {
    signal?.throwIfAborted();
    if (!isDir) return conn.unlink(p);
    for (const f of await conn.list(p)) await walk(`${p.replace(/\/$/, '')}/${f.name}`, f.isDir && !f.isLink);
    await conn.rmdir(p);
  };
  const s = await conn.stat(path);
  if (s) await walk(path, s.isDir);
}

export async function remoteMeasure(url: string, signal?: AbortSignal): Promise<{ files: number; bytes: number }> {
  const { conn, path } = at(url);
  let files = 0;
  let bytes = 0;
  const walk = async (p: string, info: RemoteInfo): Promise<void> => {
    signal?.throwIfAborted();
    if (!info.isDir) {
      files++;
      bytes += info.size;
      return;
    }
    for (const f of await conn.list(p).catch(() => [])) await walk(`${p.replace(/\/$/, '')}/${f.name}`, f);
  };
  const s = await conn.stat(path);
  if (s) await walk(path, s);
  return { files, bytes };
}

export async function remoteChildren(url: string): Promise<string[]> {
  const { conn, path } = at(url);
  return (await conn.list(path)).map((f) => f.name);
}

export async function remoteDownload(url: string, local: string, onBytes: (n: number) => void, signal?: AbortSignal): Promise<void> {
  const { conn, path } = at(url);
  const info = await conn.stat(path);
  await mkdir(dirname(local), { recursive: true });
  try {
    await conn.download(path, local, onBytes, signal);
  } catch (err) {
    await rm(local, { force: true }).catch(() => {});
    throw err;
  }
  if (info?.mtime) await utimes(local, new Date(), new Date(info.mtime)).catch(() => {});
}

export async function remoteUpload(local: string, url: string, onBytes: (n: number) => void, signal?: AbortSignal): Promise<void> {
  const { conn, path } = at(url);
  try {
    await conn.upload(local, path, onBytes, signal);
  } catch (err) {
    if (signal?.aborted) await conn.unlink(path).catch(() => {});
    throw err;
  }
}

export async function remoteDelete(url: string): Promise<void> {
  const { conn, path } = at(url);
  await conn.unlink(path);
}

export async function remoteRmdir(url: string): Promise<void> {
  const { conn, path } = at(url);
  await conn.rmdir(path);
}

export function closeAll(): void {
  for (const c of open.values()) c.close();
  open.clear();
}
