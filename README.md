# WillowMark

一个本地 Markdown 编辑器，使用 Electron、TypeScript 和 CodeMirror 6。当前版本为 Windows x64 的 0.1.2。

![便携版打开快速上手](assets/desktop.png)

## 启动

- 直接运行 `release/WillowMark-Portable.exe`，可以把项目根目录的 `快速上手.md` 拖到窗口里。
- 需要安装时使用 `release/WillowMark-Setup.exe`。安装器提供 Markdown 文件关联，系统默认打开方式由用户选择。
- `release/win-unpacked/WillowMark.exe` 也可以运行，须保留它旁边的资源文件。

发布版无需开发服务器或 Node.js。两个程序都未做代码签名。便携版免安装，主题等偏好仍由 Electron 保存在用户配置目录。

Windows 默认用软件渲染来降低内存占用。如遇高分辨率屏幕或多图文档滚动不流畅，可完全退出应用，再运行 `WillowMark.exe --willow-gpu` 恢复 Electron 默认的硬件加速策略。详见[启动和内存实测](docs/performance.md)。

## 写作

点击左上角 WillowMark 打开菜单。可以把多个文件一起拖入窗口，或按 Ctrl+O 多选。点击左侧「已打开」中的文件名切换文档，光标、滚动位置、源码模式和撤销记录会分别保留。重复打开同一文件会切回原稿。

拖入文件夹后，可在「已打开」下方浏览笔记，展开子目录时才读取该目录。点文件夹名称旁的刷新按钮可以查看外部新增的文件。

在实时预览中单独输入一行 `|姓名|备注|`，按 Enter 就会生成表格，光标进入第一行数据的首格。用 Tab 切到下一格。

点击右上角「字体」，可分别设置中文正文、英文正文和代码块的字体，默认均为微软雅黑。行内代码沿用代码块字体。设置即时生效，保存在本机，切换主题或源码模式时仍然有效，不会写入 Markdown 文件。

点击右下角的字数查看明细。汉字、字母、数字各算一字，例如「春天 A12！」共 5 字，含标点共 6 个字符。空白不计入这两项。Markdown 文档按正文统计，保留链接文字和行内代码，跳过格式标记、链接地址和代码块。切换源码模式不改变结果，纯文本文件按原文统计。

| 快捷键 | 操作 |
| --- | --- |
| Ctrl+N / Ctrl+O | 新建 / 打开 |
| Ctrl+W | 关闭当前文档 |
| Ctrl+Shift+O | 打开文件夹 |
| Ctrl+S / Ctrl+Shift+S | 保存 / 另存为 |
| Ctrl+C | 复制纯文本，去掉 Markdown 标记，不带字体、颜色等格式 |
| Ctrl+Shift+C | 复制原文，保留 Markdown 标记 |
| Ctrl+V | 在 Markdown 实时预览中粘贴多行正文时自动分段，已有空行保留。想保留原换行，先按 Ctrl+/ 切到源码再粘贴 |
| Ctrl+/ | 切换源码和预览，保留撤销历史 |
| Ctrl+Shift+L | 显示或隐藏侧栏 |
| F8 / Esc | 切换 / 退出专注写作 |
| Enter | 在 Markdown 实时预览的正文中另起一段，源码中间留一行 |
| Shift+Enter | 在正文段内换行，源码只换一行 |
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

## 文档版本（桌面端）

单击文件列表中 × 右边的分支图标，打开右侧版本管理。新文档要先保存到磁盘。点击「保存快照」记录编辑器里的完整内容，包括还没写入文件的修改。可以随时修改快照的标题和说明。

点击快照即可切换对照，正文保持不变。编辑器右边的绿条表示增加较多或等长替换，红条表示删除较多，灰条表示只改了空白或换行。连续修改多行时，悬停在彩条上可逐行查看改动，红绿底色会标出删掉和新增的文字。点击彩条定位，也可以用面板的上下箭头逐处跳转。

底栏字数旁会显示相对所选快照的净变化，绿色 `+N` 表示增加，红色 `-N` 表示减少，`±0` 表示字数相同。点击字数可查看对照的快照名和各分类增减。关闭版本面板后，底栏只显示当前字数。

点击「回退」并确认，快照会替换编辑器内容。可以用 Ctrl+Z 撤销，按 Ctrl+S 才会写回文件。回退会保留所有快照。

### 对比不同文件

按住主文件旁的分支图标，拖到另一篇已打开的文档上松开。编辑器显示主文件，彩条和字数增减表示主文件相对对照文件的变化。默认使用两边的当前内容，包括未保存的修改。按 Esc 可取消拖动。

拖动时在目标的分支图标上稍停，可以移到某份快照上松手。连好后也可以悬停在对照图标上，或在右侧「对照版本」中切换。对照文件只供查看，切换主文件或关闭对比面板即可结束对比。

### 快照存储

首次创建快照时，WillowMark 在打开的文件夹根目录创建隐藏文件夹 `.wm`。单独打开文件时默认使用文件所在目录，已有历史会优先复用。每篇文档按相对路径分目录保存，另存为新路径会有独立历史。

在 Windows 上，查看版本列表或保存快照时，WillowMark 也会自动隐藏旧版创建的 `.wm`。要查看它，请在文件资源管理器中开启「隐藏的项目」。快照以明文保存在本地，备份时记得带上 `.wm`，分享文件夹前也请检查里面是否有旧稿。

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
| desktop/versions.cjs | 按文档路径读写快照正文和元数据 |
| src/versions.ts | 版本面板、选择对照和回退 |
| src/comparison/diff.ts | `compareTexts(previous, current)` 比较任意两段文本，`compareCounts(previous, current, count)` 接受自定义计数函数 |
| src/comparison/rail.ts | 差异条、悬停预览与定位 |
| src/comparison/file-links.ts | 文件间拖线、目标识别和对照版本浮窗 |
| src/open-documents.ts | 已打开的文档、编辑状态和文件列表 |
| src/statistics.ts、src/statistics.worker.ts、src/statistics-panel.ts | 正文统计、后台计算与对照显示 |
| src/main.ts、src/desktop.ts | 界面操作、桌面通信和文件树 |
| src/editor.ts、src/live-preview.ts、src/writing.ts | 编辑器、预览、快捷键 |
| src/clipboard.ts、src/plain-text.ts | 编辑区复制和 Markdown 纯文本提取 |
| src/table.ts | Markdown 表格解析、建表和单元格编辑 |
| tests/ | 浏览器、桌面集成和文件读写测试 |
