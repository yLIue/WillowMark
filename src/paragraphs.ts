import { EditorSelection, EditorState, StateField } from '@codemirror/state';
import type { Range, StateCommand, Text } from '@codemirror/state';
import type { SyntaxNodeRef } from '@lezer/common';
import { isolateHistory } from '@codemirror/commands';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { Decoration, type DecorationSet, EditorView, keymap } from '@codemirror/view';
import { previewWindow } from './preview-range';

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

// 按粘贴后的语法判断上下文。只补顶层正文的软换行，跳过代码、列表和跨行标记。
const pasteParagraphs = EditorState.transactionFilter.of(tr => {
  if (!tr.isUserEvent('input.paste')) return tr;
  const changes: { from: number; insert: string }[] = [];
  tr.changes.iterChanges((_a, _b, from, to, inserted) => {
    if (inserted.lines < 2) return;
    const tree = ensureSyntaxTree(tr.state, to) ?? markdownLanguage.parser.parse(tr.newDoc.toString());
    let pos = from, previousHasText = false;
    for (const line of inserted.iterLines()) {
      const hasText = !!line.trim();
      if (previousHasText && hasText) {
        const node = tree.resolve(pos - 1);
        if (node.name === 'Paragraph' && node.parent?.type.isTop) {
          changes.push({ from: pos, insert: '\n' });
        }
      }
      previousHasText = hasText;
      pos += line.length + 1;
    }
  }, true);
  // 和原粘贴合并，沿用多光标分行、选区映射和一次撤销。
  return changes.length ? [tr, { changes, sequential: true }] : tr;
});

const gap = Decoration.line({ class: 'cm-paragraph-gap' });
const boundary = Decoration.mark({});

export function hasParagraphGap(doc: Text, block: SyntaxNodeRef) {
  return (block.name === 'Paragraph' || block.name.startsWith('ATXHeading'))
    && block.node.parent?.type.isTop
    && doc.sliceString(block.to, block.to + 2) === '\n\n';
}

export function paragraphGaps(state: EditorState, from = 0, to = state.doc.length) {
  const lines: Range<Decoration>[] = [];
  const boundaries: Range<Decoration>[] = [];
  for (let block = syntaxTree(state).topNode.childAfter(from); block && block.from <= to; block = block.nextSibling) {
    if (!hasParagraphGap(state.doc, block)) continue;
    const end = block.to;
    lines.push(gap.range(end + 1));
    // 预览里跨段移动和删除只走一步，源码仍保留两个独立的换行符。
    boundaries.push(boundary.range(end, end + 2));
  }
  return { lines, boundaries };
}

export const gaps = StateField.define<{ lines: DecorationSet; boundaries: DecorationSet }>({
  create(state) {
    const { lines, boundaries } = paragraphGaps(state);
    return { lines: Decoration.set(lines), boundaries: Decoration.set(boundaries) };
  },
  update(value, tr) {
    if (!tr.docChanged && syntaxTree(tr.startState) === syntaxTree(tr.state)) return value;
    const { from, to } = tr.state.field(previewWindow)!;
    const { lines, boundaries } = paragraphGaps(tr.state, from, to);
    // 分隔行的位置比所属段落的末尾多 1，前一段留下的空行仍然有效。
    const replace = (key: 'lines' | 'boundaries', add: Range<Decoration>[], offset: number) =>
      value[key].map(tr.changes).update({
        filterFrom: from + offset, filterTo: to + offset, add,
        filter: pos => pos < from + offset || pos > to + offset,
      });
    return { lines: replace('lines', lines, 1), boundaries: replace('boundaries', boundaries, 0) };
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
export const markdownParagraphs = [gaps, pasteParagraphs, keymap.of([{ key: 'Enter', run: splitParagraph }])];
