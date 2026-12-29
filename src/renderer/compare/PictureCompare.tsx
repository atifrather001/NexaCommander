import { useEffect, useRef, useState } from 'react';
import { type Tab } from '../store';
import { Empty, SessionBar, Tool } from './SessionBar';

type Mode = 'side' | 'diff' | 'blend';
interface Pic {
  bitmap: ImageBitmap;
  url: string;
}

async function load(path: string): Promise<Pic> {
  const bytes = await window.api.readFile(path);
  const blob = new Blob([bytes as BlobPart]);
  return { bitmap: await createImageBitmap(blob), url: URL.createObjectURL(blob) };
}

export function PictureCompare({ tab, visible }: { tab: Tab; visible: boolean }): JSX.Element {
  const [pics, setPics] = useState<[Pic, Pic] | null>(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<Mode>('side');
  const [tolerance, setTolerance] = useState(0);
  const [blend, setBlend] = useState(50);
  const [fit, setFit] = useState(true);
  const [stat, setStat] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    setPics(null);
    setError('');
    setStat('');
    if (!tab.left || !tab.right) return;
    let live = true;
    let made: Pic[] = [];
    Promise.all([load(tab.left), load(tab.right)]).then(
      (p) => {
        made = p;
        if (live) setPics(p as [Pic, Pic]);
      },
      () => live && setError("One of these files isn't a picture this app can open. PNG, JPEG, GIF, BMP, WebP, AVIF and ICO work."),
    );
    return () => {
      live = false;
      made.forEach((p) => URL.revokeObjectURL(p.url));
    };
  }, [tab.left, tab.right]);

  // Difference view: matching pixels fade to grey, differing ones are painted bright.
  useEffect(() => {
    if (!pics || !canvas.current) return;
    const [a, b] = pics.map((p) => p.bitmap) as [ImageBitmap, ImageBitmap];
    const w = Math.max(a.width, b.width);
    const h = Math.max(a.height, b.height);
    if (w * h > 60_000_000) return setStat('These pictures are too large to compare pixel by pixel.');
    const data = (img: ImageBitmap): Uint8ClampedArray => {
      const c = new OffscreenCanvas(w, h);
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(img, 0, 0);
      return g.getImageData(0, 0, w, h).data;
    };
    const da = data(a);
    const db = data(b);
    const out = new ImageData(w, h);
    const o = out.data;
    let differ = 0;
    for (let i = 0; i < da.length; i += 4) {
      const d = Math.max(Math.abs(da[i]! - db[i]!), Math.abs(da[i + 1]! - db[i + 1]!), Math.abs(da[i + 2]! - db[i + 2]!), Math.abs(da[i + 3]! - db[i + 3]!));
      if (d > tolerance) {
        differ++;
        o[i] = 255;
        o[i + 1] = 40;
        o[i + 2] = 140;
        o[i + 3] = 255;
      } else {
        const grey = (da[i]! * 0.3 + da[i + 1]! * 0.59 + da[i + 2]! * 0.11) * 0.45 + 40;
        o[i] = o[i + 1] = o[i + 2] = grey;
        o[i + 3] = 255;
      }
    }
    const el = canvas.current;
    el.width = w;
    el.height = h;
    el.getContext('2d')!.putImageData(out, 0, 0);
    const pct = (differ / (w * h)) * 100;
    setStat(differ ? `${differ.toLocaleString()} pixels differ (${pct < 0.01 ? '<0.01' : pct.toFixed(2)}%)` : tolerance ? 'No differences beyond the tolerance' : 'The pictures are identical, pixel for pixel');
  }, [pics, tolerance]);

  const size = (p: Pic): string => `${p.bitmap.width} × ${p.bitmap.height}`;
  const cls = `pic-area${fit ? ' fit' : ''}`;

  return (
    <div className="session" style={{ display: visible ? undefined : 'none' }}>
      <SessionBar tab={tab} kind="file" slots={[['left', 'Left'], ['right', 'Right']]}>
        <Tool onClick={() => setMode('side')} on={mode === 'side'}>
          Side by Side
        </Tool>
        <Tool onClick={() => setMode('diff')} on={mode === 'diff'} title="Show only the pixels that differ">
          Differences
        </Tool>
        <Tool onClick={() => setMode('blend')} on={mode === 'blend'} title="Fade between the two pictures">
          Blend
        </Tool>
        <span className="sep" />
        <label className="tool-field">
          Tolerance {tolerance}
          <input type="range" min={0} max={64} value={tolerance} onChange={(e) => setTolerance(Number(e.target.value))} title="How far apart two colours may be and still count as the same" />
        </label>
        {mode === 'blend' && (
          <label className="tool-field">
            Left
            <input type="range" min={0} max={100} value={blend} onChange={(e) => setBlend(Number(e.target.value))} aria-label="Blend between left and right" />
            Right
          </label>
        )}
        <span className="sep" />
        <Tool onClick={() => setFit(!fit)} on={fit} title="Shrink large pictures to fit the window">
          Fit to Window
        </Tool>
      </SessionBar>
      {error ? (
        <Empty>{error}</Empty>
      ) : !tab.left || !tab.right ? (
        <Empty>Choose two pictures above to compare them.</Empty>
      ) : !pics ? (
        <Empty>Opening…</Empty>
      ) : (
        <>
          <div className={cls} style={{ display: mode === 'side' ? undefined : 'none' }}>
            <div className="pic">
              <img src={pics[0].url} alt="Left picture" draggable={false} />
            </div>
            <div className="pic">
              <img src={pics[1].url} alt="Right picture" draggable={false} />
            </div>
          </div>
          <div className={cls} style={{ display: mode === 'diff' ? undefined : 'none' }}>
            <div className="pic">
              <canvas ref={canvas} aria-label="Differences between the two pictures" />
            </div>
          </div>
          <div className={cls} style={{ display: mode === 'blend' ? undefined : 'none' }}>
            <div className="pic stack">
              <img src={pics[0].url} alt="Left picture" draggable={false} />
              <img src={pics[1].url} alt="Right picture" draggable={false} style={{ opacity: blend / 100 }} />
            </div>
          </div>
        </>
      )}
      <footer className="status" role="status">
        {pics && (
          <>
            <span className={stat.includes('differ') ? 'diff' : 'same'}>{stat}</span>
            <span className="grow" />
            <span>Left: {size(pics[0])}</span>
            <span>Right: {size(pics[1])}</span>
            {size(pics[0]) !== size(pics[1]) && <span className="diff">The sizes differ</span>}
          </>
        )}
      </footer>
    </div>
  );
}
