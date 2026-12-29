# Eagle 剪贴板图片留存 — 插件需求文档

> macOS 与 Windows 1.6.0，原始需求与后续修订合并。
> 目标：开发一个 Eagle Background Service 插件，自动将剪贴板图片和截图导入至用户指定的 Eagle 文件夹

---

## 一、产品概述

### 1.1 目标用户
Eagle 用户，习惯通过截图或复制图片收集素材，希望这些图片自动归档到 Eagle 特定文件夹，无需手动拖入。

### 1.2 核心价值
先选择文件夹，再开启自动保存。等面板显示「正在运行」后，复制图片，也可以在 Mac 点「立即截图」或在 Windows 按 Win+Shift+S 框选。Eagle 运行时可关闭面板。

### 1.3 分发目标
打包为 `.eagleplugin` 文件，发布到 Eagle Plugin Center。从 1.6.0 起，同一份商店包支持 macOS 和 Windows，维持既有插件标识。两端分别实装验收后才能投稿。

---

## 二、功能需求

### 2.1 核心功能（MVP）

#### F1 剪贴板图片监听

- 默认间隔 1 秒，可调 0.5 至 5 秒。macOS 连续三轮相同内容后放慢到至少 5 秒，内容变化后恢复正常间隔。Windows 持有监听权时使用系统 Windows PowerShell 报告变更序号和格式标记。助手异常时按设定间隔轮询，停用、失去监听权或退出时停止助手。每轮完成后再调度下一轮，快速连续复制时可能只保留最后一项。
- 启用、启动恢复、切换保存位置、刷新记录、修改混排或多文件选项及重复策略时，先记录当前剪贴板状态。以此后的复制动作为输入。大图优先通过变更序号避免重复编码。
- 在有效目标文件夹内执行 F4 去重。关闭时停止后续剪贴板读取、回填和导入。已提交给 Eagle 的写入可能继续完成。

#### F2 截图触发

##### F2.1 macOS 主面板「立即截图」

- 未选有效文件夹时不可用。已选文件夹且自动保存关闭时，截图只进入剪贴板。监听暂停、正在整理、等待响应或已有选区操作时，阻止重复触发。
- macOS 使用 `screencapture -ic`。一次仅允许一个选区，最长 120 秒。完成后检查剪贴板变更，监听运行时唤醒现有轮询。取消不应把旧内容标记为截图。

##### F2.2 推荐快捷键
- Windows 使用 Win+Shift+S 选区，系统须把结果写入剪贴板。面板提示这个快捷键，不提供 Mac 的按钮。Mac 也可用 Cmd+Shift+Ctrl+4 截图到剪贴板。
- 使用说明区分面板按钮与系统快捷键。其他应用或快捷键复制的截图按普通图片处理。
- 不在 v1.x 实现全局快捷键注册（Eagle 插件 API 未公开此能力，引入第三方依赖收益过低）

##### F2.3 不再做
- ❌ 监听截图保存目录（`fs.watch`）
- ❌ 识别系统截图文件名正则
- ❌ 500ms 写盘等待

#### F3：导入到 Eagle 指定文件夹（v1.2 / M4 修订）
- 使用 `eagle.item.addFromPath(path, options)` 导入
- 单图（剪贴板）参数：
  ```json
  {
    "name": "Clipboard 1920x1080 YYYY-MM-DD HH:mm:ss",
    "folders": ["<用户配置的 folderId>"],
    "tags": ["clipboard-watcher", "<hostname>"],
    "annotation": "Source: Clipboard\nSize: 1920x1080\nImported by 剪贴板图片留存 @ <host>"
  }
  ```
- 命名规则（M4 / #5）：
  - Mac 按钮成功框选后 **5 秒内**接到的首张图片 → `Screenshot {WxH} {timestamp}`，annotation 标 `Source: Screenshot (button)`
  - 其他剪贴板复制 → `Clipboard {WxH} {timestamp}`，annotation 标 `Source: Clipboard`
  - `{WxH}` 通过 `NativeImage.getSize()` 获取；失败时省略
  - **来源 APP 不可识别**（macOS clipboard 未透出原始应用，K14）
- 多文件批量（F10）参数：
  - `name`：源文件名（去扩展名）
  - `annotation`：含 `From: <full path>`
- 剪贴板图片使用系统临时目录 `eagle-cw` 下独占创建的 PNG，文件权限为 0600。批量文件直接传原路径。
- 启动和提交前校验当前库、宿主版本及目标。单批文件短时间内可复用 5 秒版本检查，每笔提交仍须确认库路径和实例所有权。只按 Eagle 返回的有效标识计数。
- 等待未完成时保留临时文件，禁止重复提交。收到结果或明确失败后清理本次临时文件。禁止删除原图或改写库版本。

#### F4 按目标文件夹去重

##### F4.1 轻量指纹

保留 ADR-002 指纹 `文件字节数 + '_' + 前 24 字节的 Base64`。旧实现截取前 256 字节转换后只保留 32 个 Base64 字符，有效输入为 24 字节。相同大小且前缀相同的文件会碰撞，无法保证内容完全相同。

##### F4.2 检测范围

- 按目标 `folderId` 独立维护成功记录，内存索引随服务退出释放。恢复时根据 Eagle 的目标文件夹建立索引。
- 查询 `eagle.item.get({ folders: [folderId] })`，排除回收站。用 PNG 的格式、字节数和像素宽高重建前缀。其他条目只按大小记录候选标识。建立索引不访问原图路径、文件状态或内容。
- 只有用户主动复制文件、启用了跳过重复且有同大小候选时，才按需读取候选的本地文件头。无法确认可读时提示用户核对同步状态，避免主动拉取仅云端的图片。

##### F4.3 重复处理策略（用户可选）

设置页的「重复图片」提供两个选项，配置字段为 `duplicateStrategy`。

| 值 | 行为 | 备注 |
|---|---|---|
| `skip`（**默认**） | 检测到重复直接跳过，不写 tmp、不调 `addFromPath`、不计数、不通知 | 符合用户"在这个文件夹就不要重复"的预期 |
| `allow` | 允许重复，仍然导入 | 用户明确想保留多份的场景 |

剪贴板路径：在写 tmp 之前先判 hash → skip 时整段流程短路。
按钮截图复用剪贴板流程。同一张图已在库里时，Eagle 自身仍可能提示重复，由用户在宿主中选择如何处理。

##### F4.4 跨 Session 噪音抑制（保留）
- `skip` 策略下不再需要 30 秒滑动窗口（hash 集合已覆盖）
- `allow` 需要观察到新复制动作。连续向同一文件夹复制同图保留 30 秒防抖。静置不重复入库，窗口内的复制不会延后补存。

##### F4.5 边界与限制
- 整理期间显示状态，每 500 条让出执行线程。面板重开时只更新超过 30 秒的索引。失败时保留已成功建立的记录并暂停，禁止用空集合覆盖。
- 仅按 hash 算法判定，**不识别视觉相似**（裁剪、压缩、缩放后的同图被视为不同图，符合 MVP 期望）
- 用户在 Eagle 中手动添加的 item 也会被回填进 hash 集合（自然包含进去重范围）

### 2.2 配置功能

#### F5：目标文件夹选择
- 调用 `eagle.folder.getAll()` 获取所有文件夹列表
- 以下拉选择器展示（显示文件夹名称，存储 folderId）
- 支持二级文件夹（显示格式：`父文件夹 / 子文件夹`）
- 配置持久化：用 `localStorage`（key `clipboardWatcher`，K7 / ADR-010）

#### F6：启停开关
- 主界面提供一个开关（Toggle），控制监听是否激活
- 开关状态持久化到 `localStorage`
- 新安装默认关闭。启动恢复上次状态前检查资源库、目标和互斥状态。运行中切换资源库时停用监听并清除旧库索引和最近记录，重新确认保存位置后再启用。

#### F7 独立设置页
- **监听间隔**：滑块，范围 500ms–5000ms，默认 1000ms
- **自动添加标签**：文本输入，用逗号分隔，默认 `clipboard-watcher,<os.hostname()>`（v1.1 修订：自动附主机名，便于多机协作时区分来源）
- **重复图片处理**：Radio 二选一（`skip` 默认 / `allow`），见 F4.3
- **刷新已保存记录**。手动删除素材后，开启监听并刷新当前文件夹，等状态恢复「正在运行」后再复制同图（#4）。
- **允许从图文混排导入图片**：checkbox（M4 新增），默认开 → 含 HTML/RTF 时仍导入图片；关 → 探到 text/* format 则跳过本张（见 F11）
- **支持多文件复制批量导入**：checkbox（M4 新增），默认关 → 用户主动开启；开启后走 shell-out 读路径（见 F10）
- ❌ ~~截图监听目录~~（v1.1 移除，原因见 F2 修订与 ADR-011）

#### F10：多文件复制批量导入（M4 新增，opt-in）

- **触发条件**：用户在设置页打开「保存复制的图片文件」+ 剪贴板探到文件 URL format
- Mac 探测 `public.file-url` 和 `NSFilenamesPboardType`，Windows 探测 `CF_HDROP`、`FileDrop` 等文件格式。
- macOS 通过 `osascript` 调用 AppKit，逐项读取 `NSPasteboard.pasteboardItems` 的文件 URL，保留空格和换行。Eagle 提供 `readBuffer`，没有公开通用的多项枚举和 `changeCount`。
- 每次最多检查 50 个文件。读取列表及检查本机状态的系统命令每次限时 2 秒。仅处理 `.png/.jpg/.jpeg/.gif/.webp/.bmp/.tiff/.tif/.heic/.svg/.avif`。
- 使用变更序号及完整路径数组判断新批次。空闲轮询不反复查询文件状态。每个新批次串行处理，文件头读取超时即停止本批次。

- **命名**：以文件原名（去扩展名）作为 Eagle item name；annotation 含来源路径
- **去重**：沿用 `duplicateStrategy`（skip / allow）
- **优先级**：macOS 文件 URL 优先，避免 Finder 复制文件时误导入系统预览 icon
- Windows 先检查可用位图，避免文件格式遮住系统截图。启用文件复制后，资源管理器的文件列表由单独的短时系统命令读取，按 UTF-8 返回路径。监听助手不传送图片、文本或路径。

#### F11：图文混排导入开关（M4 新增）

- 默认 `importMixedContent = true`：剪贴板含图 + HTML/RTF 仍正常导入图片（当前 M3 行为）
- 关闭后：探到剪贴板里**同时**有 `text/html` / `text/plain` / `public.utf8-plain-text` / `public.html` 其一时，跳过本张
- **为什么默认开**：用户口径——"复制了图就该到 Eagle"；关闭只服务"我只是想用文本，别偷我图"的保守诉求

#### F12 一个保存位置与旧配置升级（1.6.0）

1. 只展示一个「保存位置」。剪贴板图片、按钮截图和明确开启的文件复制使用同一 `folderId`。只整理这一个文件夹的去重记录，切换时移除旧索引。
2. 加载旧配置时将原主目录及非空的 `folderIdScreenshot`、`folderIdClipboard`、`folderIdFiles` 收入本机 `legacyFolders`。保留用户其他偏好和统计。首次编辑或确认时一并持久化。旧值不参与写入和索引，历史图片不搬动。
3. 旧目标与主目录不同时暂停，用户选定并确认当前库中的有效位置后才能恢复。原先开启的用户点击「确认并开启自动保存」，先记下当前剪贴板状态。原先关闭的用户只确认位置。关闭面板、改标签或重启都不算确认。
4. 没有不同目标的用户保留原有开关。缺目录、缺权限、资源库版本不兼容或配置写入失败时继续遵守暂停条件。文件夹确认不能绕过版本保护与实例互斥。

**来源判定**

- `screenshot` 为按钮完成后 5 秒内接到的首张图片。
- `files` 为明确启用的文件复制。
- `clipboard` 为其余直接图片，包括系统快捷键复制的截图。

#### F13：自定义命名模板（v1.5 新增）

**核心诉求**：让用户决定 Eagle item 名字怎么拼。

**Config**：`nameTemplate`（string），默认 `{source} {dims} {timestamp}`（还原 v1.4 行为）。

**Token 表**：
| Token | 含义 | 举例 |
|---|---|---|
| `{source}` | 来源类型 | `Screenshot` / `Clipboard` |
| `{dims}` | 尺寸 WxH（无尺寸时为空） | `1920x1080` |
| `{timestamp}` | 完整时间戳 | `2026-06-03 02:30:00` |
| `{date}` | 日期 | `2026-06-03` |
| `{time}` | 时间 | `02:30:00` |
| `{hostname}` | 主机名 | `MacBook-Pro` |
| `{count}` | 今日计数（含本次） | `5` |
| `{lifetime}` | 累计计数（含本次） | `1234` |

**渲染规则**（`lib/utils.js: renderTemplate`）：
- 占位符替换；缺失 token 当空串
- 连续空白合并为单空格
- 末尾去空白
- 渲染结果为空 → 回退默认模板

**应用范围**：
- 单图剪贴板路径 ✓
- 截图按钮路径 ✓
- 多文件批量路径 ❌ — 仍用源文件 basename（保持向后兼容）

**UI**：
- 设置页提供输入框、变量说明、实时预览和「恢复默认」按钮
- 实时预览：用 `{source=Screenshot, dims=1920x1080, ts=now()}` 作示例 ctx 渲染
- 输入时只更新预览，change（失焦）才落到 `saveConfig`，避免打断编辑

### 2.3 状态与反馈

#### F8 状态展示

- 「自动保存已关闭」「正在运行」「正在整理文件夹内容」「等待 Eagle 响应」「已暂停」等状态，并显示错误和恢复方式。
- 本地日历日计数与累计数在同日重启后恢复。最近 5 条记录仅在内存中展示名称、时间和目的地，点击可在 Eagle 中定位。

#### F9 系统通知

默认开启，可在设置页关闭。单图导入后提示文件夹，批量成功后合并提示。通知节流为 1.5 秒。通知失败不改变导入结果，不重发写入。

---

## 三、技术约束

### 3.1 插件类型
**Background Service Plugin**（后台服务插件）

```json
{
  "main": {
    "serviceMode": true,
    "url": "index.html",
    "width": 380,
    "height": 540
  }
}
```

`serviceMode: true` 使插件随 Eagle 启动自动运行，面板关闭后监听进程仍持续存在。

### 3.2 安装包内容

运行文件为 `manifest.json`、`index.html`、512 × 512 的 `logo.png` 和 `js/bundle.js`。另带 `README.md`、`LICENSE`。Eagle 导出时允许 `js/` 目录项。源码、测试、构建脚本和商店材料留在仓库。

### 3.3 manifest.json 完整配置

```json
{
  "id": "06343a32-d63f-4a04-bdcc-a0ca1e6f12aa",
  "version": "1.6.0",
  "platform": "all",
  "arch": "all",
  "name": "剪贴板图片留存",
  "logo": "/logo.png",
  "keywords": ["剪贴板", "图片", "截图", "保存", "归档", "clipboard"],
  "devTools": false,
  "main": {
    "serviceMode": true,
    "url": "index.html",
    "width": 380,
    "height": 540,
    "minWidth": 360,
    "minHeight": 480,
    "maxWidth": 460,
    "maxHeight": 960,
    "resizable": true,
    "fullscreenable": false,
    "maximizable": false,
    "backgroundColor": "#ffffff"
  }
}
```

> v1.5.4 根据 Plugin Center 提交后台的明确校验，将 Plugin ID 改为 UUID v4 `06343a32-d63f-4a04-bdcc-a0ca1e6f12aa`。旧 GitHub 安装需卸载后重新安装并配置。

### 3.4 关键接口与使用边界

| API | 用途 | 备注 |
|---|---|---|
| `eagle.clipboard.has(format)` | 探测剪贴板是否含指定 format | **替代** PRD v1.0 写错的 `require('electron').clipboard.availableFormats()`（K13） |
| `eagle.clipboard.readImage()` | 读取剪贴板图片，返回 NativeImage | NativeImage 上有 `isEmpty()` / `toPNG()` 等 Electron 方法 |
| `require('fs')` | 写入/删除临时文件 | ✓ |
| `require('os')` | 获取 `tmpdir()`、`platform()`、`hostname()` | ✓ |
| `require('path')` | 路径拼接 | ✓ |
| `require('child_process')` | `execFile` 调用固定系统程序 | `screencapture`、`osascript`、`stat` |
| `eagle.item.addFromPath(path, opts)` | 导入文件到 Eagle | `opts.folders` 必须是 `string[]` 数组（K10） |
| `eagle.item.get({ folders: [id] })` | 获取清单 | 回填时不访问 `filePath` |
| `eagle.item.getById` / `eagle.item.open` | 按需核对候选或定位最近保存 | 不批量读取文件 |
| `eagle.library.info()` / `eagle.library.path` | 确认库与目标 | 对照 `eagle.app.version`，缺少版本时暂停 |
| `eagle.onLibraryChanged` | 作废旧库的回调 | 初次加载也可能收到事件 |
| `eagle.folder.getAll()` | 获取所有文件夹（含 `children` 树） | ✓ |
| `localStorage.getItem/setItem` | 持久化配置 | **替代** PRD v1.0 写错的 `eagle.extraData`（K7 / ADR-010） |
| `eagle.notification.show(opts)` | 发送系统通知 | 插件内做 1.5s 节流避免刷屏 |
| `eagle.app.theme` (Promise) | 当前主题字符串 | **替代** PRD v1.0 写错的 `eagle.app.isDarkMode`（K8） |
| `eagle.onThemeChanged(cb)` | 主题切换监听 | ✓ |
| `eagle.onPluginCreate(callback)` | 插件初始化入口 | ✓ |
| `eagle.onPluginShow(callback)` | 面板显示时触发（用于刷新 UI） | ✓ |
| `eagle.onPluginBeforeExit(callback)` | 关闭前钩子（停轮询） | ✓ |
| `eagle.log.info/warn/error(msg)` | 写 Eagle 日志面板 | 替代 console.log |

### 3.5 剪贴板读取逻辑

按 `js/lib/constants.js` 的格式列表调用 `eagle.clipboard.has`。macOS 优先识别文件 URL，再判断混合内容和原生图片。需要时调用 `readImage()`、`isEmpty()`、`toPNG()` 取得 PNG。系统仍可能显示访问提示。公开接口见 [Eagle 剪贴板文档](https://developer.eagle.cool/plugin-api/zh-cn/api/clipboard)。

### 3.6 截图目录方案（已弃用）

不再读取或监听 macOS 截图目录。截图按钮使用 `screencapture -ic` 写入剪贴板，统一走 F1 导入路径，详见 ADR-011。

### 3.7 `eagle.item.addFromPath` 参数说明

```javascript
await eagle.item.addFromPath(filePath, {
  name: 'Clipboard 2026-05-27 14:30:00',
  folders: [folderId],          // 注意是数组，不是单个 folderId
  tags: ['clipboard-watcher'],
  annotation: 'Auto imported by 剪贴板图片留存'
})
```

> ⚠️ 参数键名是 `folders`（数组），不是 `folderId`（字符串）。

---

## 四、UI 设计规范

### 4.1 整体风格
- 与 Eagle 主界面风格一致，使用面板内的主题变量
- 支持 Eagle 的明暗主题切换（读取 `await eagle.app.theme`，监听 `eagle.onThemeChanged`）
- 字体：系统默认 `-apple-system, "Segoe UI", sans-serif`

### 4.2 面板布局

1. 左上角显示名称和状态，右上角进入「设置」。主面板依次显示「保存位置」「自动保存复制的图片」、系统对应的截图入口或提示和最近五条记录。保存次数放在「最近保存」旁。
2. 旧版用户需要确认位置时，显示所选完整路径、历史图片不会移动的说明及确认按钮。等待确认期间禁用开关与截图。确认后恢复普通主面板。
3. 「设置」在同一个窗口内打开。保存选项、重复图片、命名与标签和后台监听分组展示。「返回」或 Esc 回到主面板。设置页显示版本。后台刷新不覆盖正在编辑的文字。
4. 中文或英文使用 Eagle 选择的界面语言，取不到时再查系统语言。深浅色跟随 Eagle。最近记录只使用内存中的文件名、目录、尺寸和时间，不读原图或缩略图。默认名称简写，悬停可见完整名称。点击有标识的记录在 Eagle 中打开。

### 4.3 状态指示

状态点与文字配对。绿色表示运行，灰色表示关闭，琥珀色配合提示表示等待、需要确认或暂停。无法判断选区结果时不按截图导入旧内容。系统截屏命令失败时提示检查录屏权限和系统选区快捷键。

---

## 五、错误处理

| 场景 | 用户看到的结果和恢复方式 |
|---|---|
| 剪贴板读取异常 | 连续三次失败后倒计时 5 秒，仅启动一条重试链 |
| 未选择文件夹 | 开关和 Mac 截图按钮不可用，先提示选择目标 |
| 其他实例持有租约 | 提示冲突，等待租约失效并复核目标后再接管 |
| 库版本不兼容、信息无法确认或目标已失效 | 暂停导入。核实版本、同步状态和目标后重新开启 |
| 临时图片写入失败 | 清理本次残留并暂停，检查可用空间后再开启 |
| 可放弃的异步元数据或文件头读取 | 10 秒提示等待，30 秒放弃等待。不能中断宿主内部的同步阻塞 |
| 导入仍未返回 | 10 秒提示等待，保留当前临时图。未收到结果前不并行提交或重试 |
| 导入失败或标识为空 | 不计数，暂停。先核对目标文件夹，再刷新记录和重新复制缺失项 |
| 本地原图不可用 | 跳过并提示。等文件下载后重新复制 |

---

## 六、打包与分发

### 6.1 打包步骤

1. 运行 `npm test` 和 `npm run build`。先在本地 Eagle 测试库完成开启监听、复制图片、目标目录确认。
2. `npm run pack` 在新建归档内打包六文件并检查。将验证过的内容解到独立目录，只导入这个目录进行商店打包。
3. 使用 Eagle 的「打包插件」将成品导出到目录外。运行 `npm run verify:package -- <包路径>` 核实内容。按[复审清单](release-checklist.md)在两端的独立配置实装同一份最终包，核对实际加载路径和文件摘要。Windows 开发项目另用独立标识。未经授权不得发布。

### 6.2 提交 Eagle Plugin Center 所需材料
- `manifest.json` 中已在 Plugin Center 提交后台确认的正式唯一 `id`
- 插件名称：`剪贴板图片留存`（英文别名 `Clipboard Image Archive`）
- 建议分类为 `Productivity`，提交时核对表单中的实际选项。
- 首图 / 封面图：1800×1200 PNG，3:2 比例，展示插件面板截图；Plugin Center 后台要求必须大于 1560×1040 px
- 使用[提交材料](plugin-center-submission.md)中与运行时一致的中英文短描述、首次使用步骤、隐私说明、版本更新和审核备注。

### 6.3 版本记录

v1.4 引入的按来源分目录功能在 1.6.0 改为单目录。当前范围与历史版本见[变更记录](CHANGELOG.md)及[复审清单](release-checklist.md)。原设想的 OCR 标签功能未发布。

---

## 七、开发环境与调试

### 7.1 本地安装插件
1. `npm run build` 后，在 Eagle 中选择「插件 → 开发者选项 → 导入本地项目」。避免同一项目同时加载开发目录和已安装副本。
2. 开启 `devTools: true` 可打开 Chrome DevTools 调试

### 7.2 调试建议
- `plugin.js` 中用 `eagle.log.info()` 替代 `console.log`，日志在 Eagle 日志面板可见
- 配置存在 `localStorage`（key=`clipboardWatcher`），DevTools Console 一句 `localStorage.removeItem('clipboardWatcher')` 即可重置（ADR-010）
- `serviceMode` 插件在调试阶段建议临时把 `manifest.json` 里 `devTools` 改为 `true`，commit 前必须切回 `false`

---

## 八、已知限制与注意事项

1. **Windows 真机验收**。按[实装与排查流程](windows-debug.md)核实系统截图、文件列表、重启、助手退出和像素对比。旧开发版仅传统位图样本曾偏移 3 像素。暂不新增传输整图的进程。
2. **Eagle 必须运行**：插件是 Eagle 的子进程，Eagle 关闭则监听停止，这是合理预期
3. **配置存储**。本机 `localStorage`，配置 JSON 控制在 10 KB 内，不打印完整配置、路径或剪贴板。
4. **隐私**。本地处理，不向外部服务器发送数据。主机名、批量来源路径、图片备注可随资源库同步。商店说明应披露此行为。
5. **性能目标**。面板关闭的后台 CPU 占用目标低于 0.5%。测试需区分空闲、静置大图和多文件复制，并包括辅助进程。不能由原图读取次数推算 CPU 达标。
6. **系统提示**。macOS 可能提示剪贴板访问或录屏授权。可将间隔调至 2 至 5 秒。三轮不变时自动放慢，不能承诺关闭系统提示。
7. **同步边界**。Eagle 4.0.0 Build 5 的 `library.info()` 会同步读取库元数据。识别到 `Mobile Documents` 或 `CloudStorage` 路径时先检查本机文件状态。路径判断和单次文件状态无法覆盖其他挂载方式、检查后的驱逐或跨设备写入。
