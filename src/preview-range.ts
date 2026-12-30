import { StateField, type Transaction } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';

// 以顶层块为边界，避免把跨行表格、引用、围栏或行内标记切开。
function previewRange(tr: Transaction) {
  const { state, startState, changes } = tr;
  const before = syntaxTree(startState), after = syntaxTree(state);
  const root = after.topNode;
  const first = state.selection.ranges[0], last = state.selection.ranges.at(-1)!;
  const old = startState.selection.ranges;
  let left = Math.min(first.from, changes.mapPos(old[0].from));
  let right = Math.max(last.to, changes.mapPos(old.at(-1)!.to));

  if (before === after && !tr.docChanged) {
    if (!tr.selection || startState.selection.eq(state.selection)) return;
    left = state.doc.lineAt(left).from;
    right = state.doc.lineAt(right).to;
    const a = root.childBefore(left + 1), b = root.childAfter(right - 1);
    const from = a && a.to >= left ? state.doc.lineAt(a.from).from : left;
    const to = b && b.from <= right ? state.doc.lineAt(b.to).to : right;
    return { from, to };
  }

  // 语法可能因一个围栏变化而一直改变到文末。只跳过解析器实际复用、位置也匹配的两端。
  changes.iterChangedRanges((_a, _b, from, to) => {
    left = Math.min(left, from);
    right = Math.max(right, to);
  });
  let from = 0, to = state.doc.length;
  let a = before.topNode.firstChild, b = root.firstChild;
  while (a && b && b.to + 2 < left && a.from === b.from && a.tree && a.tree === b.tree) {
    from = b.to + 1;
    a = a.nextSibling;
    b = b.nextSibling;
  }
  const delta = state.doc.length - startState.doc.length;
  a = before.topNode.lastChild;
  b = root.lastChild;
  const lastLine = state.doc.lineAt(right).to;
  while (a && b && b.from > lastLine + 1 && a.from + delta === b.from && a.tree && a.tree === b.tree) {
    to = b.from;
    a = a.prevSibling;
    b = b.prevSibling;
  }
  if (to < state.doc.length) to = state.doc.lineAt(to).from - 1;
  return { from, to };
}

// 预览样式和段落间距共用同一份变更范围。
export const previewWindow = StateField.define<ReturnType<typeof previewRange>>({
  create: state => ({ from: 0, to: state.doc.length }),
  update: (_, tr) => previewRange(tr),
});
