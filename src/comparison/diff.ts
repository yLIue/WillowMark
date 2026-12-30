import { diffArrays } from 'diff';

export type ChangeKind = 'addition' | 'deletion' | 'whitespace';

export interface TextChange {
  /** 行号从 1 开始。纯删除时，line 指向删除处的下一行，可能位于文末之后。 */
  line: number;
  previousLine: number;
  before: string[];
  after: string[];
  kind: ChangeKind;
}

export type Counter = (text: string) => number;

export function countCharacters(text: string) {
  // 每个代理对只计一次，避免为长文创建逐字数组。
  return text.replace(/\s+|[\uD800-\uDBFF](?=[\uDC00-\uDFFF])/g, '').length;
}

// 独立于编辑器、文件路径和快照。详细统计可以注入自己的计数规则。
export function compareCounts(previous: string, current: string, count: Counter = countCharacters) {
  const baseline = count(previous);
  const total = previous === current ? baseline : count(current);
  return { baseline, total, delta: total - baseline };
}

function kindOf(before: string[], after: string[]): ChangeKind {
  const oldText = before.join('').replace(/\s+/gu, '');
  const newText = after.join('').replace(/\s+/gu, '');
  if (oldText === newText) return 'whitespace';
  // 等长替换也包含新内容，灰色只用于纯空白变化。
  return countCharacters(oldText) > countCharacters(newText) ? 'deletion' : 'addition';
}

export function commonEdges(a: string, b: string) {
  const limit = Math.min(a.length, b.length);
  let head = 0, tail = 0;
  while (head < limit && a[head] === b[head]) head++;
  while (head + tail < limit && a[a.length - tail - 1] === b[b.length - tail - 1]) tail++;
  return { head, tail };
}

// 行数不等时，按共同的行首、行尾为候选行打分，保持原顺序并跳过插入或删除的行。
function alignedIndices(shorter: string[], longer: string[]): number[] {
  const extra = longer.length - shorter.length;
  if (!extra) return shorter.map((_, i) => i);

  function similarity(a: string, b: string) {
    const { head, tail } = commonEdges(a, b);
    return (head + tail) / Math.max(1, a.length, b.length);
  }

  // scores[skip] 是已跳过 skip 行时，剩余各行的最佳总分。平分时优先就近配对。
  const scores = new Float64Array(extra + 1);
  const skipLine = shorter.map(() => new Uint8Array(extra));
  for (let i = shorter.length - 1; i >= 0; i--) {
    for (let skip = extra; skip >= 0; skip--) {
      scores[skip] += similarity(shorter[i], longer[i + skip]);
      if (skip < extra && scores[skip + 1] > scores[skip]) {
        scores[skip] = scores[skip + 1];
        skipLine[i][skip] = 1;
      }
    }
  }
  let skipped = 0;
  return skipLine.map((row, i) => {
    while (row[skipped]) skipped++;
    return i + skipped;
  });
}

export function compareTexts(previous: string, current: string): TextChange[] {
  if (previous === current) return [];
  const changes: TextChange[] = [];
  const oldLines = previous.split('\n');
  const newLines = current.split('\n');
  let oldIndex = 0, index = 0;

  function record(before: string[], after: string[], kind = kindOf(before, after)) {
    changes.push({ previousLine: oldIndex + 1, line: index + 1, before, after, kind });
    oldIndex += before.length;
    index += after.length;
  }

  function block(before: string[], after: string[]) {
    // 纯增删、折行和合行保留整体。连续替换逐行预览，避免跨行匹配字符。
    const overall = kindOf(before, after);
    if (!before.length || !after.length || overall === 'whitespace' || (before.length === 1 && after.length === 1)) {
      record(before, after, overall);
      return;
    }
    const moreNew = after.length >= before.length;
    const longer = moreNew ? after : before;
    const indices = alignedIndices(moreNew ? before : after, longer);
    let start = 0;
    function recordGap(end: number) {
      if (start === end) return;
      const lines = longer.slice(start, end);
      if (moreNew) record([], lines);
      else record(lines, []);
    }
    indices.forEach((j, i) => {
      recordGap(j);
      record([before[moreNew ? i : j]], [after[moreNew ? j : i]]);
      start = j + 1;
    });
    recordGap(longer.length);
  }

  // 限制最坏情况下的搜索开销。大段重写时仍保留首尾相同的行。
  const parts = diffArrays(oldLines, newLines, { maxEditLength: 1200, timeout: 50 });
  if (!parts) {
    let endA = oldLines.length, endB = newLines.length;
    while (oldIndex < endA && index < endB && oldLines[oldIndex] === newLines[index]) {
      oldIndex++;
      index++;
    }
    while (endA > oldIndex && endB > index && oldLines[endA - 1] === newLines[endB - 1]) {
      endA--;
      endB--;
    }
    record(oldLines.slice(oldIndex, endA), newLines.slice(index, endB));
    return changes;
  }

  let removed: string[] = [], added: string[] = [];
  function flush() {
    if (removed.length || added.length) block(removed, added);
    removed = [];
    added = [];
  }
  for (const part of parts) {
    if (part.removed) removed = part.value;
    else if (part.added) added = part.value;
    else {
      flush();
      index += part.count;
      oldIndex += part.count;
    }
  }
  flush();
  return changes;
}
