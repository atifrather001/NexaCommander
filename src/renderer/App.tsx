import { Info, Plus, Settings as Gear, X } from 'lucide-react';
import { useEffect } from 'react';
import { run, shellCompare } from './commands';
import { FileView } from './compare/FileView';
import { FolderCompare } from './compare/FolderCompare';
import { HexCompare } from './compare/HexCompare';
import { MergeView3 } from './compare/MergeView3';
import { PictureCompare } from './compare/PictureCompare';
import { TableCompare } from './compare/TableCompare';
import { TextCompare } from './compare/TextCompare';
import { closeTab, get, KIND_LABEL, loadDrives, navigate, type Tab, tabTitle, useStore } from './store';
import { resolveTheme } from './themes';
import { Commander } from './views/Commander';
import { Dialogs } from './views/Dialogs';
import { Overlays } from './views/Overlays';

const FKEYS: Record<string, string> = { F1: 'help', F2: 'rename', F3: 'view', F4: 'edit', F5: 'copy', F6: 'move', F7: 'mkdir', F8: 'delete', F9: 'compare', F10: 'quit' };

function keyCommand(e: KeyboardEvent): string | null {
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (e.key in FKEYS && !mod) {
    if (e.altKey) return e.key === 'F5' ? 'pack' : e.key === 'F7' ? 'find' : null;
    if (e.shiftKey) return e.key === 'F2' ? 'bulkRename' : e.key === 'F4' ? 'newfile' : e.key === 'F9' ? 'sync' : e.key === 'F8' ? 'deleteForGood' : null;
    return FKEYS[e.key]!;
  }
  if (e.ctrlKey && e.key === 'Tab') return 'nexttab';
  if (!mod || e.altKey) return null;
  if (k === 'w') return 'closetab';
  if (k === ',') return 'settings';
  if (k === 'r') return 'refresh';
  if (k === 'u') return 'swap';
  if (k === 'e') return 'mirror';
  if (k === 't') return 'launcher';
  if (k === 'q' && e.ctrlKey) return 'quick';
  if (k === 'm') return 'bulkRename';
  if (k === 'k') return 'connect';
  if ((k === 'h' && e.ctrlKey && window.api.platform !== 'darwin') || (k === '.' && e.metaKey && e.shiftKey)) return 'hidden';
  return null;
}

function Session({ tab, visible }: { tab: Tab; visible: boolean }): JSX.Element | null {
  switch (tab.kind) {
    case 'folder':
      return <FolderCompare tab={tab} visible={visible} />;
    case 'text':
      return <TextCompare tab={tab} visible={visible} />;
    case 'merge':
      return <MergeView3 tab={tab} visible={visible} />;
    case 'table':
      return <TableCompare tab={tab} visible={visible} />;
    case 'hex':
      return <HexCompare tab={tab} visible={visible} />;
    case 'picture':
      return <PictureCompare tab={tab} visible={visible} />;
    case 'view':
    case 'edit':
      return <FileView tab={tab} visible={visible} />;
    default:
      return null;
  }
}

export function App(): JSX.Element | null {
  const ready = useStore((s) => s.ready);
  const tabs = useStore((s) => s.tabs);
  const active = useStore((s) => s.active);
  const toast = useStore((s) => s.toast);
  const settings = useStore((s) => s.settings);

  useEffect(() => {
    void (async () => {
      const settings = await window.api.settings();
      get().set({ settings });
      const home = await window.api.home();
      for (const [side, path] of [['left', settings.leftPath], ['right', settings.rightPath]] as const) {
        if (!(await navigate(side, path || home))) await navigate(side, home);
      }
      get().set({ ready: true });
      window.api.shellReady();
      void loadDrives();
    })();
    const offMenu = window.api.onMenu(run);
    const offShell = window.api.onShellCompare((paths) => void shellCompare(paths));
    const offJob = window.api.onJob((job) => {
      const s = get();
      const rest = s.jobs.filter((j) => j.id !== job.id);
      // A job that finished cleanly just goes away; one with problems stays up to say so.
      const keep = !(job.status === 'done' && !job.errors.length) && job.status !== 'cancelled';
      s.set({ jobs: keep ? [...rest, job] : rest });
    });
    const onKey = (e: KeyboardEvent): void => {
      const s = get();
      const command = keyCommand(e);
      if (!command) return;
      const tab = s.tabs.find((t) => t.id === s.active)!;
      // Inside a comparison the function keys belong to that view (F7/F8 step through differences).
      const global = ['help', 'settings', 'nexttab', 'closetab', 'quit', 'launcher'].includes(command);
      if (!global && (tab.kind !== 'commander' || s.dialog || s.overlay || s.jobs.length)) return;
      if (global && (s.dialog || s.jobs.length) && command !== 'quit') return;
      e.preventDefault();
      run(command);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      offMenu();
      offShell();
      offJob();
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    if (!settings) return;
    const apply = (): void => void (document.documentElement.dataset.theme = resolveTheme(settings.theme));
    apply();
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', apply);
    document.documentElement.style.setProperty('--font-size', `${settings.fontSize}px`);
    return () => media.removeEventListener('change', apply);
  }, [settings]);

  if (!ready) return null;
  const mac = window.api.platform === 'darwin';
  return (
    <div className={`app${mac ? ' mac' : ''}`}>
      <header className="topbar">
        <div className="brand" aria-hidden>
          <img src="./icon.png" alt="" draggable={false} />
          <span>
            Nexa<b>Commander</b>
          </span>
        </div>
        <nav className="tabs" role="tablist" aria-label="Open tabs">
          {tabs.map((t) => (
            <div key={t.id} role="tab" aria-selected={t.id === active} tabIndex={0} className={`tab${t.id === active ? ' active' : ''}`} onClick={() => get().set({ active: t.id })} onKeyDown={(e) => e.key === 'Enter' && get().set({ active: t.id })} title={t.kind === 'commander' ? 'File panels' : `${KIND_LABEL[t.kind]}: ${tabTitle(t)}`}>
              <span className="tab-kind">{t.kind === 'commander' ? '' : `${KIND_LABEL[t.kind].split(' ')[0]}:`}</span>
              <span className="tab-title">
                {tabTitle(t)}
                {t.dirty ? ' •' : ''}
              </span>
              {t.kind !== 'commander' && (
                <button
                  className="tab-x"
                  aria-label={`Close ${tabTitle(t)}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(t.id);
                  }}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          ))}
          <button className="icon-btn new-tab" title="New comparison" aria-label="New comparison" onClick={() => run('launcher')}>
            <Plus size={15} />
          </button>
        </nav>
        <div className="top-actions">
          <button className="icon-btn" title="About NexaCommander" aria-label="About" onClick={() => run('about')}>
            <Info size={17} />
          </button>
          <button className="icon-btn" title="Settings" aria-label="Settings" onClick={() => run('settings')}>
            <Gear size={17} />
          </button>
        </div>
      </header>
      <main>
        {tabs.map((t) => (t.kind === 'commander' ? <Commander key={t.id} visible={t.id === active} /> : <Session key={t.id} tab={t} visible={t.id === active} />))}
      </main>
      <Dialogs />
      <Overlays />
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
