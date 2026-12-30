import { EditorSelection, EditorState, StateField } from '@codemirror/state';
import type { Range, StateCommand } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import { Decoration, EditorView, keymap } from '@codemirror/view';

// 表格、列表和引用先由各自的回车命令处理。只有顶层正文需要空行分段。
const splitParagraph: StateCommand = ({ state, dispatch }) => {
  const tree = syntaxTree(state);
  for (const { from, to } of state.selection.ranges) {
    const line = state.doc.lineAt(from);
    if (!line.length) return false;
    let node = tree.resolve(from, from === line.from ? 1 : -1);
    while (node.parent && !node.parent.type.isTop) node = node.parent;
    if (node.name !== 'Paragraph' || to > node.to) return false;
  }
  dispatch(state.update(state.replaceSelection('\n\n'), {
    annotations: isolateHistory.of('full'),
    userEvent: 'input.type',
    scrollIntoView: true,
  }));
  return true;
};

const gap = Decoration.line({ class: 'cm-paragraph-gap' });
const boundary = Decoration.mark({});

function paragraphGaps(state: EditorState) {
  const lines: Range<Decoration>[] = [];
  const boundaries: Range<Decoration>[] = [];
  for (let block = syntaxTree(state).topNode.firstChild; block; block = block.nextSibling) {
    if (block.name !== 'Paragraph' && !block.name.startsWith('ATXHeading')) continue;
    const end = block.to;
    if (state.doc.sliceString(end, end + 2) !== '\n\n') continue;
    lines.push(gap.range(end + 1));
    // 预览里跨段移动和删除只走一步，源码仍保留两个独立的换行符。
    boundaries.push(boundary.range(end, end + 2));
  }
  return { lines: Decoration.set(lines), boundaries: Decoration.set(boundaries) };
}

const gaps = StateField.define<ReturnType<typeof paragraphGaps>>({
  create: paragraphGaps,
  update(value, tr) {
    return tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state)
      ? paragraphGaps(tr.state) : value;
  },
  provide: field => [
    EditorView.decorations.from(field, value => value.lines),
    EditorView.atomicRanges.of(view => view.state.field(field).boundaries),
  ],
});

// 切回预览或编辑后，原地保留的光标不会经过 atomicRanges。按新状态跳过分隔行。
export const skipParagraphGaps = EditorState.transactionFilter.of(tr => {
  const field = tr.state.field(gaps, false);
  if (!field?.boundaries.size) return tr;
  const selection = tr.newSelection;
  const ranges = selection.ranges.map(range => {
    if (!range.empty) return range;
    const pos = range.head;
    let cursor = range;
    field.boundaries.between(pos, pos, (from, to) => {
      if (from < pos && pos < to) cursor = EditorSelection.cursor(to);
    });
    return cursor;
  });
  if (ranges.every((range, i) => range === selection.ranges[i])) return tr;
  return [tr, { selection: EditorSelection.create(ranges, selection.mainIndex), sequential: true }];
});

// Shift+Enter 沿用 CodeMirror 的单次换行。
export const markdownParagraphs = [gaps, keymap.of([{ key: 'Enter', run: splitParagraph }])];
