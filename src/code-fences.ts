import type { EditorState, StateCommand } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import { keymap } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';

// 未闭合时最后一行仍然是代码。只有解析器识别的第二个 CodeMark 才是结尾。
export function closingMark(block: SyntaxNode) {
  const last = block.lastChild;
  return last?.name === 'CodeMark' && last.from > block.from ? last : null;
}

function blockAt(state: EditorState, pos: number) {
  let node: SyntaxNode | null = syntaxTree(state).resolve(pos, -1);
  while (node && node.name !== 'FencedCode') node = node.parent;
  return node;
}

function fenceText(state: EditorState, block: SyntaxNode) {
  const mark = block.firstChild;
  if (mark?.name !== 'CodeMark') return null;
  // 引用沿用原前缀，列表的序号或项目符号换成等宽缩进。
  const prefix = state.sliceDoc(state.doc.lineAt(mark.from).from, mark.from);
  const indent = prefix.replace(/(?:[-+*]|\d+[.)])(?=[ \t])/g, s => ' '.repeat(s.length));
  return { indent, closing: indent + state.sliceDoc(mark.from, mark.to) };
}

const openFence: StateCommand = ({ state, dispatch }) => {
  const { main, ranges } = state.selection;
  if (ranges.length !== 1 || !main.empty) return false;
  const line = state.doc.lineAt(main.head);
  if (main.head !== line.to) return false;
  const block = blockAt(state, main.head);
  if (!block || block.from < line.from || closingMark(block)) return false;
  const fence = fenceText(state, block);
  if (!fence) return false;
  const body = '\n' + fence.indent;
  // 若下面已有正文，保留原来的换行和正文。
  const insert = body + '\n' + fence.closing + (line.to === state.doc.length ? '\n' : '');
  dispatch(state.update({
    changes: { from: line.to, insert },
    selection: { anchor: line.to + body.length },
    annotations: isolateHistory.of('full'),
    userEvent: 'input.type',
    scrollIntoView: true,
  }));
  return true;
};

const exitFence: StateCommand = ({ state, dispatch }) => {
  const { main, ranges } = state.selection;
  if (ranges.length !== 1 || !main.empty) return false;
  const block = blockAt(state, main.head);
  if (!block) return false;
  const end = state.doc.lineAt(block.to);
  const next = end.number < state.doc.lines ? state.doc.line(end.number + 1) : null;
  let closing = '';
  // 旧文档可能没有结束标记，只在用户主动退出时补齐。
  if (!closingMark(block)) {
    const fence = fenceText(state, block);
    if (!fence || block.to !== state.doc.length) return false;
    closing = '\n' + fence.closing;
  }
  const insert = closing + (next?.length === 0 ? '' : '\n');
  dispatch(state.update({
    changes: insert ? { from: end.to, insert } : undefined,
    selection: { anchor: end.to + closing.length + 1 },
    scrollIntoView: true,
  }));
  return true;
};

export const fenceKeys = keymap.of([
  { key: 'Enter', run: openFence },
  { key: 'Mod-Enter', run: exitFence },
]);
