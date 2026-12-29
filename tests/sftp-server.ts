// A small SFTP server over a folder on disk, for the tests only.
import { closeSync, fstatSync, type Stats, lstatSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmdirSync, statSync, unlinkSync, utimesSync, writeSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import ssh2 from 'ssh2';

const { Server, utils } = ssh2;
const { STATUS_CODE, flagsToString } = utils.sftp;

export interface TestServer {
  port: number;
  close(): Promise<void>;
}

export function startSftp(root: string, user: string, password: string): Promise<TestServer> {
  const key = utils.generateKeyPairSync('ed25519');
  const server = new Server({ hostKeys: [key.private] }, (client) => {
    client.on('authentication', (ctx) => (ctx.method === 'password' && ctx.username === user && ctx.password === password ? ctx.accept() : ctx.reject(['password'])));
    client.on('error', () => {});
    client.on('ready', () => {
      client.on('session', (accept) => {
        accept().on('sftp', (acceptSftp) => {
          const sftp = acceptSftp();
          const handles = new Map<number, { fd?: number; dir?: string; sent?: boolean }>();
          let next = 1;
          const real = (p: string): string => join(root, p);
          const handle = (h: Buffer): { fd?: number; dir?: string; sent?: boolean } | undefined => handles.get(h.readUInt32BE(0));
          const give = (id: number, value: { fd?: number; dir?: string }): void => {
            const b = Buffer.alloc(4);
            b.writeUInt32BE(next, 0);
            handles.set(next++, value);
            sftp.handle(id, b);
          };
          const attrs = (s: Stats): ssh2.Attributes => ({ mode: s.mode, uid: s.uid, gid: s.gid, size: s.size, atime: Math.floor(s.atimeMs / 1000), mtime: Math.floor(s.mtimeMs / 1000) });
          const safe = (id: number, work: () => void): void => {
            try {
              work();
            } catch (e) {
              sftp.status(id, (e as NodeJS.ErrnoException).code === 'ENOENT' ? STATUS_CODE.NO_SUCH_FILE : STATUS_CODE.FAILURE);
            }
          };
          sftp.on('REALPATH', (id, p) => sftp.name(id, [{ filename: p === '.' ? '/' : p, longname: p, attrs: {} as ssh2.Attributes }]));
          sftp.on('STAT', (id, p) => safe(id, () => sftp.attrs(id, attrs(statSync(real(p))))));
          sftp.on('LSTAT', (id, p) => safe(id, () => sftp.attrs(id, attrs(lstatSync(real(p))))));
          sftp.on('FSTAT', (id, h) => safe(id, () => sftp.attrs(id, attrs(fstatSync(handle(h)!.fd!)))));
          sftp.on('OPENDIR', (id, p) => safe(id, () => (statSync(real(p)).isDirectory() ? give(id, { dir: p }) : sftp.status(id, STATUS_CODE.FAILURE))));
          sftp.on('READDIR', (id, h) =>
            safe(id, () => {
              const d = handle(h)!;
              if (d.sent) return sftp.status(id, STATUS_CODE.EOF);
              d.sent = true;
              sftp.name(id, readdirSync(real(d.dir!)).map((n) => ({ filename: n, longname: n, attrs: attrs(lstatSync(join(real(d.dir!), n))) })));
            }),
          );
          sftp.on('OPEN', (id, p, flags) => safe(id, () => give(id, { fd: openSync(real(p), flagsToString(flags) ?? 'r') })));
          sftp.on('READ', (id, h, offset, length) =>
            safe(id, () => {
              const buf = Buffer.alloc(length);
              const n = readSync(handle(h)!.fd!, buf, 0, length, offset);
              if (n) sftp.data(id, buf.subarray(0, n));
              else sftp.status(id, STATUS_CODE.EOF);
            }),
          );
          sftp.on('WRITE', (id, h, offset, data) => safe(id, () => (writeSync(handle(h)!.fd!, data, 0, data.length, offset), sftp.status(id, STATUS_CODE.OK))));
          sftp.on('CLOSE', (id, h) =>
            safe(id, () => {
              const x = handle(h);
              if (x?.fd !== undefined) closeSync(x.fd);
              handles.delete(h.readUInt32BE(0));
              sftp.status(id, STATUS_CODE.OK);
            }),
          );
          const done = (id: number, work: () => void): void => safe(id, () => (work(), sftp.status(id, STATUS_CODE.OK)));
          sftp.on('MKDIR', (id, p) => done(id, () => mkdirSync(real(p))));
          sftp.on('RMDIR', (id, p) => done(id, () => rmdirSync(real(p))));
          sftp.on('REMOVE', (id, p) => done(id, () => unlinkSync(real(p))));
          sftp.on('RENAME', (id, from, to) => done(id, () => renameSync(real(from), real(to))));
          sftp.on('SETSTAT', (id, p, a) => done(id, () => a.mtime !== undefined && utimesSync(real(p), a.atime ?? a.mtime, a.mtime)));
          sftp.on('FSETSTAT', (id) => sftp.status(id, STATUS_CODE.OK));
        });
      });
    });
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ port: (server.address() as AddressInfo).port, close: () => new Promise<void>((done) => server.close(() => done())) })));
}
