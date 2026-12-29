import { create } from 'zustand';
import { baseName, isArchivePath, parent as parentOf } from '@shared/paths';
import type { Entry, JobState, Place, RecentSession, SessionKind, Settings } from '@shared/types';

export type Side = 'left' | 'right';
export type SortKey = 'name' | 'ext' | 'size' | 'mtime';

export interface PanelState {
  path: string;
  /** Sorted, with ".." first when there is a folder above. */
  entries: Entry[];
  cursor: number;
  selected: Set<string>;
  sortKey: SortKey;
  sortDir: 1 | -1;
  history: string[];
  hist: number;
  archive: boolean;
  free?: number;
  sizes: Record<string, number>;
}

export interface Tab {
  id: number;
  kind: 'commander' | SessionKind | 'view' | 'edit';
  left: string;
  right: string;
  base?: string;
  dirty?: boolean;
  /** The tab this one was opened from; closing returns there. */
  opener?: number;
}

export type Dialog =
  | { type: 'prompt'; title: string; label: string; value: string; ok: string; note?: string; selectStem?: boolean; onOk: (value: string) => void | Promise<void> }
  | { type: 'confirm'; title: string; message: string; ok: string; danger?: boolean; onOk: () => void }
  | { type: 'message'; title: string; message: string; mono?: boolean }
  | { type: 'find'; dir: string }
  | { type: 'connect'; side: Side; url?: string }
  | { type: 'choose'; title: string; options: { label: string; onPick: () => void }[] }
  | { type: 'bulkRename'; side: Side; dir: string; names: string[]; others: string[] }
  | { type: 'launcher' };

export type Overlay = 'about' | 'settings' | 'help' | null;

interface State {
  settings: Settings;
  ready: boolean;
  tabs: Tab[];
  active: number;
  panels: Record<Side, PanelState>;
  side: Side;
  dialog: Dialog | null;
  overlay: Overlay;
  jobs: JobState[];
  toast: string;
  /** Drives and their names (Windows), for showing beside the drive letter. */
  drives: Place[];
  /** Quick preview: the other panel shows the file under the cursor. */
  quick: boolean;
  set: (patch: Partial<State>) => void;
  setPanel: (side: Side, patch: Partial<PanelState>) => void;
}

const emptyPanel = (): PanelState => ({ path: '', entries: [], cursor: 0, selected: new Set(), sortKey: 'name', sortDir: 1, history: [], hist: -1, archive: false, sizes: {} });

export const useStore = create<State>((set) => ({
  settings: null as unknown as Settings,
  ready: false,
  tabs: [{ id: 1, kind: 'commander', left: '', right: '' }],
  active: 1,
  panels: { left: emptyPanel(), right: emptyPanel() },
  side: 'left',
  dialog: null,
  overlay: null,
  jobs: [],
  toast: '',
  drives: [],
  quick: false,
  set: (patch) => set(patch),
  setPanel: (side, patch) => set((s) => ({ panels: { ...s.panels, [side]: { ...s.panels[side], ...patch } } })),
}));

export const get = useStore.getState;
export const other = (side: Side): Side => (side === 'left' ? 'right' : 'left');

let toastTimer: ReturnType<typeof setTimeout>;
export function toast(text: string): void {
  clearTimeout(toastTimer);
  get().set({ toast: text });
  toastTimer = setTimeout(() => get().set({ toast: '' }), 4500);
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  get().set({ settings: await window.api.saveSettings(patch) });
}

export async function loadDrives(): Promise<Place[]> {
  const all = await window.api.places();
  get().set({ drives: all.filter((p) => p.kind === 'drive') });
  return all;
}

/** "X: (\\\\server\\share)" for a path on a named drive, or null when there is no name to show. */
export function driveLabel(path: string, drives: Place[]): string | null {
  const letter = /^[a-zA-Z]:/.exec(path)?.[0].toUpperCase();
  const d = letter && drives.find((x) => x.name === letter);
  return d && d.label ? d.label : null;
}

// ---- Panels ----
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const ext = (e: Entry): string => (e.isDir ? '' : e.name.includes('.', 1) ? e.name.slice(e.name.lastIndexOf('.') + 1) : '');

export function sortEntries(entries: Entry[], key: SortKey, dir: 1 | -1, foldersFirst: boolean, sizes: Record<string, number> = {}): Entry[] {
  const size = (e: Entry): number => (e.isDir ? (sizes[e.name] ?? -1) : e.size);
  const by: Record<SortKey, (a: Entry, b: Entry) => number> = {
    name: (a, b) => collator.compare(a.name, b.name),
    ext: (a, b) => collator.compare(ext(a), ext(b)) || collator.compare(a.name, b.name),
    size: (a, b) => size(a) - size(b) || collator.compare(a.name, b.name),
    mtime: (a, b) => a.mtime - b.mtime || collator.compare(a.name, b.name),
  };
  return [...entries].sort((a, b) => (foldersFirst ? Number(b.isDir) - Number(a.isDir) : 0) || by[key](a, b) * dir);
}

const UP = '..';
export const isUp = (e: Entry | undefined): boolean => e?.name === UP;

/** Opens a folder (or zip) in a panel. `focus` is the name to put the cursor on. */
export async function navigate(side: Side, path: string, focus?: string, fromHistory = false): Promise<boolean> {
  const s = get();
  const old = s.panels[side];
  const listing = await window.api.list(path, s.settings.showHidden);
  if (listing.error) {
    toast(listing.error);
    // The folder a panel was showing can vanish; fall back to the nearest one that still exists.
    if (path === old.path || !old.path) {
      const up = parentOf(path);
      return up && up !== path ? navigate(side, up) : false;
    }
    return false;
  }
  const up = listing.parent;
  const sorted = sortEntries(listing.entries, old.sortKey, old.sortDir, s.settings.foldersFirst);
  const entries = up ? [{ name: UP, path: up, isDir: true, isLink: false, size: 0, mtime: 0, hidden: false }, ...sorted] : sorted;
  const same = listing.path === old.path;
  const want = focus ?? (same ? old.entries[old.cursor]?.name : undefined);
  let cursor = want ? entries.findIndex((e) => e.name === want) : 0;
  if (cursor < 0) cursor = same ? Math.min(old.cursor, entries.length - 1) : 0;
  let { history, hist } = old;
  if (!same && !fromHistory) {
    history = [...history.slice(0, hist + 1), listing.path].slice(-50);
    hist = history.length - 1;
  }
  const names = new Set(entries.map((e) => e.name));
  s.setPanel(side, {
    path: listing.path,
    entries,
    cursor: Math.max(0, cursor),
    selected: same ? new Set([...old.selected].filter((n) => names.has(n))) : new Set(),
    archive: listing.archive,
    free: listing.free,
    history,
    hist,
    sizes: same ? old.sizes : {},
  });
  if (!same) {
    window.api.watch(side, isArchivePath(listing.path) ? '' : listing.path);
    void saveSettings(side === 'left' ? { leftPath: listing.path } : { rightPath: listing.path });
  }
  return true;
}

export const refresh = (side: Side): Promise<boolean> => navigate(side, get().panels[side].path);
export const refreshBoth = (): Promise<boolean[]> => Promise.all([refresh('left'), refresh('right')]);

export function goUp(side: Side): void {
  const p = get().panels[side];
  const up = parentOf(p.path);
  if (up) void navigate(side, up, baseName(p.path));
}

export function goHistory(side: Side, step: number): void {
  const p = get().panels[side];
  const i = p.hist + step;
  if (i < 0 || i >= p.history.length) return;
  get().setPanel(side, { hist: i });
  void navigate(side, p.history[i]!, undefined, true);
}

export function resort(side: Side, key: SortKey): void {
  const s = get();
  const p = s.panels[side];
  const sortDir = p.sortKey === key ? (-p.sortDir as 1 | -1) : key === 'name' || key === 'ext' ? 1 : -1;
  const cur = p.entries[p.cursor]?.name;
  const hasUp = isUp(p.entries[0]);
  const sorted = sortEntries(hasUp ? p.entries.slice(1) : p.entries, key, sortDir, s.settings.foldersFirst, p.sizes);
  const entries = hasUp ? [p.entries[0]!, ...sorted] : sorted;
  s.setPanel(side, { sortKey: key, sortDir, entries, cursor: Math.max(0, entries.findIndex((e) => e.name === cur)) });
}

/** The entries a command acts on: the selected ones, or else the one under the cursor. */
export function targets(side: Side): Entry[] {
  const p = get().panels[side];
  if (p.selected.size) return p.entries.filter((e) => p.selected.has(e.name));
  const e = p.entries[p.cursor];
  return e && !isUp(e) ? [e] : [];
}

// ---- Tabs ----
let nextTab = 2;
export function openTab(kind: Tab['kind'], left = '', right = '', base?: string): void {
  const s = get();
  const id = nextTab++;
  s.set({ tabs: [...s.tabs, { id, kind, left, right, base, opener: s.active }], active: id, dialog: null });
  if (kind !== 'view' && kind !== 'edit' && kind !== 'commander' && left && right) remember({ kind, left, right, base });
}

export function remember(r: RecentSession): void {
  const key = (x: RecentSession): string => [x.kind, x.left, x.right, x.base ?? ''].join('\n');
  const recent = [r, ...get().settings.recent.filter((x) => key(x) !== key(r))].slice(0, 12);
  void saveSettings({ recent });
}

export function updateTab(id: number, patch: Partial<Tab>): void {
  const s = get();
  const tabs = s.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t));
  s.set({ tabs });
  window.api.setDirty(tabs.some((t) => t.dirty));
}

export function closeTab(id: number, force = false): void {
  const s = get();
  const tab = s.tabs.find((t) => t.id === id);
  if (!tab || tab.kind === 'commander') return;
  if (tab.dirty && !force) {
    s.set({ dialog: { type: 'confirm', title: 'Close without saving?', message: 'This tab has changes that have not been saved.', ok: 'Close Without Saving', danger: true, onOk: () => closeTab(id, true) } });
    return;
  }
  const i = s.tabs.indexOf(tab);
  const tabs = s.tabs.filter((t) => t.id !== id);
  const back = tabs.find((t) => t.id === tab.opener) ?? tabs[Math.max(0, i - 1)]!;
  s.set({ tabs, active: s.active === id ? back.id : s.active });
  window.api.setDirty(tabs.some((t) => t.dirty));
}

export const KIND_LABEL: Record<Tab['kind'], string> = {
  commander: 'Commander',
  folder: 'Folder Compare',
  text: 'Text Compare',
  merge: 'Three-Way Merge',
  table: 'Table Compare',
  hex: 'Hex Compare',
  picture: 'Picture Compare',
  view: 'View',
  edit: 'Edit',
};

export function tabTitle(t: Tab): string {
  if (t.kind === 'commander') return 'Commander';
  if (t.kind === 'view' || t.kind === 'edit') return baseName(t.left);
  if (!t.left && !t.right) return KIND_LABEL[t.kind];
  const a = baseName(t.left);
  const b = baseName(t.right);
  return a === b || !b ? a : !a ? b : `${a} ↔ ${b}`;
}
