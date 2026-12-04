/*
 * 比赛管理模块（网页端）：扫码鉴权 + 编辑比赛信息 + 导入报名名单 + 编辑比赛日 + 抽签 + 抽签条件
 * - 鉴权流程：创建 webAuthSession 会话 → getWebAuthQrcode 出小程序码 → 微信扫码小程序内确认 → 轮询拿 token（2h）
 * - 小程序码 env_version：小程序已正式发布，统一走 release
 * - 弹窗样式由本模块注入（wa-*），使用页无需内联重复样式
 */
window.CompAdmin = (function () {
  var U = window.AppUI
  var QR_ENV_VERSION = 'release'
  var STORE_KEY = 'wa_comp_auth'

  var ctx = { getComp: null, onChanged: null }
  var authing = false // 授权弹窗是否打开（防止并发创建会话）
  var pendingAction = null // 授权完成后要执行的动作：'create' | 'edit' | 'import' | 'pick' | 'days' | 'draw' | 'redraw' | 'drawcfg' | 'reorder' | 'advance' | 'void'
  var pendingFixture = null // reorder / void 动作的目标对阵
  var pendingGroup = null // advance 动作的目标小组（group_no）

  // ---------- 弹窗样式（单源注入，页面无需内联） ----------
  function ensureStyle() {
    if (document.getElementById('wa-admin-style')) return
    var style = document.createElement('style')
    style.id = 'wa-admin-style'
    style.textContent =
      '.wa-mask{position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.36);display:flex;align-items:center;justify-content:center;padding:20px;}' +
      '.wa-card{width:480px;max-width:100%;max-height:86vh;overflow-y:auto;background:var(--card);color:var(--foreground);border:1px solid var(--border);border-radius:18px;box-shadow:0 24px 64px rgba(0,0,0,.24);}' +
      '.wa-card.wa-card-wide{width:680px;}' +
      '.wa-head{display:flex;align-items:center;justify-content:space-between;padding:18px 20px 0;}' +
      '.wa-title{font-size:16px;font-weight:700;}' +
      '.wa-close{width:32px;height:32px;border:none;border-radius:999px;cursor:pointer;background:var(--secondary);color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center;}' +
      '.wa-close:hover{color:var(--foreground);}' +
      '.wa-close i{width:16px;height:16px;}' +
      '.wa-body{padding:16px 20px 20px;}' +
      '.wa-qr-wrap{display:flex;flex-direction:column;align-items:center;gap:12px;min-height:220px;justify-content:center;}' +
      '.wa-qr-img{width:220px;height:220px;border-radius:12px;border:1px solid var(--border);background:#fff;}' +
      '.wa-qr-loading,.wa-qr-error{font-size:13px;color:var(--muted-foreground);text-align:center;}' +
      '.wa-qr-error{color:var(--state-error);}' +
      '.wa-qr-tip{margin-top:14px;text-align:center;font-size:12px;line-height:1.7;color:var(--muted-foreground);}' +
      '.wa-retry{margin-top:4px;}' +
      '.wa-form{display:flex;flex-direction:column;gap:12px;}' +
      '.wa-field{display:flex;flex-direction:column;gap:6px;}' +
      '.wa-label{font-size:12px;font-weight:600;color:var(--muted-foreground);}' +
      '.wa-input{width:100%;box-sizing:border-box;padding:9px 12px;border:1px solid var(--border);border-radius:10px;background:var(--background);color:var(--foreground);font-size:14px;font-family:inherit;outline:none;}' +
      '.wa-input:focus{border-color:var(--primary);}' +
      'textarea.wa-input{resize:vertical;line-height:1.6;}' +
      '.wa-foot{display:flex;justify-content:flex-end;gap:10px;margin-top:8px;}' +
      '.wa-import-tip{font-size:12px;line-height:1.8;color:var(--muted-foreground);margin-bottom:14px;}' +
      '.wa-import-tip code{display:block;margin:8px 0;padding:10px 12px;border-radius:8px;background:var(--secondary);color:var(--foreground);font-size:11px;word-break:break-all;}' +
      '.wa-file-row{display:flex;align-items:center;gap:12px;margin-bottom:12px;}' +
      '.wa-file-input{display:none;}' +
      '.wa-file-btn{flex:none;display:inline-flex;align-items:center;gap:6px;padding:8px 18px;font-size:13px;font-weight:500;cursor:pointer;color:var(--primary);background:rgba(0,113,227,0.08);border:1px solid rgba(0,113,227,0.35);border-radius:999px;transition:background .15s ease,border-color .15s ease;}' +
      '.wa-file-btn:hover{background:rgba(0,113,227,0.14);border-color:var(--primary);}' +
      '.wa-file-name{flex:1;min-width:0;font-size:12px;color:var(--muted-foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}' +
      '.wa-file-name.is-picked{color:var(--foreground);}' +
      '.wa-parse-ok{font-size:13px;color:var(--foreground);line-height:1.7;padding:10px 12px;border-radius:8px;background:rgba(22,163,74,.1);}' +
      '.wa-parse-names{color:var(--muted-foreground);font-size:12px;}' +
      '.wa-parse-err{font-size:13px;color:var(--state-error);line-height:1.7;padding:10px 12px;border-radius:8px;background:rgba(255,59,48,.08);}' +
      '.wa-result-ok{font-size:13px;color:var(--foreground);line-height:1.7;padding:10px 12px;border-radius:8px;background:rgba(22,163,74,.1);margin-top:12px;}' +
      '.wa-failed-list{margin-top:10px;max-height:160px;overflow-y:auto;font-size:12px;color:var(--state-error);line-height:1.8;}' +
      /* 比赛日编辑 */
      '.wa-days-tip{font-size:12px;line-height:1.8;color:var(--muted-foreground);margin-bottom:12px;}' +
      '.wa-day-pick{margin-bottom:14px;}' +
      '.wa-day-pick-title{font-size:11px;color:var(--muted-foreground);margin-bottom:8px;}' +
      '.wa-day-pick-list{display:flex;flex-wrap:wrap;gap:8px;}' +
      '.wa-day-chip{font-size:12px;padding:5px 12px;border-radius:999px;border:1px solid transparent;background:var(--secondary);color:var(--foreground);cursor:pointer;}' +
      '.wa-day-chip.is-on{color:var(--primary);background:rgba(0,113,227,0.1);border-color:var(--primary);}' +
      '.wa-day-row{display:flex;align-items:center;gap:10px;margin-bottom:8px;}' +
      '.wa-day-row .wa-input{padding:8px 12px;font-size:13px;}' +
      '.wa-day-date{width:180px;flex:none;}' +
      '.wa-day-time{width:130px;flex:none;}' +
      '.wa-day-num{width:100px;flex:none;}' +
      '.wa-day-del{flex:none;width:34px;height:34px;border:none;border-radius:8px;cursor:pointer;background:var(--secondary);color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center;}' +
      '.wa-day-del:hover{color:var(--state-error);}' +
      '.wa-day-del i{width:14px;height:14px;}' +
      '.wa-days-empty{font-size:12px;color:var(--muted-foreground);padding:8px 0;}' +
      '.wa-days-add{margin-top:4px;}' +
      '.wa-day-heads{display:flex;gap:10px;font-size:11px;color:var(--muted-foreground);margin-bottom:4px;}' +
      '.wa-day-heads span{display:block;}' +
      /* 调整排序 */
      '.wa-rs-list{max-height:46vh;overflow-y:auto;margin-bottom:12px;}' +
      '.wa-rs-opt{padding:10px 12px;border:1px solid var(--border);border-radius:10px;margin-bottom:8px;cursor:pointer;background:var(--background);}' +
      '.wa-rs-opt.is-on{border-color:var(--primary);background:rgba(0,113,227,0.06);}' +
      '.wa-rs-label{font-size:13px;font-weight:600;color:var(--foreground);}' +
      '.wa-rs-sub{font-size:12px;color:var(--muted-foreground);margin-top:2px;}' +
      '.wa-rs-loading{font-size:13px;color:var(--muted-foreground);padding:12px 0;}' +
      /* 抽签条件 */
      '.wa-dc-sec{margin-bottom:18px;}' +
      '.wa-dc-sec-title{font-size:13px;font-weight:700;margin-bottom:4px;}' +
      '.wa-dc-sec-tip{font-size:12px;color:var(--muted-foreground);line-height:1.7;margin-bottom:10px;}' +
      '.wa-dc-row{display:flex;gap:10px;align-items:center;margin-bottom:10px;}' +
      '.wa-dc-row .wa-input{margin-bottom:0;}' +
      '.wa-dc-sel{flex:1;min-width:0;}' +
      '.wa-dc-chips{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px;}' +
      '.wa-dc-list{display:flex;flex-direction:column;gap:8px;}' +
      '.wa-dc-item{display:flex;align-items:center;gap:8px;padding:8px 12px;border:1px solid var(--border);border-radius:10px;background:var(--background);}' +
      '.wa-dc-item-name{font-size:13px;font-weight:600;flex:none;}' +
      '.wa-dc-item-dates{flex:1;min-width:0;font-size:12px;color:var(--muted-foreground);line-height:1.6;}' +
      '.wa-dc-del{flex:none;width:28px;height:28px;border:none;border-radius:8px;cursor:pointer;background:var(--secondary);color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center;}' +
      '.wa-dc-del:hover{color:var(--state-error);}' +
      '.wa-dc-del i{width:13px;height:13px;}' +
      '.wa-dc-empty{font-size:12px;color:var(--muted-foreground);padding:4px 0;}' +
      '.wa-dc-add{flex:none;}' +
      /* 会员选择器（对齐小程序创建对局的选择用户弹层：搜索 + 列表 + 临时用户兜底） */
      '.wa-pick-search{position:relative;margin-bottom:12px;}' +
      '.wa-pick-search input{padding-left:34px;}' +
      '.wa-pick-search-icon{position:absolute;left:11px;top:50%;transform:translateY(-50%);width:15px;height:15px;color:var(--muted-foreground);}' +
      '.wa-pick-search-clear{position:absolute;right:10px;top:50%;transform:translateY(-50%);border:none;background:var(--secondary);border-radius:999px;width:22px;height:22px;cursor:pointer;color:var(--muted-foreground);font-size:12px;line-height:1;}' +
      '.wa-pick-list{max-height:42vh;overflow-y:auto;border:1px solid var(--border);border-radius:12px;margin-bottom:12px;}' +
      '.wa-pick-item{display:flex;align-items:center;gap:10px;padding:9px 12px;cursor:pointer;border-bottom:1px solid var(--border);}' +
      '.wa-pick-item:last-child{border-bottom:none;}' +
      '.wa-pick-item:hover{background:var(--secondary);}' +
      '.wa-pick-item.is-taken{opacity:.45;cursor:not-allowed;}' +
      '.wa-pick-item.is-checked{background:rgba(0,113,227,0.07);}' +
      '.wa-pick-avatar{flex:none;width:32px;height:32px;border-radius:999px;background:var(--secondary);color:var(--foreground);display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:600;overflow:hidden;}' +
      '.wa-pick-avatar img{width:100%;height:100%;object-fit:cover;}' +
      '.wa-pick-name{flex:1;min-width:0;font-size:13px;font-weight:600;}' +
      '.wa-pick-sub{flex:none;font-size:12px;color:var(--muted-foreground);}' +
      '.wa-pick-tag{flex:none;font-size:11px;padding:2px 8px;border-radius:999px;background:rgba(0,113,227,0.1);color:var(--primary);}' +
      '.wa-pick-empty{padding:18px 12px;text-align:center;font-size:12px;color:var(--muted-foreground);}' +
      '.wa-pick-temp{border-style:dashed;color:var(--primary);}' +
      /* 当前报名名单（可移除） */
      '.wa-roster-list{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px;max-height:22vh;overflow-y:auto;}' +
      '.wa-roster-chip{display:inline-flex;align-items:center;gap:6px;padding:5px 8px 5px 12px;border-radius:999px;background:var(--secondary);font-size:12px;}' +
      '.wa-roster-chip button{border:none;background:transparent;cursor:pointer;color:var(--muted-foreground);padding:0;display:inline-flex;line-height:1;border-radius:999px;}' +
      '.wa-roster-chip button:hover{color:var(--state-error);}' +
      '.wa-roster-empty{font-size:12px;color:var(--muted-foreground);margin-bottom:12px;}' +
      /* 开关（组队积分机制） */
      '.wa-switch-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border:1px solid var(--border);border-radius:10px;}' +
      '.wa-switch-desc{font-size:12px;color:var(--muted-foreground);line-height:1.6;}' +
      '.wa-switch{position:relative;flex:none;width:42px;height:24px;}' +
      '.wa-switch input{position:absolute;opacity:0;width:100%;height:100%;margin:0;cursor:pointer;}' +
      '.wa-switch i{position:absolute;inset:0;background:var(--secondary);border-radius:999px;transition:background .15s ease;}' +
      '.wa-switch i::after{content:"";position:absolute;top:2px;left:2px;width:20px;height:20px;border-radius:999px;background:#fff;transition:transform .15s ease;box-shadow:0 1px 3px rgba(0,0,0,.25);}' +
      '.wa-switch input:checked + i{background:var(--primary);}' +
      '.wa-switch input:checked + i::after{transform:translateX(18px);}' +
      /* 分阶段配置：每行 阶段名 + 抢局数 + 阶段积分 */
      '.wa-stage-grid{display:flex;flex-direction:column;gap:8px;}' +
      '.wa-stage-row{display:flex;align-items:center;gap:10px;}' +
      '.wa-stage-name{flex:none;width:84px;font-size:13px;font-weight:600;}' +
      '.wa-stage-row .wa-input{margin-bottom:0;}' +
      '.wa-stage-race{flex:1;}' +
      '.wa-stage-pts{flex:1;}' +
      '.wa-stage-tip{font-size:11px;color:var(--muted-foreground);margin:2px 0 8px;line-height:1.6;}' +
      '.wa-section-title{font-size:13px;font-weight:700;margin:4px 0 2px;}'
    document.head.appendChild(style)
  }

  // ---------- 授权态存取 ----------
  function readAuth() {
    try {
      var raw = sessionStorage.getItem(STORE_KEY)
      if (!raw) return null
      var a = JSON.parse(raw)
      if (!a || !a.token || Date.now() > (a.expire || 0)) return null
      return a
    } catch (e) { return null }
  }
  function writeAuth(a) {
    try { sessionStorage.setItem(STORE_KEY, JSON.stringify(a)) } catch (e) { /* noop */ }
  }
  function clearAuth() {
    try { sessionStorage.removeItem(STORE_KEY) } catch (e) { /* noop */ }
  }

  // ---------- 通用弹窗骨架 ----------
  function openModal(titleText, bodyBuilder, opts) {
    ensureStyle()
    closeModal()
    var mask = document.createElement('div')
    mask.className = 'wa-mask'
    mask.id = 'wa-mask'
    var card = document.createElement('div')
    card.className = 'wa-card' + (opts && opts.wide ? ' wa-card-wide' : '')
    card.innerHTML =
      '<div class="wa-head"><span class="wa-title"></span>' +
      '<button class="wa-close" type="button" aria-label="关闭"><i data-lucide="x"></i></button></div>' +
      '<div class="wa-body"></div>'
    card.querySelector('.wa-title').textContent = titleText
    mask.appendChild(card)
    document.body.appendChild(mask)
    card.querySelector('.wa-close').addEventListener('click', closeModal)
    mask.addEventListener('click', function (e) { if (e.target === mask) closeModal() })
    document.addEventListener('keydown', onEsc)
    if (typeof bodyBuilder === 'function') bodyBuilder(card.querySelector('.wa-body'))
    if (window.lucide && window.lucide.createIcons) window.lucide.createIcons()
    return card
  }
  function onEsc(e) { if (e.key === 'Escape') closeModal() }
  function closeModal() {
    stopPoll()
    var old = document.getElementById('wa-mask')
    if (old) old.remove()
    document.removeEventListener('keydown', onEsc)
    authing = false
  }

  // ---------- 扫码授权 ----------
  var pollTimer = null
  function stopPoll() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
  }

  function startAuth(action) {
    var cached = readAuth()
    if (cached) { openAction(action); return }
    if (authing) return
    pendingAction = action

    openModal('微信扫码验证权限', function (body) {
      body.innerHTML =
        '<div class="wa-qr-wrap">' +
        '<div class="wa-qr-loading">正在生成小程序码…</div>' +
        '</div>' +
        '<div class="wa-qr-tip">使用微信扫码，在小程序中确认授权<br>仅管理员、裁判角色可授权，有效期 2 小时</div>'
      createSession(body)
    })
    authing = true
  }

  async function createSession(body) {
    stopPoll()
    try {
      var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
      var s = await window.AppCloud.call('webAuthSession', {
        action: 'create',
        purpose: 'competition_admin',
        competition_id: comp._id || '',
        competition_name: comp.name || ''
      })
      if (!document.body.contains(body)) return
      var qr = await window.AppCloud.call('getWebAuthQrcode', {
        session_id: s.session_id,
        env_version: QR_ENV_VERSION
      })
      var wrap = body.querySelector('.wa-qr-wrap')
      if (!wrap || !document.body.contains(body)) return // 弹窗已关闭
      wrap.innerHTML = '<img class="wa-qr-img" alt="授权小程序码" src="data:image/png;base64,' + qr.image_base64 + '">'
      pollStatus(body, s.session_id, s.expire_at)
    } catch (e) {
      renderQrError(body, e.message || '小程序码生成失败')
    }
  }

  function renderQrError(body, msg) {
    var wrap = body && body.querySelector('.wa-qr-wrap')
    if (!wrap) return
    wrap.innerHTML =
      '<div class="wa-qr-error">' + U.escapeHtml(msg) + '</div>' +
      '<button class="btn btn-secondary wa-retry" type="button">重新生成</button>'
    wrap.querySelector('.wa-retry').addEventListener('click', function () {
      wrap.innerHTML = '<div class="wa-qr-loading">正在生成小程序码…</div>'
      createSession(body)
    })
  }

  function pollStatus(body, sessionId, expireAt) {
    stopPoll()
    pollTimer = setInterval(async function () {
      if (!document.body.contains(body)) { stopPoll(); return }
      if (Date.now() > expireAt) {
        stopPoll()
        renderQrError(body, '二维码已过期')
        return
      }
      try {
        var st = await window.AppCloud.call('webAuthSession', { action: 'status', session_id: sessionId })
        if (!document.body.contains(body)) return
        if (st.status === 'approved') {
          stopPoll()
          writeAuth({ token: st.token, name: st.name, expire: st.token_expire_at })
          closeModal()
          U.toast('已授权：' + (st.name || ''), 'success')
          openAction(pendingAction)
          pendingAction = null
        } else if (st.status === 'expired') {
          stopPoll()
          renderQrError(body, '二维码已过期')
        }
      } catch (e) { /* 轮询失败下轮重试 */ }
    }, 2000)
  }

  // ---------- 创建比赛（比赛列表页入口；尚无比赛上下文） ----------
  function openCreate() {
    var card = openModal('创建比赛', function (body) {
      body.innerHTML =
        '<form class="wa-form" id="wa-create-form">' +
        '<label class="wa-field"><span class="wa-label">比赛名称 *</span>' +
        '<input class="wa-input" name="name" type="text" maxlength="20" placeholder="1-20 个字符"></label>' +
        '<label class="wa-field"><span class="wa-label">对局类型</span>' +
        '<select class="wa-input" name="game_type">' +
        '<option value="c8">中八</option>' +
        '<option value="nine_ball">九球追分</option>' +
        '<option value="snooker">斯诺克</option>' +
        '</select></label>' +
        '<div class="wa-import-tip" style="margin:0;">创建后可进入比赛详情继续完善日期、地点、赛制与报名信息；同名比赛会直接打开已有记录。</div>' +
        '<div class="wa-foot"><button class="btn btn-primary" type="submit">创建比赛</button></div></form>'
      body.querySelector('#wa-create-form').addEventListener('submit', function (ev) {
        ev.preventDefault()
        doCreate(card)
      })
    })
  }

  async function doCreate(card) {
    var form = card.querySelector('#wa-create-form')
    var name = form.querySelector('[name="name"]').value.trim()
    var gameType = form.querySelector('[name="game_type"]').value
    if (!name) { U.toast('请输入比赛名称', 'error'); return }
    if (name.length > 20) { U.toast('比赛名称需为 1-20 个字符', 'error'); return }
    var auth = readAuth()
    if (!auth) { U.toast('授权已失效，请重新扫码', 'error'); startAuth('create'); return }
    var btn = card.querySelector('button[type="submit"]')
    btn.disabled = true
    btn.textContent = '创建中…'
    try {
      var comp = await window.AppCloud.call('createCompetition', {
        name: name,
        game_type: gameType,
        web_token: auth.token
      })
      closeModal()
      U.toast('已创建：' + (comp.name || name), 'success')
      // 进入详情页继续完善（同名幂等返回时同样直达已有比赛）
      window.location.href = './competition-detail.html?id=' + encodeURIComponent(comp._id)
    } catch (e) {
      btn.disabled = false
      btn.textContent = '创建比赛'
      if (!handleAuthError(e)) U.toast('创建失败：' + (e.message || e), 'error')
    }
  }

  // ---------- 授权后的动作 ----------
  function openAction(action) {
    if (action === 'create') openCreate()
    else if (action === 'edit') openEdit()
    else if (action === 'import') openImport()
    else if (action === 'pick') openPick()
    else if (action === 'days') openDays()
    else if (action === 'draw') openDraw()
    else if (action === 'redraw') openRedraw()
    else if (action === 'drawcfg') openDrawCfg()
    else if (action === 'reorder') {
      var f = pendingFixture
      pendingFixture = null
      if (f) openReorderModal(f)
    } else if (action === 'advance') {
      var g = pendingGroup
      pendingGroup = null
      if (g) openAdvanceModal(g)
    } else if (action === 'void') {
      var vf = pendingFixture
      pendingFixture = null
      if (vf) openVoidModal(vf)
    }
  }

  // 权限失效统一处理：清缓存 → toast → 重新扫码
  function handleAuthError(e) {
    if (e && e.code === 403) {
      clearAuth()
      U.toast(e.message || '授权已失效，请重新扫码', 'error')
      return true
    }
    return false
  }

  // ---------- 编辑比赛信息 ----------
  // 基础字段（通用控件渲染）；组队开关/比赛规模/分阶段配置为自定义区块，见 openEdit
  var EDIT_FIELDS = [
    { key: 'name', label: '比赛名称', type: 'text', required: true, max: 20 },
    { key: 'game_type', label: '对局类型', type: 'select', options: [['', '未设置'], ['c8', '中八'], ['nine_ball', '九球追分'], ['snooker', '斯诺克']] },
    { key: 'format', label: '赛制（小组+淘汰/自由约赛仅中八；已抽对阵不可改）', type: 'select', options: [['rounds', '逐轮抽签'], ['knockout', '淘汰赛（单败签表）'], ['round_robin', '循环赛（全员单循环）'], ['groups_knockout', '小组赛+淘汰赛'], ['free_round', '自由循环约赛（手动对局关联）']] },
    { key: 'table_count', label: '同时开赛台数', type: 'number', placeholder: '默认 4' },
    { key: 'group_size', label: '小组人数（小组赛制）', type: 'number', placeholder: '默认 4' },
    { key: 'advance_count', label: '出线名额/组（小组赛制）', type: 'number', placeholder: '默认 2' },
    { key: 'start_date', label: '开始日期', type: 'date' },
    { key: 'end_date', label: '结束日期', type: 'date' },
    { key: 'venue', label: '比赛地点', type: 'text', max: 50 },
    { key: 'signup_deadline', label: '报名截止', type: 'date' },
    { key: 'contact', label: '联系方式', type: 'text', max: 50 },
    { key: 'prize', label: '奖品设置', type: 'text', max: 100 },
    { key: 'signup_url', label: '报名链接', type: 'url', max: 200, placeholder: 'https://…' },
    { key: 'rules_url', label: '规则链接', type: 'url', max: 200, placeholder: 'https://…' },
    { key: 'description', label: '比赛简介', type: 'textarea', max: 200 },
    { key: 'rules_text', label: '规则说明', type: 'textarea', max: 500 },
    { key: 'scheme_p1', label: '名次积分·冠军（总榜按此汇总）', type: 'number', placeholder: '如 100' },
    { key: 'scheme_p2', label: '名次积分·亚军', type: 'number', placeholder: '如 80' },
    { key: 'scheme_p3', label: '名次积分·季军', type: 'number', placeholder: '如 60' },
    { key: 'scheme_p4', label: '名次积分·第四名', type: 'number', placeholder: '如 40' },
    { key: 'scheme_p8', label: '名次积分·8强（5-8名）', type: 'number', placeholder: '如 30' },
    { key: 'scheme_p16', label: '名次积分·16强（9-16名）', type: 'number', placeholder: '如 20' },
    { key: 'scheme_pother', label: '名次积分·其他名次（留空不计入总榜）', type: 'number', placeholder: '如 10' }
  ]

  // 名次积分表单键 ↔ points_scheme 字段
  var SCHEME_KEYS = ['p1', 'p2', 'p3', 'p4', 'p8', 'p16', 'pother']

  // 全阶段定义：key=race_* 字段 / stage=stage_points 键；按比赛规模决定展示哪些阶段
  // 4 人：半决赛+决赛(+季军赛)；8 人：1/4决赛起；16 人：16强赛起；未选规模展示全部阶段
  var STAGE_DEFS = [
    { race: 'race_qualifier', stage: 'qualifier', label: '附加赛' },
    { race: 'race_group', stage: 'group', label: '小组赛' },
    { race: 'race_r16', stage: 'r16', label: '16强赛' },
    { race: 'race_qf', stage: 'qf', label: '1/4决赛' },
    { race: 'race_semi', stage: 'semi', label: '半决赛' },
    { race: 'race_third', stage: 'third', label: '季军赛' },
    { race: 'race_final', stage: 'final', label: '决赛' }
  ]
  // 规模 → 需要配置的阶段（淘汰路径按 2 幂推导；小组赛/附加赛始终可选，默认折叠在「全部阶段」）
  var SCALE_STAGES = {
    4: ['semi', 'third', 'final'],
    8: ['qf', 'semi', 'third', 'final'],
    16: ['r16', 'qf', 'semi', 'third', 'final']
  }
  var RACE_SELECT_OPTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]

  function fieldHtml(f, val) {
    var html = '<label class="wa-field"><span class="wa-label">' + f.label + (f.required ? ' *' : '') + '</span>'
    if (f.type === 'textarea') {
      html += '<textarea class="wa-input" name="' + f.key + '" rows="3" maxlength="' + f.max + '">' + U.escapeHtml(val) + '</textarea>'
    } else if (f.type === 'select') {
      html += '<select class="wa-input" name="' + f.key + '">' +
        f.options.map(function (o) {
          return '<option value="' + o[0] + '"' + (o[0] === val ? ' selected' : '') + '>' + o[1] + '</option>'
        }).join('') + '</select>'
    } else {
      html += '<input class="wa-input" name="' + f.key + '" type="' + f.type + '" maxlength="' + (f.max || 100) + '"' +
        ' value="' + U.escapeHtml(val) + '"' + (f.placeholder ? ' placeholder="' + f.placeholder + '"' : '') + '>'
    }
    return html + '</label>'
  }

  // 分阶段配置区块：每行「抢几局（先抢 N 局）+ 阶段积分」；随比赛规模联动显隐
  function stageGridHtml(comp) {
    var sp = (comp.stage_points && typeof comp.stage_points === 'object') ? comp.stage_points : {}
    var rows = STAGE_DEFS.map(function (d) {
      var raceVal = comp[d.race] == null ? '' : String(comp[d.race])
      var ptsVal = sp[d.stage] == null ? '' : String(sp[d.stage])
      var raceOpts = '<option value="">未设置</option>' + RACE_SELECT_OPTS.map(function (n) {
        return '<option value="' + n + '"' + (String(n) === raceVal ? ' selected' : '') + '>抢 ' + n + '</option>'
      }).join('')
      return '<div class="wa-stage-row" data-stage="' + d.stage + '">' +
        '<span class="wa-stage-name">' + d.label + '</span>' +
        '<select class="wa-input wa-stage-race" name="' + d.race + '">' + raceOpts + '</select>' +
        '<input class="wa-input wa-stage-pts" name="pts_' + d.stage + '" type="number" min="0" max="999" placeholder="阶段积分（可空）" value="' + U.escapeHtml(ptsVal) + '">' +
        '</div>'
    }).join('')
    return '<div class="wa-section-title">分阶段局数与积分</div>' +
      '<div class="wa-stage-tip">抢几局 = 该阶段先抢 N 局获胜（1-11）；阶段积分 = 该阶段名次/出场对应的积分（0-999，可空）。阶段行随上方比赛规模联动，未选规模时展示全部阶段。</div>' +
      '<div class="wa-stage-grid" id="wa-stage-grid">' + rows + '</div>'
  }

  // 按比赛规模显隐阶段行：规模内淘汰阶段常显；小组赛/附加赛在选了规模时隐藏（未选规模全部展示）
  function applyScaleStageVisibility(scopeEl) {
    var scale = scopeEl.querySelector('[name="comp_scale"]').value
    var showStages = scale ? SCALE_STAGES[Number(scale)] : STAGE_DEFS.map(function (d) { return d.stage })
    var showSet = new Set(showStages || [])
    scopeEl.querySelectorAll('.wa-stage-row').forEach(function (row) {
      row.style.display = showSet.has(row.getAttribute('data-stage')) ? '' : 'none'
    })
  }

  function openEdit() {
    var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
    var card = openModal('编辑比赛信息', function (body) {
      var html = '<form class="wa-form" id="wa-edit-form">'
      EDIT_FIELDS.forEach(function (f) {
        // scheme_* 表单键读 comp.points_scheme 对应字段；其余读比赛文档顶层字段
        var raw = f.key.indexOf('scheme_') === 0
          ? (comp.points_scheme || {})[f.key.slice(7)]
          : comp[f.key]
        html += fieldHtml(f, raw == null ? '' : String(raw))
      })

      // 组队积分机制开关
      html += '<div class="wa-section-title">组队积分机制</div>' +
        '<div class="wa-switch-row"><div><div style="font-size:13px;font-weight:600;">启用组队积分</div>' +
        '<div class="wa-switch-desc">开启后可在对阵中设定队友与组队分，详情页展示组队积分榜</div></div>' +
        '<label class="wa-switch"><input type="checkbox" name="team_mode"' + (comp.team_mode ? ' checked' : '') + '><i></i></label></div>'

      // 是否需要季军赛（默认需要：仅当 third_place_enabled 显式为 false 时不勾选）
      var thirdOn = comp.third_place_enabled !== false
      html += '<div class="wa-section-title">季军赛</div>' +
        '<div class="wa-switch-row"><div><div style="font-size:13px;font-weight:600;">需要季军赛</div>' +
        '<div class="wa-switch-desc">开启后抽签将在半决赛负者之间生成季军赛；关闭则不生成季军赛对阵（不影响已生成的历史对阵）</div></div>' +
        '<label class="wa-switch"><input type="checkbox" name="third_place_enabled"' + (thirdOn ? ' checked' : '') + '><i></i></label></div>'

      // 比赛规模
      var scaleVal = comp.comp_scale == null ? '' : String(comp.comp_scale)
      html += '<label class="wa-field" style="margin-top:12px;"><span class="wa-label">比赛规模（控制下方需要配置的阶段）</span>' +
        '<select class="wa-input" name="comp_scale">' +
        '<option value="">未指定（展示全部阶段）</option>' +
        [4, 8, 16].map(function (n) {
          return '<option value="' + n + '"' + (String(n) === scaleVal ? ' selected' : '') + '>' + n + ' 人赛</option>'
        }).join('') + '</select></label>'

      // 分阶段局数与积分
      html += stageGridHtml(comp)

      html += '<div class="wa-foot"><button class="btn btn-primary" type="submit">保存</button></div></form>'
      body.innerHTML = html
      var form = body.querySelector('#wa-edit-form')
      form.querySelector('[name="comp_scale"]').addEventListener('change', function () {
        applyScaleStageVisibility(body)
      })
      applyScaleStageVisibility(body)
      form.addEventListener('submit', function (ev) {
        ev.preventDefault()
        saveEdit(card)
      })
    }, { wide: true })
  }

  async function saveEdit(card) {
    var form = card.querySelector('#wa-edit-form')
    var btn = card.querySelector('button[type="submit"]')
    var get = function (k) {
      var el = form.querySelector('[name="' + k + '"]')
      return el ? el.value.trim() : ''
    }
    if (!get('name')) { U.toast('请输入比赛名称', 'error'); return }
    if (get('start_date') && get('end_date') && get('start_date') > get('end_date')) {
      U.toast('开始日期不能晚于结束日期', 'error'); return
    }
    var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
    var auth = readAuth()
    if (!auth) { U.toast('授权已失效，请重新扫码', 'error'); startAuth('edit'); return }

    var payload = {
      competition_id: comp._id,
      web_token: auth.token,
      name: get('name'),
      description: get('description'),
      start_date: get('start_date'),
      end_date: get('end_date'),
      venue: get('venue'),
      signup_deadline: get('signup_deadline'),
      signup_url: get('signup_url'),
      rules_url: get('rules_url'),
      rules_text: get('rules_text'),
      contact: get('contact'),
      prize: get('prize')
    }
    if (get('game_type')) payload.game_type = get('game_type')
    // 全阶段局数设定全量传：数字字符串云端转数值落库，空串清除（隐藏行同样提交，保证规模切换后旧值可被清理）
    STAGE_DEFS.forEach(function (d) { payload[d.race] = get(d.race) })
    // 组队积分机制开关 + 季军赛开关 + 比赛规模
    payload.team_mode = form.querySelector('[name="team_mode"]').checked
    payload.third_place_enabled = form.querySelector('[name="third_place_enabled"]').checked
    payload.comp_scale = get('comp_scale')
    // 阶段积分：有任一档填值则全量提交（0-999 整数）；全部留空时原本有配置传 '' 清除、原本无配置不传
    var stagePoints = {}
    for (var pi = 0; pi < STAGE_DEFS.length; pi++) {
      var pv = get('pts_' + STAGE_DEFS[pi].stage)
      if (pv === '') continue
      var pn = Number(pv)
      if (!Number.isInteger(pn) || pn < 0 || pn > 999) {
        U.toast('阶段积分各档需为 0-999 的整数', 'error')
        return
      }
      stagePoints[STAGE_DEFS[pi].stage] = pn
    }
    if (Object.keys(stagePoints).length > 0) payload.stage_points = stagePoints
    else if (comp.stage_points) payload.stage_points = ''
    // 赛制与排期设定全量传（空串清除回落默认）
    payload.format = get('format')
    payload.table_count = get('table_count')
    payload.group_size = get('group_size')
    payload.advance_count = get('advance_count')
    // 名次积分方案：有任一档填值则全量提交（0-999 整数）；全部留空时原本有方案传 '' 清除、原本无方案不传
    var scheme = {}
    for (var si = 0; si < SCHEME_KEYS.length; si++) {
      var sv = get('scheme_' + SCHEME_KEYS[si])
      if (sv === '') continue
      var sn = Number(sv)
      if (!Number.isInteger(sn) || sn < 0 || sn > 999) {
        U.toast('名次积分各档需为 0-999 的整数', 'error')
        return
      }
      scheme[SCHEME_KEYS[si]] = sn
    }
    if (Object.keys(scheme).length > 0) payload.points_scheme = scheme
    else if (comp.points_scheme) payload.points_scheme = ''

    btn.disabled = true
    btn.textContent = '保存中…'
    try {
      await window.AppCloud.call('updateCompetition', payload)
      closeModal()
      U.toast('已保存', 'success')
      if (typeof ctx.onChanged === 'function') ctx.onChanged()
    } catch (e) {
      btn.disabled = false
      btn.textContent = '保存'
      if (!handleAuthError(e)) U.toast('保存失败：' + (e.message || e), 'error')
    }
  }

  // ---------- 导入报名名单 ----------
  var importState = { parsed: null }

  function openImport() {
    importState.parsed = null
    openModal('导入报名名单', function (body) {
      body.innerHTML =
        '<div class="wa-import-tip">选择 JSON 文件（与小程序端同一格式）：' +
        '<code>{"competition":"比赛名（可选）","participants":[{"emp_no":"工号","phone":"手机","name":"昵称"}]}</code>' +
        '单次最多 200 人，按 工号 → 手机 → 昵称 匹配已有会员，未匹配自动新建临时账号。比赛结束前均可导入或调整名单。</div>' +
        '<div class="wa-file-row">' +
        '<label class="wa-file-btn" for="wa-file">选择 JSON 文件</label>' +
        '<span class="wa-file-name" id="wa-file-name">未选择文件</span>' +
        '<input type="file" id="wa-file" accept=".json,application/json" class="wa-file-input">' +
        '</div>' +
        '<div id="wa-import-preview"></div>' +
        '<div class="wa-foot" id="wa-import-foot" style="display:none;">' +
        '<button class="btn btn-primary" id="wa-import-submit" type="button">确认导入</button></div>' +
        '<div id="wa-import-result"></div>'
      body.querySelector('#wa-file').addEventListener('change', onImportFile)
      body.querySelector('#wa-import-submit').addEventListener('click', doImport)
    })
  }

  function onImportFile(ev) {
    var file = ev.target.files && ev.target.files[0]
    var preview = document.getElementById('wa-import-preview')
    var foot = document.getElementById('wa-import-foot')
    var nameEl = document.getElementById('wa-file-name')
    importState.parsed = null
    foot.style.display = 'none'
    document.getElementById('wa-import-result').innerHTML = ''
    if (!file) {
      preview.innerHTML = ''
      nameEl.textContent = '未选择文件'
      nameEl.classList.remove('is-picked')
      return
    }
    nameEl.textContent = file.name
    nameEl.classList.add('is-picked')
    var reader = new FileReader()
    reader.onload = function () {
      try {
        var data = JSON.parse(String(reader.result || ''))
        if (!data || !Array.isArray(data.participants) || !data.participants.length) {
          throw new Error('文件缺少 participants 数组或名单为空')
        }
        if (data.participants.length > 200) {
          throw new Error('单次最多导入 200 人，当前 ' + data.participants.length + ' 人')
        }
        importState.parsed = {
          key: (data.competition == null ? '' : String(data.competition)).trim(),
          participants: data.participants
        }
        var names = data.participants.slice(0, 5).map(function (p) { return (p && p.name) || '（未命名）' })
        preview.innerHTML =
          '<div class="wa-parse-ok">解析成功：共 <b>' + data.participants.length + '</b> 人' +
          (importState.parsed.key ? '，文件标注比赛：' + U.escapeHtml(importState.parsed.key) : '') +
          '<br><span class="wa-parse-names">' + U.escapeHtml(names.join('、')) +
          (data.participants.length > 5 ? ' …' : '') + '</span></div>'
        foot.style.display = ''
      } catch (e2) {
        preview.innerHTML = '<div class="wa-parse-err">解析失败：' + U.escapeHtml(e2.message || '不是有效的 JSON 文件') + '</div>'
      }
    }
    reader.onerror = function () {
      preview.innerHTML = '<div class="wa-parse-err">文件读取失败，请重试</div>'
    }
    reader.readAsText(file, 'utf-8')
  }

  async function doImport() {
    if (!importState.parsed) return
    var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
    var auth = readAuth()
    if (!auth) { U.toast('授权已失效，请重新扫码', 'error'); startAuth('import'); return }
    var btn = document.getElementById('wa-import-submit')
    btn.disabled = true
    btn.textContent = '导入中…'
    try {
      var res = await window.AppCloud.call('importSignups', {
        competition_id: comp._id,
        competition_key: importState.parsed.key,
        participants: importState.parsed.participants,
        web_token: auth.token
      })
      var html =
        '<div class="wa-result-ok">导入完成：匹配 ' + res.matched + ' / 新建 ' + res.created +
        ' / 已报名 ' + res.existed + ' / 失败 ' + (res.failed || []).length + '，名单共 ' + res.total + ' 人</div>'
      if (res.failed && res.failed.length) {
        html += '<div class="wa-failed-list">' + res.failed.map(function (f) {
          return '<div class="wa-failed-row">第 ' + f.index + ' 行 ' + U.escapeHtml(f.name || '') + '：' + U.escapeHtml(f.reason || '') + '</div>'
        }).join('') + '</div>'
      }
      document.getElementById('wa-import-result').innerHTML = html
      document.getElementById('wa-import-foot').style.display = 'none'
      document.getElementById('wa-file').value = ''
      var nameEl = document.getElementById('wa-file-name')
      nameEl.textContent = '未选择文件'
      nameEl.classList.remove('is-picked')
      importState.parsed = null
      if (typeof ctx.onChanged === 'function') ctx.onChanged()
    } catch (e) {
      btn.disabled = false
      btn.textContent = '确认导入'
      if (!handleAuthError(e)) {
        document.getElementById('wa-import-result').innerHTML =
          '<div class="wa-parse-err">导入失败：' + U.escapeHtml(e.message || String(e)) + '</div>'
      }
    }
  }

  // ---------- 手动选择报名人员 ----------
  // 交互对齐小程序「创建对局-选择用户」：半屏弹层内搜索会员、点击加入；搜索无结果可一键新建临时用户；
  // 顶部展示当前报名名单（chip 可移除）。比赛结束前均可增删（云端 importSignups 仅拦截已完赛）
  var pickState = { members: [], keyword: '', checked: new Set(), creating: false }

  function openPick() {
    var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
    pickState.keyword = ''
    pickState.checked = new Set()
    pickState.creating = false
    var card = openModal('手动选择报名人员', function (body) {
      body.innerHTML =
        '<div class="wa-import-tip" style="margin-bottom:10px;">搜索会员后点击即可加入报名名单；搜索无结果可一键新建临时用户。比赛结束前均可调整名单。</div>' +
        '<div class="wa-section-title">当前报名（<span id="wa-pick-roster-count">0</span> 人）</div>' +
        '<div class="wa-roster-list" id="wa-pick-roster"></div>' +
        '<div class="wa-pick-search">' +
        '<i data-lucide="search" class="wa-pick-search-icon"></i>' +
        '<input class="wa-input" id="wa-pick-keyword" type="text" maxlength="20" placeholder="搜索选手姓名（同小程序选择用户）" autocomplete="off">' +
        '<button class="wa-pick-search-clear" id="wa-pick-clear" type="button" style="display:none;">✕</button></div>' +
        '<div class="wa-pick-list" id="wa-pick-list"><div class="wa-pick-empty">正在加载会员…</div></div>' +
        '<div class="wa-foot"><button class="btn btn-primary" id="wa-pick-save" type="button">加入报名名单</button></div>' +
        '<div id="wa-pick-result"></div>'
      renderRoster(body, comp)
      loadMembers(body)
      body.querySelector('#wa-pick-keyword').addEventListener('input', function (ev) {
        pickState.keyword = ev.target.value.trim()
        body.querySelector('#wa-pick-clear').style.display = pickState.keyword ? '' : 'none'
        renderPickList(body)
      })
      body.querySelector('#wa-pick-clear').addEventListener('click', function () {
        pickState.keyword = ''
        body.querySelector('#wa-pick-keyword').value = ''
        body.querySelector('#wa-pick-clear').style.display = 'none'
        renderPickList(body)
      })
      body.querySelector('#wa-pick-list').addEventListener('click', function (ev) {
        onPickListClick(ev, body)
      })
      body.querySelector('#wa-pick-roster').addEventListener('click', function (ev) {
        onRosterRemove(ev, body)
      })
      body.querySelector('#wa-pick-save').addEventListener('click', function () { doPickAdd(card, body) })
    }, { wide: true })
  }

  function rosterIds(comp) {
    return new Set((Array.isArray(comp.participants) ? comp.participants : []).map(function (p) { return p.member_id }))
  }

  // 用云端返回的最新名单同步上下文（onChanged 负责页面级重载，弹层内用此快照即时重绘）
  function syncRoster(participants) {
    if (!Array.isArray(participants)) return
    var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
    comp.participants = participants
  }

  function renderRoster(body, comp) {
    var list = Array.isArray(comp.participants) ? comp.participants : []
    var el = body.querySelector('#wa-pick-roster')
    body.querySelector('#wa-pick-roster-count').textContent = list.length
    if (!list.length) {
      el.innerHTML = '<div class="wa-roster-empty">暂无报名人员</div>'
      return
    }
    el.innerHTML = list.map(function (p) {
      return '<span class="wa-roster-chip">' + U.escapeHtml(p.name || '未命名') +
        '<button type="button" data-id="' + U.escapeHtml(p.member_id) + '" data-name="' + U.escapeHtml(p.name || '') +
        '" aria-label="移除"><i data-lucide="x" style="width:13px;height:13px;"></i></button></span>'
    }).join('')
    if (window.lucide) window.lucide.createIcons()
  }

  async function loadMembers(body) {
    try {
      // getMembers 为公开读接口（未登录模式安全规则已放行），返回 { code:0, data: 积分前 100 名会员 }
      var res = await window.AppCloud.call('getMembers', {})
      var members = Array.isArray(res) ? res : (res && Array.isArray(res.data) ? res.data : [])
      pickState.members = members
      renderPickList(body)
    } catch (e) {
      body.querySelector('#wa-pick-list').innerHTML =
        '<div class="wa-pick-empty">会员加载失败：' + U.escapeHtml(e.message || '请稍后重试') + '</div>'
    }
  }

  function renderPickList(body) {
    var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
    var taken = rosterIds(comp)
    var kw = pickState.keyword
    var list = kw ? pickState.members.filter(function (m) { return (m.name || '').indexOf(kw) >= 0 }) : pickState.members
    var html = ''
    if (list.length) {
      html = list.map(function (m) {
        var isTaken = taken.has(m._id)
        var isChecked = pickState.checked.has(m._id)
        var initial = (m.name || '员').slice(0, 1)
        var avatar = m.avatar
          ? '<img src="' + U.escapeHtml(m.avatar) + '" alt="">'
          : U.escapeHtml(initial)
        return '<div class="wa-pick-item' + (isTaken ? ' is-taken' : '') + (isChecked ? ' is-checked' : '') +
          '" data-id="' + U.escapeHtml(m._id) + '" data-action="' + (isTaken ? 'taken' : 'add') + '">' +
          '<span class="wa-pick-avatar">' + avatar + '</span>' +
          '<span class="wa-pick-name">' + U.escapeHtml(m.name || '未命名') + '</span>' +
          '<span class="wa-pick-sub">' + (m.points != null ? m.points : 0) + ' 分</span>' +
          (isTaken ? '<span class="wa-pick-tag">已报名</span>'
            : (isChecked ? '<span class="wa-pick-tag">已选</span>' : '')) +
          '</div>'
      }).join('')
    }
    // 搜索无结果：一键新建临时用户（与小程序 onPickTempMember 同口径，走 createMember）
    if (kw && list.length === 0 && /^[\u4e00-\u9fa5A-Za-z0-9·\s]{1,20}$/.test(kw)) {
      html += '<div class="wa-pick-item wa-pick-temp" data-action="create-temp">' +
        '<span class="wa-pick-avatar">＋</span>' +
        '<span class="wa-pick-name">临时用户-' + U.escapeHtml(kw) + '</span>' +
        '<span class="wa-pick-tag">点击创建并报名</span></div>'
    } else if (kw && list.length === 0) {
      html += '<div class="wa-pick-empty">未找到「' + U.escapeHtml(kw) + '」相关选手</div>'
    } else if (!kw && pickState.members.length === 0) {
      html += '<div class="wa-pick-empty">暂无会员</div>'
    }
    body.querySelector('#wa-pick-list').innerHTML = html
  }

  async function onPickListClick(ev, body) {
    var item = ev.target.closest('.wa-pick-item')
    if (!item) return
    var action = item.getAttribute('data-action')
    if (action === 'taken') { U.toast('该选手已在报名名单内', 'error'); return }
    if (action === 'create-temp') {
      if (pickState.creating) return
      var auth0 = readAuth()
      if (!auth0) { U.toast('授权已失效，请重新扫码', 'error'); startAuth('pick'); return }
      pickState.creating = true
      try {
        var created = await window.AppCloud.call('createMember', { name: pickState.keyword, web_token: auth0.token })
        // createMember 返回 { code:0, data: 会员对象 }，同名已存在时复用
        var m = created && created.data ? created.data : created
        if (!m || !m._id) throw new Error('创建失败')
        pickState.members = [m].concat(pickState.members.filter(function (x) { return x._id !== m._id }))
        pickState.checked.add(m._id)
        U.toast('已创建临时用户：' + (m.name || pickState.keyword), 'success')
        renderPickList(body)
      } catch (e) {
        if (!handleAuthError(e)) U.toast('创建失败：' + (e.message || e), 'error')
      } finally { pickState.creating = false }
      return
    }
    var id = item.getAttribute('data-id')
    if (pickState.checked.has(id)) pickState.checked.delete(id)
    else pickState.checked.add(id)
    renderPickList(body)
  }

  async function onRosterRemove(ev, body) {
    var btn = ev.target.closest('.wa-roster-chip button')
    if (!btn) return
    var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
    var auth = readAuth()
    if (!auth) { U.toast('授权已失效，请重新扫码', 'error'); startAuth('pick'); return }
    var id = btn.getAttribute('data-id')
    var name = btn.getAttribute('data-name')
    if (!window.confirm('确认将「' + name + '」移出报名名单？（会员档案保留）')) return
    try {
      var res = await window.AppCloud.call('importSignups', {
        competition_id: comp._id,
        mode: 'remove',
        member_ids: [id],
        web_token: auth.token
      })
      syncRoster(res.participants)
      U.toast('已移除，名单共 ' + res.total + ' 人', 'success')
      var latest0 = ctx.getComp ? (ctx.getComp() || {}) : {}
      renderRoster(body, latest0)
      renderPickList(body)
      if (typeof ctx.onChanged === 'function') ctx.onChanged()
    } catch (e) {
      if (!handleAuthError(e)) U.toast('移除失败：' + (e.message || e), 'error')
    }
  }

  async function doPickAdd(card, body) {
    var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
    var auth = readAuth()
    if (!auth) { U.toast('授权已失效，请重新扫码', 'error'); startAuth('pick'); return }
    var ids = Array.from(pickState.checked)
    if (!ids.length) { U.toast('请先勾选要加入的选手', 'error'); return }
    var btn = body.querySelector('#wa-pick-save')
    btn.disabled = true
    btn.textContent = '提交中…'
    try {
      var res = await window.AppCloud.call('importSignups', {
        competition_id: comp._id,
        mode: 'manual',
        member_ids: ids,
        web_token: auth.token
      })
      pickState.checked = new Set()
      syncRoster(res.participants)
      body.querySelector('#wa-pick-result').innerHTML =
        '<div class="wa-result-ok">已加入 ' + res.added + ' 人；已在名单 ' + res.existed + ' 人' +
        (res.not_found && res.not_found.length ? '；无效 ' + res.not_found.length + ' 人' : '') +
        '，名单共 ' + res.total + ' 人</div>'
      U.toast('报名名单已更新', 'success')
      var latest = ctx.getComp ? (ctx.getComp() || {}) : {}
      renderRoster(body, latest)
      renderPickList(body)
      if (typeof ctx.onChanged === 'function') ctx.onChanged()
    } catch (e) {
      if (!handleAuthError(e)) {
        body.querySelector('#wa-pick-result').innerHTML =
          '<div class="wa-parse-err">加入失败：' + U.escapeHtml(e.message || String(e)) + '</div>'
      }
    } finally {
      btn.disabled = false
      btn.textContent = '加入报名名单'
    }
  }

  // ---------- 编辑比赛日 ----------
  // 与小程序端同口径：比赛日 [{date, start_time, slot_minutes, slot_count}] + 同时开赛台数；
  // 保存后未开打对阵需在小程序端「重新排期」生效
  // 比赛起止日期 → 逐日列表 [{date, label:'MM-DD 周X'}]（与小程序端 utils/competition.js dateRangeDays 同口径）
  var WA_WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  function dateRangeDays(start, end, maxDays) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start || '') || !/^\d{4}-\d{2}-\d{2}$/.test(end || '') || end < start) return []
    var limit = maxDays || 62
    var days = []
    var t = new Date(start + 'T12:00:00').getTime()
    var e = new Date(end + 'T12:00:00').getTime()
    while (t <= e) {
      var d = new Date(t)
      var y = d.getFullYear()
      var mm = String(d.getMonth() + 1).padStart(2, '0')
      var dd = String(d.getDate()).padStart(2, '0')
      days.push({ date: y + '-' + mm + '-' + dd, label: mm + '-' + dd + ' ' + WA_WEEKDAYS[d.getDay()] })
      if (days.length > limit) return []
      t += 86400000
    }
    return days
  }

  function openDays() {
    var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
    var days = (comp.match_days || []).map(function (d0) {
      return {
        date: d0.date || '',
        start_time: d0.start_time || '19:00',
        slot_minutes: Number(d0.slot_minutes) || 50,
        slot_count: Number(d0.slot_count) || 3
      }
    })
    var tables = Number(comp.table_count) > 0 ? Number(comp.table_count) : 4
    var pickOptions = dateRangeDays(comp.start_date, comp.end_date)
    var card = openModal('编辑比赛日', function (body) {
      body.innerHTML =
        '<div class="wa-days-tip">对局时间按 比赛日 × 台数 × 场次 编排；保存后需在小程序端「重新排期」生效到未开打对阵。每场分钟 10-240，场次数 1-50。</div>' +
        (pickOptions.length ?
          '<div class="wa-day-pick"><div class="wa-day-pick-title">按比赛日期范围多选（' + U.escapeHtml(comp.start_date) + ' ~ ' + U.escapeHtml(comp.end_date) + '）</div>' +
          '<div class="wa-day-pick-list" id="wa-day-picks"></div></div>' : '') +
        '<div class="wa-day-heads"><span style="width:180px;">日期</span><span style="width:130px;">开始时间</span>' +
        '<span style="width:100px;">每场分钟</span><span style="width:100px;">场次数</span><span style="width:34px;"></span></div>' +
        '<div id="wa-days-list"></div>' +
        '<button class="btn btn-secondary wa-days-add" id="wa-days-add" type="button">+ 添加比赛日</button>' +
        '<label class="wa-field" style="margin-top:14px;"><span class="wa-label">同时开赛台数（1-16）</span>' +
        '<input class="wa-input" id="wa-days-tables" type="number" min="1" max="16" value="' + tables + '"></label>' +
        '<div class="wa-foot"><button class="btn btn-primary" id="wa-days-save" type="button">保存</button></div>'
      var listEl = body.querySelector('#wa-days-list')
      // 行列表与多选胶囊联动：行内增删/改日期后刷新胶囊选中态
      function renderPicks() {
        if (!pickOptions.length) return
        var picked = {}
        days.forEach(function (d0) { if (d0.date) picked[d0.date] = 1 })
        body.querySelector('#wa-day-picks').innerHTML = pickOptions.map(function (o) {
          return '<button class="wa-day-chip' + (picked[o.date] ? ' is-on' : '') + '" type="button" data-date="' + o.date + '">' + o.label + '</button>'
        }).join('')
      }
      function sortDays() {
        // 有日期的行按日期排序，手动新增的空日期行保持在尾部
        days.sort(function (a, b) {
          if (!a.date) return 1
          if (!b.date) return -1
          return a.date < b.date ? -1 : a.date > b.date ? 1 : 0
        })
      }
      function renderRows() {
        listEl.innerHTML = days.length ? days.map(function (d0, i) {
          return '<div class="wa-day-row">' +
            '<input class="wa-input wa-day-date" type="date" data-i="' + i + '" data-k="date" value="' + U.escapeHtml(d0.date) + '">' +
            '<input class="wa-input wa-day-time" type="time" data-i="' + i + '" data-k="start_time" value="' + U.escapeHtml(d0.start_time) + '">' +
            '<input class="wa-input wa-day-num" type="number" min="10" max="240" data-i="' + i + '" data-k="slot_minutes" value="' + d0.slot_minutes + '">' +
            '<input class="wa-input wa-day-num" type="number" min="1" max="50" data-i="' + i + '" data-k="slot_count" value="' + d0.slot_count + '">' +
            '<button class="wa-day-del" type="button" data-i="' + i + '" aria-label="删除"><i data-lucide="trash-2"></i></button>' +
            '</div>'
        }).join('') : '<div class="wa-days-empty">暂无比赛日，点击下方「添加比赛日」</div>'
        if (window.lucide) window.lucide.createIcons()
      }
      renderRows()
      renderPicks()
      // 多选切换：未选 → 按默认参数（19:00 · 50 分钟 · 3 场/台）加入并排序；已选 → 移除该日期全部行
      if (pickOptions.length) {
        body.querySelector('#wa-day-picks').addEventListener('click', function (ev) {
          var chip = ev.target.closest('.wa-day-chip')
          if (!chip) return
          var date = chip.getAttribute('data-date')
          if (days.some(function (d0) { return d0.date === date })) {
            days = days.filter(function (d0) { return d0.date !== date })
          } else {
            days.push({ date: date, start_time: '19:00', slot_minutes: 50, slot_count: 3 })
          }
          sortDays()
          renderRows()
          renderPicks()
        })
      }
      listEl.addEventListener('input', function (ev) {
        var i = Number(ev.target.getAttribute('data-i'))
        var k = ev.target.getAttribute('data-k')
        if (!days[i] || !k) return
        days[i][k] = (k === 'slot_minutes' || k === 'slot_count') ? Number(ev.target.value) || 0 : ev.target.value
        if (k === 'date') renderPicks()
      })
      listEl.addEventListener('click', function (ev) {
        var btn = ev.target.closest('.wa-day-del')
        if (!btn) return
        days.splice(Number(btn.getAttribute('data-i')), 1)
        renderRows()
        renderPicks()
      })
      body.querySelector('#wa-days-add').addEventListener('click', function () {
        days.push({ date: '', start_time: '19:00', slot_minutes: 50, slot_count: 3 })
        renderRows()
      })
      body.querySelector('#wa-days-save').addEventListener('click', function () { saveDays(card, days) })
    }, { wide: true })
  }

  async function saveDays(card, days) {
    var btn = card.querySelector('#wa-days-save')
    var tables = Number(card.querySelector('#wa-days-tables').value) || 0
    var valid = days.filter(function (d0) { return d0.date })
    for (var i = 0; i < valid.length; i++) {
      if (!valid[i].start_time || !valid[i].slot_minutes || !valid[i].slot_count) {
        U.toast('请补全比赛日设置', 'error')
        return
      }
    }
    if (!Number.isInteger(tables) || tables < 1 || tables > 16) {
      U.toast('台数需为 1-16', 'error')
      return
    }
    var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
    var auth = readAuth()
    if (!auth) { U.toast('授权已失效，请重新扫码', 'error'); startAuth('days'); return }
    btn.disabled = true
    btn.textContent = '保存中…'
    try {
      // updateCompetition 为全量字段写入，需带上现有字段避免被清空（与小程序端同口径）
      await window.AppCloud.call('updateCompetition', {
        competition_id: comp._id,
        web_token: auth.token,
        name: comp.name || '',
        description: comp.description || '',
        start_date: comp.start_date || '',
        end_date: comp.end_date || '',
        venue: comp.venue || '',
        signup_deadline: comp.signup_deadline || '',
        signup_url: comp.signup_url || '',
        rules_url: comp.rules_url || '',
        rules_text: comp.rules_text || '',
        contact: comp.contact || '',
        prize: comp.prize || '',
        match_days: valid,
        table_count: tables
      })
      closeModal()
      U.toast('已保存，可重新排期生效', 'success')
      if (typeof ctx.onChanged === 'function') ctx.onChanged()
    } catch (e) {
      btn.disabled = false
      btn.textContent = '保存'
      if (!handleAuthError(e)) U.toast('保存失败：' + (e.message || e), 'error')
    }
  }

  // ---------- 调整排序 ----------
  // 未开打对阵的排期顺序（与云端 updateFixture 同口径）：已排期按 时间→台号→场次，待定按场次编号排最后
  function cmpSched(a, b) {
    function key(f) {
      return [
        f.slot_at == null ? 9e15 : f.slot_at,
        f.table_no == null ? 99 : f.table_no,
        f.session_no == null ? 99 : f.session_no,
        f.match_no == null ? (f.seq || 0) : f.match_no
      ]
    }
    var x = key(a)
    var y = key(b)
    for (var i = 0; i < 4; i++) {
      if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1
    }
    return 0
  }

  function p2(n) { return String(n).padStart(2, '0') }
  function fmtSlot(ts) {
    var d = new Date(ts)
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes())
  }
  function namesOf(f) {
    if ((f.players || []).length) return f.players.map(function (p) { return p.name }).join(' vs ')
    return (f.placeholders || []).join(' vs ')
  }

  // ---------- 对局作废（保留记录、回滚积分，须填备注） ----------
  // 入口：fixtures 卡片「作废」按钮；未授权先走扫码。fixture 为 getFixtures 合并后的对阵对象
  function openVoid(fixture) {
    if (!fixture || !fixture.match_id) {
      U.toast('该对阵暂无对局，无需作废', 'error')
      return
    }
    if (fixture.match_status === 'void') {
      U.toast('该对局已作废', 'error')
      return
    }
    if (readAuth()) { openVoidModal(fixture); return }
    pendingFixture = fixture
    startAuth('void')
  }

  function openVoidModal(fixture) {
    var isDone = fixture.match_status === 'done'
    var card = openModal('作废对局', function (body) {
      body.innerHTML =
        '<div class="wa-days-tip">本场：<b>' + U.escapeHtml((fixture.match_no ? 'No.' + fixture.match_no + ' ' : '') + namesOf(fixture)) + '</b><br>' +
        (isDone
          ? '<span style="color:#e6432d;">该对局已结算，作废后将回滚已产生的积分与胜负场统计，并复位关联对阵。</span>'
          : '作废后该进行中对局将停止记分，关联对阵恢复可重新开局。') +
        '</div>' +
        '<div class="wa-field"><label>作废备注 <span style="color:#e6432d;">*</span></label>' +
        '<textarea class="wa-input" id="wa-void-remark" rows="3" maxlength="200" placeholder="请填写作废原因，如：选手弃权 / 记分错误 / 重赛…"></textarea></div>' +
        '<div class="wa-foot"><button class="btn btn-primary" id="wa-void-save" type="button" style="background:#e6432d;border-color:#e6432d;">确认作废</button></div>'
    })
    card.querySelector('#wa-void-save').addEventListener('click', function () { saveVoid(card, fixture) })
    setTimeout(function () { var ta = card.querySelector('#wa-void-remark'); if (ta) ta.focus() }, 50)
  }

  async function saveVoid(card, fixture) {
    var remark = (card.querySelector('#wa-void-remark').value || '').trim()
    if (!remark) { U.toast('请填写作废备注', 'error'); return }
    var auth = readAuth()
    if (!auth) {
      U.toast('授权已失效，请重新扫码', 'error')
      pendingFixture = fixture
      startAuth('void')
      return
    }
    var btn = card.querySelector('#wa-void-save')
    btn.disabled = true
    btn.textContent = '作废中…'
    try {
      await window.AppCloud.call('voidMatch', {
        match_id: fixture.match_id,
        void_remark: remark,
        web_token: auth.token
      })
      closeModal()
      U.toast('已作废', 'success')
      if (ctx.onChanged) ctx.onChanged()
    } catch (e) {
      btn.disabled = false
      btn.textContent = '确认作废'
      if (!handleAuthError(e)) U.toast('作废失败：' + (e.message || e), 'error')
    }
  }

  // 入口：fixtures 卡片「调整排序」按钮调用；未授权先走扫码
  function openReorder(fixture) {
    if (!fixture || !fixture._id) return
    if (readAuth()) { openReorderModal(fixture); return }
    pendingFixture = fixture
    startAuth('reorder')
  }

  function openReorderModal(fixture) {
    var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
    var card = openModal('调整对阵排序', function (body) {
      body.innerHTML =
        '<div class="wa-days-tip">本场：<b>' + U.escapeHtml((fixture.match_no ? 'No.' + fixture.match_no + ' ' : '') + namesOf(fixture)) + '</b><br>' +
        '选择目标位置，本场将插到所选场之前；日期按排期自动分配。</div>' +
        '<div class="wa-rs-loading" id="wa-rs-loading">正在加载对阵…</div>' +
        '<div class="wa-rs-list" id="wa-rs-list" style="display:none;"></div>' +
        '<div class="wa-foot" id="wa-rs-foot" style="display:none;"><button class="btn btn-primary" id="wa-rs-save" type="button">保存</button></div>'
    }, { wide: true })
    window.AppCloud.call('getFixtures', { competition_id: comp._id }).then(function (d) {
      var open = (d.fixtures || []).filter(function (x) {
        return x.status !== 'bye' && !x.match_id && x._id !== fixture._id
      }).sort(cmpSched)
      var body = card.querySelector('.wa-body')
      body.querySelector('#wa-rs-loading').style.display = 'none'
      var listEl = body.querySelector('#wa-rs-list')
      listEl.style.display = ''
      body.querySelector('#wa-rs-foot').style.display = ''
      var rows = open.map(function (x) {
        return {
          id: x._id,
          label: (x.match_no ? 'No.' + x.match_no + ' ' : '') + namesOf(x),
          sub: x.slot_at ? fmtSlot(x.slot_at) + (x.table_no ? ' · ' + x.table_no + '号台' : '') : '时间待定'
        }
      })
      rows.push({ id: '', label: '移到最后', sub: '排在全部未开打对阵之后' })
      listEl.innerHTML = rows.map(function (r) {
        return '<div class="wa-rs-opt' + (r.id === '' ? ' is-on' : '') + '" data-id="' + r.id + '">' +
          '<div class="wa-rs-label">' + U.escapeHtml(r.label) + '</div>' +
          '<div class="wa-rs-sub">' + U.escapeHtml(r.sub) + '</div></div>'
      }).join('')
      listEl.addEventListener('click', function (ev) {
        var opt = ev.target.closest('.wa-rs-opt')
        if (!opt) return
        var all = listEl.querySelectorAll('.wa-rs-opt')
        for (var i = 0; i < all.length; i++) all[i].classList.remove('is-on')
        opt.classList.add('is-on')
      })
      body.querySelector('#wa-rs-save').addEventListener('click', function () { saveReorder(card, fixture) })
    }).catch(function (e) {
      var loading = card.querySelector('#wa-rs-loading')
      if (loading) loading.textContent = e.message || '对阵加载失败'
    })
  }

  async function saveReorder(card, fixture) {
    var sel = card.querySelector('.wa-rs-opt.is-on')
    var targetId = sel ? sel.getAttribute('data-id') : ''
    var auth = readAuth()
    if (!auth) {
      U.toast('授权已失效，请重新扫码', 'error')
      pendingFixture = fixture
      startAuth('reorder')
      return
    }
    var btn = card.querySelector('#wa-rs-save')
    btn.disabled = true
    btn.textContent = '保存中…'
    try {
      var params = { fixture_id: fixture._id, web_token: auth.token }
      if (targetId) params.before_fixture_id = targetId
      else params.at_end = true
      await window.AppCloud.call('updateFixture', params)
      closeModal()
      U.toast('已调整排序', 'success')
      if (typeof ctx.onChanged === 'function') ctx.onChanged()
    } catch (e) {
      btn.disabled = false
      btn.textContent = '保存'
      if (!handleAuthError(e)) U.toast('保存失败：' + (e.message || e), 'error')
    }
  }

  // ---------- 调整晋级名单 ----------
  // 小组赛制：小组完赛后系统按积分自动推断前 N 名晋级（advanceFixtures 随赛况填充淘汰赛对阵），
  // 本动作允许管理员/裁判手动覆盖名次名单；保存走 advanceFixtures action='set_override'，
  // 云端校验小组已完赛 + 名单为本组选手 + 引用对阵未开打，并同步重写引用对阵的实名选手
  function openAdvance(groupNo) {
    if (!groupNo) return
    if (readAuth()) { openAdvanceModal(groupNo); return }
    pendingGroup = groupNo
    startAuth('advance')
  }

  function openAdvanceModal(groupNo) {
    var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
    var card = openModal('调整晋级名单（' + groupNo + '组）', function (body) {
      body.innerHTML = '<div class="wa-rs-loading" id="wa-adv-loading">正在加载小组积分…</div>' +
        '<div id="wa-adv-body" style="display:none;"></div>' +
        '<div class="wa-foot" id="wa-adv-foot" style="display:none;">' +
        '<button class="btn btn-secondary" id="wa-adv-clear" type="button" style="display:none;">恢复自动推断</button>' +
        '<button class="btn btn-primary" id="wa-adv-save" type="button">保存</button></div>'
    })
    window.AppCloud.call('getFixtures', { competition_id: comp._id }).then(function (d) {
      var g = (d.group_standings || []).find(function (x) { return x.group_no === groupNo })
      var body = card.querySelector('.wa-body')
      if (!g) {
        body.querySelector('#wa-adv-loading').textContent = '未找到该小组积分数据'
        return
      }
      body.querySelector('#wa-adv-loading').style.display = 'none'
      var bodyEl = body.querySelector('#wa-adv-body')
      bodyEl.style.display = ''
      body.querySelector('#wa-adv-foot').style.display = ''
      var statOf = {}
      g.rows.forEach(function (p) { statOf[p.id] = p.wins + ' 胜 · 净' + (p.net >= 0 ? '+' : '') + p.net })
      // 预选名单：手动覆盖 > 自动推断 > 当前暂列
      var preset = (g.advancing && g.advancing.length ? g.advancing : g.provisional).map(function (p) { return p.id })
      var optionsHtml = g.rows.map(function (p) {
        return '<option value="' + U.escapeHtml(p.id) + '">' + U.escapeHtml(p.name) + '（' + statOf[p.id] + '）</option>'
      }).join('')
      var selHtml = ''
      for (var r = 1; r <= g.advance; r++) {
        selHtml += '<label class="wa-field"><span class="wa-label">第 ' + r + ' 名（晋级）</span>' +
          '<select class="wa-input wa-adv-sel" data-rank="' + r + '">' + optionsHtml + '</select></label>'
      }
      bodyEl.innerHTML =
        '<div class="wa-days-tip">' + groupNo + ' 组共 ' + g.rows.length + ' 人，出线 <b>' + g.advance + '</b> 席；' +
        '按名次选择晋级选手，保存后引用该组名次的淘汰赛对阵同步更新实名。' +
        (g.overridden ? '<br>当前名单为<b>手动调整</b>结果，可点「恢复自动推断」回到积分榜名次。' : '') + '</div>' + selHtml
      // 预选值落到下拉框
      bodyEl.querySelectorAll('.wa-adv-sel').forEach(function (sel, i) {
        if (preset[i]) sel.value = preset[i]
      })
      if (g.overridden) body.querySelector('#wa-adv-clear').style.display = ''
      body.querySelector('#wa-adv-save').addEventListener('click', function () { saveAdvance(card, groupNo, false) })
      body.querySelector('#wa-adv-clear').addEventListener('click', function () { saveAdvance(card, groupNo, true) })
    }).catch(function (e) {
      var loading = card.querySelector('#wa-adv-loading')
      if (loading) loading.textContent = e.message || '小组积分加载失败'
    })
  }

  async function saveAdvance(card, groupNo, clear) {
    var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
    var auth = readAuth()
    if (!auth) {
      U.toast('授权已失效，请重新扫码', 'error')
      pendingGroup = groupNo
      startAuth('advance')
      return
    }
    var memberIds = []
    if (!clear) {
      card.querySelectorAll('.wa-adv-sel').forEach(function (sel) { memberIds.push(sel.value) })
      if (new Set(memberIds).size !== memberIds.length) {
        U.toast('各名次须选择不同选手', 'error')
        return
      }
    }
    var btn = clear ? card.querySelector('#wa-adv-clear') : card.querySelector('#wa-adv-save')
    btn.disabled = true
    btn.textContent = '保存中…'
    try {
      var res = await window.AppCloud.call('advanceFixtures', {
        action: 'set_override',
        competition_id: comp._id,
        group_no: groupNo,
        member_ids: memberIds,
        web_token: auth.token
      })
      closeModal()
      var names = (res && res.advancing || []).map(function (p) { return p.name }).join('、')
      U.toast(clear ? '已恢复自动推断' : ('晋级名单已保存：' + names), 'success')
      if (typeof ctx.onChanged === 'function') ctx.onChanged()
    } catch (e) {
      btn.disabled = false
      btn.textContent = clear ? '恢复自动推断' : '保存'
      if (!handleAuthError(e)) U.toast('保存失败：' + (e.message || e), 'error')
    }
  }

  // ---------- 抽签条件 ----------
  // 小组赛制抽签自定义条件（随下次抽签/重抽生效）：
  // ① 选手不可参赛日期——避免分入对应日期有赛程的组别；② 队友分区——两人分入上下半区，小组赛不相遇
  // 保存走 updateCompetition（全量字段写入，需带上现有文本字段避免被清空，与编辑比赛日同口径）
  function openDrawCfg() {
    var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
    var participants = Array.isArray(comp.participants) ? comp.participants : []
    var days = (comp.match_days || []).map(function (d0) { return d0.date }).filter(Boolean)
    var dc = (comp.draw_config && typeof comp.draw_config === 'object' && !Array.isArray(comp.draw_config)) ? comp.draw_config : {}
    var unState = {} // member_id -> [date]
    ;(Array.isArray(dc.unavailable) ? dc.unavailable : []).forEach(function (u) {
      if (u && u.member_id && Array.isArray(u.dates) && u.dates.length) unState[u.member_id] = u.dates.slice()
    })
    var pairState = (Array.isArray(dc.teammate_pairs) ? dc.teammate_pairs : [])
      .filter(function (pr) { return Array.isArray(pr) && pr.length === 2 })
      .map(function (pr) { return pr.slice() })
    var nameOf = {}
    participants.forEach(function (p) { nameOf[p.member_id] = p.name })
    var dayLabel = function (date) {
      var d = new Date(date + 'T00:00:00')
      return isNaN(d.getTime()) ? date : date.slice(5) + ' ' + WA_WEEKDAYS[d.getDay()]
    }
    var optionsHtml = function (ph) {
      return '<option value="">' + ph + '</option>' + participants.map(function (p) {
        return '<option value="' + U.escapeHtml(p.member_id) + '">' + U.escapeHtml(p.name) + '</option>'
      }).join('')
    }

    var card = openModal('抽签条件', function (body) {
      body.innerHTML =
        '<div class="wa-days-tip">仅小组赛制抽签生效，随下次抽签（或重抽）应用；条件无法全部满足时按违规最少方案生成并提示。</div>' +
        '<div class="wa-dc-sec">' +
        '<div class="wa-dc-sec-title">不可参赛日期</div>' +
        '<div class="wa-dc-sec-tip">选手指定日期无法参赛，抽签时避免分入对应日期有赛程的组别</div>' +
        (days.length
          ? '<div class="wa-dc-row"><select class="wa-input wa-dc-sel" id="wa-dc-player">' + optionsHtml('选择选手') + '</select></div>' +
            '<div class="wa-dc-chips" id="wa-dc-datechips"></div>'
          : '<div class="wa-dc-empty">需先在「比赛日设定」添加比赛日后才能配置不可参赛日期</div>') +
        '<div class="wa-dc-list" id="wa-dc-unlist"></div>' +
        '</div>' +
        '<div class="wa-dc-sec">' +
        '<div class="wa-dc-sec-title">队友分区</div>' +
        '<div class="wa-dc-sec-tip">成对选手分入上下半区（不同小组），小组赛不相遇；同一选手只能有一对</div>' +
        (participants.length >= 2
          ? '<div class="wa-dc-row">' +
            '<select class="wa-input wa-dc-sel" id="wa-dc-pa">' + optionsHtml('选手 A') + '</select>' +
            '<select class="wa-input wa-dc-sel" id="wa-dc-pb">' + optionsHtml('选手 B') + '</select>' +
            '<button class="btn btn-secondary wa-dc-add" id="wa-dc-pair-add" type="button">+ 添加</button></div>'
          : '<div class="wa-dc-empty">报名不足 2 人，无法配置队友分区</div>') +
        '<div class="wa-dc-list" id="wa-dc-pairlist"></div>' +
        '</div>' +
        '<div class="wa-foot"><button class="btn btn-primary" id="wa-dc-save" type="button">保存</button></div>'

      var playerSel = body.querySelector('#wa-dc-player')
      var chipsEl = body.querySelector('#wa-dc-datechips')
      var unListEl = body.querySelector('#wa-dc-unlist')
      var pairListEl = body.querySelector('#wa-dc-pairlist')

      function renderDateChips() {
        if (!chipsEl) return
        var mid = playerSel.value
        if (!mid) { chipsEl.innerHTML = '<div class="wa-dc-empty">选择选手后勾选其无法参赛的比赛日</div>'; return }
        var picked = {}
        ;(unState[mid] || []).forEach(function (d) { picked[d] = 1 })
        chipsEl.innerHTML = days.map(function (d) {
          return '<button class="wa-day-chip' + (picked[d] ? ' is-on' : '') + '" type="button" data-date="' + d + '">' + dayLabel(d) + '</button>'
        }).join('')
      }
      function renderUnList() {
        var ids = Object.keys(unState).filter(function (mid) { return (unState[mid] || []).length })
        unListEl.innerHTML = ids.length ? ids.map(function (mid) {
          var dates = unState[mid].slice().sort().map(dayLabel).join('、')
          return '<div class="wa-dc-item"><span class="wa-dc-item-name">' + U.escapeHtml(nameOf[mid] || mid) + '</span>' +
            '<span class="wa-dc-item-dates">' + U.escapeHtml(dates) + '</span>' +
            '<button class="wa-dc-del" type="button" data-mid="' + U.escapeHtml(mid) + '" aria-label="删除"><i data-lucide="x"></i></button></div>'
        }).join('') : '<div class="wa-dc-empty">暂未配置</div>'
        if (window.lucide) window.lucide.createIcons()
      }
      function renderPairList() {
        pairListEl.innerHTML = pairState.length ? pairState.map(function (pr, i) {
          return '<div class="wa-dc-item"><span class="wa-dc-item-name">' + U.escapeHtml(nameOf[pr[0]] || pr[0]) +
            ' ⇄ ' + U.escapeHtml(nameOf[pr[1]] || pr[1]) + '</span><span class="wa-dc-item-dates">上下半区</span>' +
            '<button class="wa-dc-del" type="button" data-i="' + i + '" aria-label="删除"><i data-lucide="x"></i></button></div>'
        }).join('') : '<div class="wa-dc-empty">暂未配置</div>'
        if (window.lucide) window.lucide.createIcons()
      }
      renderDateChips()
      renderUnList()
      renderPairList()

      if (playerSel) playerSel.addEventListener('change', renderDateChips)
      if (chipsEl) chipsEl.addEventListener('click', function (ev) {
        var chip = ev.target.closest('.wa-day-chip')
        if (!chip) return
        var mid = playerSel.value
        if (!mid) return
        var date = chip.getAttribute('data-date')
        var list = (unState[mid] || []).slice()
        var idx = list.indexOf(date)
        if (idx >= 0) list.splice(idx, 1)
        else list.push(date)
        if (list.length) unState[mid] = list
        else delete unState[mid]
        renderDateChips()
        renderUnList()
      })
      unListEl.addEventListener('click', function (ev) {
        var btn = ev.target.closest('.wa-dc-del')
        if (!btn) return
        delete unState[btn.getAttribute('data-mid')]
        renderDateChips()
        renderUnList()
      })
      var pairAddBtn = body.querySelector('#wa-dc-pair-add')
      if (pairAddBtn) pairAddBtn.addEventListener('click', function () {
        var a = body.querySelector('#wa-dc-pa').value
        var b = body.querySelector('#wa-dc-pb').value
        if (!a || !b) { U.toast('请选择两名选手', 'error'); return }
        if (a === b) { U.toast('队友不能是同一名选手', 'error'); return }
        for (var i = 0; i < pairState.length; i++) {
          if (pairState[i].indexOf(a) >= 0 || pairState[i].indexOf(b) >= 0) {
            U.toast('同一选手只能配置一对队友分区', 'error')
            return
          }
        }
        pairState.push([a, b])
        body.querySelector('#wa-dc-pa').value = ''
        body.querySelector('#wa-dc-pb').value = ''
        renderPairList()
      })
      pairListEl.addEventListener('click', function (ev) {
        var btn = ev.target.closest('.wa-dc-del')
        if (!btn) return
        pairState.splice(Number(btn.getAttribute('data-i')), 1)
        renderPairList()
      })
      body.querySelector('#wa-dc-save').addEventListener('click', function () {
        saveDrawCfg(card, unState, pairState)
      })
    }, { wide: true })
  }

  async function saveDrawCfg(card, unState, pairState) {
    var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
    var auth = readAuth()
    if (!auth) { U.toast('授权已失效，请重新扫码', 'error'); startAuth('drawcfg'); return }
    var unavailable = Object.keys(unState)
      .filter(function (mid) { return (unState[mid] || []).length })
      .map(function (mid) { return { member_id: mid, dates: unState[mid].slice().sort() } })
    var drawConfig = (unavailable.length || pairState.length)
      ? { unavailable: unavailable, teammate_pairs: pairState }
      : ''
    var btn = card.querySelector('#wa-dc-save')
    btn.disabled = true
    btn.textContent = '保存中…'
    try {
      await window.AppCloud.call('updateCompetition', {
        competition_id: comp._id,
        web_token: auth.token,
        name: comp.name || '',
        description: comp.description || '',
        start_date: comp.start_date || '',
        end_date: comp.end_date || '',
        venue: comp.venue || '',
        signup_deadline: comp.signup_deadline || '',
        signup_url: comp.signup_url || '',
        rules_url: comp.rules_url || '',
        rules_text: comp.rules_text || '',
        contact: comp.contact || '',
        prize: comp.prize || '',
        draw_config: drawConfig
      })
      closeModal()
      U.toast('抽签条件已保存，随下次抽签生效', 'success')
      if (typeof ctx.onChanged === 'function') ctx.onChanged()
    } catch (e) {
      btn.disabled = false
      btn.textContent = '保存'
      if (!handleAuthError(e)) U.toast('保存失败：' + (e.message || e), 'error')
    }
  }

  // ---------- 抽签 ----------
  // 与小程序端同一云函数 drawCompetition：小组赛制一次生成完整签表（>32 人先附加赛争席位），逐轮制随机配对新一轮
  function openDraw() {
    var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
    var participants = Array.isArray(comp.participants) ? comp.participants : []
    var n = participants.length
    var gk = comp.format === 'groups_knockout' && comp.game_type !== 'nine_ball'
    var excess = n - 32
    var tip
    if (gk && excess > 0) {
      tip = '报名 ' + n + ' 人超出正赛 32 席：报名顺序后 ' + (2 * excess) + ' 名两两配对先打附加赛争席位' +
        '（第 33 名 vs 第 32 名争 32 席、第 34 名 vs 第 31 名争 31 席，如此类推），前 ' + (32 - excess) + ' 名直进正赛。'
    } else if (gk) {
      tip = '按报名 ' + n + ' 人一次生成完整签表：小组赛实名对阵 + 淘汰赛占位对阵，晋级随赛况自动填充。'
    } else {
      tip = '按报名名单随机配对生成新一轮对阵（中八每场 2 人、九球每场 3 人，剩余轮空）。'
    }
    // 已配置抽签条件（小组赛制）：抽签自动遵循，随结果提示未满足项
    var dc = (comp.draw_config && typeof comp.draw_config === 'object' && !Array.isArray(comp.draw_config)) ? comp.draw_config : null
    if (gk && dc) {
      var unN = (Array.isArray(dc.unavailable) ? dc.unavailable : []).length
      var prN = (Array.isArray(dc.teammate_pairs) ? dc.teammate_pairs : []).length
      if (unN || prN) {
        var cfgParts = []
        if (unN) cfgParts.push(unN + ' 人不可参赛日期')
        if (prN) cfgParts.push(prN + ' 对队友分区')
        tip += ' 已配置抽签条件（' + cfgParts.join('、') + '），抽签将自动遵循。'
      }
    }
    var card = openModal('确认抽签', function (body) {
      body.innerHTML =
        '<div class="wa-days-tip">比赛：<b>' + U.escapeHtml(comp.name || '') + '</b> · 报名 <b>' + n + '</b> 人</div>' +
        '<div class="wa-days-tip">' + U.escapeHtml(tip) + '</div>' +
        '<div class="wa-foot"><button class="btn btn-primary" id="wa-draw-go" type="button">确认抽签</button></div>'
      body.querySelector('#wa-draw-go').addEventListener('click', function () { doDraw(card) })
    })
  }

  async function doDraw(card, action) {
    var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
    var auth = readAuth()
    if (!auth) { U.toast('授权已失效，请重新扫码', 'error'); startAuth(action === 'redraw' ? 'redraw' : 'draw'); return }
    var btn = card.querySelector('#wa-draw-go')
    btn.disabled = true
    btn.textContent = '抽签中…'
    try {
      var d = await window.AppCloud.call('drawCompetition', {
        competition_id: comp._id,
        action: action || 'draw',
        web_token: auth.token
      })
      closeModal()
      var parts = []
      if (d && d.qualifiers) parts.push('附加赛 ' + d.qualifiers + ' 场')
      if (d && d.fixtures) parts.push((d.stage === 'group' ? '小组赛 ' : '对阵 ') + d.fixtures + ' 场')
      if (d && d.ko_fixtures) parts.push('淘汰赛 ' + d.ko_fixtures + ' 场')
      if (d && d.byes && d.byes.length) parts.push('轮空 ' + d.byes.length + ' 人')
      U.toast('抽签完成' + (parts.length ? '：' + parts.join('，') : ''), 'success')
      // 抽签条件未全部满足 / 附加赛日期冲突等告警，弹窗逐条提示
      if (d && d.warnings && d.warnings.length) {
        openModal('抽签结果提示', function (body) {
          body.innerHTML = '<div class="wa-days-tip" style="margin-bottom:0;">' +
            d.warnings.map(function (w) { return U.escapeHtml(w) }).join('<br>') + '</div>'
        })
      }
      if (typeof ctx.onChanged === 'function') ctx.onChanged()
    } catch (e) {
      btn.disabled = false
      btn.textContent = '确认抽签'
      if (!handleAuthError(e)) U.toast('抽签失败：' + (e.message || e), 'error')
    }
  }

  // ---------- 重抽 ----------
  // 与小程序端同口径：小组赛制清空整份签表重建（须全部对阵未开打）；逐轮制重抽最新一轮（须该轮未开打）
  // 前端按钮在已有对阵开打时禁用，云端 drawCompetition action='redraw' 二次校验
  function openRedraw() {
    var comp = ctx.getComp ? (ctx.getComp() || {}) : {}
    var gk = comp.format === 'groups_knockout' && comp.game_type !== 'nine_ball'
    var tip = gk
      ? '将清空整份签表（小组赛+淘汰赛占位）并重新随机分组配对，确定？'
      : '将清除本轮尚未开打的对阵并重新随机配对，确定？'
    var card = openModal('重新抽签', function (body) {
      body.innerHTML =
        '<div class="wa-days-tip">比赛：<b>' + U.escapeHtml(comp.name || '') + '</b></div>' +
        '<div class="wa-days-tip">' + U.escapeHtml(tip) + '</div>' +
        '<div class="wa-foot"><button class="btn btn-primary" id="wa-draw-go" type="button">确认重抽</button></div>'
      body.querySelector('#wa-draw-go').addEventListener('click', function () { doDraw(card, 'redraw') })
    })
  }

  // ---------- 入口 ----------
  function init(opts) {
    ctx.getComp = opts && opts.getComp
    ctx.onChanged = opts && opts.onChanged
    var createBtn = document.getElementById('cl-create-btn')
    if (createBtn) createBtn.addEventListener('click', function () { startAuth('create') })
    var editBtn = document.getElementById('cd-edit-btn')
    var importBtn = document.getElementById('cd-import-btn')
    var pickBtn = document.getElementById('cd-pick-btn')
    var daysBtn = document.getElementById('fx-days-edit-btn')
    var drawBtn = document.getElementById('fx-draw-btn')
    var drawcfgBtn = document.getElementById('fx-drawcfg-btn')
    if (editBtn) editBtn.addEventListener('click', function () { startAuth('edit') })
    if (importBtn) importBtn.addEventListener('click', function () { startAuth('import') })
    if (pickBtn) pickBtn.addEventListener('click', function () { startAuth('pick') })
    if (daysBtn) daysBtn.addEventListener('click', function () { startAuth('days') })
    if (drawBtn) drawBtn.addEventListener('click', function () { startAuth('draw') })
    var redrawBtn = document.getElementById('fx-redraw-btn')
    if (redrawBtn) redrawBtn.addEventListener('click', function () { startAuth('redraw') })
    if (drawcfgBtn) drawcfgBtn.addEventListener('click', function () { startAuth('drawcfg') })
  }

  return { init: init, openReorder: openReorder, openAdvance: openAdvance, openVoid: openVoid }
})()
