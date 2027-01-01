// Path helpers that work the same in the main process and the window, for Windows and POSIX paths,
// and for paths inside a zip file, which look like "C:\a\b.zip::folder/file.txt".
export const ARCHIVE_MARK = '::';

export function splitArchive(p: string): { zip: string; inner: string } | null {
  const i = p.indexOf(ARCHIVE_MARK);
  return i < 0 ? null : { zip: p.slice(0, i), inner: p.slice(i + ARCHIVE_MARK.length) };
}

export const isArchivePath = (p: string): boolean => p.includes(ARCHIVE_MARK);
export const isExcelName = (name: string): boolean => /\.(xlsx|xlsm)$/i.test(name);
export const isWordName = (name: string): boolean => /\.docx$/i.test(name);
export const isPdfName = (name: string): boolean => /\.pdf$/i.test(name);
export const isZipName = (name: string): boolean => /\.(zip|jar|war|epub|vsix|nupkg)$/i.test(name);

// ---- Folders on a server: "sftp://user@host:2222/folder/file" ----
export type RemoteScheme = 'sftp' | 'ftp' | 'ftps';
export const REMOTE_PORT: Record<RemoteScheme, number> = { sftp: 22, ftp: 21, ftps: 21 };
export const isRemotePath = (p: string): boolean => /^(sftp|ftps?):\/\//i.test(p);

export function remoteRoot(r: { scheme: RemoteScheme; user: string; host: string; port: number }): string {
  const host = r.host.includes(':') ? `[${r.host}]` : r.host;
  return `${r.scheme}://${r.user ? `${r.user}@` : ''}${host}${r.port && r.port !== REMOTE_PORT[r.scheme] ? `:${r.port}` : ''}`;
}

export function splitRemote(p: string): { scheme: RemoteScheme; user: string; host: string; port: number; root: string; path: string } | null {
  const m = /^(sftp|ftps?):\/\/(?:([^@/]*)@)?(\[[^\]]+\]|[^/:]+)(?::(\d+))?(\/.*)?$/i.exec(p);
  if (!m) return null;
  const scheme = m[1]!.toLowerCase() as RemoteScheme;
  const part = { scheme, user: m[2] ?? '', host: m[3]!.replace(/^\[|\]$/g, ''), port: m[4] ? Number(m[4]) : REMOTE_PORT[scheme] };
  return { ...part, root: remoteRoot(part), path: m[5] || '/' };
}

const isWin = (p: string): boolean => /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\');
const sepOf = (p: string): string => (isWin(p) ? '\\' : '/');

export function join(dir: string, name: string): string {
  const a = splitArchive(dir);
  if (a) return `${a.zip}${ARCHIVE_MARK}${a.inner ? `${a.inner}/` : ''}${name}`;
  const sep = sepOf(dir);
  return dir.endsWith(sep) || dir.endsWith('/') ? dir + name : dir + sep + name;
}

/** Joins a relative path written with forward slashes. */
export function joinRel(dir: string, rel: string): string {
  return rel.split('/').filter(Boolean).reduce(join, dir);
}

export function parent(p: string): string | null {
  const a = splitArchive(p);
  if (a) {
    if (!a.inner) return parent(a.zip);
    const i = a.inner.lastIndexOf('/');
    return `${a.zip}${ARCHIVE_MARK}${i < 0 ? '' : a.inner.slice(0, i)}`;
  }
  const r = splitRemote(p);
  if (r) {
    const inner = r.path.replace(/\/+$/, '');
    if (!inner) return null; // the top folder of the server
    return `${r.root}${inner.slice(0, inner.lastIndexOf('/')) || '/'}`;
  }
  const t = p.replace(/[\\/]+$/, '');
  const i = Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\'));
  if (i < 0) return null; // "C:" or ""
  if (t === '' || /^\\\\[^\\]+\\[^\\]+$/.test(t)) return null; // "/" or a share root
  const up = t.slice(0, i);
  if (up === '') return '/';
  return /^[a-zA-Z]:$/.test(up) ? `${up}\\` : up;
}

export function baseName(p: string): string {
  const r = splitRemote(p);
  if (r && !r.path.replace(/\/+$/, '')) return r.host;
  const a = splitArchive(p);
  const t = (a ? a.inner || a.zip : p).replace(/[\\/]+$/, '');
  return t.slice(Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\')) + 1) || t;
}

export function extName(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

// ---- File masks: "*.txt;*.md" or "*.txt, read?e.*" ----
function maskToRegExp(mask: string): RegExp {
  const body = mask.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${body}$`, 'i');
}

/** Returns a test for a list of masks. An empty list matches when `empty` is true. */
export function maskMatcher(masks: string, empty: boolean): (name: string) => boolean {
  const list = masks.split(/[;,]/).map((m) => m.trim()).filter(Boolean).map(maskToRegExp);
  if (!list.length) return () => empty;
  return (name) => list.some((r) => r.test(name));
}

/** "about 3 minutes", for how long a copy still has to go. */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds < 5) return 'a few seconds';
  if (seconds < 55) return `${Math.round(seconds / 5) * 5} seconds`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const h = Math.floor(minutes / 60);
  const m = Math.round((minutes % 60) / 5) * 5;
  return `${h} hour${h === 1 ? '' : 's'}${m ? ` ${m} minutes` : ''}`;
}

export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[u]}`;
}

export function formatDate(ms: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const TEXT = 'txt md markdown log ini cfg conf json jsonc yaml yml xml html htm css scss less js jsx mjs cjs ts tsx py rb php java kt c h cpp hpp cc cs go rs swift sh bash zsh ps1 psm1 bat cmd sql toml gradle properties env gitignore dockerfile tf tfvars vue svelte lua pl r m mm tex srt vtt svg plist reg patch diff docx pdf';
const IMAGE = 'png jpg jpeg gif bmp webp ico avif';
const TABLE = 'csv tsv tab xlsx xlsm';
const set = (s: string): Set<string> => new Set(s.split(' '));
const sets = { text: set(TEXT), image: set(IMAGE), table: set(TABLE) };

/** The best way to show or compare a file, going by its name. "unknown" files are sniffed when opened. */
export function fileKind(name: string): 'text' | 'image' | 'table' | 'unknown' {
  const ext = extName(name);
  if (sets.image.has(ext)) return 'image';
  if (sets.table.has(ext)) return 'table';
  if (sets.text.has(ext) || !ext) return ext ? 'text' : 'unknown';
  return 'unknown';
}
