import type { ReferenceText, Statistics, TextSource } from './statistics';

const labels = {
  total: '总字数', han: '汉字', letters: '字母', digits: '数字',
  punctuation: '标点符号', other: '其他符号', characters: '字符总数', lines: '原文行数',
} satisfies Record<keyof Statistics, string>;
const keys = Object.keys(labels) as (keyof Statistics)[];
const numbers = new Intl.NumberFormat('zh-CN');

function showCount(element: HTMLElement, value: number, baseline?: number, unit = '') {
  element.textContent = numbers.format(value) + unit;
  if (baseline === undefined || (value === baseline && !unit)) return;
  const delta = value - baseline;
  const change = document.createElement('span');
  change.className = delta > 0 ? 'count-increase' : delta < 0 ? 'count-decrease' : 'count-unchanged';
  change.textContent = delta ? (delta > 0 ? '+' : '') + numbers.format(delta) : '±0';
  element.append(change);
}

function renderStatistics(stats?: Statistics, reference?: Statistics, title?: string) {
  const count = document.getElementById('word-count')!;
  const label = document.getElementById('statistics-reference')!;
  const list = document.getElementById('statistics-list')!;
  label.hidden = !reference;
  label.textContent = reference ? '对照 · ' + title : '';
  if (!stats) {
    count.textContent = '统计中…';
    list.replaceChildren();
    return;
  }
  showCount(count, stats.total, reference?.total, ' 字');
  list.replaceChildren(...keys.map(key => {
    const row = document.createElement('div');
    row.dataset.metric = key;
    const name = document.createElement('dt');
    name.textContent = labels[key];
    const value = document.createElement('dd');
    showCount(value, stats[key], reference?.[key]);
    row.append(name, value);
    return row;
  }));
}

// 每个来源最多保留一个待处理请求。切换文档或取消对照时，旧结果直接丢弃。
type Target = 'current' | 'reference';

function createCounter(receive: (target: Target, stats: Statistics) => void) {
  const worker = new Worker(new URL('./statistics.worker.ts', import.meta.url), { type: 'module' });
  const pending = new Map<Target, TextSource>();
  let running: Target | undefined;

  function runNext() {
    if (running || !pending.size) return;
    const [target, source] = pending.entries().next().value!;
    pending.delete(target);
    running = target;
    worker.postMessage(source);
  }

  worker.onmessage = ({ data }: MessageEvent<Statistics>) => {
    if (running && !pending.has(running)) receive(running, data);
    running = undefined;
    runNext();
  };

  return (target: Target, source: TextSource) => {
    pending.set(target, source);
    runNext();
  };
}

export function setupStatistics() {
  let activeId: string | undefined;
  let current: Statistics | undefined;
  let reference: Statistics | undefined;
  let label: string | undefined;
  const count = createCounter((target, stats) => {
    if (target === 'current') current = stats;
    else if (label !== undefined) reference = stats;
    renderStatistics(current, reference, label);
  });

  function compare(source?: ReferenceText) {
    label = source?.label;
    reference = undefined;
    renderStatistics(current);
    if (source) count('reference', source);
  }

  function update(id: string, source: TextSource) {
    if (id !== activeId) {
      activeId = id;
      current = undefined;
      compare();
    }
    document.getElementById('statistics-markdown')!.hidden = source.format !== 'markdown';
    count('current', source);
  }

  return { update, compare };
}
