import { EditorState, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view';
import { Pencil, RotateCw, Save } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { baseName } from '@shared/paths';
import { type Choice, chosenLines, merge3, mergedText, openConflicts, type Region } from '@shared/merge3';
import type { TextFile } from '@shared/types';
import { type Editor, editor } from '../lib/cm';
import { themeIsDark } from '../themes';
import { get, type Tab, toast, updateTab, useStore } from '../store';
import { Empty, SessionBar, Tool } from './SessionBar';

// Colours the lines of each conflict in the result: red while open, green once settled.
const setMarks = StateEffect.define<DecorationSet>();
const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (value, tr) => {
    for (const e of tr.effects) if (e.is(setMarks)) return e.value;
    return value.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

function conflictLines(regions: Region[]): { from: number; count: number; open: boolean; index: number }[] {
  const out = [];
  let line = 1;
  let index = 0;
  for (const r of regions) {
    if (r.kind === 'ok') {
      line += r.lines.length;
      continue;
    }
    const lines = chosenLines(r);
    const count = lines ? lines.length : r.left.length + r.base.length + r.right.length + 4;
    out.push({ from: line, count, open: !lines, index: index++ });
    line += count;
  }
  return out;
}

const CHOICES: [Choice, string][] = [
  ['left', 'Take Left'],
  ['right', 'Take Right'],
  ['both', 'Take Both'],
  ['base', 'Keep Original'],
];

export function MergeView3({ tab, visible }: { tab: Tab; visible: boolean }): JSX.Element {
  const theme = useStore((s) => s.settings.theme);
  const wrap = useStore((s) => s.settings.wordWrap);
  const [files, setFiles] = useState<{ left: TextFile; base: TextFile; right: TextFile } | null>(null);
  const [regions, setRegions] = useState<Region[]>([]);
  const [error, setError] = useState('');
  const [manual, setManual] = useState(false);
  const [reload, setReload] = useState(0);
  const [current, setCurrent] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const ed = useRef<Editor | null>(null);
  const ready = tab.left && tab.right && tab.base;

  useEffect(() => {
    setFiles(null);
    setError('');
    setManual(false);
    updateTab(tab.id, { dirty: false });
    if (!ready) return;
    let live = true;
    Promise.all([window.api.readText(tab.left), window.api.readText(tab.base!), window.api.readText(tab.right)]).then(
      ([left, base, right]) => {
        if (!live) return;
        if (left.binary || base.binary || right.binary) return setError("Three-way merge works on text files, and at least one of these isn't text.");
        setFiles({ left, base, right });
        setRegions(merge3(left.text, base.text, right.text));
      },
      () => live && setError("The files couldn't be opened."),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.left, tab.right, tab.base, reload]);

  useEffect(() => {
    if (!files || !host.current) return;
    const e = editor({ dark: themeIsDark(theme), wrap, editable: false, extra: [marks], onChange: () => view.current?.state.facet(EditorState.readOnly) === false && updateTab(tab.id, { dirty: true }) });
    const v = new EditorView({ doc: '', extensions: e.extensions, parent: host.current });
    e.setLanguage(v, baseName(files.left.path));
    view.current = v;
    ed.current = e;
    return () => {
      v.destroy();
      view.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, theme]);

  const conflicts = useMemo(() => conflictLines(regions), [regions]);

  // The result follows your choices until you start editing it by hand.
  useEffect(() => {
    const v = view.current;
    if (!v || manual) return;
    const text = mergedText(regions);
    const top = v.scrollDOM.scrollTop;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
    const b = new RangeSetBuilder<Decoration>();
    for (const c of conflicts) {
      for (let l = c.from; l < c.from + c.count && l <= v.state.doc.lines; l++) b.add(v.state.doc.line(l).from, v.state.doc.line(l).from, Decoration.line({ class: c.open ? 'merge-open' : 'merge-done' }));
    }
    v.dispatch({ effects: setMarks.of(b.finish()) });
    v.scrollDOM.scrollTop = top;
  }, [regions, conflicts, manual, files, theme]);

  useEffect(() => void (view.current && ed.current?.setWrap(view.current, wrap)), [wrap]);
  useEffect(() => {
    if (visible) view.current?.requestMeasure();
  }, [visible]);

  const left = openConflicts(regions);
  const total = conflicts.length;
  const show = (i: number): void => {
    setCurrent(i);
    const v = view.current;
    const c = conflicts[i];
    if (!v || !c || manual) return;
    v.dispatch({ effects: EditorView.scrollIntoView(v.state.doc.line(Math.min(c.from, v.state.doc.lines)).from, { y: 'start', yMargin: 40 }) });
  };
  const choose = (i: number, choice: Choice | null): void => {
    let n = -1;
    setRegions((rs) => rs.map((r) => (r.kind === 'conflict' && ++n === i ? { ...r, choice } : r)));
    updateTab(tab.id, { dirty: true });
    setCurrent(i);
  };
  const chooseAll = (choice: Choice): void => {
    setRegions((rs) => rs.map((r) => (r.kind === 'conflict' && r.choice === null ? { ...r, choice } : r)));
    updateTab(tab.id, { dirty: true });
  };

  const save = async (): Promise<void> => {
    const v = view.current;
    if (!v || !files) return;
    const write = async (): Promise<void> => {
      const path = await window.api.pickSave(files.left.path);
      if (!path) return;
      const err = await window.api.writeText({ path, text: v.state.doc.toString(), encoding: files.left.encoding, eol: files.left.eol });
      if (err) return toast(`It couldn't be saved. ${err}`);
      updateTab(tab.id, { dirty: false });
      toast(`Saved ${baseName(path)}.`);
    };
    if (left && !manual) {
      get().set({
        dialog: { type: 'confirm', title: `${left} conflict${left === 1 ? ' is' : 's are'} not settled yet`, message: 'If you save now, those places are written with <<<<<<< and >>>>>>> markers, for you to fix later.', ok: 'Save Anyway', onOk: () => void write() },
      });
    } else await write();
  };

  const snippet = (title: string, lines: string[], cls: string): JSX.Element => (
    <div className={`snip ${cls}`}>
      <b>{title}</b>
      <pre>{lines.length ? lines.join('\n') : '(nothing here)'}</pre>
    </div>
  );
  let n = -1;

  return (
    <div
      className="session"
      style={{ display: visible ? undefined : 'none' }}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          void save();
        } else if (e.key === 'F8' || e.key === 'F7') {
          e.preventDefault();
          if (total) show((current + (e.key === 'F8' ? 1 : total - 1)) % total);
        }
      }}
    >
      <SessionBar tab={tab} kind="file" slots={[['left', 'Left (yours)'], ['base', 'Original'], ['right', 'Right (theirs)']]}>
        <Tool onClick={() => chooseAll('left')} disabled={!left || manual} title="Settle every open conflict with the left version">
          Take Left for All
        </Tool>
        <Tool onClick={() => chooseAll('right')} disabled={!left || manual} title="Settle every open conflict with the right version">
          Take Right for All
        </Tool>
        <span className="sep" />
        <Tool
          onClick={() => {
            if (!manual) ed.current?.setEditable(view.current!, true);
            setManual(true);
          }}
          on={manual}
          disabled={manual || !files}
          title="Edit the result yourself. The conflict buttons stop working once you do."
        >
          <Pencil size={14} /> Edit Result by Hand
        </Tool>
        <Tool onClick={() => setReload((x) => x + 1)} title="Start over from the three files">
          <RotateCw size={14} /> Start Over
        </Tool>
        <Tool onClick={() => void save()} disabled={!files} title="Save the result as a file">
          <Save size={14} /> Save Result As…
        </Tool>
      </SessionBar>
      {error ? (
        <Empty>{error}</Empty>
      ) : !ready ? (
        <Empty>
          <p>Choose three files above: your version, the original both started from, and the other version.</p>
          <p className="note">Changes that don't overlap are combined for you. You only decide where both sides changed the same lines.</p>
        </Empty>
      ) : !files ? (
        <Empty>Opening…</Empty>
      ) : (
        <div className="merge3">
          <aside className="conflicts" aria-label="Conflicts">
            {total === 0 && <p className="empty">No conflicts. Every change from both sides was combined automatically.</p>}
            {regions.map((r, i) => {
              if (r.kind !== 'conflict') return null;
              const k = ++n;
              return (
                <section key={i} className={`conflict-card${k === current ? ' current' : ''}${r.choice ? ' done' : ''}`} onClick={() => show(k)}>
                  <h4>
                    Conflict {k + 1} of {total}
                    {r.choice && <span> · settled</span>}
                  </h4>
                  <div className="snips">
                    {snippet('Left', r.left, 'l')}
                    {snippet('Original', r.base, 'o')}
                    {snippet('Right', r.right, 'r')}
                  </div>
                  {!manual && (
                    <div className="choices">
                      {CHOICES.map(([c, label]) => (
                        <button
                          key={c}
                          className={r.choice === c ? 'on' : ''}
                          aria-pressed={r.choice === c}
                          onClick={(e) => {
                            e.stopPropagation();
                            choose(k, r.choice === c ? null : c);
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
          </aside>
          <div className="result">
            <div className="result-head">Result{manual ? ' (editing by hand)' : ''}</div>
            <div className="editor-host" ref={host} />
          </div>
        </div>
      )}
      <footer className="status" role="status">
        {files && (
          <span className={left ? 'diff' : 'same'}>
            {total === 0 ? 'Merged with no conflicts' : left ? `${left} of ${total} conflict${total === 1 ? '' : 's'} still to settle` : `All ${total} conflict${total === 1 ? '' : 's'} settled`}
          </span>
        )}
      </footer>
    </div>
  );
}
