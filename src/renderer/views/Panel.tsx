import { ArrowUp, ChevronDown, File, FileArchive, FileCode, FileImage, FileText, Folder, FolderUp, HardDrive, Home, Link2, Network, Plug, RefreshCw, Server, Star } from 'lucide-react';
import { type KeyboardEvent, memo, useEffect, useMemo, useRef, useState } from 'react';
import { baseName, fileKind, formatDate, formatSize, isRemotePath, isZipName, maskMatcher, splitArchive, splitRemote } from '@shared/paths';
import type { Entry, Place } from '@shared/types';
import { activate, run } from '../commands';
import { VList, type VListHandle } from '../lib/VList';
import { driveLabel, get, goHistory, goUp, isUp, loadDrives, navigate, other, refresh, resort, saveSettings, type Side, type SortKey, toast, useStore } from '../store';

function Icon({ e }: { e: Entry }): JSX.Element {
  const p = { size: 15, strokeWidth: 1.8 };
  if (isUp(e)) return <FolderUp {...p} className="ic-dir" />;
  if (e.isDir) return <Folder {...p} className="ic-dir" fill="currentColor" fillOpacity={0.25} />;
  if (e.isLink) return <Link2 {...p} />;
  if (isZipName(e.name)) return <FileArchive {...p} className="ic-zip" />;
  const kind = fileKind(e.name);
  if (kind === 'image') return <FileImage {...p} className="ic-img" />;
  if (kind === 'text') return /\.(txt|md|log)$/i.test(e.name) ? <FileText {...p} /> : <FileCode {...p} className="ic-code" />;
  return <File {...p} />;
}

/** Breadcrumbs: every folder on the way to the current one. */
function crumbs(path: string): { label: string; path: string }[] {
  const r = splitRemote(path);
  if (r) {
    const out = [{ label: `${r.user ? `${r.user}@` : ''}${r.host}`, path: `${r.root}/` }];
    let acc = r.root;
    for (const part of r.path.split('/').filter(Boolean)) out.push({ label: part, path: (acc = `${acc}/${part}`) });
    return out;
  }
  const a = splitArchive(path);
  const real = a ? a.zip : path;
  const win = /^[a-zA-Z]:/.test(real);
  const sep = win ? '\\' : '/';
  const parts = real.split(/[\\/]/).filter(Boolean);
  const out: { label: string; path: string }[] = win ? [] : [{ label: '/', path: '/' }];
  let acc = win ? '' : '';
  parts.forEach((part, i) => {
    acc = win ? (i === 0 ? `${part}\\` : acc.endsWith('\\') ? acc + part : `${acc}\\${part}`) : `${acc}${sep}${part}`;
    out.push({ label: part, path: acc });
  });
  if (a) {
    out[out.length - 1]!.path = `${a.zip}::`;
    let inner = '';
    for (const part of a.inner.split('/').filter(Boolean)) {
      inner = inner ? `${inner}/${part}` : part;
      out.push({ label: part, path: `${a.zip}::${inner}` });
    }
  }
  return out;
}

const Row = memo(function Row({ e, index, cursor, selected, size, onDown, onOpen }: { e: Entry; index: number; cursor: boolean; selected: boolean; size?: number; onDown: (i: number, ev: React.MouseEvent) => void; onOpen: (i: number) => void }) {
  return (
    <div className={`row${cursor ? ' cursor' : ''}${selected ? ' selected' : ''}${e.hidden ? ' dim' : ''}`} onMouseDown={(ev) => onDown(index, ev)} onDoubleClick={() => onOpen(index)} data-name={e.name}>
      <span className="c-name">
        <Icon e={e} />
        <span className="nm">{e.name}</span>
      </span>
      <span className="c-size">{isUp(e) ? '' : e.isDir ? (size !== undefined ? formatSize(size) : 'Folder') : formatSize(e.size)}</span>
      <span className="c-date">{formatDate(e.mtime)}</span>
    </div>
  );
});

export function Panel({ side }: { side: Side }): JSX.Element {
  const p = useStore((s) => s.panels[side]);
  const active = useStore((s) => s.side === side);
  const fontSize = useStore((s) => s.settings.fontSize);
  const bookmarks = useStore((s) => s.settings.bookmarks);
  const servers = useStore((s) => s.settings.servers ?? []);
  const drives = useStore((s) => s.drives);
  const label = driveLabel(p.path, drives);
  const list = useRef<VListHandle>(null);
  const [editing, setEditing] = useState(false);
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const typed = useRef({ text: '', at: 0 });
  const rowH = fontSize + 11;
  const setPanel = get().setPanel;

  useEffect(() => list.current?.scrollTo(p.cursor), [p.cursor, p.entries]);
  useEffect(() => {
    if (!menu && !places) return;
    const close = (): void => {
      setMenu(null);
      setPlaces(null);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('blur', close);
    };
  }, [menu, places]);

  const focus = (): void => {
    if (!active) get().set({ side });
  };
  const move = (to: number, select = false): void => {
    const cursor = Math.max(0, Math.min(p.entries.length - 1, to));
    if (!select) return setPanel(side, { cursor });
    // Shift+arrows mark everything passed over.
    const selected = new Set(p.selected);
    const [a, b] = cursor > p.cursor ? [p.cursor, cursor - 1] : [cursor + 1, p.cursor];
    for (let i = a; i <= b; i++) if (!isUp(p.entries[i])) selected.add(p.entries[i]!.name);
    setPanel(side, { cursor, selected });
  };
  const toggle = (i: number, step: boolean): void => {
    const e = p.entries[i];
    const selected = new Set(p.selected);
    if (e && !isUp(e)) selected.has(e.name) ? selected.delete(e.name) : selected.add(e.name);
    setPanel(side, { selected, cursor: step ? Math.min(p.entries.length - 1, i + 1) : i });
  };
  const measure = (i: number): void => {
    const e = p.entries[i];
    if (!e?.isDir || isUp(e) || p.archive) return;
    void window.api.dirSize(e.path).then((n) => {
      const now = get().panels[side];
      if (now.path === p.path) setPanel(side, { sizes: { ...now.sizes, [e.name]: n } });
    });
  };
  const selectByMask = (add: boolean): void => {
    get().set({
      dialog: {
        type: 'prompt',
        title: add ? 'Select files' : 'Unselect files',
        label: 'Names matching:',
        value: '*.*',
        ok: add ? 'Select' : 'Unselect',
        note: 'Use * and ?. Separate several patterns with a semicolon, such as *.jpg;*.png',
        onOk: (mask) => {
          const now = get().panels[side];
          const match = maskMatcher(mask === '*.*' ? '*' : mask, false);
          const selected = new Set(now.selected);
          for (const e of now.entries) if (!isUp(e) && match(e.name)) add ? selected.add(e.name) : selected.delete(e.name);
          setPanel(side, { selected });
        },
      },
    });
  };

  const onDown = (i: number, ev: React.MouseEvent): void => {
    focus();
    const e = p.entries[i];
    if (!e) return;
    if (ev.button === 2) {
      if (!p.selected.has(e.name)) setPanel(side, { cursor: i, selected: new Set() });
      else setPanel(side, { cursor: i });
      setMenu({ x: ev.clientX, y: ev.clientY });
      return;
    }
    if (ev.ctrlKey || ev.metaKey) return toggle(i, false);
    if (ev.shiftKey) {
      const selected = new Set(p.selected);
      for (let k = Math.min(i, p.cursor); k <= Math.max(i, p.cursor); k++) if (!isUp(p.entries[k])) selected.add(p.entries[k]!.name);
      return setPanel(side, { cursor: i, selected });
    }
    setPanel(side, { cursor: i, selected: p.selected.size && !p.selected.has(e.name) ? new Set() : p.selected });
  };
  const onOpen = (i: number): void => {
    const e = p.entries[i];
    if (e) activate(side, e);
  };

  const onKey = (ev: KeyboardEvent<HTMLDivElement>): void => {
    if (editing || (ev.target as HTMLElement).tagName === 'INPUT') return;
    const mod = ev.ctrlKey || ev.metaKey;
    const page = list.current?.pageSize() ?? 20;
    const cur = p.entries[p.cursor];
    let handled = true;
    switch (ev.key) {
      case 'ArrowDown':
        move(p.cursor + 1, ev.shiftKey);
        break;
      case 'ArrowUp':
        move(p.cursor - 1, ev.shiftKey);
        break;
      case 'PageDown':
        move(p.cursor + page, ev.shiftKey);
        break;
      case 'PageUp':
        move(p.cursor - page, ev.shiftKey);
        break;
      case 'Home':
        move(0, ev.shiftKey);
        break;
      case 'End':
        move(p.entries.length - 1, ev.shiftKey);
        break;
      case 'ArrowLeft':
        if (ev.altKey) goHistory(side, -1);
        else handled = false;
        break;
      case 'ArrowRight':
        if (ev.altKey) goHistory(side, 1);
        else handled = false;
        break;
      case 'Enter':
        if (cur) activate(side, cur);
        break;
      case 'Backspace':
        goUp(side);
        break;
      case 'Tab':
        // With the quick preview open there is no second list to go to, so Tab closes the preview.
        get().set(get().quick ? { quick: false } : { side: other(side) });
        break;
      case 'Insert':
        toggle(p.cursor, true);
        break;
      case ' ':
        if (typed.current.text && Date.now() - typed.current.at < 900) {
          handled = false;
          break;
        }
        measure(p.cursor);
        toggle(p.cursor, false);
        break;
      case 'Delete':
        run(ev.shiftKey ? 'deleteForGood' : 'delete');
        break;
      case 'Escape':
        setPanel(side, { selected: new Set() });
        break;
      default:
        handled = false;
    }
    if (!handled && mod && !ev.altKey) {
      handled = true;
      const k = ev.key.toLowerCase();
      if (k === 'a') setPanel(side, { selected: new Set(p.entries.filter((e) => !isUp(e)).map((e) => e.name)) });
      else if (k === 'l') setEditing(true);
      else if (k === 'd') run('bookmark');
      else if (k === '\\' || k === '/') void navigate(side, crumbs(p.path)[0]!.path);
      else if (k === 'c' && ev.shiftKey && cur) {
        window.api.copyText(cur.path);
        toast('Path copied.');
      } else handled = false;
    }
    if (!handled && !mod && !ev.altKey) {
      if (ev.code === 'NumpadAdd') {
        selectByMask(true);
        handled = true;
      } else if (ev.code === 'NumpadSubtract') {
        selectByMask(false);
        handled = true;
      } else if (ev.code === 'NumpadMultiply') {
        setPanel(side, { selected: new Set(p.entries.filter((e) => !isUp(e) && !p.selected.has(e.name)).map((e) => e.name)) });
        handled = true;
      } else if (ev.key.length === 1) {
        // Typing letters jumps to the first name that starts with them.
        const t = typed.current;
        t.text = Date.now() - t.at < 900 ? t.text + ev.key.toLowerCase() : ev.key.toLowerCase();
        t.at = Date.now();
        const i = p.entries.findIndex((e) => e.name.toLowerCase().startsWith(t.text));
        if (i >= 0) setPanel(side, { cursor: i });
        handled = true;
      }
    }
    if (handled) ev.preventDefault();
  };

  const stats = useMemo(() => {
    const real = p.entries.filter((e) => !isUp(e));
    const sel = real.filter((e) => p.selected.has(e.name));
    const bytes = (list: Entry[]): number => list.reduce((n, e) => n + (e.isDir ? (p.sizes[e.name] ?? 0) : e.size), 0);
    const files = real.filter((e) => !e.isDir).length;
    return sel.length ? `${sel.length} of ${real.length} selected, ${formatSize(bytes(sel))}` : `${files} file${files === 1 ? '' : 's'}, ${real.length - files} folder${real.length - files === 1 ? '' : 's'}, ${formatSize(bytes(real))}`;
  }, [p.entries, p.selected, p.sizes]);

  const head = (key: SortKey, label: string, cls: string): JSX.Element => (
    <button className={cls} onClick={() => resort(side, key)} title={`Sort by ${label.toLowerCase()}`}>
      {label}
      {p.sortKey === key && <span className="arrow">{p.sortDir === 1 ? '▲' : '▼'}</span>}
    </button>
  );
  const starred = bookmarks.includes(p.path);
  const cur = p.entries[p.cursor];
  const menuItem = (label: string, command: string, key?: string): JSX.Element => (
    <button
      onMouseDown={(e) => {
        e.stopPropagation();
        setMenu(null);
        run(command);
      }}
    >
      <span>{label}</span>
      <kbd>{key}</kbd>
    </button>
  );

  return (
    <section className={`panel${active ? ' active' : ''}`} data-side={side} tabIndex={0} onKeyDown={onKey} onMouseDown={focus} onContextMenu={(e) => e.preventDefault()} ref={(n) => active && n && !n.contains(document.activeElement) && document.activeElement === document.body && n.focus()}>
      <div className="pathbar">
        <button
          className="icon-btn"
          title="Drives and favourites"
          aria-label="Drives and favourites"
          onMouseDown={(e) => {
            e.stopPropagation();
            if (places) return setPlaces(null);
            void loadDrives().then(setPlaces);
          }}
        >
          <HardDrive size={15} />
          {label && <span className="drive-label" title={`${p.path.slice(0, 2)} is ${label}`}>{label}</span>}
          <ChevronDown size={12} />
        </button>
        {editing ? (
          <input
            className="path-input"
            autoFocus
            defaultValue={p.path}
            aria-label="Folder path"
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => setEditing(false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void navigate(side, e.currentTarget.value.trim()).then(() => setEditing(false));
              if (e.key === 'Escape') setEditing(false);
              e.stopPropagation();
            }}
          />
        ) : (
          <div className="crumbs" ref={(n) => void (n && (n.scrollLeft = n.scrollWidth))} onDoubleClick={() => setEditing(true)} title="Double-click to type a path">
            {crumbs(p.path).map((c, i, all) => (
              <button key={c.path} className={i === all.length - 1 ? 'last' : ''} onClick={() => void navigate(side, c.path)}>
                {c.label}
              </button>
            ))}
          </div>
        )}
        <button className="icon-btn" title="Up one folder (Backspace)" aria-label="Up one folder" onClick={() => goUp(side)}>
          <ArrowUp size={15} />
        </button>
        <button className={`icon-btn${starred ? ' on' : ''}`} title={starred ? 'Remove from favourites' : 'Add to favourites'} aria-label="Favourite" onClick={() => (focus(), get().set({ side }), run('bookmark'))}>
          <Star size={15} fill={starred ? 'currentColor' : 'none'} />
        </button>
        <button className="icon-btn" title="Refresh" aria-label="Refresh" onClick={() => void refresh(side)}>
          <RefreshCw size={14} />
        </button>
        {places && (
          <div className="popup places" onMouseDown={(e) => e.stopPropagation()}>
            {bookmarks.length > 0 && <div className="popup-head">Favourites</div>}
            {bookmarks.map((b) => (
              <button key={b} onClick={() => (setPlaces(null), void navigate(side, b))}>
                <Star size={14} /> <span>{baseName(b) || b}</span> <em>{b}</em>
              </button>
            ))}
            <div className="popup-head">Servers</div>
            {servers.map((sv) => (
              <button
                key={sv.url}
                onClick={async () => {
                  setPlaces(null);
                  // Already signed in: go straight there. Otherwise ask for the password.
                  const root = splitRemote(sv.url)?.root;
                  if (root && (await window.api.connected()).includes(root)) void navigate(side, sv.url);
                  else get().set({ dialog: { type: 'connect', side, url: sv.url } });
                }}
                onContextMenu={() => void saveSettings({ servers: servers.filter((x) => x.url !== sv.url) }).then(() => toast('Removed from the list.'))}
                title="Right-click to remove from this list"
              >
                <Server size={14} /> <span>{sv.name}</span> <em>{sv.url}</em>
              </button>
            ))}
            <button onClick={() => (setPlaces(null), get().set({ dialog: { type: 'connect', side } }))}>
              <Plug size={14} /> <span>Connect to Server…</span> <em>SFTP or FTP</em>
            </button>
            <div className="popup-head">Places</div>
            {places.map((pl) => (
              <button key={pl.path} onClick={() => (setPlaces(null), void navigate(side, pl.path))}>
                {pl.kind === 'home' ? <Home size={14} /> : pl.kind === 'drive' ? pl.network ? <Network size={14} /> : <HardDrive size={14} /> : <Folder size={14} />} <span>{pl.name}</span>
                {pl.label && <em>{pl.label}</em>}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="cols">
        {head('name', 'Name', 'c-name')}
        {head('size', 'Size', 'c-size')}
        {head('mtime', 'Modified', 'c-date')}
      </div>
      <VList
        ref={list}
        count={p.entries.length}
        rowHeight={rowH}
        className="files"
        row={(i) => {
          const e = p.entries[i]!;
          return <Row key={e.name} e={e} index={i} cursor={i === p.cursor} selected={p.selected.has(e.name)} size={p.sizes[e.name]} onDown={onDown} onOpen={onOpen} />;
        }}
      />
      <div className="panel-foot">
        <span>{stats}</span>
        <span>{isRemotePath(p.path) ? 'On a server' : p.archive ? 'Zip file (read-only)' : p.free !== undefined ? `${formatSize(p.free)} free` : ''}</span>
      </div>
      {menu && cur && (
        <div className="popup ctx" style={{ left: Math.min(menu.x, window.innerWidth - 240), top: Math.min(menu.y, window.innerHeight - 330) }} onMouseDown={(e) => e.stopPropagation()}>
          {menuItem('View', 'view', 'F3')}
          {menuItem('Edit', 'edit', 'F4')}
          {menuItem('Compare', 'compare', 'F9')}
          <hr />
          {menuItem('Copy…', 'copy', 'F5')}
          {menuItem('Move…', 'move', 'F6')}
          {menuItem('Rename', 'rename', 'F2')}
          {menuItem('Delete', 'delete', 'F8')}
          {menuItem('Pack into zip…', 'pack', 'Alt+F5')}
          <hr />
          <button
            onMouseDown={() => {
              setMenu(null);
              if (!p.archive) window.api.reveal(cur.path);
            }}
          >
            <span>{window.api.platform === 'darwin' ? 'Show in Finder' : 'Show in File Explorer'}</span>
          </button>
          <button
            onMouseDown={() => {
              setMenu(null);
              window.api.copyText(cur.path);
              toast('Path copied.');
            }}
          >
            <span>Copy path</span>
          </button>
          {menuItem('Open terminal here', 'terminal')}
        </div>
      )}
    </section>
  );
}
