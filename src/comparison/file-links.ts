import type { Snapshot } from '../desktop';

export function versionChoice(snapshot: Snapshot | undefined, selected: boolean) {
  const button = document.createElement('button');
  button.className = 'snapshot-select';
  button.setAttribute('aria-pressed', String(selected));
  const title = document.createElement('strong');
  title.textContent = snapshot?.title ?? '当前内容';
  button.append(title);
  if (snapshot) {
    const time = document.createElement('time');
    time.textContent = new Date(snapshot.created).toLocaleString('zh-CN', { hour12: false });
    button.append(time);
  }
  return button;
}

type Connect = (primary: string, reference: string, snapshot?: string) => void;

export function setupFileLinks(list: HTMLElement, history: (id: string) => Promise<Snapshot[]>,
  connect: Connect, select: (id: string) => void) {
  const link = document.getElementById('file-link')!;
  const path = link.querySelector('path')!;
  const tip = link.querySelector('circle')!;
  const picker = document.getElementById('reference-picker')!;
  const choices = picker.querySelector('div')!;
  const panel = list.parentElement!;
  let drag: { start: PointerEvent; button: HTMLElement; source: string } | undefined;
  let target: HTMLElement | undefined;
  let anchor: HTMLElement | undefined;
  let timer: number | undefined;
  let leaveTimer: number | undefined;
  let scrollFrame = 0;

  function hidePicker() {
    if (!anchor) return;
    clearTimeout(timer);
    clearTimeout(leaveTimer);
    leaveTimer = undefined;
    picker.hidden = true;
    choices.replaceChildren();
    anchor = undefined;
  }

  function hover(button?: HTMLElement | null) {
    if (!button && !picker.hidden) {
      // 允许从图标斜向移入较远的快照条目。
      leaveTimer ??= window.setTimeout(hidePicker, 180);
      return;
    }
    clearTimeout(leaveTimer);
    leaveTimer = undefined;
    if (button === anchor) return;
    hidePicker();
    if (!button) return;
    anchor = button;
    timer = window.setTimeout(() => showPicker(button), 250);
  }

  async function showPicker(button: HTMLElement) {
    const row = button.closest<HTMLElement>('.open-file')!;
    const id = row.dataset.id!;
    if (!button.isConnected) return;
    const rect = button.getBoundingClientRect();
    picker.querySelector('strong')!.textContent = '对照 · ' + row.querySelector('.file-row span')!.textContent;
    function position() {
      picker.style.top = Math.max(8, Math.min(rect.top - 8, innerHeight - picker.offsetHeight - 8)) + 'px';
    }
    const option = (snapshot?: Snapshot) => {
      const key = snapshot?.id ?? '';
      const selected = (drag ? '' : button.dataset.snapshot) === key;
      const item = versionChoice(snapshot, selected);
      item.dataset.snapshot = key;
      item.onclick = () => {
        hidePicker();
        select(key);
      };
      return item;
    };
    choices.replaceChildren(option());
    picker.hidden = false;
    picker.style.left = rect.right + 'px';
    position();
    try {
      const snapshots = await history(id);
      if (anchor !== button || !button.isConnected) return;
      choices.append(...snapshots.map(option));
      position();
    } catch {
      if (anchor === button) choices.append('无法读取历史快照');
    }
  }

  function highlight(row?: HTMLElement) {
    if (target === row) return;
    target?.classList.remove('link-target', 'over-icon');
    target = row;
    target?.classList.add('link-target');
  }

  function draw(x: number, y: number) {
    const rect = drag!.button.getBoundingClientRect();
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2 - 4;
    const bend = Math.min(48, Math.hypot(x - cx, y - cy) * .24);
    const mid = (cy + y) / 2;
    const offset = y > cy ? 2 : -2;
    path.setAttribute('d', `M${cx - 4} ${cy - 1 + offset} Q${cx - bend} ${mid} ${x} ${y}
      M${cx + 4} ${cy + 1 + offset} Q${cx + bend} ${mid} ${x} ${y}`);
    tip.setAttribute('cx', String(x));
    tip.setAttribute('cy', String(y));
  }

  function track(event: PointerEvent) {
    const { clientX: x, clientY: y } = event;
    draw(x, y);
    // 捕获指针后事件的 target 固定在列表上，按实际坐标找落点。
    const hit = document.elementFromPoint(x, y);
    picker.querySelector('.link-choice')?.classList.remove('link-choice');
    if (picker.contains(hit)) {
      hover(anchor);
      highlight(anchor?.closest<HTMLElement>('.open-file') ?? undefined);
      target?.classList.remove('over-icon');
      const choice = hit?.closest<HTMLElement>('button');
      choice?.classList.add('link-choice');
      return choice?.dataset.snapshot ?? null;
    }
    const row = hit?.closest<HTMLElement>('.open-file');
    highlight(row && row.dataset.id !== drag!.source ? row : undefined);
    const icon = target ? hit!.closest<HTMLElement>('.version-file') : null;
    target?.classList.toggle('over-icon', !!icon);
    hover(icon);
  }

  function scrollAtEdge(event: PointerEvent) {
    cancelAnimationFrame(scrollFrame);
    if (panel.scrollHeight <= panel.clientHeight) return;
    const rect = panel.getBoundingClientRect();
    const { clientX: x, clientY: y } = event;
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return;
    if (picker.contains(document.elementFromPoint(x, y))) return;
    const step = y < rect.top + 18 ? -5 : y > rect.bottom - 18 ? 5 : 0;
    if (!step) return;
    scrollFrame = requestAnimationFrame(() => {
      const top = panel.scrollTop;
      panel.scrollTop += step;
      if (panel.scrollTop === top) return;
      track(event);
      scrollAtEdge(event);
    });
  }

  function cancel() {
    if (drag) {
      cancelAnimationFrame(scrollFrame);
      drag.button.classList.remove('link-source');
      drag = undefined;
      link.hidden = true;
      highlight();
    }
    hidePicker();
  }

  list.addEventListener('pointerdown', event => {
    const button = (event.target as Element).closest<HTMLElement>('.version-file');
    if (!button || !event.isPrimary || event.button !== 0) return;
    cancel();
    drag = { start: event, button, source: button.closest<HTMLElement>('.open-file')!.dataset.id! };
  });

  document.addEventListener('pointermove', event => {
    if (!drag) {
      const hit = event.target as Element;
      if (picker.contains(hit)) hover(anchor);
      else if (anchor || list.contains(hit)) hover(hit.closest('.is-reference .version-file'));
      return;
    }
    const { start, button } = drag;
    if (event.pointerId !== start.pointerId) return;
    if (!(event.buttons & 1) || !button.isConnected) return cancel();
    if (link.hidden) {
      if (Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 5) return;
      // 超过拖动阈值后让列表接管松手事件，避免触发图标原有的单击。
      list.setPointerCapture(event.pointerId);
      button.classList.add('link-source');
      link.hidden = false;
    }
    track(event);
    scrollAtEdge(event);
  });

  document.addEventListener('pointerup', event => {
    if (!drag || event.pointerId !== drag.start.pointerId) return;
    if (!link.hidden && drag.button.isConnected) {
      const snapshot = track(event);
      if (target?.isConnected && snapshot !== null) connect(drag.source, target.dataset.id!, snapshot);
    }
    cancel();
  });

  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || (!drag && !anchor)) return;
    event.preventDefault();
    cancel();
  }, true);
  document.addEventListener('pointercancel', cancel);
  list.addEventListener('lostpointercapture', event => {
    if (event.target === list) cancel();
  });
  window.addEventListener('blur', cancel);
  window.addEventListener('resize', cancel);
  panel.addEventListener('scroll', hidePicker);
  new MutationObserver(cancel).observe(list, { childList: true });
}
