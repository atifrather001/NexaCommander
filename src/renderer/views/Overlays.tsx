import { Bug, Check, Copy, FileText, Globe } from 'lucide-react';
import { useEffect, useState } from 'react';
import { COPYRIGHT_YEAR, DESCRIPTION, ISSUES_URL, LICENSE_URL, REPO_URL, TAGLINE } from '@shared/about';
import type { AboutInfo, CompareMode, Settings, Theme } from '@shared/types';
import type { UpdateState } from '@shared/updates';
import { get, refreshBoth, saveSettings, useStore } from '../store';
import { THEMES } from '../themes';
import { Modal } from './Dialogs';

function useUpdates(): UpdateState | null {
  const [state, setState] = useState<UpdateState | null>(null);
  useEffect(() => {
    void window.api.updateState().then(setState);
    return window.api.onUpdateState(setState);
  }, []);
  return state;
}

function UpdateControl(): JSX.Element | null {
  const u = useUpdates();
  if (!u) return null;
  const pct = u.status === 'downloading' && u.total ? Math.round(((u.received ?? 0) / u.total) * 100) : null;
  return (
    <div className="update">
      <button onClick={() => window.api.updateAct(u.action)}>{u.button}</button>
      <p role="status" className={u.status === 'error' ? 'bad' : ''}>
        {u.text}
        {pct !== null && ` (${pct}%)`}
      </p>
    </div>
  );
}

const close = (): void => get().set({ overlay: null });

function About(): JSX.Element {
  const [info, setInfo] = useState<AboutInfo | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => void window.api.aboutInfo().then(setInfo), []);
  const details = info ? [`${info.name} ${info.version} (${info.arch})`, info.os, `Electron ${info.electron} · Chromium ${info.chrome} · Node ${info.node}`] : [];
  return (
    <Modal title="About NexaCommander" onClose={close}>
      <div className="about">
        <img src="./icon.png" alt="NexaCommander logo" className="app-icon" draggable={false} />
        <h1>NexaCommander</h1>
        <div className="version">Version {info?.version ?? ''}</div>
        <UpdateControl />
        <div className="tagline">{TAGLINE}</div>
        <p className="desc">{DESCRIPTION}</p>
        <div className="links">
          <button onClick={() => window.api.openExternal(REPO_URL)}>
            <Globe size={14} /> GitHub
          </button>
          <button onClick={() => window.api.openExternal(ISSUES_URL)}>
            <Bug size={14} /> Report issue
          </button>
          <button onClick={() => window.api.openExternal(LICENSE_URL)}>
            <FileText size={14} /> License
          </button>
        </div>
        <div className="details">
          <div>
            {details.map((d) => (
              <div key={d}>{d}</div>
            ))}
          </div>
          <button
            className="icon-btn"
            title="Copy version info"
            aria-label="Copy version info"
            onClick={() => {
              window.api.copyText(details.join('\n'));
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
        </div>
        <img src="./company-logo.png" alt="NexaSecure AI logo" className="company" draggable={false} />
        <p className="small">
          © {COPYRIGHT_YEAR} NexaSecure Cloud and AI Inc.
          <br />
          Free and open source under the MIT License.
          <br />
          Built with Electron, React, CodeMirror, Lucide, yauzl, yazl and node-diff3.
          <br />
          Not affiliated with Norton Commander or Beyond Compare.
        </p>
        <div className="buttons">
          <button className="primary" onClick={close}>
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Where "Compare with NexaCommander" lives in the system's own right-click menu, and the switch for it on a Mac. */
function ShellMenu(): JSX.Element {
  const [on, setOn] = useState<boolean | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => void window.api.quickActionState().then(setOn), []);
  if (window.api.platform === 'win32') return <p className="note">In File Explorer, right-click a file or folder and choose Compare with NexaCommander. On Windows 11 it is under Show more options. Pick two items at once, or one and then the other.</p>;
  if (window.api.platform !== 'darwin') return <p className="note">Start the app with --compare and two paths to compare them.</p>;
  return (
    <>
      <label className="check">
        <input
          type="checkbox"
          checked={!!on}
          onChange={async (e) => {
            const want = e.target.checked;
            const err = await window.api.setQuickAction(want);
            setNote(err ? `That didn't work: ${err}` : want ? 'Added. In Finder, right-click files or folders, then Quick Actions.' : 'Removed.');
            setOn(await window.api.quickActionState());
          }}
        />{' '}
        Show Compare with NexaCommander in Finder
      </label>
      <p className="note">{note || 'Adds a Quick Action for files and folders. Open With, then NexaCommander, works too.'}</p>
    </>
  );
}

function SettingsView(): JSX.Element {
  const s = useStore((st) => st.settings);
  const save = (patch: Partial<Settings>, reload = false): void => void saveSettings(patch).then(() => void (reload && refreshBoth()));
  const check = (key: keyof Settings, label: string, reload = false): JSX.Element => (
    <label className="check">
      <input type="checkbox" checked={s[key] as boolean} onChange={(e) => save({ [key]: e.target.checked }, reload)} /> {label}
    </label>
  );
  const bin = window.api.platform === 'win32' ? 'Recycle Bin' : 'Trash';
  return (
    <Modal title="Settings" onClose={close}>
      <div className="settings">
        <h3>Look</h3>
        <div className="theme-grid" role="radiogroup" aria-label="Theme">
          <button role="radio" aria-checked={s.theme === 'system'} className={s.theme === 'system' ? 'on' : ''} data-theme-id="system" onClick={() => save({ theme: 'system' })} title="Light or dark, following your computer's setting">
            <span className="sw auto" />
            Match System
          </button>
          {THEMES.map((t) => (
            <button key={t.id} role="radio" aria-checked={s.theme === t.id} className={s.theme === t.id ? 'on' : ''} data-theme-id={t.id} onClick={() => save({ theme: t.id as Theme })}>
              <span className="sw" style={{ background: t.swatch[1] }}>
                <i style={{ background: t.swatch[2] }} />
                <i style={{ background: t.swatch[3] }} />
                <i style={{ background: t.swatch[4] }} />
              </span>
              {t.name}
            </button>
          ))}
        </div>
        <label className="field row">
          <span>Text size</span>
          <select value={s.fontSize} onChange={(e) => save({ fontSize: Number(e.target.value) })}>
            {[11, 12, 13, 14, 15, 16, 18].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <h3>Files</h3>
        {check('showHidden', 'Show hidden files', true)}
        {check('foldersFirst', 'List folders before files', true)}
        {check('useTrash', `Delete moves files to the ${bin} (Shift+Delete always deletes for good)`)}
        {check('confirmDelete', `Ask before moving files to the ${bin}`)}
        <h3>Comparing</h3>
        <label className="field row">
          <span>Compare files by</span>
          <select value={s.compareMode} onChange={(e) => save({ compareMode: e.target.value as CompareMode })}>
            <option value="quick">Size and date (fast)</option>
            <option value="size">Size only</option>
            <option value="binary">Contents (slower, exact)</option>
          </select>
        </label>
        <label className="field row">
          <span>Treat dates as equal within</span>
          <select value={s.timeTolerance} onChange={(e) => save({ timeTolerance: Number(e.target.value) })}>
            <option value={0}>0 seconds</option>
            <option value={2}>2 seconds</option>
            <option value={3600}>1 hour (daylight saving)</option>
          </select>
        </label>
        <label className="field row">
          <span>Always skip</span>
          <input value={s.excludes} spellCheck={false} onChange={(e) => save({ excludes: e.target.value })} />
        </label>
        {check('wordWrap', 'Wrap long lines in text views')}
        <h3>Right-click menu</h3>
        <ShellMenu />
        <h3>Updates</h3>
        <UpdateControl />
        <div className="buttons">
          <button className="primary" onClick={close}>
            Done
          </button>
        </div>
      </div>
    </Modal>
  );
}

const mod = window.api.platform === 'darwin' ? '⌘' : 'Ctrl';
const HELP: [string, [string, string][]][] = [
  [
    'Moving around',
    [
      ['Tab', 'Switch to the other panel'],
      ['↑ ↓ PgUp PgDn Home End', 'Move the cursor'],
      ['Enter', 'Open the folder, zip or file'],
      ['Backspace', 'Up one folder'],
      ['Alt+← / Alt+→', 'Back / forward'],
      ['Type letters', 'Jump to a name'],
      [`${mod}+L`, 'Type a path'],
      [`${mod}+D`, 'Add the folder to favourites'],
      [`${mod}+E`, 'Open the same folder in the other panel'],
      [`${mod}+U`, 'Swap the panels'],
    ],
  ],
  [
    'Selecting',
    [
      ['Insert', 'Select and move down'],
      ['Space', 'Select; on a folder, also show its size'],
      ['Shift+↑ / ↓', 'Select a range'],
      [`${mod}+A`, 'Select everything'],
      ['Numpad + / − / *', 'Select or unselect by pattern, or invert'],
      ['Esc', 'Clear the selection'],
    ],
  ],
  [
    'Files',
    [
      ['F2', 'Rename'],
      ['F3 / F4', 'View / edit'],
      ['Shift+F4', 'New file'],
      ['F5 / F6', 'Copy / move to the other panel'],
      ['F7', 'New folder'],
      ['F8 or Delete', 'Delete'],
      ['Shift+Delete', 'Delete for good'],
      ['Alt+F5', 'Pack into a zip file'],
      ['Alt+F7', 'Find files'],
      ['Shift+F2', 'Rename all selected files by one rule'],
      ['Ctrl+Q', 'Quick preview of the file under the cursor, in the other panel'],
      [`${window.api.platform === 'darwin' ? '⌘' : 'Ctrl'}+K`, 'Connect to an SFTP or FTP server'],
    ],
  ],
  [
    'Comparing',
    [
      ['F9', 'Compare the two panels, the two files under the cursors, or two or three selected files'],
      ['Shift+F9', 'Sync the two folders'],
      ['F7 / F8 in a comparison', 'Previous / next difference'],
      [`${mod}+S`, 'Save the side you are editing'],
      ['Ctrl+Tab', 'Next tab'],
      [`${mod}+W`, 'Close the tab'],
    ],
  ],
];

function Help(): JSX.Element {
  return (
    <Modal title="Keyboard shortcuts" onClose={close} wide>
      <div className="help">
        {HELP.map(([title, rows]) => (
          <section key={title}>
            <h3>{title}</h3>
            {rows.map(([key, what]) => (
              <div key={key}>
                <kbd>{key}</kbd>
                <span>{what}</span>
              </div>
            ))}
          </section>
        ))}
      </div>
      <p className="note">On a Mac laptop keyboard, hold fn with the F keys, or click the buttons along the bottom.</p>
      <div className="buttons">
        <button className="primary" onClick={close}>
          Close
        </button>
      </div>
    </Modal>
  );
}

export function Overlays(): JSX.Element | null {
  const o = useStore((s) => s.overlay);
  return o === 'about' ? <About /> : o === 'settings' ? <SettingsView /> : o === 'help' ? <Help /> : null;
}
