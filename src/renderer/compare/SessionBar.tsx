import { FileText, FolderOpen } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { baseName, parent as parentOf } from '@shared/paths';
import { remember, type Tab, toast, updateTab } from '../store';

type Slot = 'left' | 'right' | 'base';

function PathField({ tab, slot, label, kind }: { tab: Tab; slot: Slot; label: string; kind: 'file' | 'folder' }): JSX.Element {
  const value = tab[slot] ?? '';
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = (v: string): void => {
    const next = v.trim();
    if (next === value) return;
    if (tab.dirty) {
      setText(value);
      return toast('Save or reload your changes before opening another file here.');
    }
    updateTab(tab.id, { [slot]: next });
    const t = { ...tab, [slot]: next };
    if (t.left && t.right && t.kind !== 'commander' && t.kind !== 'view' && t.kind !== 'edit') remember({ kind: t.kind, left: t.left, right: t.right, base: t.base });
  };
  return (
    <div className="path-field">
      <label>
        <span>{label}</span>
        <input value={text} spellCheck={false} placeholder={kind === 'folder' ? 'Choose a folder' : 'Choose a file'} onChange={(e) => setText(e.target.value)} onBlur={() => commit(text)} onKeyDown={(e) => e.key === 'Enter' && commit(text)} />
      </label>
      <button
        className="icon-btn"
        title="Browse…"
        aria-label={`Browse for the ${label.toLowerCase()} ${kind}`}
        onClick={() => void window.api.pick(kind, value ? (kind === 'file' ? (parentOf(value) ?? undefined) : value) : undefined).then((p) => p && commit(p))}
      >
        <FolderOpen size={15} />
      </button>
    </div>
  );
}

export function SessionBar({ tab, kind, slots, children }: { tab: Tab; kind: 'file' | 'folder'; slots: [Slot, string][]; children?: ReactNode }): JSX.Element {
  return (
    <header className="session-bar">
      <div className="paths">
        {slots.map(([slot, label]) => (
          <PathField key={slot} tab={tab} slot={slot} label={label} kind={kind} />
        ))}
      </div>
      {children && <div className="toolbar">{children}</div>}
    </header>
  );
}

export function Tool({ onClick, title, children, on, disabled }: { onClick: () => void; title?: string; children: ReactNode; on?: boolean; disabled?: boolean }): JSX.Element {
  // The button acts the moment it is pressed, not on release, so a click still counts when the mouse moves a little
  // or the view underneath redraws between press and release. Keyboard presses arrive as a click with no detail.
  return (
    <button
      className={`tool${on ? ' on' : ''}${on === undefined ? '' : ' toggle'}`}
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (e.button !== 0 || disabled) return;
        e.preventDefault();
        onClick();
      }}
      onClick={(e) => e.detail === 0 && onClick()}
      title={title}
      disabled={disabled}
      aria-pressed={on}
    >
      {on !== undefined && <span className="tog" aria-hidden />}
      {children}
    </button>
  );
}

export const Empty = ({ children }: { children: ReactNode }): JSX.Element => <div className="empty-state">{children}</div>;

/** "Report": saves the comparison as a web page, or prints it (which is also how to get a PDF). */
export function ReportTool({ make, disabled }: { make: () => { name: string; html: string } | null; disabled?: boolean }): JSX.Element {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  // A press anywhere else, or Escape, closes the little menu.
  useEffect(() => {
    if (!open) return;
    const away = (e: Event): void => void (e instanceof KeyboardEvent ? e.key === 'Escape' && setOpen(false) : !box.current?.contains(e.target as Node) && setOpen(false));
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', away, true);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', away, true);
    };
  }, [open]);
  const act = (how: 'save' | 'print'): void => {
    setOpen(false);
    const r = make();
    if (!r) return;
    if (how === 'save') void window.api.saveReport(r.name, r.html).then((path) => path && toast(`Report saved as ${baseName(path)}.`));
    else void window.api.printReport(r.html).then((err) => err && toast(`The report wasn't printed: ${err}`));
  };
  return (
    <span className="report-tool" ref={box}>
      <Tool onClick={() => setOpen((v) => !v)} disabled={disabled} title="Save or print this comparison">
        <FileText size={14} /> Report
      </Tool>
      {open && (
        <div className="popup report-menu" role="menu">
          <button role="menuitem" onClick={() => act('save')}>
            <span>Save as a web page…</span>
          </button>
          <button role="menuitem" onClick={() => act('print')}>
            <span>Print, or save as PDF…</span>
          </button>
        </div>
      )}
    </span>
  );
}
