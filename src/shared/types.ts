import type { UpdateAction, UpdateState } from './updates';

export interface Entry {
  name: string;
  path: string;
  isDir: boolean;
  isLink: boolean;
  size: number;
  mtime: number;
  hidden: boolean;
}

export interface Listing {
  path: string;
  parent: string | null;
  entries: Entry[];
  /** Inside a zip file: read-only. */
  archive: boolean;
  free?: number;
  error?: string;
}

export interface Place {
  name: string;
  path: string;
  kind: 'home' | 'folder' | 'drive';
  /** A drive's volume name, or the share a network drive points at, such as \\server\share. */
  label?: string;
  network?: boolean;
}

export interface TableSheet {
  name: string;
  rows: string[][];
}

export interface TableFile {
  sheets: TableSheet[];
  /** Set when the file isn't a table this app can read. */
  error?: 'binary' | 'unreadable';
  excel: boolean;
}

export type Theme = 'system' | 'nexa' | 'midnight' | 'emerald' | 'nord' | 'solarized' | 'amber' | 'classic' | 'contrast' | 'light' | 'paper';
export type CompareMode = 'quick' | 'size' | 'binary';

export interface Settings {
  theme: Theme;
  fontSize: number;
  showHidden: boolean;
  confirmDelete: boolean;
  useTrash: boolean;
  foldersFirst: boolean;
  wordWrap: boolean;
  compareMode: CompareMode;
  /** Seconds two file times may differ and still count as the same. */
  timeTolerance: number;
  excludes: string;
  bookmarks: string[];
  leftPath: string;
  rightPath: string;
  recent: RecentSession[];
  servers: SavedServer[];
  /** The key each SFTP server showed the first time, to notice if it ever changes. */
  knownHosts: Record<string, string>;
}

export interface SavedServer {
  name: string;
  /** Where it opens, such as "sftp://me@example.com/home/me". Never holds a password. */
  url: string;
}

export interface ConnectRequest {
  scheme: 'sftp' | 'ftp' | 'ftps';
  host: string;
  port: number;
  user: string;
  password: string;
  /** The server key the person has agreed to trust, as shown to them. */
  trust?: string;
  /** Set when the person chose to accept a key that differs from the one remembered. */
  replaceKey?: boolean;
}

export type ConnectResult = { ok: true; root: string; home: string } | { ok: false; error: string } | { ok: false; hostKey: { fingerprint: string; changed: boolean } };

export interface RecentSession {
  kind: SessionKind;
  left: string;
  right: string;
  base?: string;
}

export type SessionKind = 'folder' | 'text' | 'merge' | 'table' | 'hex' | 'picture';

// ---- File operations ----
export type Op =
  | { type: 'copy' | 'move'; src: string; dest: string }
  | { type: 'delete' | 'trash'; src: string }
  | { type: 'pack'; sources: string[]; dest: string };

export type ConflictAnswer = 'overwrite' | 'overwriteAll' | 'skip' | 'skipAll' | 'keepBoth' | 'cancel';

export interface FileInfo {
  path: string;
  size: number;
  mtime: number;
}

export interface JobState {
  id: number;
  title: string;
  status: 'counting' | 'running' | 'conflict' | 'done' | 'cancelled';
  current: string;
  doneBytes: number;
  totalBytes: number;
  doneFiles: number;
  totalFiles: number;
  /** The file being copied now: how much of it is done, and its size. Zero when that isn't known. */
  fileBytes: number;
  fileSize: number;
  conflict?: { src: FileInfo; dest: FileInfo };
  errors: string[];
}

// ---- Text files ----
export interface TextFile {
  path: string;
  text: string;
  encoding: 'utf8' | 'utf8bom' | 'utf16le' | 'utf16be' | 'latin1';
  eol: '\n' | '\r\n';
  binary: boolean;
  size: number;
  mtime: number;
  /** Set when the file was too big to open as text. */
  tooBig?: boolean;
  /** Set when the text was taken out of another kind of file, such as "Word document". Such a file can't be saved back. */
  converted?: string;
}

// ---- Folder compare ----
export type CmpStatus = 'same' | 'different' | 'leftNewer' | 'rightNewer' | 'leftOnly' | 'rightOnly';

export interface CmpSide {
  size: number;
  mtime: number;
}

export interface CmpNode {
  name: string;
  /** Path below the two base folders, with forward slashes. */
  rel: string;
  isDir: boolean;
  left?: CmpSide;
  right?: CmpSide;
  /** The name on the right when it differs only by letter case. */
  rightName?: string;
  status: CmpStatus;
  children?: CmpNode[];
}

export interface CmpOptions {
  mode: CompareMode;
  timeTolerance: number;
  includes: string;
  excludes: string;
  hidden: boolean;
}

export interface CmpResult {
  root: CmpNode[];
  files: number;
  folders: number;
  error?: string;
}

export interface SearchOptions {
  dir: string;
  mask: string;
  text: string;
  caseSensitive: boolean;
  hidden: boolean;
}

export interface SearchEvent {
  id: number;
  found: Entry[];
  scanned: number;
  done: boolean;
}

export interface AboutInfo {
  name: string;
  version: string;
  electron: string;
  chrome: string;
  node: string;
  os: string;
  arch: string;
}

export interface RunResult {
  output: string;
  code: number | null;
}

export interface Api {
  platform: string;
  sep: string;
  // files
  list(path: string, hidden: boolean): Promise<Listing>;
  places(): Promise<Place[]>;
  home(): Promise<string>;
  watch(panel: string, path: string): void;
  onChanged(cb: (panel: string) => void): () => void;
  mkdir(path: string): Promise<string>;
  newFile(path: string): Promise<string>;
  rename(from: string, to: string): Promise<string>;
  dirSize(path: string): Promise<number>;
  stat(path: string): Promise<(FileInfo & { isDir: boolean }) | null>;
  openPath(path: string): Promise<string>;
  reveal(path: string): void;
  openTerminal(dir: string): void;
  run(command: string, cwd: string): Promise<RunResult>;
  pick(kind: 'file' | 'folder', start?: string): Promise<string | null>;
  pickSave(start: string): Promise<string | null>;
  // jobs
  /** `overwrite` replaces existing files without asking, as a sync does. */
  startJob(title: string, ops: Op[], overwrite?: boolean): Promise<number>;
  answerConflict(id: number, answer: ConflictAnswer): void;
  cancelJob(id: number): void;
  onJob(cb: (job: JobState) => void): () => void;
  // file contents
  readText(path: string): Promise<TextFile>;
  writeText(file: Pick<TextFile, 'path' | 'text' | 'encoding' | 'eol'>): Promise<string>;
  readBytes(path: string, offset: number, length: number): Promise<Uint8Array>;
  readFile(path: string): Promise<Uint8Array>;
  readTable(path: string): Promise<TableFile>;
  nextDiff(a: string, b: string, from: number, back: boolean): Promise<number>;
  // servers
  connect(req: ConnectRequest): Promise<ConnectResult>;
  disconnect(root: string): void;
  connected(): Promise<string[]>;
  /** Brings a file from a server to a temporary folder here, for viewing; gives the local path. */
  fetchRemote(url: string): Promise<string>;
  /** Asks where to save the report; gives the path it was saved to, or null when cancelled. */
  saveReport(name: string, html: string): Promise<string | null>;
  /** Opens the print window for the report; gives a reason when it wasn't printed. */
  printReport(html: string): Promise<string>;
  // compare
  compareFolders(id: number, left: string, right: string, options: CmpOptions): Promise<CmpResult>;
  cancelCompare(id: number): void;
  onCompareProgress(cb: (id: number, scanned: number, current: string) => void): () => void;
  search(id: number, options: SearchOptions): void;
  cancelSearch(id: number): void;
  onSearch(cb: (e: SearchEvent) => void): () => void;
  // app
  settings(): Promise<Settings>;
  saveSettings(patch: Partial<Settings>): Promise<Settings>;
  aboutInfo(): Promise<AboutInfo>;
  openExternal(url: string): void;
  copyText(text: string): void;
  quit(): void;
  setDirty(dirty: boolean): void;
  onMenu(cb: (command: string) => void): () => void;
  /** Files or folders sent from File Explorer's or Finder's right-click menu. */
  onShellCompare(cb: (paths: string[]) => void): () => void;
  shellReady(): void;
  /** macOS: whether the Finder right-click entry is installed. Null where it doesn't apply. */
  quickActionState(): Promise<boolean | null>;
  setQuickAction(on: boolean): Promise<string>;
  updateState(): Promise<UpdateState>;
  updateAct(action: UpdateAction): void;
  onUpdateState(cb: (s: UpdateState) => void): () => void;
}
