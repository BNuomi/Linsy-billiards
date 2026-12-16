/*
 * 网页端扫码授权（通用）：webAuthSession 会话 + getWebAuthQrcode 小程序码 + 2s 轮询
 * 用途（purpose）：
 *   match_ops    对局操作（任意在册会员可授权，以其本人身份执行）
 *   member_admin 会员管理（仅管理员）—— 网页端暂无使用方（会员管理仅小程序端 role-manage 页），预留
 *   banner_admin 轮播图管理（管理员/裁判，任务 182）
 *   practice_admin 练球图截图同步（管理员/裁判，任务 190）
 *   skill_admin  杆法目录管理（管理员/裁判，杆法手册统计页）
 *   competition_admin 沿用各页既有实现（本模块不接管，避免回归）
 *   data_admin   与 common.js 状态栏共享存储 key（wa_data_auth），一次扫码两处通用（任务 182）
 * token 存 sessionStorage（按用途分 key），2 小时有效；云端 403 时调用方应 clear() 后重新授权
 */
window.AppAuth = (function () {
  var KEYS = {
    match_ops: 'wa_match_ops',
    member_admin: 'wa_member_admin',
    banner_admin: 'wa_banner_admin',
    practice_admin: 'wa_practice_admin',
    skill_admin: 'wa_skill_admin',
    challenge_admin: 'wa_challenge_admin',
    data_admin: 'wa_data_auth' // 与 common.js 状态栏「数据管理」同一存储键，授权互通
  }
  var PURPOSE_TIP = {
    match_ops: '在册会员扫码授权后，可在网页端创建对局 / 记分 / 结束对局（以本人身份执行）',
    member_admin: '仅管理员可授权；授权后可在网页端管理会员角色、删除会员、级联改名',
    banner_admin: '仅管理员、裁判可授权；授权后可在网页端上传 / 删除 / 排序轮播图',
    practice_admin: '仅管理员、裁判可授权；授权后保存画板截图时自动同步到云端截图库，小程序端可浏览',
    challenge_admin: '管理员、裁判可授权；用于发布、编辑悬赏挑战和确认会员通关',
    skill_admin: '仅管理员、裁判可授权；授权后可在网页端新增 / 编辑 / 下架杆法项'
  }

  function keyOf(purpose) { return KEYS[purpose] || ('wa_' + purpose) }

  function read(purpose) {
    try {
      var raw = sessionStorage.getItem(keyOf(purpose))
      if (!raw) return null
      var a = JSON.parse(raw)
      if (!a || !a.token || Date.now() > (a.expire || 0)) return null
      return a
    } catch (e) { return null }
  }

  function write(purpose, a) {
    try { sessionStorage.setItem(keyOf(purpose), JSON.stringify(a)) } catch (e) { /* noop */ }
  }

  function clear(purpose) {
    try { sessionStorage.removeItem(keyOf(purpose)) } catch (e) { /* noop */ }
  }

  // 带授权的云调用：自动注入 web_token；403 时清缓存并抛错（调用方引导重新扫码）
  async function callAuthed(purpose, name, params) {
    var auth = read(purpose)
    if (!auth) {
      var e = new Error('扫码授权已失效，请重新扫码')
      e.code = 401
      throw e
    }
    try {
      return await window.AppCloud.call(name, Object.assign({}, params || {}, { web_token: auth.token }))
    } catch (err) {
      if (err && (err.code === 403 || err.code === 401)) clear(purpose)
      throw err
    }
  }

  var pending = Object.create(null)
  // 确保已授权：同一用途共用一次扫码，授权成功后再继续入口操作。
  function ensure(purpose) {
    var cached = read(purpose)
    if (cached) return Promise.resolve(cached)
    if (pending[purpose]) return pending[purpose]
    pending[purpose] = new Promise(function (resolve, reject) {
      openModal(purpose, function (auth) { resolve(auth) }, function () {
        reject(new Error('已取消授权'))
      })
    }).then(function (auth) {
      delete pending[purpose]
      return auth
    }, function (err) {
      delete pending[purpose]
      throw err
    })
    return pending[purpose]
  }

  // 在事件捕获阶段保护操作入口及行内编辑；未授权时不触发选文件、确认框或本地修改。
  // 动态生成的列表项也适用。有效授权直接放行，过期时先扫码，再恢复本次点击或焦点。
  function protect(purpose, scope, exclude) {
    var authorizing = false
    function intercept(event) {
      var target = event.target
      if (!target || !target.closest) return
      var control = target.closest('button,input,select,textarea,[role="button"],.chip,.mode-card,.picker-item,.ball,.sb-col')
      if (!control && target.closest('label')) control = target.closest('label').querySelector('input,select,textarea')
      if (!control || !control.closest(scope) || control.disabled || (exclude && control.matches(exclude))) return
      if (read(purpose)) return
      var field = control.matches('input:not([type=checkbox]):not([type=radio]):not([type=file]),select,textarea')
      if (event.type === 'focusin' && !field) return
      if (event.type === 'keydown' && (event.key === 'Tab' || event.key === 'Escape')) return
      if (event.type === 'keydown' && !field && event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (event.type === 'focusin') control.blur()
      if (authorizing) return
      authorizing = true
      ensure(purpose).then(function () {
        authorizing = false
        if (!document.body.contains(control) || control.disabled) return
        if (field) control.focus()
        else control.click()
      }, function (err) {
        authorizing = false
        if (err && !/取消/.test(err.message || '')) window.AppUI.toast(err.message || '授权失败', 'error')
      })
    }
    ;['pointerdown', 'click', 'focusin', 'keydown', 'beforeinput'].forEach(function (type) {
      document.addEventListener(type, intercept, true)
    })
  }

  // 扫码授权弹层：创建会话 → 小程序码 → 轮询；approved 后写缓存并回调
  function openModal(purpose, onApproved, onCancel) {
    var esc = window.AppUI.escapeHtml
    var mask = document.createElement('div')
    mask.style.cssText = 'position:fixed;top:0;right:0;bottom:0;left:0;z-index:9999;background:rgba(0,0,0,.36);' +
      'display:flex;align-items:center;justify-content:center;padding:20px;'
    var card = document.createElement('div')
    card.style.cssText = 'width:340px;max-width:100%;background:var(--card,#fff);color:var(--foreground,#1d1d1f);' +
      'border:1px solid var(--border,#e5e5ea);border-radius:18px;padding:20px;box-shadow:0 24px 64px rgba(0,0,0,.24);'
    card.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">' +
      '<span style="font-size:16px;font-weight:700;">微信扫码验证身份</span>' +
      '<button class="aa-close" type="button" aria-label="关闭" style="width:30px;height:30px;border:none;border-radius:999px;' +
      'cursor:pointer;background:var(--secondary,#f2f2f7);color:var(--muted-foreground,#6e6e73);font-size:15px;">×</button></div>' +
      '<div class="aa-qr" style="display:flex;flex-direction:column;align-items:center;gap:12px;min-height:220px;justify-content:center;">' +
      '<div style="font-size:13px;color:var(--muted-foreground,#6e6e73);">正在生成小程序码…</div></div>' +
      '<div style="margin-top:14px;text-align:center;font-size:12px;line-height:1.7;color:var(--muted-foreground,#6e6e73);">' +
      esc(PURPOSE_TIP[purpose] || '扫码后在小程序中确认授权') + '<br>授权有效期 2 小时</div>'
    mask.appendChild(card)
    document.body.appendChild(mask)

    var pollTimer = null
    var cancelled = false
    var closed = false
    function stopPoll() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null } }
    function close(byUser) {
      if (closed) return
      closed = true
      stopPoll()
      mask.remove()
      if (byUser && !cancelled) {
        cancelled = true
        if (typeof onCancel === 'function') onCancel()
      }
    }
    card.querySelector('.aa-close').addEventListener('click', function () { close(true) })
    mask.addEventListener('click', function (e) { if (e.target === mask) close(true) })

    function renderError(msg) {
      if (closed) return
      var wrap = card.querySelector('.aa-qr')
      wrap.innerHTML =
        '<div style="font-size:13px;color:var(--state-error,#ff3b30);text-align:center;">' + esc(msg) + '</div>' +
        '<button class="aa-retry" type="button" style="height:32px;padding:0 16px;border-radius:999px;' +
        'border:1px solid var(--border,#e5e5ea);background:var(--card,#fff);color:inherit;font-size:12px;font-weight:600;cursor:pointer;">重新生成</button>'
      wrap.querySelector('.aa-retry').addEventListener('click', function () {
        wrap.innerHTML = '<div style="font-size:13px;color:var(--muted-foreground,#6e6e73);">正在生成小程序码…</div>'
        createSession()
      })
    }

    async function createSession() {
      stopPoll()
      try {
        var s = await window.AppCloud.call('webAuthSession', { action: 'create', purpose: purpose })
        if (closed) return
        var qr = await window.AppCloud.call('getWebAuthQrcode', { session_id: s.session_id, env_version: 'release' })
        var wrap = card.querySelector('.aa-qr')
        if (!wrap || !document.body.contains(mask)) return
        wrap.innerHTML = '<img alt="授权小程序码" style="width:220px;height:220px;border-radius:12px;' +
          'border:1px solid var(--border,#e5e5ea);background:#fff;" src="data:image/png;base64,' + qr.image_base64 + '">'
        poll(s.session_id, s.expire_at)
      } catch (e) {
        renderError(e.message || '小程序码生成失败')
      }
    }

    function poll(sessionId, expireAt) {
      stopPoll()
      pollTimer = setInterval(async function () {
        if (!document.body.contains(mask)) { stopPoll(); return }
        if (Date.now() > expireAt) { stopPoll(); renderError('二维码已过期'); return }
        try {
          var st = await window.AppCloud.call('webAuthSession', { action: 'status', session_id: sessionId })
          if (closed) return
          if (st.status === 'approved') {
            stopPoll()
            var auth = { token: st.token, name: st.name, roles: st.roles || [], openid: st.openid || '', expire: st.token_expire_at }
            write(purpose, auth)
            cancelled = true
            close(false)
            window.AppUI.toast('已授权：' + (st.name || ''), 'success')
            if (typeof onApproved === 'function') onApproved(auth)
          } else if (st.status === 'expired') {
            stopPoll()
            renderError('二维码已过期')
          }
        } catch (e) { /* 轮询失败下轮重试 */ }
      }, 2000)
    }

    createSession()
  }

  return { read: read, write: write, clear: clear, ensure: ensure, protect: protect, callAuthed: callAuthed, openModal: openModal }
})()
