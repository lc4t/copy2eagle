# Plugin Center 图片 · 1.6.0

这套图展示 macOS 版 Eagle 4.0.0 Build 5 加载双平台脚本的实际面板。封面和功能图明确标出界面来自 macOS。Windows 使用系统选区和资源管理器，图中文字分别说明。素材来自新建的演示库。控件、保存状态、时间、计数和文件夹名取自实机，排版脚本按原始宽高比放置截图。

| 文件 | 像素 | 展示内容 |
|---|---|---|
| [中文封面](cover-1800x1200.png) | 1800 × 1200 | 3:2，产品用途和实际保存记录 |
| [英文封面](cover-en-1800x1200.png) | 1800 × 1200 | 英文名称、用途和英文面板 |
| [开启自动保存](screenshot-01-overview.png) · [Start auto-save](screenshot-en-01-overview.png) | 1280 × 800 | 在主面板指定文件夹并开启自动保存 |
| [查看保存结果](screenshot-02-eagle-result.png) · [Find saved images](screenshot-en-02-eagle-result.png) | 1280 × 800 | 最近保存的图片、时间和位置 |
| [批量保存本机图片](screenshot-03-settings.png) · [Copy local files](screenshot-en-03-settings.png) | 1280 × 800 | 在设置页开启图片文件保存 |

[图标](../../logo.png) 为 512 × 512 PNG。封面继续使用已保留的[背景](source/cover-background.png)。旧版封面中的面板版本已过期。上传时只选择表中的这组文件。

## 截取和发布前核对

- 只用专用演示库和可公开的原图。示例文件夹为「设计参考」或「References」，演示面板标签使用 `cw-regression`，实装验证用 `clipboard-demo`。
- 原始画面不得包含私人文件夹、文档、用户名、主机名、设备标签、来源路径、备注、桌面或无关窗口。检查日期、版本、开关状态、去向、图片名称和最近记录。
- 仅在测试实例中调用 [Eagle 窗口截取接口](https://developer.eagle.cool/plugin-api/zh-cn/api/window)。设置页只截取保存选项和重复图片区域，避免捕获标签中的主机名。带有私人信息的原图只做当场核对，不保存、不裁改复用、不上传。
- 本地证据目录和采集代码不得进入 Git 或安装包。按上传原尺寸查看每张成图，再按商店显示尺寸核对标题和图标。

## 在仓库根目录复现

需要 macOS、Swift 以及本机的中英文面板图，每种语言各三张。把六张图放在仓库以外的独立目录，命名为 zh-01.png 至 zh-03.png 和 en-01.png 至 en-03.png。没有原图时应按上述要求重新截取对应面板。

```bash
shots="${EAGLE_DEMO_DIR:?先将 EAGLE_DEMO_DIR 设为六张原图所在的目录}"
background=assets/plugin-center/source/cover-background.png
out="$(mktemp -d)"
swift build/store-assets.swift "$background" "$shots/zh-01.png" "$shots/zh-02.png" "$shots/zh-03.png" "$out"
swift build/store-assets.swift "$background" "$shots/en-01.png" "$shots/en-02.png" "$shots/en-03.png" "$out" --en
swift build/cover-v2.swift "$background" "$shots/zh-02.png" "$out/cover-only.png"
cmp "$out/cover-only.png" "$out/cover-1800x1200.png"
```

中文封面单独构建和整套构建应逐字节一致。检查完中英文成图后，才把对应的两张封面和六张功能图放进本目录。

背景由图像生成工具制作。产品面板取自 Eagle 实机，使用 Swift 脚本按原始宽高比排版。
