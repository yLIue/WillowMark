import { referenceCheck } from './references';
import { hasParagraphGap } from './paragraphs';
import { ensureSyntaxTree } from '@codemirror/language';
import { markdownLanguage } from '@codemirror/lang-markdown';
import type { EditorState, Text } from '@codemirror/state';
import type { Tree } from '@lezer/common';

type Range = { from: number; to: number };

// 在原文中识别标记，再把每次替换裁到选区内。单独解析选中的片段会丢失
// 选区外的配对符号、围栏和表格上下文。
function renderRange(doc: Text, tree: Tree, { from, to }: Range, isReference: ReturnType<typeof referenceCheck>): string {
  let pos = from;
  const parts: string[] = [];
  function replace(start: number, end: number, text = '') {
    if (end <= pos || start >= to) return;
    if (start > pos) parts.push(doc.sliceString(pos, start));
    if (text) parts.push(text);
    pos = Math.min(end, to);
  }

  function skipLine(start: number, end = start) {
    const first = doc.lineAt(start), last = doc.lineAt(end);
    // 独占一行的标记连同一个换行一起去掉。
    if (last.to < to) replace(first.from, last.to + 1);
    else replace(first.from - 1, last.to);
  }

  function spacesBefore(start: number) {
    while (start > 0 && /[ \t]/.test(doc.sliceString(start - 1, start))) start--;
    return start;
  }
  function spacesAfter(end: number) {
    while (end < doc.length && /[ \t]/.test(doc.sliceString(end, end + 1))) end++;
    return end;
  }

  tree.iterate({
    from: doc.lineAt(from).from, to: doc.lineAt(to).to,
    enter(ref) {
      const { name, from: start, to: end } = ref;
      switch (name) {
        case 'HeaderMark': {
          const parent = ref.node.parent!;
          if (parent.name.startsWith('SetextHeading')) skipLine(start);
          else if (start === parent.from) replace(spacesBefore(start), spacesAfter(end));
          else replace(spacesBefore(start), end);
          break;
        }
        case 'ListMark':
        case 'TaskMarker':
          replace(start, spacesAfter(end));
          break;
        case 'QuoteMark':
          replace(start, /[ \t]/.test(doc.sliceString(end, end + 1)) ? end + 1 : end);
          break;
        case 'LinkReference': {
          const url = ref.node.getChild('URL');
          if (url && from >= url.from && to <= url.to) return false;
          skipLine(start, end);
          return false;
        }
        case 'HorizontalRule':
          skipLine(start, end);
          return false;
        case 'CodeMark':
          if (ref.node.parent?.name === 'FencedCode') skipLine(start);
          else replace(start, end);
          break;
        case 'EmphasisMark':
        case 'StrikethroughMark':
        case 'SubscriptMark':
        case 'SuperscriptMark':
          replace(start, end);
          break;
        case 'Escape':
          replace(start, start + 1);
          break;
        case 'HardBreak':
          replace(start, end - 1);
          break;
        case 'LinkMark': {
          const parent = ref.node.parent!;
          if (parent.name === 'Autolink') {
            replace(start, end);
            break;
          }
          // 链接和图片只取可见文字，但单独选中目标地址时保留地址。
          const marks = parent.getChildren('LinkMark');
          if (!isReference(parent, marks)) break;
          const url = parent.getChild('URL');
          if (url && from >= url.from && to <= url.to) break;
          if (start === marks[0].from) replace(start, end);
          if (start === marks[1].from) replace(start, parent.to);
          break;
        }
        case 'TableDelimiter': {
          const row = ref.node.parent!;
          if (row.name === 'Table') {
            skipLine(start);
          } else {
            const inner = start > row.from && end < row.to;
            replace(spacesBefore(start), spacesAfter(end), inner && start >= from && end <= to ? '\t' : '');
          }
          break;
        }
        case 'HTMLTag':
          if (/^<br\s*\/?>$/i.test(doc.sliceString(start, end))) replace(start, end, '\n');
          break;
      }
    },
    leave(block) {
      // 行内标记处理完后再折叠完整选中的段落分隔符。
      if (block.to >= from && block.to + 2 <= to && hasParagraphGap(doc, block)) {
        replace(block.to, block.to + 1);
      }
    },
  });
  return parts.join('') + doc.sliceString(pos, to);
}

export function plainText(state: EditorState, ranges: Range[]) {
  // 后台解析可能还没到长文末尾，尤其是刚打开文件就全选复制时。
  const tree = ensureSyntaxTree(state, ranges[ranges.length - 1].to)
    ?? markdownLanguage.parser.parse(state.doc.toString());
  const isReference = referenceCheck(tree, (from, to) => state.doc.sliceString(from, to));
  return ranges.map(range => renderRange(state.doc, tree, range, isReference)).join(state.lineBreak);
}
