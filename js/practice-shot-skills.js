/* 已上传练球图的杆法编辑，复用 practice_admin 授权和 practiceShots.bindSkills。 */
(function () {
  var el = function (id) { return document.getElementById('pc-' + id) }
  var dialog = el('dialog')
  if (!dialog) return
  var shots = [], skills = [], selected = null, ids = [], ready = false, saving = false, version = 0

  function error(message) { el('error').textContent = message || ''; el('error').hidden = !message }
  function controls() {
    el('save').disabled = saving || !ready || !selected
    el('clear').disabled = saving || !ready || !selected
    el('options').disabled = saving || !ready
    el('reload').disabled = saving
    el('close').disabled = saving
    el('auth').disabled = saving
    el('shots').querySelectorAll('button').forEach(function (b) { b.disabled = saving || !ready })
    el('selected').textContent = '已选 ' + ids.length + ' / 5 项'
  }
  function labels(shot) {
    return (shot.skill_ids || []).map(function (id) {
      var skill = skills.find(function (s) { return s.skill_id === id })
      return skill ? skill.name : id
    }).join(' · ') || '尚未关联杆法'
  }
  function renderShots() {
    el('shots').textContent = ''
    shots.forEach(function (shot, index) {
      var button = document.createElement('button'), img = document.createElement('img'), text = document.createElement('span')
      button.type = 'button'; button.className = 'pc-shot'; button.dataset.id = shot.id
      button.setAttribute('aria-pressed', selected && selected.id === shot.id ? 'true' : 'false')
      if (shot.url) img.src = shot.url
      else img.hidden = true
      img.alt = '云端截图 ' + (index + 1)
      text.textContent = (shot.created_by_name || '管理员') + ' · ' + labels(shot)
      button.append(img, text)
      button.addEventListener('click', function () { if (ready && !saving) select(shot) })
      el('shots').appendChild(button)
    })
    if (!shots.length) el('shots').textContent = '暂无云端截图，请先开启云同步并保存截图。'
  }
  function renderOptions() {
    el('options').querySelectorAll('label, p').forEach(function (node) { node.remove() })
    skills.forEach(function (skill) {
      var label = document.createElement('label'), input = document.createElement('input'), text = document.createElement('span')
      label.className = 'pc-choice'; input.type = 'checkbox'; input.value = skill.skill_id; input.checked = ids.includes(skill.skill_id)
      text.textContent = skill.name + ' (' + skill.skill_id + ')'
      input.addEventListener('change', function () {
        if (input.checked && ids.length >= 5) { input.checked = false; error('最多关联 5 项杆法'); return }
        ids = Array.from(el('options').querySelectorAll('input:checked')).map(function (item) { return item.value })
        error(''); controls()
      })
      label.append(input, text); el('options').appendChild(label)
    })
    if (!skills.length) {
      var empty = document.createElement('p'); empty.className = 'pc-note'; empty.textContent = '暂无可选杆法，可清空原关联。'; el('options').appendChild(empty)
    }
    controls()
  }
  function select(shot) {
    var restoreFocus = el('shots').contains(document.activeElement)
    selected = shot
    var saved = Array.from(new Set(shot.skill_ids || []))
    ids = saved.filter(function (id) { return skills.some(function (s) { return s.skill_id === id }) })
    var missing = saved.length - ids.length
    el('unavailable').hidden = !missing
    el('unavailable').textContent = '原关联有 ' + missing + ' 项已下架或不可用，保存后将移除。'
    el('editor').hidden = false
    error(''); el('state').textContent = ''
    renderShots(); renderOptions()
    if (restoreFocus) {
      var button = Array.from(el('shots').querySelectorAll('button')).find(function (b) { return b.dataset.id === shot.id })
      if (button) button.focus()
    }
  }
  async function load() {
    var current = ++version
    ready = false; error(''); el('state').textContent = '正在加载云端截图和杆法目录…'; controls()
    try {
      var data = await Promise.all([
        window.AppCloud.call('practiceShots', { action: 'list' }),
        window.AppCloud.call('skillPractice', { action: 'getCatalog' })
      ])
      if (current !== version || !dialog.open) return
      if (!Array.isArray(data[0].shots) || !Array.isArray(data[1].skills)) throw new Error('云端数据暂不可用，请刷新重试')
      shots = data[0].shots; skills = data[1].skills.filter(function (s) { return s.enabled !== false })
      var previous = selected && selected.id
      selected = null; ready = true
      var shot = shots.find(function (s) { return s.id === previous }) || shots[0]
      if (shot) select(shot)
      else { el('editor').hidden = true; renderShots(); el('state').textContent = '' }
    } catch (e) {
      if (current === version && dialog.open) { error(e.message || '加载失败，请刷新重试'); el('state').textContent = '' }
    } finally { if (current === version) controls() }
  }
  el('open').addEventListener('click', async function () {
    el('open').disabled = true
    try { await window.AppAuth.ensure('practice_admin'); dialog.showModal(); await load() }
    catch (e) { window.AppUI.toast(e.message || '授权失败', 'error') }
    finally { el('open').disabled = false }
  })
  el('reload').addEventListener('click', load)
  el('close').addEventListener('click', function () { if (!saving) { ++version; dialog.close() } })
  dialog.addEventListener('cancel', function (event) { if (saving) event.preventDefault(); else ++version })
  el('auth').addEventListener('click', async function () {
    dialog.close()
    try { await window.AppAuth.ensure('practice_admin'); el('auth').hidden = true; error('') }
    catch (e) { error(e.message || '授权失败') }
    finally { dialog.showModal() }
  })
  el('clear').addEventListener('click', function () { if (ready && !saving) { ids = []; renderOptions(); error('') } })
  el('save').addEventListener('click', async function () {
    if (!ready || !selected || saving || ids.length > 5) return
    saving = true; error(''); el('state').textContent = '正在保存…'; controls()
    try {
      var result = await window.AppAuth.callAuthed('practice_admin', 'practiceShots', { action: 'bindSkills', shot_id: selected.id, skill_ids: ids.slice() })
      if (!Array.isArray(result.skill_ids)) throw new Error('云端返回异常，请重试')
      selected.skill_ids = result.skill_ids
      select(selected)
      el('state').textContent = '关联已保存'
    } catch (e) {
      error(e.message || '保存失败，请重试'); el('state').textContent = ''
      if (e.code === 401 || e.code === 403) el('auth').hidden = false
    } finally { saving = false; controls() }
  })
})()
