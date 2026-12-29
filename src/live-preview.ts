/**
 * Typora 风格的行内实时预览。
 *
 * 规则来自官方 Quick Start：
 * - 行内标记（**、*、~~、`、[](...)）只在光标进入对应文字时露出来；
 * - 块级标记（#、>、列表符号、围栏）渲染后藏起来。
 *
 * 文档模型仍然是纯 Markdown。这里只往 CodeMirror 上加装饰：
 * 藏起标记、加大标题、给引用加边、把任务列表换成复选框。
 */

import { EditorState, StateField } from '@codemirror/state';
import type { Range } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  keymap,
  WidgetType,
} from '@codemirror/view';
import type { DecorationSet } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import type { SyntaxNode } from '@lezer/common';
import { contentRange, pendingBullet } from './writing';
import { closingMark, fenceKeys } from './code-fences';

class BulletWidget extends WidgetType {
  eq(other: WidgetType): boolean {
    return other instanceof BulletWidget;
  }

  toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = 'cm-list-bullet';
    el.textContent = '▪';
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
}

class TaskWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly pos: number,
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    return other instanceof TaskWidget && other.checked === this.checked && other.pos === this.pos;
  }

  toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = this.checked ? 'cm-taskbox is-done' : 'cm-taskbox';
    el.dataset.pos = String(this.pos);
    el.title = this.checked ? '点一下取消' : '点一下勾上';
    return el;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
  ) {
    super();
  }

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

interface TableCell {
  text: string;
  from: number;
  to: number;
}

interface ParsedTable {
  header: TableCell[];
  align: Array<'left' | 'center' | 'right'>;
  rows: TableCell[][];
  from: number;
}

function createCellInput(
  cell: TableCell,
  row: number,
  col: number,
  align: string,
): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'cm-table-cell';
  input.spellcheck = false;
  input.value = cell.text;
  input.dataset.row = String(row);
  input.dataset.col = String(col);
  input.style.textAlign = align;
  input.setAttribute('aria-label', `表格 第 ${row + 1} 行 第 ${col + 1} 列`);
  return input;
}

class TableWidget extends WidgetType {
  constructor(readonly data: ParsedTable) {
    super();
  }

  eq(other: WidgetType): boolean {
    if (!(other instanceof TableWidget)) return false;
    return JSON.stringify(this.data) === JSON.stringify(other.data);
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'cm-table-widget';
    wrap.dataset.from = String(this.data.from);

    const table = document.createElement('table');
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    this.data.header.forEach((cell, i) => {
      const th = document.createElement('th');
      th.style.textAlign = this.data.align[i] || 'left';
      th.appendChild(createCellInput(cell, 0, i, this.data.align[i] || 'left'));
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    this.data.rows.forEach((row, r) => {
      const tr = document.createElement('tr');
      this.data.header.forEach((_, i) => {
        const td = document.createElement('td');
        td.style.textAlign = this.data.align[i] || 'left';
        const fallbackFrom = row[row.length - 1]?.to ?? this.data.from;
        const cell = row[i] || { text: '', from: fallbackFrom, to: fallbackFrom };
        td.appendChild(createCellInput(cell, r + 1, i, this.data.align[i] || 'left'));
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);

    // 单元格是直接可编辑的 input；改完直接写回 Markdown 原文，不切成源码。
    wrap.addEventListener('input', (event) => {
      const input = event.target as HTMLInputElement;
      if (!input.classList.contains('cm-table-cell')) return;
      const row = Number(input.dataset.row);
      const col = Number(input.dataset.col);
      const fresh = findTableAt(view.state, Number(wrap.dataset.from));
      if (!fresh) return;
      const cell = row === 0 ? fresh.header[col] : fresh.rows[row - 1]?.[col];
      // 分隔竖线和两侧的排版空格归表格所有，连续敲字时不要反复追加尾空格。
      const insert = input.value.trim().replace(/(?<!\\)\|/g, '\\|');
      if (!cell || cell.text === insert) return;
      view.dispatch({ changes: { from: cell.from, to: cell.to, insert }, userEvent: 'input.type' });
    });

    return wrap;
  }

  // 改字后 CodeMirror 会拿新的 widget 实例来更新旧 DOM；保持 DOM（和焦点）,
  // 只把别的格子的值同步过来。
  updateDOM(dom: HTMLElement, _view: EditorView): boolean {
    dom.dataset.from = String(this.data.from);
    const cells = [...this.data.header, ...this.data.rows.flat()];
    const inputs = dom.querySelectorAll<HTMLInputElement>('input.cm-table-cell');
    if (inputs.length !== cells.length) return false;
    const cols = Math.max(1, this.data.header.length);
    cells.forEach((cell, i) => {
      const input = inputs[i];
      if (!input) return;
      if (document.activeElement !== input && input.value !== cell.text) input.value = cell.text;
      input.style.textAlign = this.data.align[i % cols] || 'left';
    });
    return true;
  }
}

const hidden = Decoration.replace({});
const openingFence = Decoration.line({ class: 'cm-codeblock cm-code-first cm-code-fence' });
const endingFence = Decoration.line({ class: 'cm-codeblock cm-code-last cm-code-fence' });

function splitTableCells(line: string, lineStart: number): TableCell[] {
  const chunks: Array<{ raw: string; start: number }> = [];
  let chunkStart = 0;
  for (let i = 0; i <= line.length; i++) {
    const isPipe = i < line.length && line[i] === '|' && (i === 0 || line[i - 1] !== '\\');
    if (i === line.length || isPipe) {
      chunks.push({ raw: line.slice(chunkStart, i), start: lineStart + chunkStart });
      chunkStart = i + 1;
    }
  }
  if (chunks.length && chunks[0].raw.trim() === '') chunks.shift();
  if (chunks.length && chunks[chunks.length - 1].raw.trim() === '') chunks.pop();
  return chunks.map(({ raw, start }) => {
    const leading = raw.length - raw.trimStart().length;
    const text = raw.trim();
    return { text, from: start + leading, to: start + leading + text.length };
  });
}

function parseTable(raw: string, from: number): ParsedTable | null {
  const lineTexts = raw.split('\n');
  if (lineTexts.length < 2) return null;
  const lineStarts: number[] = [];
  let pos = from;
  for (const text of lineTexts) {
    lineStarts.push(pos);
    pos += text.length + 1;
  }
  const separator = splitTableCells(lineTexts[1], lineStarts[1]);
  if (!separator.length || !separator.every((cell) => /^:?-{1,}:?$/.test(cell.text))) return null;
  const align = separator.map((cell): 'left' | 'center' | 'right' => {
    if (cell.text.startsWith(':') && cell.text.endsWith(':')) return 'center';
    if (cell.text.endsWith(':')) return 'right';
    return 'left';
  });
  const header = splitTableCells(lineTexts[0], lineStarts[0]);
  if (!header.length) return null;
  const rows: TableCell[][] = [];
  for (let i = 2; i < lineTexts.length; i++) {
    if (lineTexts[i].trim() === '') continue;
    rows.push(splitTableCells(lineTexts[i], lineStarts[i]));
  }
  return { header, align, rows, from };
}

function findTableAt(state: EditorState, from: number): ParsedTable | null {
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(from + 1, 1);
  while (node && node.name !== 'Table') node = node.parent;
  if (!node) return null;
  return parseTable(state.doc.sliceString(node.from, node.to), node.from);
}

function touchesSelection(state: EditorState, from: number, to: number): boolean {
  for (const range of state.selection.ranges) {
    if (range.empty ? range.head > from && range.head <= to : range.from < to && range.to > from) return true;
  }
  return false;
}

interface DraftLine {
  from: number;
  to: number;
}

/**
 * Typora 里「正在打的那一行」才露块级标记：
 * - 你敲字（docChanged 且光标就在改动旁边）→ 这一行变成草稿行；
 * - 回车之后光标去了下一行，旧行不再是草稿行，块级标记收回去；
 * - 之后只是点击旧行（selection 变、没改字）不会让它重新露出来。
 */
const draftLineField = StateField.define<DraftLine | null>({
  create() {
    return null;
  },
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
  if (!draft) return false;
  return state.doc.lineAt(pos).from === draft.from;
}

/** Hide a mark; optionally eat the one space after/before it. */
function hideMark(
  state: EditorState,
  ranges: Range<Decoration>[],
  from: number,
  to: number,
  absorb: { before?: boolean; after?: boolean } = {},
): void {
  let start = from;
  let end = to;
  if (absorb.before && start > 0) {
    const before = state.doc.sliceString(start - 1, start);
    if (before === ' ' || before === '\t') start -= 1;
  }
  if (absorb.after) {
    const after = state.doc.sliceString(end, end + 1);
    if (after === ' ' || after === '\t') end += 1;
  }
  if (end > start) ranges.push(hidden.range(start, end));
}

function addLine(ranges: Range<Decoration>[], lineFrom: number, className: string): void {
  ranges.push(Decoration.line({ class: className }).range(lineFrom));
}

function lineNumbers(state: EditorState, from: number, to: number): [number, number] {
  const doc = state.doc;
  return [doc.lineAt(from).number, doc.lineAt(Math.max(from, to - 1)).number];
}

function addBullet(ranges: Range<Decoration>[], lineStart: number, from: number, to: number) {
  addLine(ranges, lineStart, 'cm-bullet-line');
  ranges.push(Decoration.replace({ widget: new BulletWidget() }).range(from, to));
}

function inlineMark(state: EditorState, ranges: Range<Decoration>[], node: SyntaxNode) {
  const parent = node.parent;
  if (!parent) return;
  if (touchesSelection(state, parent.from, parent.to)) {
    const cls = node.name === 'URL' ? 'cm-link-url' : 'cm-inline-mark';
    ranges.push(Decoration.mark({ class: cls }).range(node.from, node.to));
  } else {
    hideMark(state, ranges, node.from, node.to, { before: node.name === 'LinkTitle' });
  }
}

function addImage(
  state: EditorState,
  ranges: Range<Decoration>[],
  from: number,
  to: number,
): boolean {
  const raw = state.doc.sliceString(from, to);
  const m = raw.match(/^!\[([^\]]*)\]\(([^)\n]+)\)$/);
  if (!m) return false;
  const src = m[2].trim();
  ranges.push(Decoration.replace({ widget: new ImageWidget(src, m[1]) }).range(from, to));
  return true;
}

export function buildLiveDecorations(state: EditorState): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const doc = state.doc;
  const head = state.selection.main.head;
  const pending = pendingBullet(state, head);
  if (pending !== null) addBullet(ranges, doc.lineAt(head).from, pending, head);

  syntaxTree(state).iterate({
    enter(nodeRef): boolean | void {
      const node = nodeRef.node;
      const name = node.name;
      const from = node.from;
      const to = node.to;

      // ---------- block styling ----------

      const heading = name.match(/^ATXHeading([1-6])$/);
      if (heading) {
        const line = doc.lineAt(from);
        if (/^#{1,6}$/.test(doc.sliceString(from, to))) return false;
        addLine(ranges, line.from, isDraftLine(state, from) ? 'cm-heading-draft' : 'cm-h' + heading[1]);
        return;
      }

      if (name === 'Blockquote') {
        const [first, last] = lineNumbers(state, from, to);
        for (let n = first; n <= last; n++) addLine(ranges, doc.line(n).from, 'cm-quote');
        return;
      }

      if (name === 'FencedCode') {
        const first = doc.lineAt(from).number;
        const last = doc.lineAt(to).number;
        if (first === last || isDraftLine(state, from)) {
          ranges.push(Decoration.mark({ class: 'cm-block-mark cm-fence-mark' }).range(from, doc.line(first).to));
          return false;
        }
        ranges.push(openingFence.range(doc.line(first).from));
        const closed = !!closingMark(node);
        for (let n = first + 1; n <= last; n++) {
          const start = doc.line(n).from;
          if (closed && n === last) ranges.push(endingFence.range(start));
          else addLine(ranges, start, n === last ? 'cm-codeblock cm-code-last' : 'cm-codeblock');
        }
        return;
      }

      if (name === 'HorizontalRule') {
        // 光标在这一行时先露出 `---`；移开再变成分隔线。
        if (isDraftLine(state, from)) return;
        addLine(ranges, doc.lineAt(from).from, 'cm-hrline');
        ranges.push(hidden.range(from, to));
        return;
      }

      if (name === 'Table') {
        // 表格一直是可编辑的 widget，点了只进格子，不回到源码。
        const table = parseTable(doc.sliceString(from, to), from);
        if (table) {
          ranges.push(Decoration.replace({ widget: new TableWidget(table) }).range(from, to));
          return false;
        }
        return;
      }

      // ---------- block marks ----------

      if (name === 'HeaderMark') {
        if (node.parent?.name.startsWith('SetextHeading')) return;
        if (isDraftLine(state, from)) {
          ranges.push(Decoration.mark({ class: 'cm-block-mark cm-heading-mark' }).range(from, to));
        } else {
          hideMark(state, ranges, from, to, { before: true, after: true });
        }
        return;
      }

      if (name === 'QuoteMark') {
        if (isDraftLine(state, from)) {
          ranges.push(Decoration.mark({ class: 'cm-block-mark' }).range(from, to));
        } else {
          hideMark(state, ranges, from, to, { after: true });
        }
        return;
      }

      if (name === 'ListMark') {
        const item = node.parent;
        if (item?.parent?.name !== 'BulletList') return;
        if (!/[ \t]/.test(doc.sliceString(to, to + 1))) return;
        if (item.getChild('Task')) {
          ranges.push(hidden.range(from, to + 1));
        } else {
          addBullet(ranges, doc.lineAt(from).from, from, to + 1);
        }
        return;
      }

      if (name === 'TaskMarker') {
        const marker = doc.sliceString(from, to);
        ranges.push(
          Decoration.replace({
            widget: new TaskWidget(/x/i.test(marker), from),
          }).range(from, to),
        );
        return;
      }

      // ---------- inline styling ----------

      if (name === 'StrongEmphasis') {
        ranges.push(Decoration.mark({ class: 'cm-strong' }).range(from, to));
        return;
      }
      if (name === 'Emphasis') {
        ranges.push(Decoration.mark({ class: 'cm-em' }).range(from, to));
        return;
      }
      if (name === 'Strikethrough') {
        ranges.push(Decoration.mark({ class: 'cm-strike' }).range(from, to));
        return;
      }
      if (name === 'InlineCode') {
        ranges.push(Decoration.mark({ class: 'cm-inline-code' }).range(from, to));
        return;
      }
      if (name === 'Link') {
        // Lezer also calls a standalone [word] a Link. Keep such text literal.
        const marks = node.getChildren('LinkMark');
        if (marks.length < 4) return;
        const start = marks[0].to, end = marks[1].from;
        if (start < end) ranges.push(Decoration.mark({ class: 'cm-link' }).range(start, end));
        return;
      }
      if (name === 'Autolink') {
        ranges.push(Decoration.mark({ class: 'cm-link' }).range(from, to));
        return;
      }

      // ---------- inline marks: hide unless the cursor is inside the parent ----------

      if (name === 'EmphasisMark' || name === 'StrikethroughMark') {
        inlineMark(state, ranges, node);
        return;
      }

      if (name === 'CodeMark') {
        const parent = node.parent;
        if (parent?.name === 'FencedCode') ranges.push(hidden.range(from, to));
        else if (parent?.name === 'InlineCode') inlineMark(state, ranges, node);
        return;
      }

      if (name === 'CodeInfo') {
        ranges.push(hidden.range(from, to));
        return;
      }

      if (name === 'LinkMark' || name === 'URL' || name === 'LinkTitle') {
        const parent = node.parent;
        if (!parent) return;
        if (parent.name === 'Autolink' && name === 'LinkMark' ||
            parent.name === 'Link' && parent.getChildren('LinkMark').length >= 4 ||
            parent.name === 'Image') {
          inlineMark(state, ranges, node);
        }
        return;
      }

      if (name === 'Image') {
        if (!touchesSelection(state, from, to) && addImage(state, ranges, from, to)) {
          return false; // skip the image's syntax children; the widget replaces them
        }
      }
    },
  });

  return Decoration.set(ranges, true);
}

// 用 StateField 提供装饰：跨行替换（表格 widget）只允许从 state field 来。
const livePreviewField = StateField.define<DecorationSet>({
  create(state) {
    return buildLiveDecorations(state);
  },
  update(decorations, tr) {
    if (tr.docChanged || tr.selection || tr.effects.length) {
      return buildLiveDecorations(tr.state);
    }
    if (syntaxTree(tr.state) !== syntaxTree(tr.startState)) {
      return buildLiveDecorations(tr.state);
    }
    return decorations;
  },
  provide: (field) => EditorView.decorations.from(field),
});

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
      const pos = Number(box.dataset.pos);
      if (!Number.isFinite(pos)) return false;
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

export const livePreview = [draftLineField, livePreviewField, skipFenceLines, taskClickHandler, prefixKeys, fenceKeys];
