import { Emoji, GFM, parser, Subscript, Superscript } from '@lezer/markdown';

export interface TextSource {
  text: string;
  format: 'markdown' | 'text';
}

const markdown = parser.configure([GFM, Subscript, Superscript, Emoji]);
const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' });
const hidden = new Set([
  'CodeBlock', 'FencedCode', 'HorizontalRule', 'TableDelimiter', 'TaskMarker',
  'URL', 'LinkTitle', 'LinkLabel', 'LinkReference', 'HardBreak',
  'HTMLTag', 'HTMLBlock', 'Comment', 'CommentBlock', 'ProcessingInstruction', 'ProcessingInstructionBlock',
]);

// 只跳过语法树识别出的标记，保留正文中的标点、链接文字和行内代码。
function markdownBody(text: string) {
  const parts: string[] = [];
  let start = 0;
  const tree = markdown.parse(text);
  const labels = new Set<string>();
  const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
  if (text.includes(']:')) tree.iterate({
    enter(ref) {
      if (ref.name === 'LinkReference') {
        const label = ref.node.getChild('LinkLabel');
        if (label) labels.add(normalize(text.slice(label.from + 1, label.to - 1)));
      }
      if (ref.name !== 'Document' && !ref.type.is('Block')) return false;
    },
  });
  tree.iterate({
    enter(ref) {
      const { name, from, to } = ref;
      // 普通方括号也会被解析成候选链接，未定义的引用仍是正文。
      if (name === 'Link' || name === 'Image') {
        const marks = ref.node.getChildren('LinkMark');
        if (marks.length < 4) {
          const label = ref.node.getChild('LinkLabel');
          const key = label && label.to > label.from + 2
            ? text.slice(label.from + 1, label.to - 1)
            : text.slice(marks[0].to, marks[1].from);
          if (!labels.has(normalize(key))) return false;
        }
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
  const body = format === 'markdown' ? markdownBody(text) : text;
  let han = 0, letters = 0, digits = 0, punctuation = 0, other = 0;
  for (const { segment } of graphemes.segment(body)) {
    if (/^\s/u.test(segment)) continue;
    if (/^\p{Script=Han}/u.test(segment)) han++;
    else if (/^\p{L}/u.test(segment)) letters++;
    else if (/^\p{Nd}/u.test(segment)) digits++;
    else if (/^\p{P}/u.test(segment)) punctuation++;
    else other++;
  }
  const total = han + letters + digits;
  const characters = total + punctuation + other;
  let lines = text ? 1 : 0;
  for (const _ of text.matchAll(/\r\n?|\n/g)) lines++;
  return { total, han, letters, digits, punctuation, other, characters, lines };
}

export type Statistics = ReturnType<typeof countText>;

export type ReferenceText = TextSource & { label: string };
