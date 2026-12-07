(function () {
  var C = window.ChallengeCards, tasks = [], index = 0, offset = 0, editing = null, rosterTask = null
  var roster = [], saving = false, loading = false, confirming = false, selectedShot = null
  var skillRewardsSupported = false, skillsReady = false, skillsLoading = false, editorVersion = 0
  var qrTask = null, qrVersion = 0, qrCache = Object.create(null), refreshing = false, manualRefreshing = false
  var scanRefreshSupported = false, scanTimer = null, scanChecking = false, scanVersions = Object.create(null), scanBursts = Object.create(null)
  var track = document.getElementById('bc-track'), thumbs = document.getElementById('bc-thumbs')
  var form = document.getElementById('bc-form'), editor = document.getElementById('bc-editor')
  // 弹窗随脚本创建，缓存的旧 HTML 也能使用新版扫码入口。
  var joinDialog = document.createElement('dialog')
  joinDialog.id = 'bc-join-dialog'
  joinDialog.className = 'bc-dialog bc-join-dialog'
  joinDialog.setAttribute('aria-labelledby', 'bc-join-heading')
  joinDialog.innerHTML = '<h2 id="bc-join-heading">微信扫码参与挑战</h2><p id="bc-join-title"></p>' +
    '<div class="bc-join-code"><p id="bc-join-loading" role="status">正在加载挑战小程序码…</p><img id="bc-join-image" width="260" style="max-width:100%;height:auto" alt="扫码进入小程序查看本项挑战并报名" hidden></div>' +
    '<p class="bc-note">每位用户使用自己的微信扫码，在小程序内查看任务并确认报名。未注册会员可先创建账号，再返回挑战参与。</p>' +
    '<p class="bc-note">同一码可供多人扫描，网页持续展示公共信息。有人扫码打开详情后，网页自动刷新 3 次；也可手动刷新。</p>' +
    '<p id="bc-join-counts" role="status"></p><div class="bc-error" id="bc-join-error" role="alert"></div>' +
    '<div class="bc-form-actions"><button class="bc-btn" id="bc-join-refresh" type="button">刷新人数</button><button class="bc-btn" id="bc-join-retry" type="button">重新加载二维码</button><button class="bc-btn primary" id="bc-join-close" type="button">关闭</button></div>'
  document.body.appendChild(joinDialog)
  // 部分电子屏内核没有原生 dialog；默认隐藏，打开时使用居中模态层。
  ;[editor, el('bc-participants'), joinDialog].forEach(function (dialog) {
    if (typeof dialog.showModal === 'function') return
    dialog.className += ' bc-dialog-fallback'
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('aria-modal', 'true')
    var previousFocus
    dialog.showModal = function () {
      previousFocus = document.activeElement
      this.setAttribute('open', ''); this.open = true
      var target = this.querySelector('input,button,select,textarea,a[href]')
      if (target) target.focus()
    }
    dialog.close = function () {
      this.removeAttribute('open'); this.open = false
      var event = document.createEvent('Event'); event.initEvent('close', false, false); this.dispatchEvent(event)
      if (previousFocus) previousFocus.focus()
    }
    dialog.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        var cancel = document.createEvent('Event'); cancel.initEvent('cancel', false, true)
        if (dialog.dispatchEvent(cancel)) dialog.close()
        e.preventDefault()
      }
      if (e.key === 'Tab') {
        var controls = Array.prototype.filter.call(dialog.querySelectorAll('input,button,select,textarea,a[href],[tabindex]'), function (node) { return !node.disabled && node.tabIndex >= 0 && node.getClientRects().length })
        var next = controls.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1)
        if (controls.length && (next < 0 || next >= controls.length)) { e.preventDefault(); controls[(next + controls.length) % controls.length].focus() }
      }
    })
  })
  var refreshButton = document.createElement('button'), refreshStatus = document.createElement('span')
  refreshButton.id = 'bc-refresh'; refreshButton.className = 'bc-btn'; refreshButton.type = 'button'; refreshButton.textContent = '刷新'
  refreshStatus.id = 'bc-refresh-status'; refreshStatus.className = 'bc-note'; refreshStatus.setAttribute('role', 'status')
  document.querySelector('.bc-controls').appendChild(refreshButton)
  document.querySelector('.bc-controls').appendChild(refreshStatus)
  // 清理旧版公共网页中的参与者授权；管理员授权独立保留。
  window.AppAuth.clear('challenge_join')
  function el(id) { return document.getElementById(id) }
  function error(id, e) { el(id).textContent = e ? (e.message || String(e)) : '' }
  function call(action, data, purpose) {
    var args = Object.assign({ action: action }, data || {})
    return purpose ? window.AppAuth.callAuthed(purpose, 'bountyChallenges', args) : window.AppCloud.call('bountyChallenges', args)
  }
  async function authorize(purpose, dialog) {
    var reopen = dialog && dialog.open && !window.AppAuth.read(purpose)
    if (reopen) dialog.close()
    try { return await window.AppAuth.ensure(purpose) }
    finally { if (reopen) dialog.showModal() }
  }
  function updatePosition() {
    track.querySelectorAll('.bc-card').forEach(function (card, i) { card.classList.toggle('is-current', i === index) })
    thumbs.querySelectorAll('button').forEach(function (b, i) { b.setAttribute('aria-current', String(i === index)) })
    el('bc-position').textContent = tasks.length ? (index + 1) + ' / ' + tasks.length : '暂无任务'
    el('bc-prev').disabled = index <= 0
    el('bc-next').disabled = index >= tasks.length - 1
  }
  function go(n, smooth) {
    index = Math.max(0, Math.min(tasks.length - 1, n))
    var card = track.children[index]
    if (card) {
      var left = card.offsetLeft - (track.clientWidth - card.offsetWidth) / 2
      if (smooth && typeof track.scrollTo === 'function') {
        try { track.scrollTo({ left: left, behavior: 'smooth' }) }
        catch (e) { track.scrollLeft = left }
      } else track.scrollLeft = left
    }
    updatePosition()
  }
  function render() {
    track.innerHTML = tasks.map(function (t) { return '<article class="bc-card" data-id="' + C.esc(t.id) + '">' + C.card(t) + '</article>' }).join('')
    track.querySelectorAll('.bc-details').forEach(function (box, i) {
      var actions = document.createElement('div')
      actions.className = 'bc-card-actions'
      actions.innerHTML = '<button class="bc-btn primary" data-act="join" type="button">扫码参与挑战</button><button class="bc-btn" data-act="edit" type="button">编辑任务</button><button class="bc-btn" data-act="roster" type="button">参与者 / 确认通关</button>'
      box.appendChild(actions)
      var t = tasks[i], closed = Date.now() < t.starts_at || Date.now() >= t.ends_at
      if (closed) actions.querySelector('[data-act=join]').textContent = '扫码查看挑战'
    })
    thumbs.innerHTML = tasks.map(function (t, i) { return '<button class="bc-thumb" type="button" data-index="' + i + '" aria-label="查看 ' + C.esc(t.title) + '">' + (t.url ? '<img src="' + C.esc(t.url) + '" alt="" draggable="false">' : '') + '<span>' + C.esc(t.title) + '</span></button>' }).join('')
    go(index, false)
  }
  function counts(t) { return (t.participant_count || 0) + ' 人参与 · 已通关 ' + (t.completed_count || 0) + ' 人' }
  async function showJoinCode(t, retry) {
    qrTask = t
    var version = ++qrVersion
    el('bc-join-title').textContent = t.title
    el('bc-join-counts').textContent = counts(t)
    el('bc-join-image').hidden = true
    el('bc-join-loading').hidden = false
    error('bc-join-error', null)
    if (!joinDialog.open) joinDialog.showModal()
    if (retry) delete qrCache[t.id]
    try {
      if (!qrCache[t.id]) qrCache[t.id] = window.AppCloud.call('getChallengeQrcode', { id: t.id, env_version: 'release' }).catch(function (e) { delete qrCache[t.id]; throw e })
      var result = await qrCache[t.id]
      if (version !== qrVersion || !joinDialog.open) return
      if (result.id !== t.id || !result.image_base64) throw new Error('挑战码暂不可用，请重新加载')
      el('bc-join-image').src = 'data:image/png;base64,' + result.image_base64
      el('bc-join-image').hidden = false
    } catch (e) {
      if (version === qrVersion && joinDialog.open) error('bc-join-error', '扫码入口暂不可用：' + (e.message || '请稍后重试'))
    } finally { if (version === qrVersion) el('bc-join-loading').hidden = true }
  }
  // 只刷新公开汇总；二维码不因任何用户报名而关闭或绑定账号。
  async function refreshPublic(targetIds) {
    if (document.hidden || refreshing || loading || editor.open || el('bc-participants').open) return false
    var ids = targetIds || [tasks[index] && tasks[index].id, qrTask && qrTask.id].filter(function (id, i, all) { return id && all.indexOf(id) === i })
    refreshing = true
    try {
      var results = await Promise.all(ids.map(async function (id) {
        try {
          var d = await call('detail', { id: id }), fresh = d.task
          if (!fresh || fresh.id !== id) return false
          var t = tasks.find(function (item) { return item.id === id })
          if (t) { t.participant_count = fresh.participant_count; t.completed_count = fresh.completed_count; t.first_passed = fresh.first_passed }
          var card = Array.prototype.find.call(track.children, function (item) { return item.dataset.id === id })
          if (card) {
            var countBox = card.querySelector('.bc-participant-count'), firstBox = card.querySelector('.bc-first-passed')
            if (countBox) countBox.textContent = (fresh.participant_count || 0) + ' 人 · 已通关 ' + (fresh.completed_count || 0) + ' 人'
            if (firstBox && C.firstPassed) firstBox.innerHTML = C.firstPassed(fresh.first_passed)
          }
          if (qrTask && qrTask.id === id) el('bc-join-counts').textContent = counts(fresh)
          return true
        } catch (e) { return false }
      }))
      return results.length > 0 && results.every(function (ok) { return ok })
    } finally { refreshing = false }
  }
  function scheduleBurst(id, burst, delay) {
    if (!document.hidden) burst.timer = setTimeout(function () { runBurst(id, burst) }, delay)
  }
  async function runBurst(id, burst) {
    burst.timer = null
    if (scanBursts[id] !== burst || document.hidden) return
    if (refreshing || loading || editor.open || el('bc-participants').open) { scheduleBurst(id, burst, 500); return }
    burst.running = true
    var ok
    try { ok = await refreshPublic([id]) } finally { burst.running = false }
    if (scanBursts[id] !== burst) return
    burst.attempts++
    refreshStatus.textContent = ok ? '扫码后已刷新 ' + burst.attempts + '/3 次' : '自动刷新暂未成功，可手动刷新'
    if (burst.attempts === 3) delete scanBursts[id]
    else scheduleBurst(id, burst, burst.attempts === 1 ? 5000 : 10000)
  }
  function onNewScan(id) {
    if (scanBursts[id]) clearTimeout(scanBursts[id].timer)
    var burst = { attempts: 0, timer: null, running: false }
    scanBursts[id] = burst
    scheduleBurst(id, burst, 0)
  }
  async function checkScans() {
    if (!scanRefreshSupported || scanChecking || document.hidden || loading) return
    var ids = [tasks[index] && tasks[index].id, qrTask && qrTask.id].filter(function (id, i, all) { return id && all.indexOf(id) === i })
    if (!ids.length) return
    scanChecking = true
    try {
      var d = await call('scan_activity', { ids: ids })
      ;(d.activity || []).forEach(function (item) {
        if (item.unavailable || ids.indexOf(item.id) < 0 || !Number.isFinite(item.sequence)) return
        if (scanVersions[item.id] !== undefined && item.sequence > scanVersions[item.id]) onNewScan(item.id)
        scanVersions[item.id] = item.sequence
      })
    } catch (e) { /* 事件检测不刷新任务、不关闭二维码；手动刷新仍可用。 */ }
    finally { scanChecking = false }
  }
  function startScanWatch() {
    if (!scanRefreshSupported || document.hidden) return
    if (!scanTimer) scanTimer = setInterval(checkScans, 5000)
    Object.keys(scanBursts).forEach(function (id) { if (!scanBursts[id].timer && !scanBursts[id].running) scheduleBurst(id, scanBursts[id], 0) })
    checkScans()
  }
  function pauseScanWatch() {
    clearInterval(scanTimer); scanTimer = null
    Object.keys(scanBursts).forEach(function (id) { clearTimeout(scanBursts[id].timer); scanBursts[id].timer = null })
  }
  async function manualRefresh() {
    if (manualRefreshing || loading || refreshing) return
    manualRefreshing = true; refreshButton.disabled = true; el('bc-join-refresh').disabled = true
    refreshStatus.textContent = '正在刷新…'
    try {
      var ok
      if (joinDialog.open && qrTask) ok = await refreshPublic([qrTask.id])
      else { await load(false, true); ok = !el('bc-error').textContent }
      refreshStatus.textContent = ok ? '已刷新' : '刷新失败，请重试'
    } finally { manualRefreshing = false; refreshButton.disabled = false; el('bc-join-refresh').disabled = false }
  }
  async function load(more, keepSelection) {
    if (loading) return
    loading = true
    error('bc-error', null)
    try {
      var keep = tasks[index] && tasks[index].id
      var d = await call('list', { offset: more ? offset : 0, limit: 20 })
      skillRewardsSupported = d.skill_rewards_supported === true
      scanRefreshSupported = d.scan_refresh_supported === true
      offset = (more ? offset : 0) + d.tasks.length
      tasks = more ? tasks.concat(d.tasks.filter(function (t) { return !tasks.some(function (old) { return old.id === t.id }) })) : d.tasks
      var requested = keepSelection ? null : new URLSearchParams(location.search).get('id')
      var requestedOrKept = requested || keep
      if (!more && requestedOrKept && !tasks.some(function (t) { return t.id === requestedOrKept })) {
        try { var detail = await call('detail', { id: requestedOrKept }); tasks.unshift(detail.task) }
        catch (e) { error('bc-error', e); requested = null; history.replaceState(null, '', location.pathname) }
      }
      tasks.forEach(function (t) { if (scanVersions[t.id] === undefined) scanVersions[t.id] = t.scan_sequence || 0 })
      var target = (!more && requested) || keep
      index = Math.max(0, tasks.findIndex(function (t) { return t.id === target }))
      el('bc-more').hidden = !d.has_more
      el('bc-loading').hidden = tasks.length > 0
      el('bc-loading').textContent = '暂无悬赏挑战，敬请期待'
      render()
    } catch (e) { error('bc-error', e); el('bc-loading').hidden = true }
    finally { loading = false; startScanWatch() }
  }
  function localTime(ms) { return new Date(ms + 8 * 3600000).toISOString().slice(0, 16) }
  function fromLocal(s) { return new Date(s + ':00+08:00').getTime() }
  function selectedSkillIds() {
    return Array.prototype.map.call(form.querySelectorAll('[name="skill_ids"]:checked'), function (input) { return input.value })
  }
  async function loadSkills(ids) {
    var version = ++editorVersion
    skillsReady = false
    skillsLoading = true
    el('bc-skills').innerHTML = ''
    el('bc-skills-retry').hidden = true
    el('bc-skill-note').textContent = '正在加载杆法目录…'
    try {
      var d = await window.AppCloud.call('skillPractice', { action: 'getCatalog' })
      if (version !== editorVersion) return
      var catalog = (d.skills || []).slice()
      ;((editing && editing.skills) || []).forEach(function (s) {
        if (ids.indexOf(s.skill_id) >= 0 && !catalog.some(function (item) { return item.skill_id === s.skill_id })) catalog.push({ skill_id: s.skill_id, name: s.name + '（已下架，可保留或取消）' })
      })
      el('bc-skills').innerHTML = catalog.map(function (s) {
        return '<label class="bc-skill-choice"><input type="checkbox" name="skill_ids" value="' + C.esc(s.skill_id) + '"' + (ids.indexOf(s.skill_id) >= 0 ? ' checked' : '') + '><span>' + C.esc(s.name) + '</span></label>'
      }).join('')
      skillsReady = true
      el('bc-skills').querySelectorAll('input').forEach(function (input) { input.disabled = !skillRewardsSupported })
      el('bc-skill-note').textContent = !skillRewardsSupported ? '杆法关联尚未启用：需先上传新版 bountyChallenges 云函数。当前仍可保存其他任务信息。'
        : (catalog.length ? '首次通关时，所选杆法熟练度各 +1，上限 10；同一会员同一挑战只奖励一次。' : '暂无启用的杆法，请先在杆法管理中添加。')
    } catch (e) {
      if (version !== editorVersion) return
      el('bc-skill-note').textContent = '杆法目录暂不可用，本次保存保留原关联。可重新加载后选择。'
      el('bc-skills-retry').hidden = false
    } finally { if (version === editorVersion) skillsLoading = false }
  }
  async function openEditor(t, shot) {
    try {
      await window.AppAuth.ensure('challenge_admin')
      editing = t || null
      selectedShot = shot || null
      form.reset()
      el('bc-selected-shot').hidden = !selectedShot
      el('bc-selected-image').src = selectedShot ? selectedShot.dataUrl : ''
      error('bc-form-error', null)
      el('bc-editor-title').textContent = t ? '编辑挑战' : '发布挑战'
      ;['title', 'objective', 'prize', 'status'].forEach(function (k) { form.elements[k].value = t ? t[k] : (k === 'status' ? 'published' : '') })
      form.elements.grade.value = (t && t.grade) || ''
      form.elements.starts_at.value = localTime(t ? t.starts_at : Date.now())
      form.elements.ends_at.value = localTime(t ? t.ends_at : Date.now() + 7 * 86400000)
      var select = el('bc-shot')
      select.innerHTML = '<option value="">选择已同步的练球图截图</option>'
      if (t) select.add(new Option('保留当前截图', t.file_id, true, true))
      editor.showModal()
      loadSkills((t && t.skill_ids) || (shot && shot.skill_ids) || [])
      try {
        var d = await window.AppCloud.call('practiceShots', { action: 'list' })
        ;(d.shots || []).forEach(function (s) { if (!t || s.file_id !== t.file_id) select.add(new Option(C.time(s.created_at) + ' · ' + (s.created_by_name || '练球图'), s.file_id)) })
      } catch (e) { error('bc-form-error', '云端截图暂不可用，仍可上传本地截图') }
    } catch (e) { error('bc-error', e) }
  }
  async function compress(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('请选择 JPG、PNG 或 WebP 图片')
    if (file.size > 20 * 1024 * 1024) throw new Error('图片过大，请选择 20MB 以内的截图')
    var url = URL.createObjectURL(file)
    try {
      var img = await new Promise(function (resolve, reject) { var im = new Image(); im.onload = function () { resolve(im) }; im.onerror = function () { reject(new Error('图片读取失败')) }; im.src = url })
      var canvas = document.createElement('canvas'), ratio = Math.min(1, 1920 / Math.max(img.width, img.height))
      canvas.width = Math.round(img.width * ratio); canvas.height = Math.round(img.height * ratio)
      var c = canvas.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, canvas.width, canvas.height); c.drawImage(img, 0, 0, canvas.width, canvas.height)
      var value = ''
      for (var quality = .88; quality >= .35; quality -= .12) { value = canvas.toDataURL('image/jpeg', quality).split(',')[1]; if (value.length <= 700 * 1024) return value }
      throw new Error('压缩后截图仍过大，请缩小图片后重试')
    } finally { URL.revokeObjectURL(url) }
  }
  form.addEventListener('submit', async function (e) {
    e.preventDefault()
    if (saving) return
    saving = true; el('bc-submit').disabled = true; el('bc-cancel').disabled = true
    error('bc-form-error', null)
    try {
      if (skillRewardsSupported && skillsLoading) throw new Error('杆法目录正在加载，请稍后保存')
      var data = { id: editing && editing.id, revision: editing && editing.revision,
        title: form.elements.title.value, objective: form.elements.objective.value, prize: form.elements.prize.value,
        grade: form.elements.grade.value,
        starts_at: fromLocal(form.elements.starts_at.value), ends_at: fromLocal(form.elements.ends_at.value),
        status: form.elements.status.value, file_id: form.elements.file_id.value }
      if (skillRewardsSupported && skillsReady) {
        data.skill_ids = selectedSkillIds()
        if (data.skill_ids.length > 5) throw new Error('最多选择 5 项杆法')
      }
      if (form.elements.image.files[0]) data.image_base64 = await compress(form.elements.image.files[0])
      else if (selectedShot && !data.file_id) data.image_base64 = await compress(await (await fetch(selectedShot.dataUrl)).blob())
      if (!data.file_id && !data.image_base64) throw new Error('请选择或上传球形截图')
      if (!(data.ends_at > data.starts_at)) throw new Error('截止时间必须晚于开始时间')
      await authorize('challenge_admin', editor)
      var saved = await call('save', data, 'challenge_admin')
      history.replaceState(null, '', location.pathname + (data.status === 'archived' ? '' : '?id=' + encodeURIComponent(saved.id)))
      editor.close(); await load(false)
      window.AppUI.toast('挑战已保存', 'success')
    } catch (e) { error('bc-form-error', e) }
    finally { saving = false; el('bc-submit').disabled = false; el('bc-cancel').disabled = false }
  })
  async function loadRoster(more) {
    var d = await call('participants', { id: rosterTask.id, offset: more ? roster.length : 0 }, 'challenge_admin')
    roster = more ? roster.concat(d.entries) : d.entries
    el('bc-roster-more').hidden = !d.has_more
    el('bc-roster').innerHTML = roster.length ? roster.map(function (r) { return '<li><span>' + C.esc(r.name) + '<small> · ' + C.time(r.joined_at) + '</small></span>' + (r.passed ? '<strong>已通关 · ' + C.time(r.passed_at) + '</strong>' : '<button class="bc-btn primary" type="button" data-member="' + C.esc(r.member_id) + '">确认通关</button>') + '</li>' }).join('') : '<li>暂无参与者</li>'
  }
  track.addEventListener('click', async function (e) {
    var btn = e.target.closest('[data-act]')
    if (!btn || btn.disabled) return
    var t = tasks.find(function (task) { return task.id === btn.closest('.bc-card').dataset.id })
    error('bc-error', null)
    if (btn.dataset.act === 'edit') { openEditor(t); return }
    if (btn.dataset.act === 'join') { showJoinCode(t); return }
    btn.disabled = true
    try {
      await window.AppAuth.ensure('challenge_admin'); rosterTask = t; error('bc-roster-error', null); await loadRoster(false); el('bc-participants').showModal()
    } catch (err) { error('bc-error', err) }
    finally { btn.disabled = false }
  })
  el('bc-roster').addEventListener('click', async function (e) {
    var btn = e.target.closest('[data-member]')
    if (!btn || confirming) return
    confirming = true; btn.disabled = true
    try {
      await authorize('challenge_admin', el('bc-participants'))
      if (!window.confirm('确认该会员已完成挑战目标？确认后计入通关记录。' + ((rosterTask.skill_ids || []).length ? '首次通关时，关联杆法熟练度各 +1（上限 10），重复确认不重复奖励。' : ''))) return
      await call('confirm_pass', { id: rosterTask.id, member_id: btn.dataset.member }, 'challenge_admin')
      await loadRoster(false); await load(false)
      window.AppUI.toast('通关已确认' + ((rosterTask.skill_ids || []).length ? '，杆法熟练度已更新' : ''), 'success')
    } catch (err) { error('bc-roster-error', err) }
    finally { confirming = false; btn.disabled = false }
  })
  var scrollTimer
  track.addEventListener('scroll', function () {
    clearTimeout(scrollTimer)
    scrollTimer = setTimeout(function () {
      var center = track.getBoundingClientRect().left + track.clientWidth / 2, best = Infinity
      Array.prototype.forEach.call(track.children, function (card, i) { var r = card.getBoundingClientRect(), dist = Math.abs(r.left + r.width / 2 - center); if (dist < best) { best = dist; index = i } })
      updatePosition()
    }, 100)
  })
  thumbs.addEventListener('click', function (e) { var b = e.target.closest('[data-index]'); if (b) go(Number(b.dataset.index), true) })
  track.addEventListener('keydown', function (e) { if (e.target !== track) return; if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); go(index + (e.key === 'ArrowLeft' ? -1 : 1), true) } })
  el('bc-prev').onclick = function () { go(index - 1, true) }
  el('bc-next').onclick = function () { go(index + 1, true) }
  el('bc-create').onclick = function () { openEditor(null) }
  el('bc-more').onclick = function () { load(true) }
  el('bc-skills-retry').onclick = function () { loadSkills((editing && editing.skill_ids) || (selectedShot && selectedShot.skill_ids) || []) }
  el('bc-skills').addEventListener('change', function (event) {
    if (selectedSkillIds().length > 5) { event.target.checked = false; window.AppUI.toast('最多选择 5 项杆法', 'error') }
  })
  el('bc-cancel').onclick = function () { editor.close() }
  form.elements.file_id.addEventListener('change', function () { el('bc-selected-shot').hidden = !selectedShot || !!this.value || !!form.elements.image.files[0] })
  form.elements.image.addEventListener('change', function () { el('bc-selected-shot').hidden = !selectedShot || !!form.elements.file_id.value || !!this.files[0] })
  editor.addEventListener('cancel', function (e) { if (saving) e.preventDefault() })
  el('bc-roster-close').onclick = function () { el('bc-participants').close() }
  el('bc-roster-more').onclick = async function () { this.disabled = true; try { await loadRoster(true) } catch (e) { error('bc-roster-error', e) } finally { this.disabled = false } }
  el('bc-join-close').onclick = function () { joinDialog.close() }
  el('bc-join-retry').onclick = function () { if (qrTask) showJoinCode(qrTask, true) }
  el('bc-join-refresh').onclick = manualRefresh
  refreshButton.onclick = manualRefresh
  joinDialog.addEventListener('close', function () { ++qrVersion; qrTask = null })
  window.addEventListener('pagehide', pauseScanWatch)
  window.addEventListener('pageshow', startScanWatch)
  document.addEventListener('visibilitychange', function () { if (document.hidden) pauseScanWatch(); else startScanWatch() })
  window.addEventListener('resize', function () { go(index, false) })
  async function init() {
    await load(false)
    var shotId = new URLSearchParams(location.search).get('shot')
    if (!shotId) return
    try {
      var shot = await new Promise(function (resolve, reject) {
        var req = indexedDB.open('practice-board', 1)
        req.onupgradeneeded = function () { if (!req.result.objectStoreNames.contains('screenshots')) req.result.createObjectStore('screenshots') }
        req.onerror = function () { reject(req.error) }
        req.onsuccess = function () {
          var db = req.result, tx = db.transaction('screenshots'), get = tx.objectStore('screenshots').get('recent')
          get.onsuccess = function () { resolve((get.result || []).find(function (s) { return String(s.id) === shotId })) }
          get.onerror = function () { reject(get.error) }
          tx.oncomplete = function () { db.close() }
        }
      })
      if (!shot || !/^data:image\/jpeg;base64,/.test(shot.dataUrl)) throw new Error('所选截图已失效，请回到练球图重新保存并选择')
      await openEditor(null, shot)
    } catch (e) { error('bc-error', e) }
  }
  init()
})()
