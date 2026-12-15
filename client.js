/**
 * Screenshot Upload —— 浏览器侧实现（方案 B：系统截图 + 剪贴板）。
 *
 * 1. 通过 ctx.commandUi 注册客户端命令「截图上传」，出现在输入框「+」菜单。
 * 2. 点击后：尝试唤起 Windows 系统截图（ms-screenclip:，等同 Win+Shift+S），
 *    然后轮询剪贴板；用户框选完成后，截图会出现在剪贴板里。
 * 3. 一旦读到剪贴板里的图片，就通过合成 paste 事件交给 DSH 自己的文件接收
 *    链路（与用户直接 Ctrl+V 粘贴图片完全相同），于是图片进入输入框草稿栏。
 *
 * 纯浏览器端，无宿主行为、无依赖、无构建。桌面端不依赖 getDisplayMedia
 * （Electron 默认拒绝屏幕捕获），只依赖剪贴板读取。
 */

window.__ModuleLoader__.load({
  id: '@local/screenshot-upload',
  factory(require) {
    const React = require('react')

    const COMMAND_NAME = 'screenshot'
    const STYLE_ID = 'dsh-screenshot-upload-style'
    const POLL_MS = 600
    const MAX_WAIT_MS = 90000

    const CSS = `
.dsu-toast {
  position: fixed;
  bottom: 72px;
  left: 50%;
  transform: translateX(-50%);
  padding: 8px 14px;
  border-radius: 10px;
  background: rgba(15, 18, 26, 0.9);
  color: #fff;
  font-size: 13px;
  z-index: 2147483602;
  pointer-events: none;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
  font-family: system-ui, "Microsoft YaHei", "Segoe UI", sans-serif;
  max-width: 80vw;
  text-align: center;
}
`

    let 状态 = { timer: null, busy: false, stop: null }

    function ShotIcon(props) {
      const size = (props && props.size) || 16
      return React.createElement('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { display: 'block' },
      },
        React.createElement('path', { d: 'M4 9V6a2 2 0 0 1 2-2h3' }),
        React.createElement('path', { d: 'M20 9V6a2 2 0 0 0-2-2h-3' }),
        React.createElement('path', { d: 'M4 15v3a2 2 0 0 0 2 2h3' }),
        React.createElement('path', { d: 'M20 15v3a2 2 0 0 1-2 2h-3' }),
        React.createElement('circle', { cx: 12, cy: 12, r: 3.2 })
      )
    }

    function hint(text, ms) {
      try {
        const el = document.createElement('div')
        el.className = 'dsu-toast'
        el.textContent = text
        document.body.appendChild(el)
        setTimeout(() => { try { el.remove() } catch (e) {} }, ms || 2600)
      } catch (e) {}
    }

    function stamp() {
      const d = new Date()
      const p = (n) => String(n).padStart(2, '0')
      return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds())
    }

    function injectFile(file) {
      try {
        const dt = new DataTransfer()
        dt.items.add(file)
        const makeEvent = () => {
          let ev = null
          try {
            ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt })
          } catch (e) { ev = null }
          if (ev === null) ev = new Event('paste', { bubbles: true, cancelable: true })
          try {
            if (!ev.clipboardData || !ev.clipboardData.items || ev.clipboardData.items.length === 0) {
              Object.defineProperty(ev, 'clipboardData', { value: dt, configurable: true })
            }
          } catch (e) {}
          return ev
        }
        // 文档级 paste 路由要求事件不在可编辑元素上触发；body 正合适。
        document.body.dispatchEvent(makeEvent())
        return true
      } catch (e) {
        return false
      }
    }

    /** 读取剪贴板里的第一张图片；返回 { blob, type } 或 null */
    async function readClipboardImage() {
      if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
        return { error: 'unsupported' }
      }
      try {
        const items = await navigator.clipboard.read()
        for (const item of items) {
          const type = (item.types || []).find((t) => /^image\//.test(t))
          if (type) {
            const blob = await item.getType(type)
            return { blob, type }
          }
        }
        return { empty: true }
      } catch (err) {
        return { error: (err && err.name) || 'error' }
      }
    }

    function signature(res) {
      if (!res || !res.blob) return ''
      return res.type + ':' + res.blob.size
    }

    function triggerSystemSnip() {
      // Windows 10/11：ms-screenclip: 即“截图与草图”的框选条（等同 Win+Shift+S）
      try {
        // window.open / <a target=_blank> 会被 Electron 的窗口策略拦掉；
        // 隐藏 iframe 去加载自定义协议则能唤起系统截图。
        const ifr = document.createElement('iframe')
        ifr.src = 'ms-screenclip:'
        ifr.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;border:0;opacity:0;pointer-events:none;'
        document.body.appendChild(ifr)
        setTimeout(() => { try { ifr.remove() } catch (e) {} }, 3000)
        return true
      } catch (e) {
        return false
      }
    }

    async function startSnip() {
      if (状态.timer !== null) return
      hint('正在启动系统截图…')

      // 记录当前剪贴板里已有的图片，避免把旧图当作新截图。
      let baseline = ''
      const first = await readClipboardImage()
      if (first && first.blob) baseline = signature(first)

      if (!triggerSystemSnip()) {
        hint('请按 Win+Shift+S 框选截图，完成后会自动加入输入框', 4000)
      }

      const started = Date.now()
      let sawImage = false
      let warned = false

      const stop = () => {
        if (状态.timer !== null) { clearInterval(状态.timer); 状态.timer = null }
        状态.stop = null
        状态.busy = false
      }
      const finish = (blob, type) => {
        stop()
        const ext = type === 'image/jpeg' ? 'jpg' : type === 'image/webp' ? 'webp' : type === 'image/gif' ? 'gif' : 'png'
        const file = new File([blob], '截图-' + stamp() + '.' + ext, { type: type || 'image/png' })
        if (injectFile(file)) hint('截图已加入输入框，可继续编辑或发送', 2200)
        else hint('已读取截图，但未能加入输入框：请直接 Ctrl+V 粘贴', 3500)
      }

      const tick = async () => {
        if (状态.busy) return
        状态.busy = true
        try {
          if (Date.now() - started > MAX_WAIT_MS) {
            stop()
            hint('已超时：没有读取到新截图（可在截图后直接 Ctrl+V 粘贴）', 3600)
            return
          }
          const res = await readClipboardImage()
          if (res && res.error === 'unsupported') {
            stop()
            hint('当前环境不支持读取剪贴板：请使用 Win+Shift+S 截图后 Ctrl+V 粘贴', 5000)
            return
          }
          if (res && res.error && !warned && Date.now() - started > 12000) {
            warned = true
            hint('读取剪贴板被拒绝：请截图后直接 Ctrl+V 粘贴进输入框', 5000)
          }
          if (res && res.blob) {
            sawImage = true
            if (signature(res) !== baseline) {
              finish(res.blob, res.type)
              return
            }
          }
        } finally {
          状态.busy = false
        }
      }

      状态.timer = setInterval(tick, POLL_MS)
      状态.stop = stop
      hint('请框选要截图的区域；截好后会自动加入输入框（Esc 可忽略）', 3500)
    }

    return {
      inject: ['commandUi'],
      apply(ctx) {
        ctx.effect(() => {
          let el = document.getElementById(STYLE_ID)
          if (!el) {
            el = document.createElement('style')
            el.id = STYLE_ID
            document.head.appendChild(el)
          }
          el.textContent = CSS
          return () => { const cur = document.getElementById(STYLE_ID); if (cur) cur.remove() }
        }, 'screenshot-upload: style')

        const commands = (ctx.get && ctx.get('commandUi')) || ctx.commandUi
        if (commands && typeof commands.register === 'function') {
          ctx.effect(() => commands.register({
            name: COMMAND_NAME,
            label: () => '截图上传',
            description: () => '系统框选截图，自动加入输入框',
            icon: ShotIcon,
            available: () => true,
            ui: {
              kind: 'action',
              run: () => { void startSnip() },
            },
          }), 'screenshot-upload: command')
          console.log('[screenshot-upload] 截图上传 command registered')
        } else {
          console.warn('[screenshot-upload] commandUi service unavailable')
        }

        ctx.effect(() => () => { if (状态.stop) { try { 状态.stop() } catch (e) {} } }, 'screenshot-upload: stop')
      },
    }
  },
})
