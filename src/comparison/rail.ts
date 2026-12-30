import { diffChars } from 'diff';
import type { EditorHandle } from '../editor';
import { commonEdges, type TextChange } from './diff';

function previewEdits(before: string, after: string) {
  const edits = diffChars(before, after, { maxEditLength: 300 });
  if (edits) return edits;
  // 大段改写超过逐字搜索上限时，仍保留两边相同的上下文。
  const { head, tail } = commonEdges(before, after);
  return [
    { value: before.slice(0, head), removed: false, added: false },
    { value: before.slice(head, before.length - tail), removed: true, added: false },
    { value: after.slice(head, after.length - tail), removed: false, added: true },
    { value: before.slice(before.length - tail), removed: false, added: false },
  ].filter(edit => edit.value);
}

function preview(tooltip: HTMLElement, change: TextChange, linked: boolean) {
  // 长段落的改动常在末尾。截取首处差异附近的文字，保留一点前文。
  const [oldLine = ''] = change.before, [newLine = ''] = change.after;
  let common = 0;
  while (common < oldLine.length && oldLine[common] === newLine[common]) common++;
  const start = Math.max(0, common - 36);
  const visible = (lines: string[]) => {
    if (!lines.length) return '';
    const text = [lines[0].slice(start), ...lines.slice(1, 12)].join('\n');
    const sample = (start ? '…' : '') + text.slice(0, 600);
    const formatted = change.kind === 'whitespace'
      ? sample.replace(/ /g, '·').replace(/\t/g, '⇥').replace(/\n/g, '↵\n')
      : sample;
    return (formatted || '↵') + (lines.length > 12 || text.length > 600 ? '…' : '');
  };
  const before = visible(change.before), after = visible(change.after);
  const edits = previewEdits(before, after);
  tooltip.replaceChildren();
  for (const removed of [true, false]) {
    const text = removed ? before : after;
    if (!text) continue;
    const row = document.createElement('div');
    row.className = removed ? 'deletion' : 'addition';
    const label = document.createElement('strong');
    label.textContent = removed
      ? (linked ? '− 对照' : '− 快照') + ' · 第 ' + change.previousLine + ' 行'
      : (linked ? '+ 主文件' : '+ 当前') + ' · 第 ' + change.line + ' 行';
    const code = document.createElement('pre');
    for (const edit of edits) {
      if (removed ? edit.added : edit.removed) continue;
      if (!edit.added && !edit.removed) code.append(edit.value);
      else {
        const mark = document.createElement('mark');
        mark.textContent = edit.value;
        code.append(mark);
      }
    }
    row.append(label, code);
    tooltip.append(row);
  }
}

export function createRail(editor: EditorHandle) {
  const rail = document.getElementById('change-rail')!;
  const tooltip = document.getElementById('change-tooltip')!;
  const workspace = document.getElementById('workspace')!;
  const counter = document.getElementById('change-count')!;
  const prev = document.getElementById('change-prev') as HTMLButtonElement;
  const next = document.getElementById('change-next') as HTMLButtonElement;
  const { view } = editor;
  let changes: TextChange[] = [];
  let selected = -1;

  function measure() {
    tooltip.hidden = true;
    if (!changes.length || rail.hidden) return;
    view.requestMeasure({
      key: rail,
      read() {
        const top = view.documentTop - workspace.getBoundingClientRect().top + workspace.scrollTop;
        const scale = rail.clientHeight / workspace.scrollHeight;
        const doc = view.state.doc;
        const block = (line: number) => view.lineBlockAt(doc.line(Math.min(line, doc.lines)).from);
        return changes.map(({ line, after }) => {
          const start = line > doc.lines ? block(doc.lines).bottom : block(line).top;
          const end = after.length ? block(line + after.length - 1).bottom : start;
          return { y: (top + start) * scale, height: Math.max(6, (end - start) * scale) };
        });
      },
      write(positions) {
        positions.forEach(({ y, height }, i) => {
          const button = rail.children[i] as HTMLElement;
          button.style.top = y + 'px';
          button.style.height = height + 'px';
        });
      },
    });
  }

  const observer = new ResizeObserver(measure);
  for (const node of [workspace, view.contentDOM, rail]) observer.observe(node);

  function show(index: number, linked: boolean) {
    const rect = rail.children[index].getBoundingClientRect();
    preview(tooltip, changes[index], linked);
    tooltip.hidden = false;
    tooltip.style.right = innerWidth - rect.left + 8 + 'px';
    tooltip.style.top = Math.max(8, Math.min(rect.top, innerHeight - tooltip.offsetHeight - 8)) + 'px';
  }

  function jump(index: number) {
    if (!changes.length) return;
    rail.children[selected]?.classList.remove('selected');
    selected = (index + changes.length) % changes.length;
    rail.children[selected].classList.add('selected');
    const { line } = changes[selected];
    const doc = view.state.doc;
    editor.reveal(line > doc.lines ? doc.length : doc.line(line).from);
    counter.textContent = (selected + 1) + ' / ' + changes.length + ' 处差异';
  }
  prev.onclick = () => jump(selected < 0 ? -1 : selected - 1);
  next.onclick = () => jump(selected + 1);

  return function render(nextChanges?: TextChange[], linked = false) {
    changes = nextChanges ?? [];
    selected = -1;
    tooltip.hidden = true;
    rail.hidden = !nextChanges;
    counter.textContent = changes.length ? changes.length + ' 处差异' : linked ? '与对照一致' : '与快照一致';
    prev.disabled = next.disabled = !changes.length;
    rail.replaceChildren(...changes.map((change, i) => {
      const marker = document.createElement('button');
      marker.className = 'change-marker ' + change.kind;
      // 删除位置与紧随其后的修改共用行号，两条并排才能分别悬停。
      if (changes[i + 1]?.line === change.line) marker.classList.add('before-line');
      const label = { addition: '增加', deletion: '删除', whitespace: '空白变化' }[change.kind];
      marker.setAttribute('aria-label', '第 ' + change.line + ' 行，' + label);
      marker.setAttribute('aria-describedby', tooltip.id);
      marker.onmouseenter = marker.onfocus = () => show(i, linked);
      marker.onmouseleave = marker.onblur = () => { tooltip.hidden = true; };
      marker.onclick = () => jump(i);
      return marker;
    }));
    measure();
  };
}
