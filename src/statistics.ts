import { referenceCheck } from './references';
import { Emoji, GFM, parser, Subscript, Superscript } from '@lezer/markdown';

export interface TextSource {
  text: string;
  format: 'markdown' | 'text';
}

let markdown: typeof parser | undefined;
let graphemes: Intl.Segmenter | undefined;
const hidden = new Set([
  'CodeBlock', 'FencedCode', 'HorizontalRule', 'TableDelimiter', 'TaskMarker',
  'URL', 'LinkTitle', 'LinkLabel', 'LinkReference', 'HardBreak',
  'HTMLTag', 'HTMLBlock', 'Comment', 'CommentBlock', 'ProcessingInstruction', 'ProcessingInstructionBlock',
]);

// 只跳过语法树识别出的标记，保留正文中的标点、链接文字和行内代码。
function markdownBody(text: string) {
  const parts: string[] = [];
  let start = 0;
  markdown ??= parser.configure([GFM, Subscript, Superscript, Emoji]);
  const tree = markdown.parse(text);
  const isReference = referenceCheck(tree, (from, to) => text.slice(from, to));
  tree.iterate({
    enter(ref) {
      const { name, from, to } = ref;
      // 普通方括号也会被解析成候选链接，未定义的引用仍是正文。
      if (name === 'Link' || name === 'Image') {
        const marks = ref.node.getChildren('LinkMark');
        if (!isReference(ref.node, marks)) return false;
      }
      if (name !== 'Escape' && !name.endsWith('Mark') && !hidden.has(name)) return;
      parts.push(text.slice(start, from));
      start = name === 'Escape' ? from + 1 : to;
      return false;
    },
  });
  parts.push(text.slice(start));
  return parts.join('');
}

export function countText({ text, format }: TextSource) {
  if (!text) return { total: 0, han: 0, letters: 0, digits: 0, punctuation: 0, other: 0, characters: 0, lines: 0 };
  const body = format === 'markdown' ? markdownBody(text) : text;
  let han = 0, letters = 0, digits = 0, punctuation = 0, other = 0;
  function count(segment: string) {
    if (/^\s/u.test(segment)) return;
    if (/^\p{Script=Han}/u.test(segment)) han++;
    else if (/^\p{L}/u.test(segment)) letters++;
    else if (/^\p{Nd}/u.test(segment)) digits++;
    else if (/^\p{P}/u.test(segment)) punctuation++;
    else other++;
  }
  // 常用汉字、ASCII 和全角标点没有组合字素。其他文本仍按完整字素簇统计。
  if (/^[\x00-\x7f\u2010-\u2027\u3000-\u301f\u3400-\u4dbf\u4e00-\u9fff\uff01-\uff5e]*$/.test(body)) {
    for (const char of body) count(char);
  } else {
    graphemes ??= new Intl.Segmenter('zh', { granularity: 'grapheme' });
    for (const { segment } of graphemes.segment(body)) count(segment);
  }
  const total = han + letters + digits;
  const characters = total + punctuation + other;
  let lines = 1;
  for (const _ of text.matchAll(/\r\n?|\n/g)) lines++;
  return { total, han, letters, digits, punctuation, other, characters, lines };
}

export type Statistics = ReturnType<typeof countText>;

export type ReferenceText = TextSource & { label: string };
