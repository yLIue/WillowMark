import { EditorSelection, EditorState } from '@codemirror/state';
import type { StateCommand } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { isolateHistory } from '@codemirror/commands';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import type { SyntaxNode } from '@lezer/common';
import { deleteMarkupBackward, insertNewlineContinueMarkupCommand } from '@codemirror/lang-markdown';
import { createTable } from './table';

// 正文下方刚输入的「- 空格」可能被解析成 Setext 下划线，其他符号则可能仍属于上一段。
export function pendingBullet(state: EditorState, pos: number): number | null {
  const line = state.doc.lineAt(pos);
  const match = /^( {0,3})[-+*][ \t]$/.exec(line.text);
  if (!match || pos !== line.to) return null;
  const node = syntaxTree(state).resolveInner(pos - 1, -1);
  if (!['Paragraph', 'HeaderMark', 'SetextHeading2'].includes(node.name)) return null;
  return line.from + match[1].length;
}

const exitPendingBullet: StateCommand = ({ state, dispatch }) => {
  const { main, ranges } = state.selection;
  if (ranges.length !== 1 || !main.empty || pendingBullet(state, main.head) == null) return false;
  dispatch(state.update({
    changes: { from: state.doc.lineAt(main.head).from, to: main.head },
    userEvent: 'delete.backward',
  }));
  return true;
};

// 只跳过解析器确认的块标记，保留代码里的短横线和正文中的方括号。
export function contentRange(state: EditorState, head: number) {
  const { doc } = state;
  const line = doc.lineAt(head);
  let from = line.from, to = line.to;
  syntaxTree(state).iterate({
    from, to,
    enter({ name, from: start, to: end }) {
      if (start < from || end > to) return;
      if (!['ListMark', 'TaskMarker', 'HeaderMark', 'QuoteMark'].includes(name)) return;
      if (!doc.sliceString(from, start).trim()) {
        from = end;
        while (from < to && /[ \t]/.test(doc.sliceString(from, from + 1))) from++;
      } else if (name === 'HeaderMark' && end === to) {
        to = start;
      }
    },
  });
  while (to > from && /[ \t]/.test(doc.sliceString(to - 1, to))) to--;
  return EditorSelection.range(from, to);
}

const selectContent: StateCommand = ({ state, dispatch }) => {
  const ranges = state.selection.ranges.map(({ head }) => contentRange(state, head));
  dispatch(state.update({ selection: EditorSelection.create(ranges, state.selection.mainIndex), userEvent: 'select' }));
  return true;
};

function format(name: string, mark: string): StateCommand {
  return ({ state, dispatch }) => {
    const tree = syntaxTree(state);
    const changes = state.changeByRange(range => {
      const { from, to } = range;
      // 依据语法树解开对应层级的标记，避免在嵌套的粗斜体里删错星号。
      for (let node: SyntaxNode | null = tree.resolveInner(from, from === to ? -1 : 1); node; node = node.parent) {
        if (node.name !== name || node.to < to) continue;
        const left = node.firstChild, right = node.lastChild;
        if (!left || !right || left.to > right.from) break;
        if (!range.empty && !(from === node.from && to === node.to || from === left.to && to === right.from)) break;
        const content = state.sliceDoc(left.to, right.from);
        return {
          changes: { from: node.from, to: node.to, insert: content },
          range: EditorSelection.cursor(node.from + content.length),
        };
      }
      const text = state.sliceDoc(from, to);
      const insert = mark + text + mark;
      return {
        changes: { from, to, insert },
        range: EditorSelection.cursor(from + (range.empty ? mark.length : insert.length)),
      };
    });
    dispatch(state.update(changes, {
      annotations: isolateHistory.of('full'), userEvent: 'input.format', scrollIntoView: true,
    }));
    return true;
  };
}

const insertLink: StateCommand = ({ state, dispatch }) => {
  const changes = state.changeByRange(({ from, to, empty }) => {
    const insert = '[' + state.sliceDoc(from, to) + ']()';
    return {
      changes: { from, to, insert },
      range: EditorSelection.cursor(from + (empty ? 1 : insert.length - 1)),
    };
  });
  dispatch(state.update(changes, { scrollIntoView: true, userEvent: 'input.format' }));
  return true;
};

export const writingKeys = [
  EditorState.languageData.of(() => [{ closeBrackets: { brackets: ['[', '('] } }]),
  closeBrackets(),
  keymap.of([
    { key: 'Mod-l', run: selectContent },
    { key: 'Alt-l', run: selectContent },
    { key: 'Mod-b', run: format('StrongEmphasis', '**') },
    { key: 'Mod-i', run: format('Emphasis', '*') },
    { key: 'Mod-e', run: format('InlineCode', '`') },
    { key: 'Mod-Shift-x', run: format('Strikethrough', '~~') },
    { key: 'Mod-k', run: insertLink },
    { key: 'Enter', run: createTable },
    { key: 'Enter', run: exitPendingBullet },
    { key: 'Enter', run: insertNewlineContinueMarkupCommand({ nonTightLists: false }) },
    ...closeBracketsKeymap,
    { key: 'Backspace', run: exitPendingBullet },
    { key: 'Backspace', run: deleteMarkupBackward },
  ]),
];
