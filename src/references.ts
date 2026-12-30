import type { SyntaxNode, Tree } from '@lezer/common';

const key = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase();

// 只在遇到候选引用时查找定义，保留 [备注] 和 arr[i][j] 这样的普通方括号。
export function referenceCheck(tree: Tree, slice: (from: number, to: number) => string) {
  let labels: Set<string> | undefined;
  const labelText = (label: SyntaxNode) => slice(label.from + 1, label.to - 1);

  function collect() {
    const found = new Set<string>();
    tree.iterate({
      enter(ref) {
        if (ref.name === 'LinkReference') {
          const label = ref.node.getChild('LinkLabel');
          if (label) found.add(key(labelText(label)));
        }
        if (ref.name !== 'Document' && !ref.type.is('Block')) return false;
      },
    });
    return found;
  }

  return (node: SyntaxNode, marks: SyntaxNode[]) => {
    if (marks.length >= 4) return true;
    labels ??= collect();
    if (!labels.size || marks.length < 2) return false;
    const label = node.getChild('LinkLabel');
    const text = label && label.to > label.from + 2 ? labelText(label) : slice(marks[0].to, marks[1].from);
    return labels.has(key(text));
  };
}
