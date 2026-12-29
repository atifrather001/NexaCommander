import { useEffect, useMemo, useRef, useState } from 'react';
import { compareTables, type TableRow } from '@shared/csv';
import type { TableFile } from '@shared/types';
import { VList } from '../lib/VList';
import { openTab, type Tab, useStore } from '../store';
import { baseName } from '@shared/paths';
import { tableReport } from '@shared/report';
import { Empty, ReportTool, SessionBar, Tool } from './SessionBar';

const COL = 170;
const MARK: Record<TableRow['status'], string> = { same: '=', different: '≠', leftOnly: '«', rightOnly: '»' };

export function TableCompare({ tab, visible }: { tab: Tab; visible: boolean }): JSX.Element {
  const fontSize = useStore((s) => s.settings.fontSize);
  const [data, setData] = useState<{ a: TableFile; b: TableFile } | null>(null);
  const [sheet, setSheet] = useState({ a: 0, b: 0 });
  const [opt, setOpt] = useState({ header: true, key: 0, ignoreCase: false, ignoreSpace: false });
  const [onlyDiff, setOnlyDiff] = useState(false);
  const head = useRef<HTMLDivElement>(null);
  const rowH = fontSize + 12;

  useEffect(() => {
    setData(null);
    if (!tab.left || !tab.right) return;
    let live = true;
    void Promise.all([window.api.readTable(tab.left), window.api.readTable(tab.right)]).then(([a, b]) => {
      if (!live) return;
      setData({ a, b });
      // Start on the same-named sheet on the right when there is one.
      const same = b.sheets.findIndex((s) => s.name === a.sheets[0]?.name);
      setSheet({ a: 0, b: Math.max(0, same) });
    });
    return () => {
      live = false;
    };
  }, [tab.left, tab.right]);

  const error = data?.a.error ?? data?.b.error;
  const rowsA = data?.a.sheets[sheet.a]?.rows;
  const rowsB = data?.b.sheets[sheet.b]?.rows;
  const result = useMemo(() => (rowsA && rowsB && !error ? compareTables(rowsA, rowsB, opt) : null), [rowsA, rowsB, error, opt]);
  const rows = useMemo(() => (result ? (onlyDiff ? result.rows.filter((r) => r.status !== 'same') : result.rows) : []), [result, onlyDiff]);
  const width = 44 + (result?.columns.length ?? 0) * COL;
  const excel = !!data && (data.a.excel || data.b.excel);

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
  const sheetPicker = (side: 'a' | 'b', label: string): JSX.Element | null => {
    const sheets = data?.[side].sheets ?? [];
    if (sheets.length < 2) return null;
    return (
      <label className="tool-field">
        {label}
        <select value={sheet[side]} aria-label={`${label}`} onChange={(e) => setSheet((s) => ({ ...s, [side]: Number(e.target.value) }))}>
          {sheets.map((s, i) => (
            <option key={i} value={i}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
    );
  };

  return (
    <div className="session" style={{ display: visible ? undefined : 'none' }}>
      <SessionBar tab={tab} kind="file" slots={[['left', 'Left'], ['right', 'Right']]}>
        {sheetPicker('a', 'Left sheet')}
        {sheetPicker('b', 'Right sheet')}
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
        <ReportTool disabled={!result} make={() => (result ? { name: `Table comparison ${baseName(tab.left)} and ${baseName(tab.right)}.html`, html: tableReport(result, tab.left, tab.right, onlyDiff) } : null)} />
        {!excel && (
          <>
            <span className="sep" />
            <Tool onClick={() => openTab('text', tab.left, tab.right)} disabled={!data} title="Open the same two files as plain text">
              Compare as Text
            </Tool>
          </>
        )}
      </SessionBar>
      {error ? (
        <Empty>
          <p>{error === 'unreadable' ? "The files couldn't be opened." : "One of these isn't a table this app can read. Table Compare reads Excel workbooks (.xlsx, .xlsm) and CSV or TSV files. Older .xls files need saving as .xlsx first."}</p>
          {error === 'binary' && (
            <button className="primary" onClick={() => openTab('hex', tab.left, tab.right)}>
              Compare byte by byte instead
            </button>
          )}
        </Empty>
      ) : !tab.left || !tab.right ? (
        <Empty>Choose two Excel, CSV or TSV files above to compare them.</Empty>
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
            <span>{excel ? 'Excel values are compared as stored; formulas use their last calculated result.' : 'In a changed cell, the left value is struck through and the right value follows it.'}</span>
          </>
        )}
      </footer>
    </div>
  );
}
