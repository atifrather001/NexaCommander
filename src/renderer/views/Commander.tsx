import { useEffect, useRef, useState } from 'react';
import { run, runCommandLine } from '../commands';
import { refresh, type Side, useStore } from '../store';
import { Panel } from './Panel';
import { QuickView } from './QuickView';

const KEYS: [string, string, string][] = [
  ['F1', 'Help', 'help'],
  ['F2', 'Rename', 'rename'],
  ['F3', 'View', 'view'],
  ['F4', 'Edit', 'edit'],
  ['F5', 'Copy', 'copy'],
  ['F6', 'Move', 'move'],
  ['F7', 'New Folder', 'mkdir'],
  ['F8', 'Delete', 'delete'],
  ['F9', 'Compare', 'compare'],
  ['F10', 'Quit', 'quit'],
];

export function Commander({ visible }: { visible: boolean }): JSX.Element {
  const path = useStore((s) => s.panels[s.side].path);
  const side = useStore((s) => s.side);
  const blocked = useStore((s) => !!s.dialog || !!s.overlay);
  const quick = useStore((s) => s.quick);
  const [line, setLine] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const past = useRef<string[]>([]);
  const at = useRef(0);

  // Folders refresh on their own when something in them changes.
  useEffect(() => window.api.onChanged((panel) => void refresh(panel as Side)), []);

  // Keep the keyboard on the active panel whenever nothing else needs it.
  useEffect(() => {
    if (!visible || blocked) return;
    const el = root.current?.querySelector<HTMLElement>(`.panel[data-side="${side}"]`);
    if (el && !el.contains(document.activeElement) && document.activeElement?.tagName !== 'INPUT') el.focus();
  }, [visible, blocked, side, path]);

  return (
    <div className="commander" ref={root} style={{ display: visible ? undefined : 'none' }}>
      <div className="panels">
        {quick && side === 'right' ? <QuickView /> : <Panel side="left" />}
        {quick && side === 'left' ? <QuickView /> : <Panel side="right" />}
      </div>
      <div className="cmdline">
        <label htmlFor="cmdline" title={path}>
          {path.length > 48 ? `…${path.slice(-47)}` : path}
          {'>'}
        </label>
        <input
          id="cmdline"
          value={line}
          spellCheck={false}
          placeholder="Type a command to run in this folder, or cd to change folder"
          onChange={(e) => setLine(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' && line.trim()) {
              past.current.push(line);
              at.current = past.current.length;
              void runCommandLine(line);
              setLine('');
            } else if (e.key === 'ArrowUp' && at.current > 0) setLine(past.current[--at.current]!);
            else if (e.key === 'ArrowDown') setLine(past.current[++at.current] ?? ((at.current = past.current.length), ''));
            else if (e.key === 'Escape' || (e.key === 'Tab' && !line)) {
              e.preventDefault();
              setLine('');
              root.current?.querySelector<HTMLElement>(`.panel[data-side="${side}"]`)?.focus();
            }
          }}
        />
      </div>
      <div className="fkeys">
        {KEYS.map(([key, label, command]) => (
          <button key={key} onClick={() => run(command)}>
            <kbd>{key}</kbd>
            <span>{label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
