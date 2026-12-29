# WillowMark

一个本地 Markdown 编辑器，使用 Electron、TypeScript 和 CodeMirror 6。当前版本为 Windows x64 的 0.1.0。

![便携版打开快速上手](assets/desktop.png)

## 启动

- 直接运行 `release/WillowMark-Portable.exe`，可以把项目根目录的 `快速上手.md` 拖到窗口里。
- 需要安装时使用 `release/WillowMark-Setup.exe`。安装器提供 Markdown 文件关联，系统默认打开方式由用户选择。
- `release/win-unpacked/WillowMark.exe` 也可以运行，须保留它旁边的资源文件。

发布版无需开发服务器或 Node.js。两个程序都未做代码签名。便携版免安装，主题等偏好仍由 Electron 保存在用户配置目录。

## 写作

点击左上角 WillowMark 打开菜单。可以把多个文件一起拖入窗口，或按 Ctrl+O 多选。点击左侧「已打开」中的文件名切换文档，光标、滚动位置、源码模式和撤销记录会分别保留。重复打开同一文件会切回原稿。

拖入文件夹后，可在「已打开」下方浏览笔记，展开子目录时才读取该目录。点文件夹名称旁的刷新按钮可以查看外部新增的文件。

在实时预览中单独输入一行 `|姓名|备注|`，按 Enter 就会生成表格，光标进入第一行数据的首格。用 Tab 切到下一格。

点击右上角「字体」，可分别设置中文正文、英文正文和代码块的字体，默认均为微软雅黑。行内代码沿用代码块字体。设置即时生效，保存在本机，切换主题或源码模式时仍然有效，不会写入 Markdown 文件。

| 快捷键 | 操作 |
| --- | --- |
| Ctrl+N / Ctrl+O | 新建 / 打开 |
| Ctrl+W | 关闭当前文档 |
| Ctrl+Shift+O | 打开文件夹 |
| Ctrl+S / Ctrl+Shift+S | 保存 / 另存为 |
| Ctrl+C | 复制纯文本，去掉 Markdown 标记，不带字体、颜色等格式 |
| Ctrl+Shift+C | 复制原文，保留 Markdown 标记 |
| Ctrl+/ | 切换源码和预览，保留撤销历史 |
| Ctrl+Shift+L | 显示或隐藏侧栏 |
| F8 / Esc | 切换 / 退出专注写作 |
| Ctrl+L 或 Alt+L | 选中本行正文 |
| Ctrl+B / Ctrl+I | 加粗 / 斜体 |
| Ctrl+E / Ctrl+K | 行内代码 / 插入链接 |
| Ctrl+Enter | 实时预览中跳出代码块，在下方写正文 |
| Ctrl+Shift+X | 删除线 |
| Ctrl+Enter | 在当前表格行下方插入一行，光标留在同一列 |
| Shift+Enter | 在单元格内换行，源码中保存为 `<br>` |
| Ctrl+F | 查找 |

两种模式下的复制快捷键相同。正文没有选区时复制当前行。复制纯文本时，链接保留显示文字，图片保留替代文字，表格用制表符分列。单独选中的网址和代码里的符号会保留。

实时预览中，行首输入三个反引号后可以接语言名。按回车自动补齐结尾并进入代码块。块内回车继续写代码，在最后一行按 ↓ 可以移到下方正文。

文件名后的圆点表示有未保存的更改。切换文档时不会提示保存，Ctrl+S 只保存当前文档。点击文件名旁的 × 关闭文档，退出窗口时会逐一询问是否保存有改动的文档。当前没有自动保存和崩溃恢复。

写入时先在原目录中创建临时文件，刷新数据后再替换目标。保存当前文件时，若磁盘内容已经变化，会提示另存为、取消或覆盖。

支持 UTF-8 的 md、markdown、mdown、mkd 和 txt，单文件上限 32 MB。读取时保留 BOM 信息。有修改时使用原文首个换行符作为全文换行格式。文件树略过点开头的目录和文件和 node_modules。

## 开发

建议使用 Node.js 24、npm 和本机 Chrome。首次下载 Electron 与打包工具需要联网。

```powershell
npm ci
npm start
npm test
npm run package
```

- `npm start` 构建前端后启动桌面程序。
- `npm run dev` 只运行浏览器预览，提供独立的浏览器草稿，不读写桌面文件。
- `npm test` 覆盖编辑器、文件读写和 Electron 窗口。桌面集成测试用临时文件，模拟系统对话框的选择。浏览器测试可通过环境变量 `BROWSER_CHANNEL=msedge` 选择 Edge。
- `npm run package` 生成便携版和安装包，产物写入 release，不自动发布。
- `npm run icon` 从 assets/willow.svg 生成多尺寸 Windows 图标。

## 代码位置

| 路径 | 职责 |
| --- | --- |
| desktop/main.cjs | 窗口、菜单、单实例和系统打开请求 |
| desktop/preload.cjs | 隔离的窗口通信接口和文件拖放 |
| desktop/workspace.cjs | 打开、切换、保存与冲突处理 |
| desktop/files.cjs | 编码、磁盘写入和目录枚举 |
| src/open-documents.ts | 已打开的文档、编辑状态和文件列表 |
| src/main.ts、src/desktop.ts | 界面操作、桌面通信和文件树 |
| src/editor.ts、src/live-preview.ts、src/writing.ts | 编辑器、预览、快捷键 |
| src/clipboard.ts、src/plain-text.ts | 编辑区复制和 Markdown 纯文本提取 |
| src/table.ts | Markdown 表格解析、建表和单元格编辑 |
| tests/ | 浏览器、桌面集成和文件读写测试 |
