/* 挑战页与电子屏共享只读卡片；保持 ES5，供轮播展示设备加载。 */
window.ChallengeCards = (function () {
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] }) }
  function time(t) {
    if (!t) return '—'
    var d = new Date(t + 8 * 3600000)
    function p(n) { return n < 10 ? '0' + n : n }
    return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes())
  }
  function status(t) { return Date.now() < t.starts_at ? '即将开始' : (Date.now() >= t.ends_at ? '已结束' : '挑战中') }
  function firstPassed(first) {
    return first ? '<a href="./member-detail.html?id=' + encodeURIComponent(first.member_id) + '">' + esc(first.name) + '</a><small>' + time(first.confirmed_at) + '</small>' : '等待首位挑战者通关'
  }
  function card(t) {
    var first = t.first_passed
    var grade = t.grade ? '<span class="bc-grade" role="img" aria-label="挑战等级 ' + esc(t.grade) + '">' + esc(t.grade) + '</span>' : ''
    return grade + '<div class="bc-visual">' + (t.url ? '<img src="' + esc(t.url) + '" alt="' + esc(t.title) + ' 球形截图" draggable="false">' : '<span>暂无球形截图</span>') + '</div>' +
      '<div class="bc-details"><div class="bc-eyebrow">悬赏挑战 · ' + status(t) + '</div><h2>' + esc(t.title) + '</h2>' +
      '<p class="bc-objective">' + esc(t.objective) + '</p><dl class="bc-facts">' +
      ((t.skills || []).length ? '<div><dt>所需杆法</dt><dd><span class="bc-skill-tags">' + t.skills.map(function (s) { return '<span class="bc-skill-tag">' + esc(s.name) + '</span>' }).join('') + '</span><small class="bc-skill-reward">首次通关各 +1 熟练度 · 上限 10 · 每人仅奖励一次</small></dd></div>' : '') +
      '<div><dt>奖品范围</dt><dd>' + esc(t.prize) + '</dd></div>' +
      '<div><dt>发布时间</dt><dd>' + time(t.published_at) + '</dd></div>' +
      '<div><dt>挑战有效期（北京时间）</dt><dd>' + time(t.starts_at) + ' 至 ' + time(t.ends_at) + '</dd></div>' +
      '<div><dt>参与人数</dt><dd class="bc-participant-count">' + (t.participant_count || 0) + ' 人 · 已通关 ' + (t.completed_count || 0) + ' 人</dd></div>' +
      '<div><dt>首个通关会员</dt><dd class="bc-first-passed">' + firstPassed(first) + '</dd></div></dl></div>'
  }
  return { card: card, esc: esc, time: time, status: status, firstPassed: firstPassed }
})()
