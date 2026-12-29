# Eagle Plugin Center 提交材料 · 1.6.0

## 基本信息

| 字段 | 内容 |
|---|---|
| 简体中文名称 | 剪贴板图片留存 |
| English name | Clipboard Image Archive |
| Version | 1.6.0 |
| Plugin ID | 06343a32-d63f-4a04-bdcc-a0ca1e6f12aa |
| Platform | macOS / Windows |
| Author | lc4t |
| Email | lc4t0.0@gmail.com |
| Homepage | https://github.com/lc4t/copy2eagle |
| Support | https://github.com/lc4t/copy2eagle/issues |
| License | MIT |
| Category | Productivity |
| 关键词 | 剪贴板, 选区截图, 自动保存, 批量导入, 去重 |
| Keywords | clipboard, screenshot, auto-save, batch import, duplicates |

## 简短描述（简体中文上限 100 个 Unicode 字符，英文上限 200 个）

### 中文短描述

> 在 macOS 和 Windows 上，把复制的图片和选区截图自动保存到指定的 Eagle 文件夹。

### English short description

> Save copied images and region screenshots to an Eagle folder on macOS and Windows.

## 详细介绍

### 中文长描述

```text
找参考图时，看到喜欢的配图，右键选「复制图像」就能把它收进 Eagle。只想留一小块画面，也可以直接框选。

第一次使用

1. 在 Eagle 里按 P，打开「剪贴板图片留存」。
2. 在「保存位置」中选择目标 Eagle 文件夹。如果列表为空，先在 Eagle 里建一个文件夹，再打开面板。
3. 开启「自动保存复制的图片」，等面板显示「正在运行」。
4. 复制一张图片。等它出现在「最近保存」里，点一下就能在 Eagle 里找到原件。

怎样截图

macOS 上点「立即截图」，拖动鼠标框选，按 Esc 可取消。第一次截图时，系统可能要求录屏权限。
Windows 上按 Win+Shift+S，框选后让系统把图片复制到剪贴板。Windows 面板没有内置截图按钮。

自动保存默认关闭。关闭时，复制图片或使用系统截图都不会自动入库。Mac 上需要先选好文件夹才能点「立即截图」。选好位置但没开自动保存时，截图只会进入剪贴板。开启前复制的图片需要再复制一次。

批量保存和去重

在「设置」中打开「保存复制的图片文件」，再选中本机图片。Mac 在 Finder 按 Cmd+C，Windows 在资源管理器按 Ctrl+C。每次最多检查 50 个文件。仅在云端的图片请先下载。

图片、文件和截图都存到同一个文件夹。以前选过不同目录的用户，升级后请先确认保存位置，已有图片不会移动。插件默认会跳过识别出的重复图片。想多存一份，选「再存一份」，等 30 秒再复制同一张图。如果 Eagle 询问，请选「保留两者」。

关闭面板后，只要 Eagle 还开着，插件就会继续保存。关掉自动保存可暂停，已经开始的导入仍可能完成。空闲后可能要等几秒，连续复制太快也可能漏掉中间的图片。切换资源库后请重新确认位置。出现版本提示时，检查各台设备的 Eagle 版本，等同步完成再试。

权限和隐私

开启自动保存后，插件在后台读取剪贴板。插件在本机运行，不发起外部网络请求，不上传图片，不修改原图。Mac 使用系统工具检查剪贴板变化、所复制的文件和本地文件状态。

Windows 用系统自带的 Windows PowerShell 检查剪贴板变化，关闭自动保存后退出。监听助手不可用时，插件改为定时检查。复制文件还需要 PowerShell 读取文件列表。如果某款软件只提供传统位图，保存的画面可能偏移几像素。需要精确对齐时建议导入 PNG 文件。

设置和保存数量留在本机。Eagle 返回结果后，插件会清理临时图片。默认标签和图片备注含主机名，批量导入的备注还含来源路径。共享或同步资源库时，这些信息也可能随图同步。
```

### English long description

```text
Collect reference images without switching back to Eagle for each one. Choose Copy Image in your browser, or select just the part of the screen you want to keep.

Getting started

1. Open Clipboard Image Archive in Eagle. Press P to find it.
2. Choose a destination Eagle folder under “Save to”. If the list is empty, create a folder in Eagle and reopen the panel.
3. Turn on “Auto-save copied images” and wait for “Running”.
4. Copy an image. When it appears in Recent saves, click it to find the original in Eagle.

Taking screenshots

On macOS, click “Take Screenshot” and drag to select an area. Press Esc to cancel. Your Mac may ask for Screen Recording permission.
On Windows, press Win+Shift+S and make sure the snipping tool copies the selection to the clipboard. The Windows panel has no built-in screenshot button.

Auto-save is off by default. Copied images and system screenshots stay out of Eagle until you turn it on. On a Mac, choose a folder to enable the screenshot button. With auto-save off, the button sends the selection to the clipboard only. Copy an image again if it was on your clipboard before you started.

Files and duplicates

To import local images, open Settings and turn on “Save copied image files”. Select the files and press Cmd+C in Finder on macOS or Ctrl+C in File Explorer on Windows. The plugin checks up to 50 files per copy. Download cloud-only files first.

All images go to the same folder. If you used separate destinations before, confirm one folder after upgrading. Existing images stay where they are. By default, the plugin skips images it recognizes as duplicates. To keep a second copy, choose “Save another copy”, wait 30 seconds and copy the image again. If Eagle asks, choose to keep both.

Auto-save continues when you close the panel while Eagle is running. Turn it off to pause. Imports already sent to Eagle may finish. A save can take a few seconds after a period of inactivity. Copying images in quick succession can cause some to be missed. Check your destination after switching libraries. If Eagle reports a version mismatch, check the app version on each device and let syncing finish.

Permissions and privacy

Auto-save reads your clipboard in the background. The plugin runs locally, makes no external network requests and leaves originals untouched. On macOS, system tools check clipboard changes, copied files and local file availability.

On Windows, a Windows PowerShell process checks for clipboard changes until you turn off auto-save. If the helper cannot run, the plugin checks periodically. Importing files also uses PowerShell to read the list of copied files. Some apps offer only a legacy bitmap format, which can shift the saved image by a few pixels. Import a PNG file when exact alignment matters.

Settings and counts stay on this computer. Temporary images are removed after Eagle responds. Default tags and notes include your computer name. File imports also include the source path in the notes. These details may travel with the images if you sync or share your library.
```

## 版本更新内容

### 中文更新日志

```text
现在可以在 macOS 和 Windows 上使用同一个安装包。Mac 上点「立即截图」，Windows 上按 Win+Shift+S。Windows 在剪贴板变化时会通知插件读取新图片。Mac 修复了在 Finder 中一次复制多张图片时漏存的问题。

主面板只选一个保存位置，命名、标签和去重选项移到了「设置」。以前用过不同文件夹的用户，升级后请先确认位置。已保存的图片留在原处。

启动和刷新记录时减少了对同步资源库的读取。遇到库版本不兼容或目标文件夹丢失时，自动保存会暂停。导入较慢时，面板会提示等待，不会反复提交同一张图。
```

### English changelog

```text
Use one installer for macOS and Windows. Click Take Screenshot on Mac or press Win+Shift+S on Windows. On Windows, clipboard changes now wake the importer. On macOS, the plugin now picks up images it used to miss in Finder selections.

Choose one folder for all images. If you used separate destinations before, confirm your folder after upgrading. Existing images stay where they are. Naming, tags and duplicate options are now in Settings.

Starting auto-save and refreshing history now require fewer reads from synced libraries. Auto-save pauses if the library version is incompatible or a folder is missing. Slow imports show a waiting message without resubmitting the image.
```

## 中文隐私说明

```text
开启自动保存后，插件在后台读取剪贴板。关掉开关会停止监听，已交给 Eagle 的导入仍可能完成。插件不发起外部网络请求，不上传数据，也没有统计或跟踪服务。

macOS 用 screencapture 框选，可能需要录屏权限。osascript 检查剪贴板变化并按需读取文件列表，stat 检查本机文件状态。

Windows 在监听期间运行一个系统自带的 Windows PowerShell 进程，向插件报告剪贴板变化序号和格式标记。这个进程不传送图片、文字或文件路径。关闭自动保存或退出 Eagle 后它会停止。开启文件复制选项后，插件另用短命令读取复制的文件列表。插件不下载程序、不安装服务，也不调整系统策略。

设置和计数保存在本机。导入剪贴板图片时，插件把图片暂存到系统临时目录，等 Eagle 返回结果后清理。文件导入直接使用原文件路径，不修改原件。默认标签和图片备注含主机名，批量导入的备注还会记录来源路径。共享或同步资源库时，图片、标签和备注可能一起同步。

联系作者 lc4t0.0@gmail.com
项目主页 https://github.com/lc4t/copy2eagle
```

## Privacy Policy

```text
Auto-save reads the clipboard in the background while enabled. Turning it off stops monitoring. Imports already sent to Eagle may finish. The plugin makes no external network requests, uploads no data and uses no analytics or tracking services.

On macOS, screencapture may need Screen Recording permission. The plugin uses osascript to check clipboard changes and read copied file lists when needed, and stat to check local file availability.

On Windows, a built-in Windows PowerShell process reports clipboard sequence numbers and format flags. It does not send images, text or file paths to the plugin. It stops when you turn off auto-save or quit Eagle. If you enable file imports, a separate short command reads the list of copied files. The plugin does not download programs, install services or change system policies.

Settings and counts stay on your computer. Clipboard images are stored temporarily until Eagle responds. File imports use the original path and leave the file untouched. Default tags and notes include your computer name. File imports also record the source path in the notes. These details may be shared with your images if you sync or share the library.

Contact lc4t0.0@gmail.com
Project https://github.com/lc4t/copy2eagle
```

## 给审核人员的备注

```text
中英文简介都写明了保存的内容和位置。两种语言的介绍都补充了首次使用时选择文件夹和开启自动保存的步骤。安装包的 platform 为 all，macOS 和 Windows 共用同一份安装包。

在空的 Eagle 文件夹中测试。先选择「保存位置」，开启「自动保存复制的图片」，等状态显示「正在运行」。复制一张图片，等它出现在「最近保存」里。

macOS 上点「立即截图」，按 Esc 取消，文件夹仍应只有一张图。再点一次，框选另一处内容，文件夹应有两张图。关掉自动保存后，按钮截图只进入剪贴板。插件用 screencapture 框选，osascript 检查剪贴板和文件列表，stat 检查文件状态。

Windows 上按 Win+Shift+S 框选不同内容，文件夹应有两张图。面板没有内置截图按钮。监听期间，Windows PowerShell 只向插件报告剪贴板变化序号和格式。关掉自动保存后，监听进程退出。如被系统策略禁用，剪贴板图片改用定时检查，文件列表可能无法读取。

两端都可在「设置」中开启「保存复制的图片文件」，用 Finder 的 Cmd+C 或资源管理器的 Ctrl+C 复制本机图片。Windows 单独调用 PowerShell 读取文件列表。插件无需账号，不上传数据，也不改写资源库版本。
```

## Notes for reviewers

```text
Both summaries now describe what gets saved and where. Both descriptions explain how to select a folder and turn on auto-save. The installer uses platform “all” for macOS and Windows.

Start with an empty Eagle folder. Select it under “Save to”, turn on “Auto-save copied images” and wait for “Running”. Copy an image and wait for it to appear in Recent saves.

On macOS, click “Take Screenshot” and press Esc. The folder should still contain one image. Click again and select a different area. You should now see two images. With auto-save off, the button copies to the clipboard only. The plugin uses screencapture for selection, osascript for clipboard changes and file lists, and stat for file availability.

On Windows, press Win+Shift+S to copy a different selection. You should now see two images. There is no built-in screenshot button. A Windows PowerShell helper reports only sequence numbers and format flags while monitoring. It exits when auto-save is switched off. If blocked by system policy, the plugin polls for images and may be unable to read file lists.

For local files, turn on “Save copied image files” in Settings, then use Cmd+C in Finder or Ctrl+C in File Explorer. Windows uses a separate PowerShell command to read file lists. No account is required. The plugin does not upload data or change the library version.
```

## 上传素材

- [插件图标](../logo.png) · 512 × 512
- [中文封面](../assets/plugin-center/cover-1800x1200.png)、[英文封面](../assets/plugin-center/cover-en-1800x1200.png) · 各 1800 × 1200
- [首次设置](../assets/plugin-center/screenshot-01-overview.png)、[保存结果](../assets/plugin-center/screenshot-02-eagle-result.png)、[批量保存本机图片](../assets/plugin-center/screenshot-03-settings.png) · 各 1280 × 800
- [Start auto-save](../assets/plugin-center/screenshot-en-01-overview.png)、[Find saved images](../assets/plugin-center/screenshot-en-02-eagle-result.png)、[Copy local files](../assets/plugin-center/screenshot-en-03-settings.png) · 各 1280 × 800
- [MIT License](../LICENSE) 和 [提审检查清单](release-checklist.md)
