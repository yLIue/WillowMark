import { previewWindow } from './preview-range';
import { EditorState, StateField, type Range, type SelectionRange } from '@codemirror/state';
import { Decoration, EditorView, keymap, WidgetType, type DecorationSet } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import type { SyntaxNode } from '@lezer/common';
import { contentRange, pendingBullet } from './writing';
import { parseTable, TableWidget } from './table';
import { closingMark, fenceKeys } from './code-fences';

class BulletWidget extends WidgetType {
  toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = 'cm-list-bullet';
    el.textContent = '▪';
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
}

class TaskWidget extends WidgetType {
  constructor(readonly checked: boolean) { super(); }

  eq(other: WidgetType): boolean {
    return other instanceof TaskWidget && other.checked === this.checked;
  }

  toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = this.checked ? 'cm-taskbox is-done' : 'cm-taskbox';
    el.title = this.checked ? '点一下取消' : '点一下勾上';
    return el;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

class ImageWidget extends WidgetType {
  constructor(readonly src: string, readonly alt: string) { super(); }

  eq(other: WidgetType): boolean {
    return other instanceof ImageWidget && other.src === this.src && other.alt === this.alt;
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement('span');
    wrap.className = 'cm-image-widget';
    const img = document.createElement('img');
    img.src = this.src;
    img.alt = this.alt;
    img.loading = 'lazy';
    wrap.appendChild(img);
    return wrap;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

const hidden = Decoration.replace({});
const openingFence = Decoration.line({ class: 'cm-codeblock cm-code-first cm-code-fence' });
const endingFence = Decoration.line({ class: 'cm-codeblock cm-code-last cm-code-fence' });

function touchesSelection(state: EditorState, from: number, to: number): boolean {
  for (const range of state.selection.ranges) {
    if (range.empty ? range.head > from && range.head <= to : range.from < to && range.to > from) return true;
  }
  return false;
}

// 只有紧邻输入处的当前行露出块级标记。离开后再点回该行仍用预览排版。
const draftLineField = StateField.define<{ from: number; to: number } | null>({
  create: () => null,
  update(draft, tr) {
    if (tr.docChanged) {
      if (tr.isUserEvent('undo') || tr.isUserEvent('redo') || tr.isUserEvent('input.paste')) return null;
      const head = tr.state.selection.main.head;
      let near = false;
      tr.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
        if (head >= fromB - 1 && head <= toB + 1) near = true;
      });
      if (!near) return null;
      const line = tr.state.doc.lineAt(head);
      // 退格合并两行时，原光标在下一行。按行首回溯，保留已有标题的排版。
      const headingPrefix = /^#{1,6}[ \t]/;
      if (headingPrefix.test(line.text)) {
        const oldStart = tr.changes.invertedDesc.mapPos(line.from);
        const old = tr.startState.doc.lineAt(oldStart);
        if (old.from === oldStart && draft?.from !== oldStart && headingPrefix.test(old.text)) return null;
      }
      return { from: line.from, to: line.to };
    }
    if (tr.selection && draft) {
      const inside = tr.state.selection.ranges.some(
        (range) => range.from <= draft.to && range.to >= draft.from,
      );
      if (!inside) return null;
    }
    return draft;
  },
});

function isDraftLine(state: EditorState, pos: number): boolean {
  const draft = state.field(draftLineField, false);
  return !!draft && pos >= draft.from && pos <= draft.to;
}

// 同一类标记共用不可变装饰，每次重算只分配带位置的范围。
const bullet = Decoration.replace({ widget: new BulletWidget() });
const styles = new Map<string, Decoration>();
function decoration(cls: string, line = false) {
  let style = styles.get(cls);
  if (!style) {
    style = line ? Decoration.line({ class: cls }) : Decoration.mark({ class: cls });
    styles.set(cls, style);
  }
  return style;
}

const inline = new Map([
  ['StrongEmphasis', 'cm-strong'], ['Emphasis', 'cm-em'], ['Strikethrough', 'cm-strike'],
  ['InlineCode', 'cm-inline-code'], ['Autolink', 'cm-link'],
]);

export function decorate(state: EditorState, from = 0, to = state.doc.length) {
  const ranges: Range<Decoration>[] = [];
  const { doc } = state;
  const lineStyle = (pos: number, cls: string) => ranges.push(decoration(cls, true).range(pos));
  const mark = (from: number, to: number, cls: string) => ranges.push(decoration(cls).range(from, to));
  const spaceAt = (pos: number) => pos >= 0 && /[ \t]/.test(doc.sliceString(pos, pos + 1));

  function addBullet(from: number, to: number) {
    lineStyle(doc.lineAt(from).from, 'cm-bullet-line');
    ranges.push(bullet.range(from, to));
  }

  function inlineMark({ parent, name, from, to }: SyntaxNode) {
    if (!parent) return;
    if (touchesSelection(state, parent.from, parent.to)) {
      mark(from, to, name === 'URL' ? 'cm-link-url' : 'cm-inline-mark');
    } else {
      if (name === 'LinkTitle' && spaceAt(from - 1)) from--;
      ranges.push(hidden.range(from, to));
    }
  }

  const head = state.selection.main.head;
  const pending = pendingBullet(state, head);
  if (pending !== null && head >= from && head <= to) addBullet(pending, head);

  syntaxTree(state).iterate({
    from, to,
    enter(ref) {
      const { name, from, to } = ref;
      const style = inline.get(name);
      if (style) {
        mark(from, to, style);
        return;
      }

      const heading = name.match(/^ATXHeading([1-6])$/);
      if (heading) {
        const line = doc.lineAt(from);
        if (/^#{1,6}$/.test(doc.sliceString(from, to))) return false;
        const prefix = isDraftLine(state, from) ? 'cm-heading-draft cm-draft-h' : 'cm-h';
        lineStyle(line.from, prefix + heading[1]);
        return;
      }

      if (name === 'Blockquote' || name === 'CodeBlock') {
        const first = doc.lineAt(from).number, last = doc.lineAt(Math.max(from, to - 1)).number;
        for (let n = first; n <= last; n++) {
          const cls = 'cm-codeblock' + (n === first ? ' cm-code-first' : '') + (n === last ? ' cm-code-last' : '');
          lineStyle(doc.line(n).from, name === 'Blockquote' ? 'cm-quote' : cls);
        }
        return;
      }

      if (name === 'FencedCode') {
        const first = doc.lineAt(from).number;
        const last = doc.lineAt(to).number;
        if (first === last || isDraftLine(state, from)) {
          mark(from, doc.line(first).to, 'cm-block-mark cm-fence-mark');
          return false;
        }
        ranges.push(openingFence.range(doc.line(first).from));
        const closed = !!closingMark(ref.node);
        for (let n = first + 1; n <= last; n++) {
          const start = doc.line(n).from;
          if (closed && n === last) ranges.push(endingFence.range(start));
          else lineStyle(start, n === last ? 'cm-codeblock cm-code-last' : 'cm-codeblock');
        }
        return;
      }

      if (name === 'HorizontalRule') {
        // 光标在这一行时先露出 `---`；移开再变成分隔线。
        if (isDraftLine(state, from)) return;
        lineStyle(doc.lineAt(from).from, 'cm-hrline');
        ranges.push(hidden.range(from, to));
        return;
      }

      if (name === 'Table') {
        // 表格一直是可编辑的 widget，点了只进格子，不回到源码。
        const table = parseTable(doc.sliceString(from, to));
        if (table) {
          ranges.push(Decoration.replace({ widget: new TableWidget(table) }).range(from, to));
          return false;
        }
        return;
      }

      if (name === 'HeaderMark' || name === 'QuoteMark') {
        const header = name === 'HeaderMark';
        if (header && ref.node.parent?.name.startsWith('SetextHeading')) return;
        if (isDraftLine(state, from)) mark(from, to, header ? 'cm-block-mark cm-heading-mark' : 'cm-block-mark');
        else ranges.push(hidden.range(header && spaceAt(from - 1) ? from - 1 : from, spaceAt(to) ? to + 1 : to));
        return;
      }

      if (name === 'ListMark') {
        const item = ref.node.parent;
        if (item?.parent?.name !== 'BulletList' || !spaceAt(to)) return;
        if (item.getChild('Task')) ranges.push(hidden.range(from, to + 1));
        else addBullet(from, to + 1);
        return;
      }

      if (name === 'TaskMarker') {
        const widget = new TaskWidget(/x/i.test(doc.sliceString(from, to)));
        ranges.push(Decoration.replace({ widget }).range(from, to));
        return;
      }

      if (name === 'Link') {
        // Lezer also calls a standalone [word] a Link. Keep such text literal.
        const marks = ref.node.getChildren('LinkMark');
        if (marks.length < 4) return;
        const start = marks[0].to, end = marks[1].from;
        if (start < end) mark(start, end, 'cm-link');
        return;
      }
      if (name === 'EmphasisMark' || name === 'StrikethroughMark') {
        inlineMark(ref.node);
        return;
      }

      if (name === 'CodeMark') {
        const parent = ref.node.parent;
        if (parent?.name === 'FencedCode') ranges.push(hidden.range(from, to));
        else if (parent?.name === 'InlineCode') inlineMark(ref.node);
        return;
      }

      if (name === 'CodeInfo') {
        ranges.push(hidden.range(from, to));
        return;
      }

      if (name === 'LinkMark' || name === 'URL' || name === 'LinkTitle') {
        const parent = ref.node.parent;
        if (!parent) return;
        if (parent.name === 'Autolink' && name === 'LinkMark' ||
            parent.name === 'Link' && parent.getChildren('LinkMark').length >= 4 ||
            parent.name === 'Image') {
          inlineMark(ref.node);
        }
        return;
      }

      if (name === 'Image' && !touchesSelection(state, from, to)) {
        const image = doc.sliceString(from, to).match(/^!\[([^\]]*)\]\(([^)\n]+)\)$/);
        if (!image) return;
        const widget = new ImageWidget(image[2].trim(), image[1]);
        ranges.push(Decoration.replace({ widget }).range(from, to));
        return false;
      }
    },
  });

  return ranges;
}

// 用 StateField 提供装饰：跨行替换（表格 widget）只允许从 state field 来。
export const livePreviewField = StateField.define<DecorationSet>({
  create: state => Decoration.set(decorate(state), true),
  update(decorations, tr) {
    const range = tr.state.field(previewWindow);
    if (!range) return decorations;
    const { from, to } = range;
    return decorations.map(tr.changes).update({
      filterFrom: from, filterTo: to,
      filter: start => start < from || start > to,
      add: decorate(tr.state, from, to), sort: true,
    });
  },
  provide: (field) => EditorView.decorations.from(field),
});

// 鼠标从标题首字拖选时，隐藏的井号在选区外。只有完整选中标题正文才补回标记。
export function includeHiddenHeading(state: EditorState, range: SelectionRange) {
  const { from, to } = range;
  if (!state.field(livePreviewField, false) || isDraftLine(state, from)) return range;
  const heading = syntaxTree(state).resolveInner(from, -1);
  if (!heading.name.startsWith('ATXHeading')) return range;
  const content = contentRange(state, from);
  if (from !== content.from || to < content.to || content.empty) return range;
  return { from: heading.from, to: Math.max(to, heading.to) };
}

// 围栏只提供上下留白。方向键经过时跳过它，避免在不可见的行上输入。
const skipFenceLines = EditorState.transactionFilter.of(tr => {
  if (tr.docChanged || !tr.selection || tr.selection.ranges.length !== 1 || !tr.selection.main.empty) return tr;
  const { doc } = tr.startState;
  const line = doc.lineAt(tr.selection.main.head);
  const decorations = tr.startState.field(livePreviewField);
  const isFence = (pos: number) => {
    let found = false;
    decorations.between(pos, pos, (from, _to, value) => {
      if (from === pos && (value === openingFence || value === endingFence)) found = true;
    });
    return found;
  };
  if (!isFence(line.from)) return tr;
  const direction = tr.startState.selection.main.head < line.from ? 1 : -1;
  for (const step of [direction, -direction]) {
    for (let n = line.number + step; n >= 1 && n <= doc.lines; n += step) {
      const target = doc.line(n);
      if (!isFence(target.from)) return [tr, { selection: { anchor: step > 0 ? target.from : target.to } }];
    }
  }
  return tr;
});

const taskClickHandler = EditorView.domEventHandlers({
  mousedown(event, view) {
    const target = event.target as HTMLElement | null;

    const box = target?.closest?.('.cm-taskbox') as HTMLElement | null;
    if (box) {
      const pos = view.posAtDOM(box);
      const current = view.state.doc.sliceString(pos + 1, pos + 2);
      view.dispatch({
        changes: { from: pos + 1, to: pos + 2, insert: current.toLowerCase() === 'x' ? ' ' : 'x' },
      });
      view.focus();
      return true;
    }
    return false;
  },
});

// Home 应落在可见文字的开头。回退隐藏的标题前缀时一次删掉标记和空格。
const prefixKeys = keymap.of([
  {
    key: 'Home',
    run({ state, dispatch }) {
      const { main, ranges } = state.selection;
      if (ranges.length !== 1) return false;
      const line = state.doc.lineAt(main.head);
      if (isDraftLine(state, main.head) && /^\s*[#>]/.test(line.text)) return false;
      const { from } = contentRange(state, main.head);
      if (from === line.from) return false;
      dispatch(state.update({ selection: { anchor: from }, scrollIntoView: true }));
      return true;
    },
  },
  {
    key: 'Backspace',
    run({ state, dispatch }) {
      const { main, ranges } = state.selection;
      if (ranges.length !== 1 || !main.empty) return false;
      const line = state.doc.lineAt(main.head);
      const prefix = state.sliceDoc(line.from, main.head);
      if (!/^#{1,6}[ \t]$/.test(prefix) || isDraftLine(state, main.head)) return false;
      if (contentRange(state, main.head).from !== main.head) return false;
      dispatch(state.update({ changes: { from: line.from, to: main.head }, userEvent: 'delete.backward' }));
      return true;
    },
  },
]);

export const livePreview = [previewWindow, draftLineField, livePreviewField, skipFenceLines, taskClickHandler, prefixKeys, fenceKeys];
