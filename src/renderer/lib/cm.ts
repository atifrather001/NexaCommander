// CodeMirror setup shared by the text compare, merge, viewer and editor.
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { defaultHighlightStyle, LanguageDescription, syntaxHighlighting } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { Change, diff } from '@codemirror/merge';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { oneDarkHighlightStyle } from '@codemirror/theme-one-dark';
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';

const look = EditorView.theme({
  '&': { height: '100%', fontSize: 'var(--font-size)', backgroundColor: 'var(--bg-list)', color: 'var(--fg)' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.5' },
  '.cm-content': { caretColor: 'var(--accent)' },
  '.cm-gutters': { backgroundColor: 'var(--bg-bar)', color: 'var(--fg-dim)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'var(--hover)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--hover)', color: 'var(--fg)' },
  '&.cm-focused': { outline: 'none' },
  '&.cm-focused .cm-cursor': { borderLeftColor: 'var(--accent)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'var(--select-text) !important' },
  '.cm-panels': { backgroundColor: 'var(--bg-bar)', color: 'var(--fg)' },
  '.cm-panels input, .cm-panels button': { fontSize: '12px' },
});

export interface Editor {
  extensions: Extension[];
  setWrap(view: EditorView, wrap: boolean): void;
  setEditable(view: EditorView, editable: boolean): void;
  setLanguage(view: EditorView, fileName: string): void;
}

export function editor(o: { dark: boolean; wrap: boolean; editable: boolean; onChange?: () => void; extra?: Extension[] }): Editor {
  const wrap = new Compartment();
  const edit = new Compartment();
  const lang = new Compartment();
  const editable = (on: boolean): Extension => [EditorState.readOnly.of(!on), EditorView.editable.of(true)];
  return {
    extensions: [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightActiveLine(),
      history(),
      drawSelection(),
      search({ top: true }),
      highlightSelectionMatches(),
      syntaxHighlighting(o.dark ? oneDarkHighlightStyle : defaultHighlightStyle, { fallback: true }),
      keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
      look,
      EditorView.darkTheme.of(o.dark),
      wrap.of(o.wrap ? EditorView.lineWrapping : []),
      edit.of(editable(o.editable)),
      lang.of([]),
      EditorView.updateListener.of((u) => u.docChanged && o.onChange?.()),
      ...(o.extra ?? []),
    ],
    setWrap: (view, on) => view.dispatch({ effects: wrap.reconfigure(on ? EditorView.lineWrapping : []) }),
    setEditable: (view, on) => view.dispatch({ effects: edit.reconfigure(editable(on)) }),
    setLanguage: (view, fileName) => {
      const found = LanguageDescription.matchFilename(languages, fileName);
      if (!found) return;
      void found.load().then((support) => view.dispatch({ effects: lang.reconfigure(support) }), () => {});
    },
  };
}

/**
 * A diff that can ignore letter case and spaces. The text is simplified first and the positions of the differences
 * are then mapped back to the real text.
 */
export function looseDiff(ignoreCase: boolean, ignoreSpace: boolean): ((a: string, b: string) => readonly Change[]) | undefined {
  if (!ignoreCase && !ignoreSpace) return undefined;
  const simplify = (s: string): { text: string; map: Uint32Array } => {
    const map = new Uint32Array(s.length + 1);
    let out = '';
    let n = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i]!;
      if (ignoreSpace && (c === ' ' || c === '\t')) continue;
      const low = ignoreCase ? c.toLowerCase() : c;
      out += low.length === 1 ? low : c; // a few letters change length in lower case; leave those alone
      map[n++] = i;
    }
    map[n] = s.length;
    return { text: out, map: map.subarray(0, n + 1) };
  };
  return (a, b) => {
    const x = simplify(a);
    const y = simplify(b);
    return diff(x.text, y.text).map((c) => new Change(x.map[c.fromA]!, c.toA > c.fromA ? x.map[c.toA - 1]! + 1 : x.map[c.fromA]!, y.map[c.fromB]!, c.toB > c.fromB ? y.map[c.toB - 1]! + 1 : y.map[c.fromB]!));
  };
}

export const isDark = (theme: string): boolean => theme !== 'light';
