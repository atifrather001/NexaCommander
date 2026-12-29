// SFTP and FTP against real servers started here, on this machine only.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import FtpSrv from 'ftp-srv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Job, list, makeDir, renamePath } from '../src/main/fsops';
import { closeAll, connect, connected, disconnect, listDate, remoteStat } from '../src/main/remote';
import { baseName, isRemotePath, join as joinPath, parent, splitRemote } from '../src/shared/paths';
import type { ConnectRequest, JobState, Op } from '../src/shared/types';
import { startSftp, type TestServer } from './sftp-server';

const dir = mkdtempSync(join(tmpdir(), 'nexacommander-remote-'));
const host = { emit: (_s: JobState) => {}, trash: async () => {} };
const run = (ops: Op[]): Promise<JobState> => new Job(1, 'test', ops, host, true).run();
const names = async (url: string): Promise<string[]> => (await list(url, true)).entries.map((e) => `${e.name}${e.isDir ? '/' : ''}`).sort();

describe('server paths', () => {
  it('are taken apart and put together', () => {
    expect(splitRemote('sftp://me@example.com:2222/home/me/a.txt')).toEqual({ scheme: 'sftp', user: 'me', host: 'example.com', port: 2222, root: 'sftp://me@example.com:2222', path: '/home/me/a.txt' });
    expect(splitRemote('ftp://example.com')).toMatchObject({ user: '', port: 21, root: 'ftp://example.com', path: '/' });
    expect(splitRemote('C:\\sftp')).toBeNull();
    expect([isRemotePath('FTPS://x/y'), isRemotePath('/sftp://x')]).toEqual([true, false]);
    expect(joinPath('sftp://me@h/a', 'b.txt')).toBe('sftp://me@h/a/b.txt');
    expect(joinPath('sftp://me@h/', 'a')).toBe('sftp://me@h/a');
    expect([parent('sftp://me@h/a/b'), parent('sftp://me@h/a'), parent('sftp://me@h/'), parent('sftp://me@h')]).toEqual(['sftp://me@h/a', 'sftp://me@h/', null, null]);
    expect([baseName('sftp://me@h/a/b.txt'), baseName('sftp://me@h/')]).toEqual(['b.txt', 'h']);
  });

  it('reads the dates of an old-style FTP listing', () => {
    const now = new Date(2026, 11, 29, 12, 0);
    expect(listDate('Dec 29 11:59', now)).toBe(new Date(2026, 11, 29, 11, 59).getTime());
    expect(listDate('Dec 31 08:00', now)).toBe(new Date(2025, 11, 31, 8, 0).getTime());
    expect(listDate('Mar  5  2019', now)).toBe(new Date(2019, 2, 5).getTime());
    expect(listDate('nonsense', now)).toBe(0);
  });
});

function suite(kind: 'sftp' | 'ftp', start: (root: string) => Promise<TestServer>): void {
  // The FTP server used for testing (ftp-srv) serves the wrong folder on Windows, so there the FTP checks are left
  // to the Mac and Linux runs. The app's own FTP code is the same on all three.
  describe.skipIf(kind === 'ftp' && process.platform === 'win32')(`${kind.toUpperCase()} folders`, () => {
    const served = join(dir, `${kind}-served`);
    const local = join(dir, `${kind}-local`);
    let server: TestServer;
    let root = '';
    const known: Record<string, string> = {};
    const hosts = { get: (h: string) => known[h], set: (h: string, f: string) => void (known[h] = f) };
    const req = (over: Partial<ConnectRequest> = {}): ConnectRequest => ({ scheme: kind, host: '127.0.0.1', port: server.port, user: 'tester', password: 'right', ...over });

    beforeAll(async () => {
      mkdirSync(join(served, 'docs/deep'), { recursive: true });
      mkdirSync(join(local, 'up/inner'), { recursive: true });
      writeFileSync(join(served, 'hello.txt'), 'hello from the server');
      writeFileSync(join(served, 'docs/a.txt'), 'a');
      writeFileSync(join(served, 'docs/deep/b.bin'), Buffer.alloc(300_000, 7));
      writeFileSync(join(served, '.hidden'), 'h');
      writeFileSync(join(local, 'up/one.txt'), 'one');
      writeFileSync(join(local, 'up/inner/two.txt'), 'two');
      server = await start(served);
    });
    afterAll(async () => {
      closeAll();
      await server.close();
    });

    it('signs in, and says plainly when it cannot', async () => {
      const bad = await connect(req({ password: 'wrong', trust: undefined }), hosts);
      if (kind === 'sftp') {
        // The server's key has to be accepted before anything else.
        expect(bad).toMatchObject({ ok: false, hostKey: { changed: false } });
        const fingerprint = (bad as { hostKey: { fingerprint: string } }).hostKey.fingerprint;
        expect(fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/);
        expect(await connect(req({ password: 'wrong', trust: fingerprint }), hosts)).toMatchObject({ ok: false, error: expect.stringMatching(/didn't accept the sign-in/) });
        expect(Object.values(known)).toEqual([fingerprint]);
        // A different key from the one remembered is refused until the person says so.
        known[`127.0.0.1:${server.port}`] = 'SHA256:somethingelse';
        expect(await connect(req(), hosts)).toMatchObject({ ok: false, hostKey: { changed: true, fingerprint } });
        expect(await connect(req({ trust: fingerprint }), hosts)).toMatchObject({ ok: false, hostKey: { changed: true } });
        expect(await connect(req({ trust: fingerprint, replaceKey: true }), hosts)).toMatchObject({ ok: true });
      } else expect(bad).toMatchObject({ ok: false, error: expect.stringMatching(/didn't accept the sign-in/) });
      const r = await connect(req(), hosts);
      expect(r).toMatchObject({ ok: true, home: '/' });
      root = (r as { root: string }).root;
      expect(root).toBe(`${kind}://tester@127.0.0.1:${server.port}`);
      expect(connected()).toEqual([root]);
      expect((await list('sftp://nobody@nowhere.invalid/', true)).error).toMatch(/Not connected/);
    });

    it('lists folders', async () => {
      expect(await names(`${root}/`)).toEqual(['.hidden', 'docs/', 'hello.txt']);
      expect((await list(`${root}/`, false)).entries.map((e) => e.name).sort()).toEqual(['docs', 'hello.txt']);
      const l = await list(`${root}/docs`, true);
      expect([l.path, l.parent, l.archive]).toEqual([`${root}/docs`, `${root}/`, false]);
      const a = l.entries.find((e) => e.name === 'a.txt')!;
      expect([a.path, a.size, a.isDir]).toEqual([`${root}/docs/a.txt`, 1, false]);
      expect(a.mtime).toBeGreaterThan(Date.now() - 86_400_000 * 2);
      expect((await list(`${root}/nope`, true)).error).toBeTruthy();
    });

    it('copies down to this computer, folders and all', async () => {
      const s = await run([{ type: 'copy', src: `${root}/docs`, dest: join(local, 'docs') }, { type: 'copy', src: `${root}/hello.txt`, dest: join(local, 'hello.txt') }]);
      expect(s.errors).toEqual([]);
      expect([s.doneFiles, s.totalFiles, s.doneBytes]).toEqual([3, 3, 300_001 + 21]);
      expect(readFileSync(join(local, 'hello.txt'), 'utf8')).toBe('hello from the server');
      expect(readFileSync(join(local, 'docs/deep/b.bin')).equals(Buffer.alloc(300_000, 7))).toBe(true);
    });

    it('copies up to the server, and moves', async () => {
      const s = await run([{ type: 'copy', src: join(local, 'up'), dest: `${root}/up` }]);
      expect(s.errors).toEqual([]);
      expect(readFileSync(join(served, 'up/inner/two.txt'), 'utf8')).toBe('two');
      expect(await names(`${root}/up`)).toEqual(['inner/', 'one.txt']);
      const m = await run([{ type: 'move', src: join(local, 'up'), dest: `${root}/moved` }]);
      expect(m.errors).toEqual([]);
      expect([existsSync(join(local, 'up')), readdirSync(join(served, 'moved')).sort()]).toEqual([false, ['inner', 'one.txt']]);
      const back = await run([{ type: 'move', src: `${root}/moved/one.txt`, dest: join(local, 'one-back.txt') }]);
      expect(back.errors).toEqual([]);
      expect([existsSync(join(served, 'moved/one.txt')), readFileSync(join(local, 'one-back.txt'), 'utf8')]).toEqual([false, 'one']);
    });

    it('makes folders, renames and deletes on the server', async () => {
      await makeDir(`${root}/fresh`);
      await expect(makeDir(`${root}/fresh`)).rejects.toThrow(/already on the server/);
      await renamePath(`${root}/fresh`, `${root}/renamed`);
      await expect(renamePath(`${root}/hello.txt`, `${root}/renamed`)).rejects.toThrow(/already on the server/);
      expect(await remoteStat(`${root}/renamed`)).toMatchObject({ isDir: true });
      expect(await remoteStat(`${root}/gone`)).toBeNull();
      const s = await run([{ type: 'delete', src: `${root}/up` }, { type: 'trash', src: `${root}/renamed` }]);
      expect(s.errors).toEqual([]);
      expect(readdirSync(served).sort()).toEqual(['.hidden', 'docs', 'hello.txt', 'moved']);
    });

    it('stops answering after disconnecting', async () => {
      disconnect(root);
      expect((await list(`${root}/`, true)).error).toMatch(/Not connected/);
    });
  });
}

suite('sftp', (root) => startSftp(root, 'tester', 'right'));
suite('ftp', async (root) => {
  const srv = new FtpSrv({ url: 'ftp://127.0.0.1:0', pasv_url: '127.0.0.1', anonymous: false, log: { info() {}, warn() {}, error() {}, debug() {}, trace() {}, fatal() {}, child() { return this; } } as never });
  srv.on('login', ({ username, password }, resolve, reject) => (username === 'tester' && password === 'right' ? resolve({ root }) : reject(new Error('no'))));
  await srv.listen();
  const port = (srv as unknown as { server: { address(): { port: number } } }).server.address().port;
  return { port, close: () => srv.close() as Promise<void> };
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));
