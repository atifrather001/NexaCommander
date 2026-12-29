import { ArrowLeft, ArrowRight, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, File, Folder, PanelsLeftRight, RefreshCw, RefreshCcwDot, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { baseName, formatDate, formatSize, joinRel } from '@shared/paths';
import { countStatuses, planSync, SYNC_MODES, type SyncMode } from '@shared/sync';
import type { CmpNode, CmpResult, CmpStatus, CompareMode, Op } from '@shared/types';
import { compareFiles, runJob } from '../commands';
import { VList, type VListHandle } from '../lib/VList';
import { get, navigate, openTab, type Tab, toast, useStore } from '../store';
import { Modal } from '../views/Dialogs';
import { folderReport } from '@shared/report';
import { Empty, ReportTool, SessionBar, Tool } from './SessionBar';

type Filter = 'all' | 'diff' | 'same' | 'left' | 'right';
type Side = 'left' | 'right';
interface Row {
  node: CmpNode;
  depth: number;
  rightRel: string;
}

const GLYPH: Record<CmpStatus, [string, string]> = {
  same: ['=', 'Same on both sides'],
  different: ['≠', 'Different'],
  leftNewer: ['▶', 'The left one is newer'],
  rightNewer: ['◀', 'The right one is newer'],
  leftOnly: ['«', 'Only on the left'],
  rightOnly: ['»', 'Only on the right'],
};
const PASS: Record<Filter, (s: CmpStatus) => boolean> = {
  all: () => true,
  diff: (s) => s !== 'same',
  same: (s) => s === 'same',
  left: (s) => s === 'leftOnly' || s === 'leftNewer',
  right: (s) => s === 'rightOnly' || s === 'rightNewer',
};

/** The rows on screen: filtered, and only inside folders that are open. */
function flatten(nodes: CmpNode[], open: Set<string>, filter: Filter, depth = 0, rightBase = '', out: Row[] = []): Row[] {
  const shown = (n: CmpNode): boolean => (n.isDir ? (n.children?.length ? n.children.some(shown) : PASS[filter](n.status) && filter !== 'same') || (filter === 'all') : PASS[filter](n.status));
  for (const node of nodes) {
    if (!shown(node)) continue;
    const rightRel = rightBase + (node.rightName ?? node.name);
    out.push({ node, depth, rightRel });
    if (node.isDir && open.has(node.rel)) flatten(node.children ?? [], open, filter, depth + 1, `${rightRel}/`, out);
  }
  return out;
}

function allFolders(nodes: CmpNode[], into = new Set<string>(), onlyDifferent = false): Set<string> {
  for (const n of nodes) {
    if (!n.isDir || (onlyDifferent && n.status === 'same')) continue;
    into.add(n.rel);
    allFolders(n.children ?? [], into, onlyDifferent);
  }
  return into;
}

function SyncDialog({ result, left, right, onClose, onDone }: { result: CmpResult; left: string; right: string; onClose: () => void; onDone: () => void }): JSX.Element {
  const [mode, setMode] = useState<SyncMode>('updateRight');
  const useTrash = useStore((s) => s.settings.useTrash);
  const plan = useMemo(() => planSync(result.root, mode), [result, mode]);
  const copies = plan.filter((a) => a.op.startsWith('copy'));
  const deletes = plan.filter((a) => a.op.startsWith('delete'));
  const bytes = copies.reduce((n, a) => n + a.size, 0);
  const bin = window.api.platform === 'win32' ? 'Recycle Bin' : 'Trash';
  const go = (): void => {
    const ops: Op[] = [
      ...deletes.map((a): Op => ({ type: useTrash ? 'trash' : 'delete', src: a.op === 'deleteRight' ? joinRel(right, a.rightRel) : joinRel(left, a.rel) })),
      ...copies.map((a): Op => (a.op === 'copyRight' ? { type: 'copy', src: joinRel(left, a.rel), dest: joinRel(right, a.rightRel) } : { type: 'copy', src: joinRel(right, a.rightRel), dest: joinRel(left, a.rel) })),
    ];
    onClose();
    void runJob('Syncing folders', ops, true).then(onDone);
  };
  return (
    <Modal title="Sync folders" onClose={onClose} wide>
      <div className="sync-modes" role="radiogroup" aria-label="How to sync">
        {SYNC_MODES.map((m) => (
          <label key={m.id} className={mode === m.id ? 'on' : ''}>
            <input type="radio" name="syncmode" checked={mode === m.id} onChange={() => setMode(m.id)} />
            <strong>{m.label}</strong>
            <span>{m.help}</span>
          </label>
        ))}
      </div>
      <h3>
        What will happen: {copies.length} to copy ({formatSize(bytes)}), {deletes.length} to delete
      </h3>
      <div className="results plan">
        {plan.slice(0, 1000).map((a) => (
          <div key={a.op + a.rel} className={a.op.startsWith('delete') ? 'del' : ''}>
            <span className="op">{a.op === 'copyRight' ? 'Copy →' : a.op === 'copyLeft' ? '← Copy' : a.op === 'deleteRight' ? 'Delete on right' : 'Delete on left'}</span>
            <span className="nm">
              {a.rel}
              {a.isDir ? '/' : ''}
            </span>
            <span className="sz">{formatSize(a.size)}</span>
          </div>
        ))}
        {plan.length > 1000 && <p className="empty">…and {plan.length - 1000} more</p>}
        {!plan.length && <p className="empty">Nothing to do. The folders already match for this kind of sync.</p>}
      </div>
      {deletes.length > 0 && <p className="note warn">{useTrash ? `Deleted files go to the ${bin}.` : "Deleted files are removed for good and can't be brought back."}</p>}
      <div className="buttons">
        <button onClick={onClose}>Cancel</button>
        <button className={deletes.length ? 'danger' : 'primary'} disabled={!plan.length} onClick={go}>
          Sync Now
        </button>
      </div>
    </Modal>
  );
}

export function FolderCompare({ tab, visible }: { tab: Tab; visible: boolean }): JSX.Element {
  const settings = useStore((s) => s.settings);
  const blocked = useStore((s) => !!s.dialog || !!s.overlay || s.jobs.length > 0);
  const [result, setResult] = useState<CmpResult | null>(null);
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<Filter>('all');
  const [mode, setMode] = useState<CompareMode>(settings.compareMode);
  const [includes, setIncludes] = useState('');
  const [cursor, setCursor] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [side, setSide] = useState<Side>('left');
  const [syncing, setSyncing] = useState(false);
  const list = useRef<VListHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  const rowH = settings.fontSize + 11;

  const compare = useCallback(async (): Promise<void> => {
    if (!tab.left || !tab.right) return setResult(null);
    setBusy('Comparing…');
    const r = await window.api.compareFolders(tab.id, tab.left, tab.right, { mode, timeTolerance: settings.timeTolerance, includes, excludes: settings.excludes, hidden: settings.showHidden });
    setBusy('');
    if (r.error === 'Cancelled.') return;
    setResult(r);
    setSelected(new Set());
    // The first time, open the folders that hold differences, so they are in view straight away.
    if (first.current) {
      first.current = false;
      const diff = allFolders(r.root, new Set(), true);
      if (diff.size <= 200) setOpen(diff);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, tab.left, tab.right, mode, includes, settings.timeTolerance, settings.excludes, settings.showHidden]);

  useEffect(() => {
    first.current = true;
  }, [tab.left, tab.right]);
  useEffect(() => void compare(), [compare]);
  useEffect(() => window.api.onCompareProgress((id, n, cur) => id === tab.id && setBusy(`Comparing… ${n.toLocaleString()} files (${cur})`)), [tab.id]);
  useEffect(() => () => window.api.cancelCompare(tab.id), [tab.id]);
  useEffect(() => {
    if (visible && !blocked && !syncing && document.activeElement?.tagName !== 'INPUT') root.current?.focus();
  }, [visible, blocked, syncing, result]);

  const rows = useMemo(() => (result ? flatten(result.root, open, filter) : []), [result, open, filter]);
  const counts = useMemo(() => (result ? countStatuses(result.root) : null), [result]);
  useEffect(() => list.current?.scrollTo(cursor), [cursor]);

  const picked = (): Row[] => {
    const sel = rows.filter((r) => selected.has(r.node.rel));
    const base = sel.length ? sel : rows[cursor] ? [rows[cursor]!] : [];
    // A folder already carries its files, so drop anything inside a picked folder.
    return base.filter((r) => !base.some((o) => o !== r && o.node.isDir && r.node.rel.startsWith(`${o.node.rel}/`)));
  };
  const toggle = (rel: string, to?: boolean): void =>
    setOpen((o) => {
      const n = new Set(o);
      (to ?? !n.has(rel)) ? n.add(rel) : n.delete(rel);
      return n;
    });
  const activate = (r: Row): void => {
    const { node } = r;
    if (node.isDir) return toggle(node.rel);
    const l = joinRel(tab.left, node.rel);
    const rt = joinRel(tab.right, r.rightRel);
    if (node.left && node.right) void compareFiles(l, rt);
    else openTab('view', node.left ? l : rt);
  };
  const copy = (): void => {
    const toRight = side === 'left';
    const items = picked().filter((r) => (toRight ? r.node.left : r.node.right));
    if (!items.length) return toast(`Nothing selected exists on the ${side} side.`);
    const ops: Op[] = items.map((r) => {
      const l = joinRel(tab.left, r.node.rel);
      const rt = joinRel(tab.right, r.rightRel);
      return { type: 'copy', src: toRight ? l : rt, dest: toRight ? rt : l };
    });
    const what = items.length === 1 ? `"${items[0]!.node.name}"` : `${items.length} items`;
    get().set({
      dialog: {
        type: 'confirm',
        title: `Copy ${what} to the ${toRight ? 'right' : 'left'}?`,
        message: `Files of the same name on the ${toRight ? 'right' : 'left'} side will be replaced.`,
        ok: 'Copy',
        onOk: () => void runJob(`Copying ${what}`, ops, true).then(compare),
      },
    });
  };
  const remove = (): void => {
    const items = picked().filter((r) => r.node[side]);
    if (!items.length) return toast(`Nothing selected exists on the ${side} side.`);
    const what = items.length === 1 ? `"${items[0]!.node.name}"` : `${items.length} items`;
    const bin = window.api.platform === 'win32' ? 'Recycle Bin' : 'Trash';
    get().set({
      dialog: {
        type: 'confirm',
        title: `Delete ${what} on the ${side} side?`,
        message: settings.useTrash ? `They will be moved to the ${bin}.` : "They will be deleted for good. This can't be undone.",
        ok: 'Delete',
        danger: true,
        onOk: () => void runJob(`Deleting ${what}`, items.map((r) => ({ type: settings.useTrash ? 'trash' : 'delete', src: side === 'left' ? joinRel(tab.left, r.node.rel) : joinRel(tab.right, r.rightRel) })), true).then(compare),
      },
    });
  };

  const onKey = (e: React.KeyboardEvent): void => {
    if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'SELECT') return;
    const r = rows[cursor];
    const go = (to: number): void => {
      const next = Math.max(0, Math.min(rows.length - 1, to));
      if (e.shiftKey) setSelected((s) => new Set([...s, ...rows.slice(Math.min(cursor, next), Math.max(cursor, next) + 1).map((x) => x.node.rel)]));
      else setSelected(new Set());
      setCursor(next);
    };
    const page = list.current?.pageSize() ?? 20;
    const nextDiff = (dir: 1 | -1): void => {
      for (let i = cursor + dir; i >= 0 && i < rows.length; i += dir) if (!rows[i]!.node.isDir && rows[i]!.node.status !== 'same') return (setSelected(new Set()), setCursor(i));
      toast(dir > 0 ? 'No more differences below (in the folders that are open).' : 'No more differences above.');
    };
    switch (e.key) {
      case 'ArrowDown':
        go(cursor + 1);
        break;
      case 'ArrowUp':
        go(cursor - 1);
        break;
      case 'PageDown':
        go(cursor + page);
        break;
      case 'PageUp':
        go(cursor - page);
        break;
      case 'Home':
        go(0);
        break;
      case 'End':
        go(rows.length - 1);
        break;
      case 'ArrowRight':
        if (r?.node.isDir) toggle(r.node.rel, true);
        break;
      case 'ArrowLeft':
        if (r?.node.isDir) toggle(r.node.rel, false);
        break;
      case 'Tab':
        setSide(side === 'left' ? 'right' : 'left');
        break;
      case 'Enter':
        if (r) activate(r);
        break;
      case 'F5':
        copy();
        break;
      case 'F7':
        nextDiff(-1);
        break;
      case 'F8':
        if (e.shiftKey) remove();
        else nextDiff(1);
        break;
      case 'Delete':
        remove();
        break;
      default:
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') setSelected(new Set(rows.map((x) => x.node.rel)));
        else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r') void compare();
        else return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const click = (i: number, s: Side, e: React.MouseEvent): void => {
    setSide(s);
    const rel = rows[i]!.node.rel;
    if (e.ctrlKey || e.metaKey) {
      setSelected((old) => {
        const n = new Set(old);
        n.has(rel) ? n.delete(rel) : n.add(rel);
        return n;
      });
    } else if (e.shiftKey) setSelected(new Set(rows.slice(Math.min(i, cursor), Math.max(i, cursor) + 1).map((x) => x.node.rel)));
    else setSelected(new Set());
    setCursor(i);
  };

  const half = (r: Row, i: number, s: Side): JSX.Element => {
    const info = r.node[s];
    const name = s === 'right' ? (r.node.rightName ?? r.node.name) : r.node.name;
    const cls = `half ${s}${i === cursor && side === s ? ' cursor' : ''}${(selected.has(r.node.rel) || i === cursor) && side === s ? ' selected' : ''}`;
    return (
      <div className={cls} onMouseDown={(e) => click(i, s, e)} onDoubleClick={() => activate(r)}>
        <span className="c-name" style={{ paddingLeft: 6 + r.depth * 16 }}>
          {r.node.isDir && info ? (
            <button
              className="twist"
              aria-label={open.has(r.node.rel) ? 'Close folder' : 'Open folder'}
              onMouseDown={(e) => {
                e.stopPropagation();
                toggle(r.node.rel);
              }}
            >
              {open.has(r.node.rel) ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
          ) : (
            <span className="twist" />
          )}
          {info && (r.node.isDir ? <Folder size={14} className="ic-dir" fill="currentColor" fillOpacity={0.25} /> : <File size={14} />)}
          <span className="nm">{info ? name : ''}</span>
        </span>
        <span className="c-size">{info && !r.node.isDir ? formatSize(info.size) : ''}</span>
        <span className="c-date">{info ? formatDate(info.mtime) : ''}</span>
      </div>
    );
  };

  return (
    <div className="session" ref={root} tabIndex={-1} style={{ display: visible ? undefined : 'none' }} onKeyDown={onKey}>
      <SessionBar tab={tab} kind="folder" slots={[['left', 'Left'], ['right', 'Right']]}>
        <Tool onClick={() => void compare()} title={`Compare again (${window.api.platform === 'darwin' ? '⌘' : 'Ctrl'}+R)`}>
          <RefreshCw size={14} /> Refresh
        </Tool>
        <Tool onClick={() => result && setOpen(allFolders(result.root))} title="Open all folders">
          <ChevronsUpDown size={14} />
        </Tool>
        <Tool onClick={() => setOpen(new Set())} title="Close all folders">
          <ChevronsDownUp size={14} />
        </Tool>
        <span className="sep" />
        <Tool onClick={copy} title="Copy what's selected to the other side (F5)" disabled={!result}>
          {side === 'left' ? (
            <>
              Copy to Right <ArrowRight size={14} />
            </>
          ) : (
            <>
              <ArrowLeft size={14} /> Copy to Left
            </>
          )}
        </Tool>
        <Tool onClick={remove} title="Delete what's selected on this side (Delete)" disabled={!result}>
          <Trash2 size={14} /> Delete
        </Tool>
        <Tool onClick={() => setSyncing(true)} title="Bring the two folders in line" disabled={!result || !!result.error}>
          <RefreshCcwDot size={14} /> Sync…
        </Tool>
        <ReportTool disabled={!result || !!result.error} make={() => (result ? { name: `Folder comparison ${baseName(tab.left)} and ${baseName(tab.right)}.html`, html: folderReport(result, tab.left, tab.right, filter !== 'all') } : null)} />
        <span className="sep" />
        <label className="tool-field">
          Show
          <select value={filter} onChange={(e) => (setFilter(e.target.value as Filter), setCursor(0))}>
            <option value="all">Everything</option>
            <option value="diff">Differences</option>
            <option value="same">Same</option>
            <option value="left">Newer or only on left</option>
            <option value="right">Newer or only on right</option>
          </select>
        </label>
        <label className="tool-field">
          Compare by
          <select value={mode} onChange={(e) => setMode(e.target.value as CompareMode)}>
            <option value="quick">Size and date</option>
            <option value="size">Size</option>
            <option value="binary">Contents</option>
          </select>
        </label>
        <label className="tool-field">
          Only files
          <input defaultValue="" placeholder="*.*" spellCheck={false} title="Such as *.js;*.ts. Press Enter to apply." onKeyDown={(e) => e.key === 'Enter' && setIncludes(e.currentTarget.value)} onBlur={(e) => setIncludes(e.currentTarget.value)} />
        </label>
        <span className="sep" />
        <Tool
          onClick={() => {
            void Promise.all([navigate('left', tab.left), navigate('right', tab.right)]);
            get().set({ active: get().tabs[0]!.id });
          }}
          title="Open these two folders in the file panels"
          disabled={!tab.left || !tab.right}
        >
          <PanelsLeftRight size={14} /> Open in Panels
        </Tool>
      </SessionBar>
      {!tab.left || !tab.right ? (
        <Empty>Choose two folders above to compare them.</Empty>
      ) : result?.error ? (
        <Empty>{result.error}</Empty>
      ) : !result ? (
        <Empty>{busy || 'Comparing…'}</Empty>
      ) : (
        <>
          <div className="cmp-head">
            <div className="half">
              <span className="c-name">Name</span>
              <span className="c-size">Size</span>
              <span className="c-date">Modified</span>
            </div>
            <div className="mid" />
            <div className="half">
              <span className="c-name">Name</span>
              <span className="c-size">Size</span>
              <span className="c-date">Modified</span>
            </div>
          </div>
          {rows.length ? (
            <VList
              ref={list}
              count={rows.length}
              rowHeight={rowH}
              className="cmp-list"
              row={(i) => {
                const r = rows[i]!;
                return (
                  <div key={r.node.rel} className={`cmp-row st-${r.node.status}${r.node.isDir ? ' dir' : ''}`} style={{ height: rowH }} data-rel={r.node.rel}>
                    {half(r, i, 'left')}
                    <div className="mid" title={GLYPH[r.node.status][1]}>
                      {GLYPH[r.node.status][0]}
                    </div>
                    {half(r, i, 'right')}
                  </div>
                );
              }}
            />
          ) : (
            <Empty>{filter === 'all' ? 'Both folders are empty.' : filter === 'diff' ? 'No differences. The two folders match.' : 'Nothing to show for this filter.'}</Empty>
          )}
        </>
      )}
      <footer className="status" role="status">
        {busy ? (
          <span className="one-line">{busy}</span>
        ) : (
          counts && (
            <>
              <span className="same">= {counts.same} same</span>
              <span className="diff">≠ {counts.different} different</span>
              <span className="diff">▶ {counts.leftNewer} newer on left</span>
              <span className="diff">◀ {counts.rightNewer} newer on right</span>
              <span className="orphan">« {counts.leftOnly} only on left</span>
              <span className="orphan">» {counts.rightOnly} only on right</span>
              <span className="grow" />
              <span>Enter compares the two files. Tab switches side.</span>
            </>
          )
        )}
      </footer>
      {syncing && result && <SyncDialog result={result} left={tab.left} right={tab.right} onClose={() => setSyncing(false)} onDone={() => void compare()} />}
    </div>
  );
}
