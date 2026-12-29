import { EditorView } from '@codemirror/view';
import { ExternalLink, Pencil, Save } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { baseName, fileKind } from '@shared/paths';
import type { TextFile } from '@shared/types';
import { type Editor, editor } from '../lib/cm';
import { themeIsDark } from '../themes';
import { type Tab, toast, updateTab, useStore } from '../store';
import { HexView } from './HexCompare';
import { Empty, Tool } from './SessionBar';

/** F3 and F4: a text file in an editor, a picture as a picture, anything else as hex. */
export function FileView({ tab, visible }: { tab: Tab; visible: boolean }): JSX.Element {
  const theme = useStore((s) => s.settings.theme);
  const [wrap, setWrap] = useState(useStore.getState().settings.wordWrap);
  const [file, setFile] = useState<TextFile | null>(null);
  const [wantEdit, setEditing] = useState(tab.kind === 'edit');
  // A Word document is shown as its text only, so there is nothing to save back.
  const editing = wantEdit && !file?.converted;
  const [image, setImage] = useState('');
  const [error, setError] = useState('');
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const ed = useRef<Editor | null>(null);
  const isImage = fileKind(baseName(tab.left)) === 'image';

  useEffect(() => {
    let live = true;
    let url = '';
    if (isImage) {
      window.api.readFile(tab.left).then(
        (bytes) => {
          url = URL.createObjectURL(new Blob([bytes as BlobPart]));
          if (live) setImage(url);
        },
        () => live && setError("The picture couldn't be opened."),
      );
    } else window.api.readText(tab.left).then((f) => live && setFile(f), () => live && setError("The file couldn't be opened."));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [tab.left, isImage]);

  const asText = file && !file.binary;
  useEffect(() => {
    if (!asText || !host.current) return;
    const keep = view.current?.state.doc.toString();
    const e = editor({ dark: themeIsDark(theme), wrap, editable: editing, onChange: () => updateTab(tab.id, { dirty: true }) });
    const v = new EditorView({ doc: keep ?? file.text, extensions: e.extensions, parent: host.current });
    e.setLanguage(v, baseName(file.path));
    view.current = v;
    ed.current = e;
    if (visible) v.focus();
    return () => v.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, asText, theme]);
  useEffect(() => void (view.current && ed.current?.setWrap(view.current, wrap)), [wrap]);
  useEffect(() => void (view.current && ed.current?.setEditable(view.current, editing)), [editing]);
  useEffect(() => {
    if (visible) {
      view.current?.requestMeasure();
      view.current?.focus();
    }
  }, [visible]);

  const save = async (): Promise<void> => {
    if (!view.current || !file || !editing) return;
    const err = await window.api.writeText({ path: file.path, text: view.current.state.doc.toString(), encoding: file.encoding, eol: file.eol });
    if (err) return toast(`It couldn't be saved. ${err}`);
    updateTab(tab.id, { dirty: false });
    toast(`Saved ${baseName(file.path)}.`);
  };

  const bar = (
    <header className="session-bar">
      <div className="toolbar">
        <span className="file-path" title={tab.left}>
          {tab.left}
        </span>
        <span className="grow" />
        {asText && !editing && !file.converted && (
          <Tool onClick={() => setEditing(true)} title="Allow changes (F4)">
            <Pencil size={14} /> Edit
          </Tool>
        )}
        {asText && editing && (
          <Tool onClick={() => void save()} disabled={!tab.dirty} title="Save">
            <Save size={14} /> Save
          </Tool>
        )}
        {asText && (
          <Tool onClick={() => setWrap(!wrap)} on={wrap}>
            Wrap
          </Tool>
        )}
        <Tool onClick={() => void window.api.openPath(tab.left)} title="Open in the program your computer uses for this kind of file">
          <ExternalLink size={14} /> Open Outside
        </Tool>
      </div>
    </header>
  );

  if (file?.binary) {
    return (
      <HexView left={tab.left} visible={visible}>
        {bar}
      </HexView>
    );
  }
  return (
    <div
      className="session"
      style={{ display: visible ? undefined : 'none' }}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          void save();
        } else if (e.key === 'F4' && asText && !editing) setEditing(true);
      }}
    >
      {bar}
      {error ? (
        <Empty>{error}</Empty>
      ) : isImage ? (
        <div className="pic-area fit">
          <div className="pic">{image && <img src={image} alt={baseName(tab.left)} draggable={false} />}</div>
        </div>
      ) : !file ? (
        <Empty>Opening…</Empty>
      ) : (
        <div className="editor-host" ref={host} />
      )}
      <footer className="status">
        {asText && (
          <>
            <span>{file.converted ? `${file.converted}, shown as text only` : editing ? (tab.dirty ? 'Edited, not saved' : 'Editing') : 'Read-only'}</span>
            <span className="grow" />
            <span>
              {file.encoding.toUpperCase().replace('UTF8BOM', 'UTF-8 with BOM').replace('UTF8', 'UTF-8').replace('LATIN1', 'Windows-1252')}, {file.eol === '\n' ? 'LF' : 'CRLF'}
            </span>
          </>
        )}
      </footer>
    </div>
  );
}
