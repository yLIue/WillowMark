import { countText, type ReferenceText, type Statistics, type TextSource } from './statistics';

const labels = {
  total: '总字数', han: '汉字', letters: '字母', digits: '数字',
  punctuation: '标点符号', other: '其他符号', characters: '字符总数', lines: '原文行数',
} satisfies Record<keyof Statistics, string>;
type Metric = keyof Statistics;
const keys = Object.keys(labels) as Metric[];
const metricKey = 'willowmark.statistics.metric';
const numbers = new Intl.NumberFormat('zh-CN');

function showCount(element: HTMLElement, value: number, baseline?: number, statusMetric?: Metric) {
  const number = numbers.format(value);
  element.textContent = !statusMetric ? number
    : statusMetric === 'total' ? number + ' 字' : labels[statusMetric] + ' ' + number;
  if (baseline === undefined || (value === baseline && !statusMetric)) return;
  const delta = value - baseline;
  const change = document.createElement('span');
  change.className = delta > 0 ? 'count-increase' : delta < 0 ? 'count-decrease' : 'count-unchanged';
  change.textContent = delta ? (delta > 0 ? '+' : '') + numbers.format(delta) : '±0';
  element.append(change);
}

// 每个来源最多保留一个待处理请求。切换文档或取消对照时，旧结果直接丢弃。
type Target = 'current' | 'reference';

function createCounter(receive: (target: Target, stats: Statistics) => void) {
  let worker: Worker | undefined;
  const pending = new Map<Target, TextSource>();
  let running: Target | undefined;

  function runNext() {
    if (running || !pending.size) return;
    const [target, source] = pending.entries().next().value!;
    pending.delete(target);
    running = target;
    worker ??= new Worker(new URL('./statistics.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<Statistics>) => {
      if (!pending.has(target)) receive(target, data);
      running = undefined;
      runNext();
    };
    worker.postMessage(source);
  }

  return (target: Target, source?: TextSource) => {
    if (source && source.text.length > 2048) {
      pending.set(target, source);
    } else {
      // 切回短文时丢弃长文的迟到结果，不影响另一侧的对照请求。
      pending.delete(target);
      if (running === target || (target === 'current' && !running && worker)) {
        worker?.terminate();
        worker = undefined;
        running = undefined;
      }
      if (source) receive(target, countText(source));
    }
    runNext();
  };
}

export function setupStatistics() {
  const status = document.getElementById('word-count')!;
  const panel = document.getElementById('statistics')!;
  const title = document.getElementById('statistics-reference')!;
  const list = document.getElementById('statistics-list')!;
  const saved = localStorage.getItem(metricKey);
  let selected: Metric = keys.find(key => key === saved) ?? 'total';
  let activeId: string | undefined;
  let current: Statistics | undefined;
  let reference: Statistics | undefined;
  let label: string | undefined;

  const rows = keys.map(key => {
    const button = document.createElement('button');
    button.dataset.metric = key;
    const value = document.createElement('span');
    button.append(labels[key], value);
    button.onclick = () => {
      selected = key;
      localStorage.setItem(metricKey, key);
      render();
      panel.hidePopover();
    };
    list.append(button);
    return { key, button, value };
  });

  function render() {
    title.hidden = !reference;
    title.textContent = reference ? '对照 · ' + label : '';
    list.hidden = !current;
    if (!current) {
      status.textContent = '统计中…';
      return;
    }
    showCount(status, current[selected], reference?.[selected], selected);
    for (const { key, button, value } of rows) {
      button.setAttribute('aria-pressed', String(key === selected));
      showCount(value, current[key], reference?.[key]);
    }
  }

  const count = createCounter((target, stats) => {
    if (target === 'current') current = stats;
    else if (label !== undefined) reference = stats;
    render();
  });

  function compare(source?: ReferenceText) {
    label = source?.label;
    reference = undefined;
    count('reference', source);
    if (!reference) render();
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
