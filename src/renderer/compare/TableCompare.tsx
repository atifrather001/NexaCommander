import { useEffect, useMemo, useRef, useState } from 'react';
import { compareTables, parseDelimited, type TableRow } from '@shared/csv';
import { VList } from '../lib/VList';
import { openTab, type Tab, useStore } from '../store';
import { Empty, SessionBar, Tool } from './SessionBar';

const COL = 170;
const MARK: Record<TableRow['status'], string> = { same: '=', different: '≠', leftOnly: '«', rightOnly: '»' };

export function TableCompare({ tab, visible }: { tab: Tab; visible: boolean }): JSX.Element {
  const fontSize = useStore((s) => s.settings.fontSize);
  const [data, setData] = useState<{ a: string[][]; b: string[][] } | null>(null);
  const [error, setError] = useState('');
  const [opt, setOpt] = useState({ header: true, key: 0, ignoreCase: false, ignoreSpace: false });
  const [onlyDiff, setOnlyDiff] = useState(false);
  const head = useRef<HTMLDivElement>(null);
  const rowH = fontSize + 12;

  useEffect(() => {
    setData(null);
    setError('');
    if (!tab.left || !tab.right) return;
    let live = true;
    Promise.all([window.api.readText(tab.left), window.api.readText(tab.right)]).then(
      ([l, r]) => {
        if (!live) return;
        if (l.binary || r.binary) return setError('binary');
        setData({ a: parseDelimited(l.text), b: parseDelimited(r.text) });
      },
      () => live && setError("The files couldn't be opened."),
    );
    return () => {
      live = false;
    };
  }, [tab.left, tab.right]);

  const result = useMemo(() => (data ? compareTables(data.a, data.b, opt) : null), [data, opt]);
  const rows = useMemo(() => (result ? (onlyDiff ? result.rows.filter((r) => r.status !== 'same') : result.rows) : []), [result, onlyDiff]);
  const width = 44 + (result?.columns.length ?? 0) * COL;

  const cell = (r: TableRow, c: number): JSX.Element => {
    const l = r.left?.[c];
    const rt = r.right?.[c];
    if (r.status === 'same' || !r.diff[c]) return <span className="cell" key={c} title={l ?? rt}>{l ?? rt}</span>;
    if (r.status !== 'different') return <span className={`cell ${r.status === 'leftOnly' ? 'was' : 'now'}`} key={c} title={l ?? rt}>{l ?? rt}</span>;
    return (
      <span className="cell changed" key={c} title={`Left: ${l}\nRight: ${rt}`}>
        <span className="was">{l || '(empty)'}</span>
        <span className="now">{rt || '(empty)'}</span>
      </span>
    );
  };

  return (
    <div className="session" style={{ display: visible ? undefined : 'none' }}>
      <SessionBar tab={tab} kind="file" slots={[['left', 'Left'], ['right', 'Right']]}>
        <Tool onClick={() => setOpt((o) => ({ ...o, header: !o.header }))} on={opt.header} title="The first row holds the column names. Columns are then matched by name, not position.">
          First row is headings
        </Tool>
        <label className="tool-field">
          Match rows by
          <select value={opt.key} onChange={(e) => setOpt((o) => ({ ...o, key: Number(e.target.value) }))}>
            <option value={-1}>Position in the file</option>
            {result?.columns.map((c, i) => (
              <option key={i} value={i}>
                {c || `Column ${i + 1}`}
              </option>
            ))}
          </select>
        </label>
        <span className="sep" />
        <Tool onClick={() => setOpt((o) => ({ ...o, ignoreCase: !o.ignoreCase }))} on={opt.ignoreCase}>
          Ignore case
        </Tool>
        <Tool onClick={() => setOpt((o) => ({ ...o, ignoreSpace: !o.ignoreSpace }))} on={opt.ignoreSpace} title="Ignore spaces around values and repeated spaces">
          Ignore spaces
        </Tool>
        <Tool onClick={() => setOnlyDiff((v) => !v)} on={onlyDiff}>
          Differences only
        </Tool>
        <span className="sep" />
        <Tool onClick={() => openTab('text', tab.left, tab.right)} disabled={!data} title="Open the same two files as plain text">
          Compare as Text
        </Tool>
      </SessionBar>
      {error === 'binary' ? (
        <Empty>
          <p>These don't look like text tables. Table Compare reads CSV and TSV files.</p>
          <button className="primary" onClick={() => openTab('hex', tab.left, tab.right)}>
            Compare byte by byte instead
          </button>
        </Empty>
      ) : error ? (
        <Empty>{error}</Empty>
      ) : !tab.left || !tab.right ? (
        <Empty>Choose two CSV or TSV files above to compare them.</Empty>
      ) : !result ? (
        <Empty>Opening…</Empty>
      ) : (
        <div className="table-cmp">
          <div className="t-head" ref={head}>
            <div className="t-row" style={{ width }}>
              <span className="mark" />
              {result.columns.map((c, i) => (
                <span className={`cell${i === opt.key ? ' key' : ''}`} key={i} title={i === opt.key ? 'Rows are matched by this column' : c}>
                  {c}
                </span>
              ))}
            </div>
          </div>
          {rows.length ? (
            <VList
              count={rows.length}
              rowHeight={rowH}
              width={width}
              className="t-body"
              onScroll={(_t, left) => head.current && (head.current.scrollLeft = left)}
              row={(i) => {
                const r = rows[i]!;
                return (
                  <div className={`t-row st-${r.status}`} key={i} style={{ height: rowH, width }}>
                    <span className="mark">{MARK[r.status]}</span>
                    {result.columns.map((_, c) => cell(r, c))}
                  </div>
                );
              }}
            />
          ) : (
            <Empty>{onlyDiff ? 'No differences. The two tables match.' : 'Both tables are empty.'}</Empty>
          )}
        </div>
      )}
      <footer className="status" role="status">
        {result && (
          <>
            <span className="same">= {result.counts.same} same</span>
            <span className="diff">≠ {result.counts.different} changed</span>
            <span className="orphan">« {result.counts.leftOnly} only on left</span>
            <span className="orphan">» {result.counts.rightOnly} only on right</span>
            <span className="grow" />
            <span>In a changed cell, the left value is struck through and the right value follows it.</span>
          </>
        )}
      </footer>
    </div>
  );
}
