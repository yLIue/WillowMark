import type { EditorView } from '@codemirror/view';
import { desktop } from './desktop';

const defaultFont = 'Microsoft YaHei';
const commonFonts = new Map([
  [defaultFont, '微软雅黑'], ['SimSun', '宋体'], ['KaiTi', '楷体'],
  ['FangSong', '仿宋'], ['SimHei', '黑体'], ['DengXian', '等线'],
  ['Arial', 'Arial'], ['Georgia', 'Georgia'], ['Times New Roman', 'Times New Roman'],
  ['Consolas', 'Consolas'], ['Courier New', 'Courier New'],
]);

type LocalFontWindow = Window & {
  queryLocalFonts?: () => Promise<{ family: string }[]>;
};

export function setupFonts(view: EditorView) {
  const dialog = document.querySelector<HTMLDialogElement>('#font-dialog')!;
  const local = document.querySelector<HTMLButtonElement>('#font-local')!;
  const zh = dialog.querySelector<HTMLSelectElement>('#font-zh')!;
  const en = dialog.querySelector<HTMLSelectElement>('#font-en')!;
  const code = dialog.querySelector<HTMLSelectElement>('#font-code')!;
  const controls = [zh, en, code];
  const style = document.documentElement.style;
  let chineseFace: FontFace | undefined;

  function apply() {
    // 英文字体（包括微软雅黑）也可能包含汉字，优先把汉字和全角标点交给中文字体。
    if (chineseFace) {
      document.fonts.delete(chineseFace);
      chineseFace = undefined;
    }
    const chinese = JSON.stringify(zh.value);
    const english = JSON.stringify(en.value);
    let prose = english;
    if (chinese !== english) {
      chineseFace = new FontFace('WillowMarkCJK', `local(${chinese})`, {
        unicodeRange: 'U+2E80-303F,U+3100-312F,U+31A0-31BF,U+3400-4DBF,U+4E00-9FFF,U+F900-FAFF,U+FF01-FF60,U+20000-323AF',
      });
      document.fonts.add(chineseFace);
      prose = `WillowMarkCJK, ${english}, ${chinese}`;
    }
    style.setProperty('--prose-font', `${prose}, var(--font-fallback)`);
    style.setProperty('--code-font', `${JSON.stringify(code.value)}, var(--font-fallback)`);
    view.requestMeasure();
  }

  function save() {
    for (const select of controls) localStorage.setItem('willowmark.' + select.id, select.value);
    apply();
  }

  function fillOptions(select: HTMLSelectElement, current: string, families: string[] = []) {
    select.replaceChildren();
    for (const [family, label] of commonFonts) select.add(new Option(label, family));
    if (families.length) {
      const group = document.createElement('optgroup');
      group.label = '其他本机字体';
      for (const family of families) group.append(new Option(family, family));
      select.append(group);
    }
    // 启动时还没读取系统字体，先保留上次选择。
    if (!commonFonts.has(current) && !families.includes(current)) select.add(new Option(current, current));
    select.value = current;
  }

  for (const select of controls) {
    fillOptions(select, localStorage.getItem('willowmark.' + select.id) || defaultFont);
    select.onchange = save;
  }
  apply();

  const fonts = window as LocalFontWindow;
  async function loadLocalFonts() {
    if (!fonts.queryLocalFonts || local.disabled) return;
    local.disabled = true;
    try {
      const families = new Set((await fonts.queryLocalFonts()).map(font => font.family));
      if (!families.size) throw new Error('没有可用的本机字体');
      const extra = [...families].filter(name => !commonFonts.has(name) && !name.startsWith('@')).sort();
      for (const select of controls) fillOptions(select, select.value, extra);
      local.hidden = true;
    } catch {
      local.hidden = false;
      local.textContent = '无法读取本机字体';
    }
  }

  local.hidden = !!desktop || !fonts.queryLocalFonts;
  local.onclick = loadLocalFonts;
  document.getElementById('font-settings')!.onclick = () => {
    dialog.showModal();
    if (desktop) void loadLocalFonts();
  };
  document.getElementById('font-reset')!.onclick = () => {
    for (const select of controls) select.value = defaultFont;
    save();
  };
  document.getElementById('font-done')!.onclick = () => dialog.close();
  dialog.onclose = () => {
    view.focus();
    // Chromium 关闭模态框后可能将原生选区重置到文首，按编辑器选区同步回来。
    const { anchor, head } = view.state.selection.main;
    const from = view.domAtPos(anchor);
    const to = view.domAtPos(head);
    window.getSelection()?.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
  };
}
