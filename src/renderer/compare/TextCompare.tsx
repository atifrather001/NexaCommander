import { type Chunk, getChunks, goToNextChunk, goToPreviousChunk, MergeView } from '@codemirror/merge';
import type { EditorView } from '@codemirror/view';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowLeftRight, ArrowUp, RotateCw, Save } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { baseName } from '@shared/paths';
import type { TextFile } from '@shared/types';
import { type Editor, editor, looseDiff } from '../lib/cm';
import { themeIsDark } from '../themes';
import { openTab, type Tab, toast, updateTab, useStore } from '../store';
import { textReport } from '@shared/report';
import { Empty, SessionBar, Tool, ReportTool } from './SessionBar';

type Side = 'left' | 'right';
const ENC: Record<TextFile['encoding'], string> = { utf8: 'UTF-8', utf8bom: 'UTF-8 with BOM', utf16le: 'UTF-16 LE', utf16be: 'UTF-16 BE', latin1: 'Windows-1252' };

export function TextCompare({ tab, visible }: { tab: Tab; visible: boolean }): JSX.Element {
  const theme = useStore((s) => s.settings.theme);
  const defaultWrap = useStore((s) => s.settings.wordWrap);
  const [files, setFiles] = useState<Record<Side, TextFile> | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [opt, setOpt] = useState({ ignoreCase: false, ignoreSpace: false, collapse: false, wrap: defaultWrap });
  const [count, setCount] = useState(0);
  const [dirty, setDirty] = useState({ left: false, right: false });
  const optRef = useRef(opt);
  optRef.current = opt;
  const host = useRef<HTMLDivElement>(null);
  const mv = useRef<MergeView | null>(null);
  const eds = useRef<Record<Side, Editor> | null>(null);
  const focused = useRef<Side>('left');
  const keep = useRef<{ key: string; left: string; right: string; top: number } | null>(null);

  useEffect(() => {
    setFiles(null);
    setError('');
    keep.current = null;
    setDirty({ left: false, right: false });
    if (!tab.left || !tab.right) return;
    let live = true;
    Promise.all([window.api.readText(tab.left), window.api.readText(tab.right)]).then(
      ([left, right]) => live && setFiles({ left, right }),
      (e: Error) => live && setError(`The files couldn't be opened. ${e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`),
    );
    return () => {
      live = false;
    };
  }, [tab.left, tab.right, reload]);

  useEffect(() => updateTab(tab.id, { dirty: dirty.left || dirty.right }), [dirty, tab.id]);

  const binary = files && (files.left.binary || files.right.binary);

  // Build the two editors. Rebuilt when an option that changes the comparison itself is switched.
  useEffect(() => {
    if (!files || binary || !host.current) return;
    const key = `${files.left.path}\n${files.right.path}\n${reload}`;
    const docs = keep.current?.key === key ? keep.current : { left: files.left.text, right: files.right.text };
    const make = (side: Side): Editor => editor({ dark: themeIsDark(theme), wrap: opt.wrap, editable: !files[side].converted, onChange: () => setDirty((d) => (d[side] ? d : { ...d, [side]: true })) });
    const e = { left: make('left'), right: make('right') };
    const view = new MergeView({
      a: { doc: docs.left, extensions: e.left.extensions },
      b: { doc: docs.right, extensions: e.right.extensions },
      parent: host.current,
      highlightChanges: true,
      gutter: true,
      collapseUnchanged: optRef.current.collapse ? { margin: 3, minSize: 6 } : undefined,
      diffConfig: { scanLimit: 5000, timeout: 3000, override: looseDiff(opt.ignoreCase, opt.ignoreSpace) },
    });
    e.left.setLanguage(view.a, baseName(files.left.path));
    e.right.setLanguage(view.b, baseName(files.right.path));
    view.a.contentDOM.addEventListener('focus', () => (focused.current = 'left'));
    view.b.contentDOM.addEventListener('focus', () => (focused.current = 'right'));
    mv.current = view;
    eds.current = e;
    const tick = setInterval(() => setCount(view.chunks.length), 400);
    setCount(view.chunks.length);
    // Rebuilding (for an "ignore" option) keeps the place you were reading.
    const scroller = view.dom;
    if (keep.current?.key === key) requestAnimationFrame(() => (scroller.scrollTop = keep.current?.top ?? 0));
    return () => {
      clearInterval(tick);
      keep.current = { key, left: view.a.state.doc.toString(), right: view.b.state.doc.toString(), top: scroller.scrollTop };
      view.destroy();
      mv.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, binary, theme, opt.ignoreCase, opt.ignoreSpace]);

  // Showing or hiding the matching parts doesn't need the editors rebuilt.
  useEffect(() => {
    mv.current?.reconfigure({ collapseUnchanged: opt.collapse ? { margin: 3, minSize: 6 } : undefined });
  }, [opt.collapse]);

  useEffect(() => {
    const v = mv.current;
    if (v && eds.current) {
      eds.current.left.setWrap(v.a, opt.wrap);
      eds.current.right.setWrap(v.b, opt.wrap);
    }
  }, [opt.wrap]);
  useEffect(() => {
    if (visible) {
      mv.current?.a.requestMeasure();
      mv.current?.b.requestMeasure();
    }
  }, [visible]);

  const view = (side: Side): EditorView | undefined => (side === 'left' ? mv.current?.a : mv.current?.b);
  const step = (next: boolean): void => {
    const v = view(focused.current);
    if (!v) return;
    v.focus();
    (next ? goToNextChunk : goToPreviousChunk)(v);
  };

  /** Copies one difference across, like the arrows between the panes in other compare tools. */
  const copyChunk = (c: Chunk, toRight: boolean): void => {
    const m = mv.current!;
    const [src, dst] = toRight ? [m.a, m.b] : [m.b, m.a];
    const [fs, ts, fd, td] = toRight ? [c.fromA, c.toA, c.fromB, c.toB] : [c.fromB, c.toB, c.fromA, c.toA];
    let insert = src.state.sliceDoc(fs, Math.max(fs, ts - 1));
    if (fs !== ts && td <= dst.state.doc.length) insert += src.state.lineBreak;
    dst.dispatch({ changes: { from: fd, to: Math.min(dst.state.doc.length, td), insert }, userEvent: 'input.copy' });
  };
  const copy = (toRight: boolean, all = false): void => {
    const m = mv.current;
    if (!m || !files) return;
    const target = toRight ? files.right : files.left;
    if (target.converted) return toast(`The ${toRight ? 'right' : 'left'} side is a ${target.converted}, shown as text only, so it can't be changed here.`);
    const chunks = getChunks(m.a.state)?.chunks ?? m.chunks;
    if (all) {
      // Whole document in one step, so one undo brings it back.
      const [src, dst] = toRight ? [m.a, m.b] : [m.b, m.a];
      dst.dispatch({ changes: { from: 0, to: dst.state.doc.length, insert: src.state.doc.toString() } });
      return;
    }
    const side = focused.current;
    const pos = view(side)!.state.selection.main.head;
    const hit = chunks.find((c) => (side === 'left' ? pos >= c.fromA && pos <= Math.max(c.fromA, c.toA) : pos >= c.fromB && pos <= Math.max(c.fromB, c.toB)));
    if (!hit) return toast('Put the cursor on a difference first (F8 goes to the next one).');
    copyChunk(hit, toRight);
  };

  const save = useCallback(
    async (side: Side): Promise<void> => {
      const v = view(side);
      if (!v || !files) return;
      const f = files[side];
      if (f.converted) return;
      const err = await window.api.writeText({ path: f.path, text: v.state.doc.toString(), encoding: f.encoding, eol: f.eol });
      if (err) return toast(`It couldn't be saved. ${err}`);
      setDirty((d) => ({ ...d, [side]: false }));
      toast(`Saved ${baseName(f.path)}.`);
    },
    [files],
  );

  const toggle = (k: keyof typeof opt) => () => setOpt((o) => ({ ...o, [k]: !o[k] }));
  const doReload = (): void => {
    if ((dirty.left || dirty.right) && !window.confirm('Reload both files and lose your changes?')) return;
    setReload((n) => n + 1);
  };

  return (
    <div
      className="session"
      style={{ display: visible ? undefined : 'none' }}
      onKeyDown={(e) => {
        if (e.key === 'F8') step(true);
        else if (e.key === 'F7') step(false);
        else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          // Save whatever was edited, on either side.
          if (dirty.left) void save('left');
          if (dirty.right) void save('right');
        }
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <SessionBar tab={tab} kind="file" slots={[['left', 'Left'], ['right', 'Right']]}>
        <Tool onClick={() => step(false)} title="Previous difference (F7)">
          <ArrowUp size={14} /> Previous
        </Tool>
        <Tool onClick={() => step(true)} title="Next difference (F8)">
          <ArrowDown size={14} /> Next
        </Tool>
        <span className="sep" />
        <Tool onClick={() => copy(true)} title="Copy the difference under the cursor to the right">
          Copy <ArrowRight size={14} />
        </Tool>
        <Tool onClick={() => copy(false)} title="Copy the difference under the cursor to the left">
          <ArrowLeft size={14} /> Copy
        </Tool>
        <Tool onClick={() => copy(true, true)} title="Make the right side the same as the left">
          All <ArrowRight size={14} />
        </Tool>
        <Tool onClick={() => copy(false, true)} title="Make the left side the same as the right">
          <ArrowLeft size={14} /> All
        </Tool>
        <span className="sep" />
        <Tool onClick={() => void save('left')} disabled={!dirty.left} title="Save the left file">
          <Save size={14} /> Left
        </Tool>
        <Tool onClick={() => void save('right')} disabled={!dirty.right} title="Save the right file">
          <Save size={14} /> Right
        </Tool>
        <Tool onClick={doReload} title="Read both files again">
          <RotateCw size={14} />
        </Tool>
        <Tool onClick={() => !tab.dirty && updateTab(tab.id, { left: tab.right, right: tab.left })} title="Swap sides" disabled={tab.dirty}>
          <ArrowLeftRight size={14} />
        </Tool>
        <span className="sep" />
        <Tool onClick={toggle('ignoreCase')} on={opt.ignoreCase} title="Treat upper and lower case as the same">
          Ignore case
        </Tool>
        <Tool onClick={toggle('ignoreSpace')} on={opt.ignoreSpace} title="Ignore spaces and tabs">
          Ignore spaces
        </Tool>
        <Tool onClick={toggle('collapse')} on={opt.collapse} title="Hide the parts that are the same">
          Differences only
        </Tool>
        <Tool onClick={toggle('wrap')} on={opt.wrap} title="Wrap long lines">
          Wrap
        </Tool>
        <ReportTool
          disabled={!files || !!binary}
          make={() =>
            mv.current ? { name: `Text comparison ${baseName(tab.left)} and ${baseName(tab.right)}.html`, html: textReport(tab.left, tab.right, mv.current.a.state.doc.toString(), mv.current.b.state.doc.toString(), { ignoreCase: opt.ignoreCase, ignoreSpace: opt.ignoreSpace, context: opt.collapse ? 3 : -1 }) } : null
          }
        />
      </SessionBar>
      {error ? (
        <Empty>{error}</Empty>
      ) : !tab.left || !tab.right ? (
        <Empty>Choose two text files above to compare them.</Empty>
      ) : !files ? (
        <Empty>Opening…</Empty>
      ) : binary ? (
        <Empty>
          <p>{files.left.tooBig || files.right.tooBig ? 'These files are too big to compare as text.' : "These don't look like text files."}</p>
          <button className="primary" onClick={() => openTab('hex', tab.left, tab.right)}>
            Compare byte by byte instead
          </button>
        </Empty>
      ) : (
        <div className="merge-host" ref={host} />
      )}
      <footer className="status">
        {files && !binary && (
          <>
            <span className={count ? 'diff' : 'same'}>{count ? `${count} difference${count === 1 ? '' : 's'}` : 'The files are the same' + (opt.ignoreCase || opt.ignoreSpace ? ' (with what you chose to ignore)' : '')}</span>
            <span className="grow" />
            {(['left', 'right'] as const).map((s) => (
              <span key={s}>
                {s === 'left' ? 'Left' : 'Right'}: {files[s].converted ? `${files[s].converted}, text only` : `${ENC[files[s].encoding]}, ${files[s].eol === '\n' ? 'LF' : 'CRLF'}`}
                {dirty[s] ? ', edited' : ''}
              </span>
            ))}
          </>
        )}
      </footer>
    </div>
  );
}
