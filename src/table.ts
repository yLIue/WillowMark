import type { EditorState } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';
import { syntaxTree } from '@codemirror/language';
import type { SyntaxNode } from '@lezer/common';
import { EditorView, WidgetType } from '@codemirror/view';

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

function cellValue(text: string): string {
  return text.replace(/<br\s*\/?>/gi, '\n');
}

function cellSource(value: string): string {
  return value.replace(/\n/g, '<br>').replace(/(?<!\\)\|/g, '\\|');
}

// 单元格是独立的 textarea，换行在文档里可能占多个字符。
export function cellSelection(state: EditorState, input: HTMLTextAreaElement) {
  const wrap = input.closest<HTMLElement>('.cm-table-widget');
  if (!wrap || input.selectionStart === input.selectionEnd) return null;
  const table = findTableAt(state, Number(wrap.dataset.from));
  if (!table) return null;
  const row = Number(input.dataset.row), col = Number(input.dataset.col);
  const cell = row === 0 ? table.header[col] : table.rows[row - 1]?.[col];
  if (!cell) return null;
  const { from, text } = cell;
  const value = input.value;
  // 编辑中输入的竖线只在源码中转义，输入框仍显示单个竖线。
  const editing = cellValue(text) !== value;
  if (editing && cellSource(value).trim() !== text) return null;
  function offset(index: number) {
    if (editing) {
      const length = cellSource(value.slice(0, index)).trimStart().length;
      return from + Math.min(length, text.length);
    }
    let pos = index;
    for (const match of text.matchAll(/<br\s*\/?>/gi)) {
      if (match.index >= pos) break;
      pos += match[0].length - 1;
    }
    return from + pos;
  }
  return { from: offset(input.selectionStart), to: offset(input.selectionEnd) };
}

function emptyRow(columns: number): string {
  return '|' + '  |'.repeat(columns);
}

function focusCell(view: EditorView, from: number, row: number, col: number) {
  const selector = `.cm-table-widget[data-from="${from}"] .cm-table-cell[data-row="${row}"][data-col="${col}"]`;
  view.contentDOM.querySelector<HTMLTextAreaElement>(selector)?.focus();
}

export function createTable(view: EditorView): boolean {
  const { state } = view;
  const { doc, selection: { main, ranges } } = state;
  if (ranges.length !== 1 || !main.empty || view.composing) return false;
  const line = doc.lineAt(main.head);
  if (main.head !== line.to || !/^ {0,3}\|(?:[^\\]|\\.)*\|[ \t]*$/.test(line.text)) return false;
  const from = line.from + line.text.indexOf('|');
  const node = syntaxTree(state).resolveInner(from, 1);
  if (node.name !== 'Paragraph' || node.parent?.name !== 'Document') return false;
  const header = splitTableCells(line.text, line.from);
  if (header.length < 2 || header.every(cell => !cell.text || /^:?-+:?$/.test(cell.text))) return false;

  // 与前后正文隔开，避免 Markdown 把下一段也当作表格数据。
  const before = node.from < from ? '\n' : '';
  const after = line.number < doc.lines && doc.line(line.number + 1).text.trim() ? '\n' : '';
  const separator = '|' + ' --- |'.repeat(header.length);
  const insert = '\n' + separator + '\n' + emptyRow(header.length);
  view.dispatch({
    changes: [{ from: line.from, insert: before }, { from: line.to, insert: insert + after }],
    selection: { anchor: line.to + before.length + insert.length },
    annotations: isolateHistory.of('full'),
    userEvent: 'input.table',
    scrollIntoView: true,
  });
  focusCell(view, from + before.length, 1, 0);
  return true;
}

function createCellInput(
  cell: TableCell,
  row: number,
  col: number,
  align: string,
): HTMLTextAreaElement {
  const input = document.createElement('textarea');
  input.rows = 1;
  input.className = 'cm-table-cell';
  input.spellcheck = false;
  input.value = cellValue(cell.text);
  input.dataset.row = String(row);
  input.dataset.col = String(col);
  input.style.textAlign = align;
  input.setAttribute('aria-label', `表格 第 ${row + 1} 行 第 ${col + 1} 列`);
  return input;
}

export class TableWidget extends WidgetType {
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

    // Shift+Enter 由 textarea 原生处理，保留选区替换、输入法和撤销行为。
    wrap.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing || event.altKey || event.shiftKey) return;
      if (!event.ctrlKey && !event.metaKey) return;
      const input = event.target;
      if (!(input instanceof HTMLTextAreaElement)) return;
      event.preventDefault();
      const table = findTableAt(view.state, Number(wrap.dataset.from));
      if (!table) return;
      const row = Number(input.dataset.row);
      // 表头与第一行数据之间还有一行 Markdown 分隔符。
      const { doc } = view.state;
      const end = doc.line(doc.lineAt(table.from).number + 1 + row).to;
      view.dispatch({
        changes: { from: end, insert: '\n' + emptyRow(table.header.length) },
        annotations: isolateHistory.of('full'),
        userEvent: 'input.table',
      });
      focusCell(view, table.from, row + 1, Number(input.dataset.col));
    });

    wrap.addEventListener('input', (event) => {
      const input = event.target as HTMLTextAreaElement;
      if (!input.classList.contains('cm-table-cell')) return;
      const row = Number(input.dataset.row);
      const col = Number(input.dataset.col);
      const fresh = findTableAt(view.state, Number(wrap.dataset.from));
      if (!fresh) return;
      const cell = row === 0 ? fresh.header[col] : fresh.rows[row - 1]?.[col];
      // 分隔竖线和两侧的排版空格归表格所有，连续敲字时不要反复追加尾空格。
      const insert = cellSource(input.value).trim();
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
    const inputs = dom.querySelectorAll<HTMLTextAreaElement>('textarea.cm-table-cell');
    if (inputs.length !== cells.length) return false;
    const cols = Math.max(1, this.data.header.length);
    cells.forEach((cell, i) => {
      const input = inputs[i];
      if (!input) return;
      const value = cellValue(cell.text);
      if (document.activeElement !== input && input.value !== value) input.value = value;
      input.style.textAlign = this.data.align[i % cols] || 'left';
    });
    return true;
  }
}

function splitTableCells(line: string, lineStart: number): TableCell[] {
  const chunks: Array<{ raw: string; start: number }> = [];
  let chunkStart = 0;
  for (let i = 0; i <= line.length; i++) {
    // 反斜线转义下一个字符，成对的反斜线不会转义其后的列分隔符。
    if (line[i] === '\\' && i + 1 < line.length) {
      i++;
      continue;
    }
    if (i === line.length || line[i] === '|') {
      chunks.push({ raw: line.slice(chunkStart, i), start: lineStart + chunkStart });
      chunkStart = i + 1;
    }
  }
  if (chunks.length && chunks[0].raw.trim() === '') chunks.shift();
  if (chunks.length && chunks[chunks.length - 1].raw.trim() === '') chunks.pop();
  return chunks.map(({ raw, start }) => {
    const text = raw.trim();
    const leading = text ? raw.length - raw.trimStart().length : Math.floor(raw.length / 2);
    return { text, from: start + leading, to: start + leading + text.length };
  });
}

export function parseTable(raw: string, from: number): ParsedTable | null {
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
