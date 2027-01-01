const headings = Array.from({ length: 6 }, (_, i) => {
  const key = 'h' + (i + 1);
  return { key, label: key.toUpperCase(), selector: `.cm-${key}, .cm-draft-${key}`, fallback: i === 5 ? '--muted' : '' };
});
const colors: { key: string; label: string; selector: string; fallback?: string }[] = [
  ...headings,
  { key: 'text', label: '正文', selector: '.cm-content' },
  { key: 'cursor', label: '光标', selector: '', fallback: '--text' },
  { key: 'strong', label: '加粗', selector: '.cm-strong, .cm-source-strong' },
  { key: 'em', label: '斜体', selector: '.cm-em, .cm-source-em' },
  { key: 'link', label: '链接', selector: '.cm-link, .cm-source-link', fallback: '--accent' },
  { key: 'code', label: '代码', selector: '.cm-inline-code, .cm-codeblock, .cm-source-code' },
];
const hexColor = /^#[0-9a-f]{6}$/i;

export function setupColors(theme: HTMLSelectElement) {
  const dialog = document.querySelector<HTMLDialogElement>('#color-dialog')!;
  const sampleHeading = document.getElementById('sample-heading')!;
  const template = document.querySelector<HTMLTemplateElement>('#color-row')!;
  const overrides = document.createElement('style');
  document.head.append(overrides);
  const values = new Map<string, string>();
  const storageKey = (key: string) => `willowmark.colors.${theme.value}.${key}`;

  function apply() {
    // 源码中标题和加粗可能共用一个 span。只为自定义项生成规则，让未设置的行内文字继承所在标题的颜色。
    const rules = [];
    for (const { key, selector } of colors) {
      const value = values.get(key);
      if (!value) continue;
      if (key === 'cursor') rules.push(`:root { --editor-cursor: ${value}; }`);
      else rules.push(`#editor-host .cm-editor :is(${selector}), #color-dialog .sample-${key} { color: ${value}; }`);
    }
    overrides.textContent = rules.join('\n');
  }

  const rows = colors.map(({ key, label, fallback }) => {
    const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    const caption = row.querySelector('label')!;
    const [picker, hex] = row.querySelectorAll('input');
    const reset = row.querySelector('button')!;
    picker.id = 'color-' + key;
    caption.htmlFor = picker.id;
    caption.textContent = label;
    hex.setAttribute('aria-label', label + '色值');
    reset.title = '恢复' + label + '默认色';
    reset.setAttribute('aria-label', reset.title);
    if (key.startsWith('h')) {
      document.getElementById('heading-colors')!.append(row);
      row.addEventListener('focusin', () => { sampleHeading.className = 'sample-' + key; });
    } else {
      document.getElementById('text-colors')!.append(row);
    }

    picker.oninput = () => save(key, picker.value);
    hex.oninput = () => {
      const value = hex.value.startsWith('#') ? hex.value : '#' + hex.value;
      if (hexColor.test(value)) save(key, value);
    };
    hex.onblur = () => { hex.value = picker.value.toUpperCase(); };
    reset.onclick = () => save(key);

    return (style: CSSStyleDeclaration) => {
      const defaultColor = fallback ? style.getPropertyValue(fallback) : values.get('text') || style.getPropertyValue('--text');
      picker.value = values.get(key) || defaultColor.trim();
      if (document.activeElement !== hex) hex.value = picker.value.toUpperCase();
      reset.disabled = !values.has(key);
    };
  });

  function refresh() {
    const style = getComputedStyle(document.documentElement);
    for (const update of rows) update(style);
  }

  function save(key: string, value?: string) {
    if (value) {
      values.set(key, value);
      localStorage.setItem(storageKey(key), value);
    } else {
      values.delete(key);
      localStorage.removeItem(storageKey(key));
    }
    apply();
    refresh();
  }

  document.getElementById('color-settings')!.onclick = () => {
    document.getElementById('color-theme')!.textContent = theme.selectedOptions[0].text;
    refresh();
    dialog.showModal();
  };
  document.getElementById('color-reset')!.onclick = () => {
    for (const key of values.keys()) localStorage.removeItem(storageKey(key));
    values.clear();
    apply();
    refresh();
  };
  document.getElementById('color-done')!.onclick = () => dialog.close();

  return function loadColors() {
    values.clear();
    for (const { key } of colors) {
      const value = localStorage.getItem(storageKey(key));
      if (value && hexColor.test(value)) values.set(key, value);
    }
    apply();
  };
}
