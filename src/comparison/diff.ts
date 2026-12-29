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
    // 折行、合行要整体判断。逐行替换则把相邻但方向不同的更改分开标记。
    const overall = kindOf(before, after);
    if (before.length !== after.length || before.length < 2 || overall === 'whitespace') {
      record(before, after, overall);
      return;
    }
    let start = 0;
    let kind = kindOf([before[0]], [after[0]]);
    for (let i = 1; i < before.length; i++) {
      const next = kindOf([before[i]], [after[i]]);
      if (next !== kind) {
        record(before.slice(start, i), after.slice(start, i), kind);
        start = i;
        kind = next;
      }
    }
    record(before.slice(start), after.slice(start), kind);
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
