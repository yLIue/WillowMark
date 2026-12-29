interface OutlineItem { level: number; text: string; pos: number }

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
