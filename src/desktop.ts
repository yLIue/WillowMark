export interface Entry {
  id: string;
  name: string;
  file: string;
  directory: boolean;
}

export interface Folder {
  name: string;
  items: Entry[];
}

export interface OpenedFile {
  id: string;
  file: string;
  text?: string;
}

export interface Snapshot {
  id: string;
  title: string;
  description: string;
  created: number;
}

export type VersionRequest =
  | { action: 'list' }
  | { action: 'read'; id: string }
  | ({ action: 'create' } & Pick<Snapshot, 'title' | 'description'>)
  | ({ action: 'edit' } & Omit<Snapshot, 'created'>);

export interface Result {
  snapshots?: Snapshot[];
  damaged?: number;
  snapshot?: Snapshot;
  content?: string;
  folder?: Folder;
  opened?: OpenedFile[];
  saved?: string;
  error?: string;
  close?: boolean;
}

interface Bridge {
  menu(): void;
  run(action: string, text: string, id?: string, request?: VersionRequest): Promise<Result>;
  children(id: string): Promise<Entry[]>;
  listen(callback: (action: string, id?: string) => void): void;
  theme(dark: boolean): void;
}

declare global {
  interface Window { willow?: Bridge }
}

export const desktop = window.willow;

export function fileName(file: string) {
  return file.split(/[\\/]/).pop() || '未命名';
}

export function fileRow(name: string, file: string) {
  const row = document.createElement('button');
  row.className = 'file-row';
  row.textContent = name;
  row.title = file || name;
  row.dataset.file = file;
  return row;
}

export function renderTree(host: HTMLElement, items: Entry[], active: () => string,
  open: (id: string) => void, expanded: Set<string>) {
  host.replaceChildren();
  if (!items.length) {
    const hint = document.createElement('p');
    hint.className = 'sidebar-empty';
    hint.textContent = '暂无 Markdown 或文本文件';
    host.append(hint);
  }
  for (const item of items) {
    if (!item.directory) {
      const row = fileRow(item.name, item.file);
      row.classList.toggle('is-active', item.file === active());
      row.onclick = () => open(item.id);
      host.append(row);
      continue;
    }
    const branch = document.createElement('details');
    const label = document.createElement('summary');
    label.textContent = item.name;
    const children = document.createElement('div');
    branch.append(label, children);
    branch.ontoggle = async () => {
      if (!branch.open) {
        expanded.delete(item.id);
        return;
      }
      expanded.add(item.id);
      if (!desktop || children.childElementCount) return;
      try {
        const entries = await desktop.children(item.id);
        if (branch.isConnected) renderTree(children, entries, active, open, expanded);
      } catch {
        children.textContent = '目录不可用，请刷新。';
      }
    };
    branch.open = expanded.has(item.id);
    host.append(branch);
  }
}
