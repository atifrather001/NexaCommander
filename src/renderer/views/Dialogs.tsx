import { Binary, Columns2, FolderTree, GitMerge, Image as ImageIcon, Table2 } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { baseName, formatDate, formatDuration, formatSize, parent as parentOf } from '@shared/paths';
import type { ConflictAnswer, Entry, JobState, SessionKind } from '@shared/types';
import { get, KIND_LABEL, navigate, openTab, useStore } from '../store';
import { BulkRename } from './BulkRename';
import { Connect } from './Connect';

export function Modal({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose?: () => void; wide?: boolean }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current!;
    if (!el.contains(document.activeElement)) (el.querySelector<HTMLElement>('[autofocus], input, button.primary, button') ?? el).focus();
  }, []);
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div
        className={`modal${wide ? ' wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={box}
        tabIndex={-1}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onClose?.();
        }}
      >
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

function Prompt(): JSX.Element | null {
  const d = useStore((s) => s.dialog);
  const [value, setValue] = useState(d?.type === 'prompt' ? d.value : '');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (d?.type !== 'prompt') return;
    const el = input.current!;
    el.focus();
    const dot = d.value.lastIndexOf('.');
    el.setSelectionRange(0, d.selectStem && dot > 0 ? dot : d.value.length);
  }, [d]);
  if (d?.type !== 'prompt') return null;
  const close = (): void => get().set({ dialog: null });
  const ok = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    // Close first: the work may open another dialog, such as the progress window.
    close();
    await d.onOk(value);
  };
  return (
    <Modal title={d.title} onClose={close}>
      <label className="field">
        <span>{d.label}</span>
        <input ref={input} value={value} spellCheck={false} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void ok()} />
      </label>
      {d.note && <p className="note">{d.note}</p>}
      <div className="buttons">
        <button onClick={close}>Cancel</button>
        <button className="primary" onClick={() => void ok()}>
          {d.ok}
        </button>
      </div>
    </Modal>
  );
}

function Find({ dir }: { dir: string }): JSX.Element {
  const [mask, setMask] = useState('*');
  const [text, setText] = useState('');
  const [caseSensitive, setCase] = useState(false);
  const [found, setFound] = useState<Entry[]>([]);
  const [state, setState] = useState<'idle' | 'running' | 'done'>('idle');
  const [scanned, setScanned] = useState(0);
  const id = useRef(0);
  useEffect(() => {
    const off = window.api.onSearch((e) => {
      if (e.id !== id.current) return;
      if (e.found.length) setFound((f) => (f.length < 5000 ? [...f, ...e.found] : f));
      if (e.done) setState('done');
      else setScanned(e.scanned);
    });
    return () => {
      off();
      window.api.cancelSearch(id.current);
    };
  }, []);
  const start = (): void => {
    id.current = Date.now();
    setFound([]);
    setScanned(0);
    setState('running');
    window.api.search(id.current, { dir, mask, text, caseSensitive, hidden: get().settings.showHidden });
  };
  const go = (e: Entry): void => {
    const s = get();
    s.set({ dialog: null });
    void navigate(s.side, parentOf(e.path) ?? dir, e.name);
  };
  const close = (): void => get().set({ dialog: null });
  return (
    <Modal title="Find files" onClose={close} wide>
      <p className="note">In {dir}</p>
      <div className="grid2">
        <label className="field">
          <span>Name:</span>
          <input autoFocus value={mask} spellCheck={false} onChange={(e) => setMask(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && start()} />
        </label>
        <label className="field">
          <span>Containing text:</span>
          <input value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && start()} />
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={caseSensitive} onChange={(e) => setCase(e.target.checked)} /> Match upper and lower case in the text
      </label>
      <div className="results" role="listbox" aria-label="Files found">
        {found.map((e) => (
          <button key={e.path} onDoubleClick={() => go(e)} onKeyDown={(ev) => ev.key === 'Enter' && go(e)} title="Double-click to show it in the panel">
            <span className="nm">{e.name}</span>
            <em>{parentOf(e.path)}</em>
            <span className="sz">{e.isDir ? 'Folder' : formatSize(e.size)}</span>
          </button>
        ))}
        {!found.length && <p className="empty">{state === 'idle' ? 'Use * and ? in the name, such as *.pdf. A plain word finds names that contain it.' : state === 'running' ? 'Searching…' : 'Nothing found.'}</p>}
      </div>
      <div className="buttons">
        <span className="grow note" role="status">
          {state === 'running' ? `Searching… ${scanned.toLocaleString()} checked, ${found.length} found` : state === 'done' ? `${found.length}${found.length >= 5000 ? '+' : ''} found. Double-click one to go to it.` : ''}
        </span>
        <button onClick={close}>Close</button>
        {state === 'running' ? (
          <button onClick={() => window.api.cancelSearch(id.current)}>Stop</button>
        ) : (
          <button className="primary" onClick={start}>
            Find
          </button>
        )}
      </div>
    </Modal>
  );
}

const SESSIONS: { kind: SessionKind; icon: JSX.Element; help: string }[] = [
  { kind: 'folder', icon: <FolderTree size={22} />, help: 'See what differs between two folders, then copy or sync.' },
  { kind: 'text', icon: <Columns2 size={22} />, help: 'Two text or code files side by side, with editing.' },
  { kind: 'merge', icon: <GitMerge size={22} />, help: 'Combine two edited versions of a file with their original.' },
  { kind: 'table', icon: <Table2 size={22} />, help: 'CSV and TSV files, cell by cell.' },
  { kind: 'picture', icon: <ImageIcon size={22} />, help: 'Two images: side by side, blended, or differences only.' },
  { kind: 'hex', icon: <Binary size={22} />, help: 'Any two files, byte by byte.' },
];

function Launcher(): JSX.Element {
  const recent = useStore((s) => s.settings.recent);
  const close = (): void => get().set({ dialog: null });
  return (
    <Modal title="New comparison" onClose={close} wide>
      <div className="tiles">
        {SESSIONS.map((s) => (
          <button key={s.kind} onClick={() => openTab(s.kind)}>
            {s.icon}
            <strong>{KIND_LABEL[s.kind]}</strong>
            <span>{s.help}</span>
          </button>
        ))}
      </div>
      {recent.length > 0 && (
        <>
          <h3>Recent</h3>
          <div className="results short">
            {recent.map((r, i) => (
              <button key={i} onClick={() => openTab(r.kind, r.left, r.right, r.base)}>
                <span className="nm">{KIND_LABEL[r.kind]}</span>
                <em>
                  {r.left} ↔ {r.right}
                </em>
              </button>
            ))}
          </div>
        </>
      )}
      <div className="buttons">
        <button onClick={close}>Close</button>
      </div>
    </Modal>
  );
}

function JobDialog({ job }: { job: JobState }): JSX.Element {
  const dismiss = (): void => get().set({ jobs: get().jobs.filter((j) => j.id !== job.id) });
  const answer = (a: ConflictAnswer) => () => window.api.answerConflict(job.id, a);
  const c = job.conflict;
  const finished = job.status === 'done' || job.status === 'cancelled';
  // Speed over the last few seconds, which is steadier than an average since the start.
  const samples = useRef<{ at: number; bytes: number }[]>([]);
  const now = Date.now();
  if (!samples.current.length || now - samples.current[samples.current.length - 1]!.at > 400) samples.current.push({ at: now, bytes: job.doneBytes });
  while (samples.current.length > 2 && now - samples.current[0]!.at > 8000) samples.current.shift();
  const first = samples.current[0]!;
  const speed = job.status === 'running' && now - first.at > 1500 ? Math.max(0, ((job.doneBytes - first.bytes) * 1000) / (now - first.at)) : 0;
  const remaining = speed > 0 ? formatDuration((job.totalBytes - job.doneBytes) / speed) : '';
  const left = remaining ? (remaining.startsWith('a few') ? 'A few seconds left' : `About ${remaining} left`) : job.status === 'running' && job.totalBytes ? 'Working out the time left…' : '';
  const filePct = job.fileSize ? Math.min(100, (job.fileBytes / job.fileSize) * 100) : 0;
  const pct = job.totalBytes ? Math.min(100, (job.doneBytes / job.totalBytes) * 100) : job.totalFiles ? (job.doneFiles / job.totalFiles) * 100 : 0;
  if (c) {
    const newer = c.src.mtime > c.dest.mtime + 2000 ? 'newer' : c.src.mtime < c.dest.mtime - 2000 ? 'older' : 'the same age';
    return (
      <Modal title={`"${baseName(c.dest.path)}" already exists`}>
        <table className="conflict">
          <tbody>
            <tr>
              <th>The one you're copying</th>
              <td>{formatSize(c.src.size)}</td>
              <td>{formatDate(c.src.mtime)}</td>
              <td>({newer})</td>
            </tr>
            <tr>
              <th>The one already there</th>
              <td>{formatSize(c.dest.size)}</td>
              <td>{formatDate(c.dest.mtime)}</td>
              <td />
            </tr>
          </tbody>
        </table>
        <p className="note">{c.dest.path}</p>
        <div className="buttons wrap">
          <button onClick={answer('cancel')}>Cancel</button>
          <span className="grow" />
          <button onClick={answer('skipAll')}>Skip All</button>
          <button onClick={answer('skip')}>Skip</button>
          <button onClick={answer('keepBoth')}>Keep Both</button>
          <button onClick={answer('overwriteAll')}>Replace All</button>
          <button className="primary" autoFocus onClick={answer('overwrite')}>
            Replace
          </button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title={finished ? (job.status === 'cancelled' ? 'Cancelled' : job.errors.length ? 'Finished with problems' : 'Finished') : job.title} onClose={finished ? dismiss : undefined}>
      {!finished && (
        <>
          <div className="progress-head">
            <strong>{job.status === 'counting' ? 'Counting files…' : `${Math.floor(pct)}%`}</strong>
            <span>{left}</span>
          </div>
          <div className="progress" role="progressbar" aria-label="All files" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${pct}%` }} />
          </div>
          <p className="note">
            {job.doneFiles.toLocaleString()} of {job.totalFiles.toLocaleString()} files{job.totalBytes ? `, ${formatSize(job.doneBytes)} of ${formatSize(job.totalBytes)}` : ''}
            {speed > 0 ? `, ${formatSize(speed)} a second` : ''}
          </p>
          {job.status !== 'counting' && (
            <>
              <p className="note one-line current-file">{job.current}</p>
              {job.fileSize > 4 * 1024 * 1024 && (
                <>
                  <div className="progress thin" role="progressbar" aria-label="This file" aria-valuenow={Math.round(filePct)} aria-valuemin={0} aria-valuemax={100}>
                    <div style={{ width: `${filePct}%` }} />
                  </div>
                  <p className="note">
                    This file: {formatSize(Math.min(job.fileBytes, job.fileSize))} of {formatSize(job.fileSize)} ({Math.floor(filePct)}%)
                  </p>
                </>
              )}
            </>
          )}
        </>
      )}
      {finished && job.errors.length > 0 && (
        <>
          <p>
            {job.errors.length} item{job.errors.length === 1 ? '' : 's'} couldn't be done:
          </p>
          <pre className="errors">{job.errors.join('\n')}</pre>
        </>
      )}
      {finished && job.status === 'cancelled' && <p>Files already done were left as they are.</p>}
      <div className="buttons">
        {finished ? (
          <button className="primary" autoFocus onClick={dismiss}>
            OK
          </button>
        ) : (
          <button onClick={() => window.api.cancelJob(job.id)}>Cancel</button>
        )}
      </div>
    </Modal>
  );
}

export function Dialogs(): JSX.Element | null {
  const d = useStore((s) => s.dialog);
  const jobs = useStore((s) => s.jobs);
  const close = (): void => get().set({ dialog: null });
  // A job that's running, or that ended with something to report, is shown before anything else.
  const job = jobs[0];
  if (job) return <JobDialog job={job} key={job.id} />;
  if (!d) return null;
  switch (d.type) {
    case 'prompt':
      return <Prompt key={d.title} />;
    case 'confirm':
      return (
        <Modal title={d.title} onClose={close}>
          <p>{d.message}</p>
          <div className="buttons">
            <button onClick={close}>Cancel</button>
            <button
              className={d.danger ? 'danger' : 'primary'}
              autoFocus
              onClick={() => {
                close();
                d.onOk();
              }}
            >
              {d.ok}
            </button>
          </div>
        </Modal>
      );
    case 'message':
      return (
        <Modal title={d.title} onClose={close} wide={d.mono}>
          {d.mono ? <pre className="console">{d.message}</pre> : <p>{d.message}</p>}
          <div className="buttons">
            <button className="primary" autoFocus onClick={close}>
              Close
            </button>
          </div>
        </Modal>
      );
    case 'choose':
      return (
        <Modal title={d.title} onClose={close}>
          <div className="choices">
            {d.options.map((o, i) => (
              <button
                key={o.label}
                className={i === 0 ? 'primary' : ''}
                autoFocus={i === 0}
                onClick={() => {
                  close();
                  o.onPick();
                }}
              >
                {o.label}
              </button>
            ))}
            <button onClick={close}>Cancel</button>
          </div>
        </Modal>
      );
    case 'connect':
      return <Connect side={d.side} url={d.url} key={d.url ?? ''} />;
    case 'find':
      return <Find dir={d.dir} />;
    case 'bulkRename':
      return <BulkRename side={d.side} dir={d.dir} names={d.names} others={d.others} />;
    case 'launcher':
      return <Launcher />;
  }
}
