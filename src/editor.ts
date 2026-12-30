import { Compartment, EditorState } from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { bracketMatching, HighlightStyle, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { markdown, markdownLanguage, pasteURLAsLink } from '@codemirror/lang-markdown';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { livePreview } from './live-preview';
import { markdownParagraphs, skipParagraphGaps } from './paragraphs';
import { writingKeys } from './writing';

export interface EditorHandle {
  view: EditorView;
  getText(): string;
  setDoc(text: string): void;
  setMode(source: boolean, format: 'markdown' | 'text'): void;
  focus(): void;
  reveal(pos: number): void;
  destroy(): void;
}

export function createLiveEditor(
  parent: HTMLElement,
  initialDoc: string,
  onChange: (text: string) => void,
): EditorHandle {
  const mode = new Compartment();
  const textPreview = [
    livePreview,
    writingKeys,
    pasteURLAsLink,
    EditorView.contentAttributes.of({ 'aria-label': '实时预览编辑器' }),
  ];
  const preview = [textPreview, markdownParagraphs];
  const source = [
    lineNumbers(),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    syntaxHighlighting(HighlightStyle.define([
      { tag: tags.monospace, class: 'cm-source-code' },
      { tag: tags.heading1, class: 'cm-h1' },
      { tag: tags.heading2, class: 'cm-h2' },
      { tag: tags.heading3, class: 'cm-h3' },
      { tag: tags.heading4, class: 'cm-h4' },
      { tag: tags.heading5, class: 'cm-h5' },
      { tag: tags.heading6, class: 'cm-h6' },
    ])),
    EditorView.editorAttributes.of({ class: 'is-source' }),
    EditorView.contentAttributes.of({ 'aria-label': 'Markdown 源码', spellcheck: 'false' }),
  ];
  const baseExtensions = [
    EditorState.allowMultipleSelections.of(true),
    history(),
    drawSelection(),
    dropCursor(),
    highlightSpecialChars(),
    indentOnInput(),
    bracketMatching(),
    highlightSelectionMatches(),
    markdown({ base: markdownLanguage, addKeymap: false, pasteURLAsLink: false }),
    EditorView.lineWrapping,
    skipParagraphGaps,
    mode.of(preview),
    keymap.of([...defaultKeymap.filter(binding => binding.key !== 'Mod-/'), ...historyKeymap, ...searchKeymap]),
  ];

  const makeState = (doc: string): EditorState =>
    EditorState.create({
      doc,
      selection: { anchor: doc.match(/^#{1,6}[ \t]/)?.[0].length ?? 0 },
      extensions: [
        ...baseExtensions,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onChange(update.state.doc.toString());
        }),
      ],
    });

  const view = new EditorView({
    state: makeState(initialDoc),
    parent,
  });

  return {
    view,
    getText: () => view.state.doc.toString(),
    setDoc(text: string) {
      view.setState(makeState(text));
    },
    setMode(enabled, format) {
      const next = enabled ? source : format === 'text' ? textPreview : preview;
      if (mode.get(view.state) !== next) {
        view.dispatch({ effects: mode.reconfigure(next), scrollIntoView: true });
      }
    },
    focus() {
      view.focus();
    },
    reveal(pos: number) {
      view.dispatch({
        selection: { anchor: pos },
        effects: EditorView.scrollIntoView(pos, { y: 'center' }),
      });
      view.focus();
    },
    destroy() {
      view.destroy();
    },
  };
}
