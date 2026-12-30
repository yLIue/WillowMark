import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { includeHiddenHeading } from './live-preview';
import { plainText } from './plain-text';
import { cellSelection } from './table';

// 和 CodeMirror 一样，多选时忽略空光标。全是光标时按行复制，同一行只取一次。
function copyRanges(state: EditorState) {
  const selected = state.selection.ranges.filter(range => !range.empty);
  if (selected.length) return selected;
  const lines = state.selection.ranges.map(range => state.doc.lineAt(range.head));
  return lines.filter((line, i) => !i || line.from !== lines[i - 1].from);
}

export function setupClipboard(view: EditorView) {
  let original = false;
  // 仅接管编辑区的 copy，不影响剪切、拖放和查找输入框。
  view.contentDOM.addEventListener('copy', event => {
    if (!event.clipboardData || event.defaultPrevented) return;
    const { state } = view;
    const input = event.target;
    let text: string;
    if (original) {
      if (!view.hasFocus || input instanceof HTMLTextAreaElement) return;
      const selected = state.selection.ranges.filter(range => !range.empty);
      const ranges = selected.map(range => includeHiddenHeading(state, range));
      // 选区无需扩展时交给 CodeMirror，保留无选区时的整行复制行为。
      if (ranges.every((range, i) => range === selected[i])) return;
      text = ranges.map(({ from, to }) => state.sliceDoc(from, to)).join(state.lineBreak);
    } else if (input instanceof HTMLTextAreaElement) {
      const cell = cellSelection(state, input);
      if (!cell) return;
      text = plainText(state, [cell]);
    } else {
      if (!view.hasFocus) return;
      text = plainText(state, copyRanges(state));
    }
    event.preventDefault();
    event.clipboardData.clearData();
    event.clipboardData.setData('text/plain', text);
  }, true);

  // 同步触发原有的复制流程，沿用 CodeMirror 的多选、整行复制和粘贴行为。
  return function copyMarkdown() {
    original = true;
    try {
      view.dom.ownerDocument.execCommand('copy');
    } finally {
      original = false;
    }
  };
}
