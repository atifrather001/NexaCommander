import { ArrowDown, ArrowUp } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatSize } from '@shared/paths';
import { VList, type VListHandle } from '../lib/VList';
import { type Tab, toast, useStore } from '../store';
import { Empty, SessionBar, Tool } from './SessionBar';

const PAGE = 1 << 16;
// A list can only be so tall, so very large files are shown one section at a time.
const SECTION = 16 * 1024 * 1024;
const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0').toUpperCase());

class Pages {
  private cache = new Map<number, Uint8Array | null>();
  constructor(private path: string, private onLoad: () => void) {}
  byte(offset: number): number | undefined | null {
    const n = Math.floor(offset / PAGE);
    const page = this.cache.get(n);
    if (page === undefined) {
      this.cache.set(n, null);
      if (this.cache.size > 400) this.cache.delete(this.cache.keys().next().value!);
      void window.api.readBytes(this.path, n * PAGE, PAGE).then((b) => {
        this.cache.set(n, b);
        this.onLoad();
      });
      return null;
    }
    return page === null ? null : page[offset - n * PAGE];
  }
}

/** Two files byte by byte. With only a left file it is a plain hex viewer. */
export function HexView({ left, right, visible, children }: { left: string; right?: string; visible: boolean; children?: React.ReactNode }): JSX.Element {
  const fontSize = useStore((s) => s.settings.fontSize);
  const [sizes, setSizes] = useState<[number, number] | null>(null);
  const [error, setError] = useState('');
  const [section, setSection] = useState(0);
  const [mark, setMark] = useState(-1);
  const [, redraw] = useState(0);
  const list = useRef<VListHandle>(null);
  const pending = useRef(-1);
  const rowH = fontSize + 9;
  const two = right !== undefined;

  const pages = useMemo(() => {
    const bump = (): void => redraw((n) => n + 1);
    return [left ? new Pages(left, bump) : null, right ? new Pages(right, bump) : null] as const;
  }, [left, right]);

  useEffect(() => {
    setSizes(null);
    setError('');
    setSection(0);
    setMark(-1);
    if (!left || (two && !right)) return;
    let live = true;
    void Promise.all([window.api.stat(left), two ? window.api.stat(right!) : null]).then(([a, b]) => {
      if (!live) return;
      if (!a || a.isDir || (two && (!b || b.isDir))) return setError("The files couldn't be opened.");
      setSizes([a.size, b?.size ?? 0]);
    });
    return () => {
      live = false;
    };
  }, [left, right, two]);

  const total = sizes ? Math.max(sizes[0], sizes[1]) : 0;
  const start = section * SECTION;
  const rows = Math.ceil(Math.min(SECTION, Math.max(0, total - start)) / 16);

  const goTo = (offset: number): void => {
    const s = Math.floor(offset / SECTION);
    setMark(offset);
    if (s !== section) {
      pending.current = offset;
      setSection(s);
    } else list.current?.scrollTo(Math.floor((offset - start) / 16));
  };
  useEffect(() => {
    if (pending.current < 0) return;
    list.current?.scrollTo(Math.floor((pending.current - section * SECTION) / 16));
    pending.current = -1;
  }, [section]);

  const jump = async (back: boolean): Promise<void> => {
    if (!two || !sizes) return;
    // Start after the run of differing bytes the marker is in, so each press reaches a new place.
    let from = mark < 0 ? (back ? total : -1) : mark;
    const differs = (o: number): boolean => pages[0]!.byte(o) !== pages[1]!.byte(o);
    if (mark >= 0) for (let i = 0; i < 4096 && from >= 0 && from < total && differs(from); i++) from += back ? -1 : 1;
    else from += back ? -1 : 1;
    const at = await window.api.nextDiff(left, right!, Math.max(0, from), back);
    if (at < 0) return toast(back ? 'No differences before this point.' : 'No more differences.');
    goTo(at);
  };

  const half = (p: Pages | null, size: number, base: number, other: Pages | null, otherSize: number): JSX.Element => {
    const hex: JSX.Element[] = [];
    let text = '';
    for (let i = 0; i < 16; i++) {
      const o = base + i;
      const v = o < size ? p?.byte(o) : undefined;
      const w = two ? (o < otherSize ? other?.byte(o) : undefined) : v;
      const diff = two && v !== null && w !== null && v !== w;
      hex.push(
        <span key={i} className={`${diff ? 'd' : ''}${o === mark ? ' m' : ''}${i === 8 ? ' gap' : ''}`}>
          {v === undefined ? '  ' : v === null ? '··' : HEX[v]}
        </span>,
      );
      text += v === undefined || v === null ? ' ' : v >= 32 && v < 127 ? String.fromCharCode(v) : '.';
    }
    return (
      <>
        <span className="bytes">{hex}</span>
        <span className="ascii">{text}</span>
      </>
    );
  };

  return (
    <div className="session" style={{ display: visible ? undefined : 'none' }} onKeyDown={(e) => (e.key === 'F8' || e.key === 'F7') && (e.preventDefault(), void jump(e.key === 'F7'))}>
      {children}
      <div className="toolbar hex-tools">
        {two && (
          <>
            <Tool onClick={() => void jump(true)} title="Previous difference (F7)">
              <ArrowUp size={14} /> Previous
            </Tool>
            <Tool onClick={() => void jump(false)} title="Next difference (F8)">
              <ArrowDown size={14} /> Next
            </Tool>
            <span className="sep" />
          </>
        )}
        <label className="tool-field">
          Go to offset
          <input
            placeholder="0x1F40 or 8000"
            spellCheck={false}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              const n = Number(e.currentTarget.value.trim());
              if (Number.isInteger(n) && n >= 0 && n < total) goTo(n);
              else toast('Type an offset inside the file, such as 0x1F40 or 8000.');
            }}
          />
        </label>
        {total > SECTION && (
          <>
            <span className="sep" />
            <Tool onClick={() => setSection(section - 1)} disabled={section === 0}>
              Earlier part
            </Tool>
            <span className="note">
              Part {section + 1} of {Math.ceil(total / SECTION)}
            </span>
            <Tool onClick={() => setSection(section + 1)} disabled={start + SECTION >= total}>
              Later part
            </Tool>
          </>
        )}
      </div>
      {error ? (
        <Empty>{error}</Empty>
      ) : !left || (two && !right) ? (
        <Empty>Choose two files above to compare them byte by byte.</Empty>
      ) : !sizes ? (
        <Empty>Opening…</Empty>
      ) : total === 0 ? (
        <Empty>{two ? 'Both files are empty.' : 'The file is empty.'}</Empty>
      ) : (
        <VList
          ref={list}
          key={section}
          count={rows}
          rowHeight={rowH}
          className="hex"
          row={(i) => {
            const base = start + i * 16;
            return (
              <div className="hex-row" key={i} style={{ height: rowH }}>
                <span className="off">{base.toString(16).padStart(8, '0').toUpperCase()}</span>
                {half(pages[0], sizes[0], base, pages[1], sizes[1])}
                {two && (
                  <>
                    <span className="split" />
                    {half(pages[1], sizes[1], base, pages[0], sizes[0])}
                  </>
                )}
              </div>
            );
          }}
        />
      )}
      <footer className="status" role="status">
        {sizes && (
          <>
            <span>{two ? `Left: ${formatSize(sizes[0])} (${sizes[0].toLocaleString()} bytes)` : `${formatSize(sizes[0])} (${sizes[0].toLocaleString()} bytes)`}</span>
            {two && <span>Right: {formatSize(sizes[1])} ({sizes[1].toLocaleString()} bytes)</span>}
            {two && sizes[0] !== sizes[1] && <span className="diff">The sizes differ</span>}
            <span className="grow" />
            {mark >= 0 && <span>At offset 0x{mark.toString(16).toUpperCase()}</span>}
          </>
        )}
      </footer>
    </div>
  );
}

export function HexCompare({ tab, visible }: { tab: Tab; visible: boolean }): JSX.Element {
  return (
    <HexView left={tab.left} right={tab.right} visible={visible}>
      <SessionBar tab={tab} kind="file" slots={[['left', 'Left'], ['right', 'Right']]} />
    </HexView>
  );
}
