import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { fileKind, formatDate, formatSize, isRemotePath } from '@shared/paths';
import type { Entry } from '@shared/types';
import { get, isUp, useStore } from '../store';

type Preview =
  | { kind: 'text'; text: string; note: string }
  | { kind: 'image'; url: string }
  | { kind: 'hex'; lines: string[] }
  | { kind: 'folder'; files: number; folders: number; size: number | null }
  | { kind: 'none'; message: string };

const TEXT_LIMIT = 200_000;

function hexLines(bytes: Uint8Array): string[] {
  const out: string[] = [];
  for (let at = 0; at < bytes.length; at += 16) {
    const row = [...bytes.subarray(at, at + 16)];
    out.push(`${at.toString(16).padStart(6, '0')}  ${row.map((b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(47)}  ${row.map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('')}`);
  }
  return out;
}

async function load(e: Entry, inZip: boolean, hidden: boolean): Promise<Preview> {
  const api = window.api;
  if (e.isDir) {
    const l = await api.list(e.path, hidden);
    const folders = l.entries.filter((x) => x.isDir).length;
    return { kind: 'folder', files: l.entries.length - folders, folders, size: inZip || isRemotePath(e.path) ? null : await api.dirSize(e.path) };
  }
  if (inZip) return { kind: 'none', message: 'Copy the file out of the zip (F5) to see inside it.' };
  if (isRemotePath(e.path)) return { kind: 'none', message: 'This file is on a server. Press F3 to bring it here and view it.' };
  if (fileKind(e.name) === 'image') {
    if (e.size > 60_000_000) return { kind: 'none', message: 'This picture is too big for a quick preview. Press F3 to open it.' };
    return { kind: 'image', url: URL.createObjectURL(new Blob([(await api.readFile(e.path)) as BlobPart], e.name.toLowerCase().endsWith('.svg') ? { type: 'image/svg+xml' } : undefined)) };
  }
  if (e.size <= 8_000_000) {
    const f = await api.readText(e.path);
    if (!f.binary && !f.tooBig) return { kind: 'text', text: f.text.slice(0, TEXT_LIMIT), note: f.text.length > TEXT_LIMIT ? 'Only the start is shown. Press F3 for all of it.' : (f.converted ?? '') };
  }
  return { kind: 'hex', lines: hexLines(await api.readBytes(e.path, 0, 4096)) };
}

/** Ctrl+Q: takes the place of the other panel and shows what is under the cursor. */
export function QuickView(): JSX.Element {
  const entry = useStore((s) => s.panels[s.side].entries[s.panels[s.side].cursor]);
  const inZip = useStore((s) => s.panels[s.side].archive);
  const hidden = useStore((s) => s.settings.showHidden);
  const [view, setView] = useState<Preview | null>(null);

  useEffect(() => {
    setView(null);
    if (!entry || isUp(entry)) return;
    let live = true;
    let url = '';
    // A short wait, so holding the arrow key down doesn't read every file on the way.
    const timer = setTimeout(() => {
      load(entry, inZip, hidden).then(
        (v) => {
          if (v.kind === 'image') url = v.url;
          if (live) setView(v);
          else if (url) URL.revokeObjectURL(url);
        },
        () => live && setView({ kind: 'none', message: "It couldn't be opened." }),
      );
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [entry?.path, entry?.size, entry?.mtime, inZip, hidden]); // eslint-disable-line react-hooks/exhaustive-deps

  const real = entry && !isUp(entry) ? entry : null;
  return (
    <section className="panel quick" aria-label="Quick preview">
      <div className="pathbar">
        <strong className="quick-name" title={real?.path}>{real ? real.name : 'Quick preview'}</strong>
        <span className="grow" />
        <button className="icon-btn" title="Close the preview (Ctrl+Q)" aria-label="Close the preview" onClick={() => get().set({ quick: false })}>
          <X size={15} />
        </button>
      </div>
      <div className="quick-body">
        {!real ? (
          <p className="quick-msg">Move to a file or folder to see it here.</p>
        ) : !view ? (
          <p className="quick-msg">Opening…</p>
        ) : view.kind === 'text' ? (
          <pre className="quick-text">{view.text || '(empty file)'}</pre>
        ) : view.kind === 'image' ? (
          <div className="quick-image">
            <img src={view.url} alt={real.name} />
          </div>
        ) : view.kind === 'hex' ? (
          <pre className="quick-text">{view.lines.join('\n') || '(empty file)'}</pre>
        ) : view.kind === 'folder' ? (
          <div className="quick-msg">
            <p>
              Folder with {view.files} file{view.files === 1 ? '' : 's'} and {view.folders} folder{view.folders === 1 ? '' : 's'} directly inside.
            </p>
            {view.size !== null && <p>Everything in it adds up to {formatSize(view.size)}.</p>}
          </div>
        ) : (
          <p className="quick-msg">{view.message}</p>
        )}
      </div>
      <div className="panel-foot">
        {real && (
          <span>
            {real.isDir ? 'Folder' : formatSize(real.size)}, changed {formatDate(real.mtime)}
            {view?.kind === 'text' && view.note ? `. ${view.note}` : view?.kind === 'hex' ? '. Not text, so the first bytes are shown.' : ''}
          </span>
        )}
      </div>
    </section>
  );
}
