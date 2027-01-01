import { Compartment, EditorState, type Text } from '@codemirror/state';
import {
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { bracketMatching, HighlightStyle, indentOnInput, Language, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { markdownLanguage, pasteURLAsLink } from '@codemirror/lang-markdown';
import { type MarkdownParser, parseCode } from '@lezer/markdown';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { livePreview } from './live-preview';
import { markdownParagraphs, skipParagraphGaps } from './paragraphs';
import { writingKeys } from './writing';

// 原生 Markdown 覆盖普通正文。首次输入 < 时才加载 HTML 和内嵌的 JS、CSS 解析器。
const language = new Compartment();
async function withHTML() {
  const { html } = await import('@codemirror/lang-html');
  const embedded = html({ matchClosingTags: false });
  const parser = (markdownLanguage.parser as MarkdownParser).configure(parseCode({ htmlParser: embedded.language.parser }));
  return new Language(markdownLanguage.data, parser, [embedded.support], 'markdown');
}

let mixed: ReturnType<typeof withHTML> | undefined;
const detectHTML = ViewPlugin.define(view => {
  let loading = false;
  function check(text: Text) {
    if (loading) return;
    for (const part of text) {
      if (!part.includes('<')) continue;
      loading = true;
      (mixed ??= withHTML()).then(extension => {
        if (view.plugin(detectHTML) === plugin) view.dispatch({ effects: language.reconfigure(extension) });
      }, error => {
        loading = false;
        mixed = undefined;
        console.error('内嵌 HTML 加载失败', error);
      });
      break;
    }
  }
  const plugin = {
    update(update: ViewUpdate) {
      if (!loading && update.docChanged) update.changes.iterChanges((_a, _b, _c, _d, text) => check(text));
    },
  };
  check(view.state.doc);
  return plugin;
});

export type EditorHandle = ReturnType<typeof createLiveEditor>;

export function createLiveEditor(
  parent: HTMLElement,
  initialDoc: string,
  onChange: (text: Text) => void,
) {
  const mode = new Compartment();
  const textPreview = [
    livePreview,
    writingKeys,
    pasteURLAsLink,
    EditorView.contentAttributes.of({ 'aria-label': '实时预览编辑器' }),
  ];
  const preview = [textPreview, markdownParagraphs];
  const source = [
    lineNumbers({
      formatNumber(number, { doc }) {
        // CodeMirror 还会用可能超出文档范围的行号测量栏宽。
        if (number <= doc.lines && !/\S/.test(doc.line(number).text)) return '';
        return String(number);
      },
    }),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    syntaxHighlighting(HighlightStyle.define([
      { tag: tags.monospace, class: 'cm-source-code' },
      { tag: tags.strong, class: 'cm-source-strong' },
      { tag: tags.emphasis, class: 'cm-source-em' },
      { tag: [tags.link, tags.url], class: 'cm-source-link' },
      ...[tags.heading1, tags.heading2, tags.heading3, tags.heading4, tags.heading5, tags.heading6]
        .map((tag, index) => ({ tag, class: 'cm-h' + (index + 1) })),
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
    language.of([markdownLanguage, detectHTML]),
    EditorView.lineWrapping,
    skipParagraphGaps,
    EditorView.updateListener.of(update => {
      if (update.docChanged) onChange(update.state.doc);
    }),
  ];

  const commands = keymap.of([...defaultKeymap.filter(binding => binding.key !== 'Mod-/'), ...historyKeymap, ...searchKeymap]);
  const makeState = (doc: string, format: 'markdown' | 'text' = 'markdown'): EditorState =>
    EditorState.create({
      doc,
      selection: { anchor: doc.match(/^#{1,6}[ \t]/)?.[0].length ?? 0 },
      extensions: [...baseExtensions, mode.of(format === 'text' ? textPreview : preview), commands],
    });

  const view = new EditorView({
    state: makeState(initialDoc),
    parent,
  });

  return {
    view,
    getText: () => view.state.doc.toString(),
    setDoc(text: string, format?: 'markdown' | 'text') {
      view.setState(makeState(text, format));
    },
    setMode(enabled: boolean, format: 'markdown' | 'text') {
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
