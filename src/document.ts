interface OutlineItem { level: number; text: string; pos: number }

export function getStats(text: string): { words: number; lines: number; minutes: number } {
  const plain = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`_\-[\]()!|~]/g, ' ');
  const cjk = (plain.match(/[\u3400-\u9fff]/g) || []).length;
  const latin = (plain.match(/[A-Za-z0-9]+/g) || []).length;
  const words = cjk + latin;
  return {
    words,
    lines: text.split('\n').length,
    minutes: Math.max(1, Math.ceil(words / 400)),
  };
}

export function getOutline(text: string): OutlineItem[] {
  const items: OutlineItem[] = [];
  let offset = 0;
  let inFence = false;
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (!inFence) {
      const m = line.match(/^(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?\s*$/);
      if (m) {
        const label = m[2]
          .replace(/`([^`]+)`/g, '$1')
          .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
          .replace(/[*_~]/g, '')
          .trim();
        items.push({
          level: m[1].length,
          text: label,
          pos: offset + m[0].indexOf(m[2], m[1].length),
        });
      }
    }
    offset += line.length + 1;
  }
  return items;
}
