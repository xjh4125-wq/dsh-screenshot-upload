# Screenshot Upload · 截图上传

给 DeepSeek Harness 的输入框「＋」菜单加一个 **截图上传**：点击后唤起 Windows 系统截图，框选区域，截图自动进入输入框的草稿附件栏。

## 使用

1. 点输入框左下角的 **＋**，菜单往下滚，点 **截图上传**；
2. Windows 的框选截图条会弹出（和 `Win+Shift+S` 是同一套）；
3. 拖动鼠标框选要截的区域，松开；
4. 约半秒内，截图会以 `截图-时间.png` 出现在输入框附件栏，可以直接发送或继续编辑。

按 `Esc` 可取消截图；90 秒内没有新截图会自动超时提示。

## 原理

- 客户端插件用 `ctx.commandUi.register` 注册一个命令（`name: 'screenshot'`，`ui.kind: 'action'`），它出现在「＋」菜单里；
- 点击后用一个隐藏 iframe 加载 `ms-screenclip:` 唤起 Windows 截图工具（`window.open` / `<a target=_blank>` 会被 Electron 的窗口策略拦截，iframe 可行）；
- 轮询 `navigator.clipboard.read()` 等待新的剪贴板图片：先记录剪贴板原有的图片特征，避免把旧图误当新截图；
- 读到新图后，用 `ClipboardEvent('paste')` + `DataTransfer` 合成一次粘贴，交给 DSH 自己的文件接收链路——和用户直接 `Ctrl+V` 粘贴图片走同一条路，因此会自动上传到当前草稿；
- 若环境读取剪贴板失败，会提示直接 `Ctrl+V` 粘贴。

## 限制

- 桌面端 Windows（依赖 `ms-screenclip:` 系统截图协议）；
- 纯客户端插件，不含宿主逻辑；不会自动最小化或隐藏 DSH 窗口，框选时请避开 DSH 所在区域；
- 需要系统「截图工具（Snipping Tool）」可用，以及宿主允许读取剪贴板；
- `platform: "web"`，仅影响 Web 前端。

## 安装

在 DeepSeek Harness 中安装（以 web profile 为例）：

```bash
npx @deepseek-ai/dsh plugin --profile web add github:xjh4125-wq/dsh-screenshot-upload
```

安装完成后重启或刷新 DSH，在输入框「＋」菜单里即可看到「截图上传」。

也可以克隆本仓库后，在 DSH 的「插件」页面点「＋ 添加插件」选择本地目录安装。

## 许可

MIT
