/* 对战详情页：渲染中八逐局 / 九球流水 / 积分变动；进行中进入观看模式（5s 轮询） */
;(function () {
  var WATCH_INTERVAL = 5000
  var state = { matchId: '', loading: false, watch: false, timer: null, lastStatus: '' }
  var U = window.AppUI

  function el(id) { return document.getElementById(id) }

  var GAME_TYPE_LABEL = { c8: '中八', nine_ball: '九球追分', snooker: '斯诺克' }
  var MODE_LABEL = { 1: '模式一 · 简易翻局', 2: '模式二 · 进球数记录', 3: '模式三 · 逐杆记录' }
  var SN_MODE_LABEL = { 1: '模式一 · 简易翻局', 2: '模式二 · 单局比分' }
  var SCORE_TYPE_NAMES = {
    kaiqiu_dajin: '开球大金',
    dajin: '大金',
    xiaojin: '小金',
    kaiqiu_hj9: '黄金九',
    pusheng: '普胜',
    fangui: '犯规',
    heibai: '黑白双下'
  }

  function parseMatchId() {
    var m = /[?&]matchId=([^&]+)/.exec(location.search || '')
    return m ? decodeURIComponent(m[1]) : ''
  }

  // 从比赛实况页进入（from=live&cid=xxx）时显示「返回比赛实况」按钮
  function applyBackLive() {
    if (!/[?&]from=live(?:&|$)/.test(location.search || '')) return
    var m = /[?&]cid=([^&]+)/.exec(location.search || '')
    if (!m) return
    var btn = el('md-back-live')
    btn.href = './competition-live.html?id=' + encodeURIComponent(m[1])
    btn.style.display = 'inline-flex'
  }

  function fmtClock(ts) {
    if (!ts) return ''
    var d = new Date(ts)
    var p = function (n) { return String(n).padStart(2, '0') }
    return p(d.getHours()) + ':' + p(d.getMinutes())
  }

  function fmtDateTime(ts) {
    if (!ts) return '-'
    var d = new Date(ts)
    var p = function (n) { return String(n).padStart(2, '0') }
    return d.getFullYear() + '.' + p(d.getMonth() + 1) + '.' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
  }

  function statusBadge(status) {
    if (status === 'ongoing') {
      return '<span class="status-badge pending"><span class="dot"></span>进行中</span>'
    }
    if (status === 'pending_confirm') {
      return '<span class="status-badge pending"><span class="dot"></span>待确认</span>'
    }
    return '<span class="status-badge confirmed"><span class="dot"></span>已完成</span>'
  }

  function buildHeadHint(match) {
    if (match.game_type === 'c8') {
      var modeText = MODE_LABEL[match.mode] || ''
      var best = match.best_of || 0
      var winNeed = best ? Math.floor(best / 2) + 1 : 0
      return modeText + (best ? ' · ' + best + ' 局 ' + winNeed + ' 胜' : '')
    }
    if (match.game_type === 'nine_ball') {
      return '初始分 ' + (match.init_score || 100) + ' · 共 ' + (match.round_count || 0) + ' 局'
    }
    if (match.game_type === 'snooker') {
      var snMode = SN_MODE_LABEL[match.mode] || ''
      return (match.red_count || 15) + '红' + (snMode ? ' · ' + snMode : '') +
        (match.best_of ? ' · 先抢 ' + match.best_of + ' 局' : '')
    }
    return ''
  }

  function nameOf(members, id) {
    var m = members && members[id]
    return m ? (m.name || '未命名') : '未知选手'
  }

  /* ---------- 中八 ---------- */
  function renderC8(container, match, members, frames, shots) {
    // 犯规累计（与九球 foulCount 同口径：由流水聚合，仅技术统计）
    var foulCount = {}
    ;(shots || []).forEach(function (s) {
      if (s.foul) foulCount[s.player] = (foulCount[s.player] || 0) + 1
    })
    var players = (match.players || []).map(function (id) {
      return {
        id: id,
        name: nameOf(members, id),
        score: (match.frame_score || {})[id] || 0,
        isWinner: match.winner === id,
        foul: foulCount[id] || 0
      }
    })
    el('md-players').innerHTML = players.map(function (p) {
      return '<div class="md-player-card' + (p.isWinner ? ' is-winner' : '') + '">' +
        '<div class="md-player-head">' +
          '<span class="md-player-name">' + U.escapeHtml(p.name) + '</span>' +
          (p.isWinner ? '<span class="md-winner-tag"><i data-lucide="trophy" style="width:12px;height:12px;"></i>胜方</span>' : '') +
        '</div>' +
        '<div class="md-player-score">' + p.score + '</div>' +
        '<div class="md-player-meta">' +
          (match.status === 'ongoing' ? '当前局分' : '终场局分') +
          (p.foul > 0 ? ' · 犯规 ' + p.foul + ' 次' : '') +
        '</div>' +
      '</div>'
    }).join('')

    // 模式三：逐杆按局分组（shots.frame_id → frames._id），仅技术统计展示
    var shotsByFrame = {}
    ;(shots || []).forEach(function (s) {
      ;(shotsByFrame[s.frame_id] = shotsByFrame[s.frame_id] || []).push(s)
    })
    var playerIds = match.players || []

    var rows = (frames || []).map(function (f) {
      if (match.mode === 3) {
        var lines = playerIds.map(function (pid) {
          var mine = shotsByFrame[f._id] || []
          var ballsHtml = mine
            .filter(function (s) { return !s.foul && s.made && s.player === pid })
            .map(function (s) { return '<span class="md-ball md-ball--' + s.ball_no + '"><i>' + s.ball_no + '</i></span>' })
            .join('')
          var miss = mine.filter(function (s) { return !s.foul && !s.made && s.player === pid }).length
          var foul = mine.filter(function (s) { return s.foul && s.player === pid }).length
          return '<div class="md-m3-line">' +
            '<span class="md-m3-name' + (f.winner === pid ? ' is-winner' : '') + '">' + U.escapeHtml(nameOf(members, pid)) + '</span>' +
            '<span class="md-m3-balls">' + (ballsHtml || '<span class="md-m3-none">—</span>') + '</span>' +
            (miss > 0 ? '<span class="md-m3-miss">未进 ×' + miss + '</span>' : '') +
            (foul > 0 ? '<span class="md-m3-foul">犯规 ×' + foul + '</span>' : '') +
          '</div>'
        }).join('')
        return '<div class="md-frame-row md-frame-row--m3">' +
          '<span class="md-frame-seq">第 ' + f.seq + ' 局</span>' +
          '<div class="md-m3-lines">' + lines + '</div>' +
          '<span class="md-frame-clear' + (f.is_clear ? ' on' : '') + '">' + (f.is_clear ? '一杆清台' : '—') + '</span>' +
        '</div>'
      }
      var detail = ''
      if (match.mode === 2 && typeof f.remaining_balls === 'number') {
        detail = '胜方进 8 球 · 负方进 ' + (7 - f.remaining_balls) + ' 球'
      }
      return '<div class="md-frame-row">' +
        '<span class="md-frame-seq">第 ' + f.seq + ' 局</span>' +
        '<span class="md-frame-winner">' + U.escapeHtml(nameOf(members, f.winner)) + '</span>' +
        '<span class="md-frame-clear' + (f.is_clear ? ' on' : '') + '">' + (f.is_clear ? '一杆清台' : '—') + '</span>' +
        (detail ? '<span class="md-frame-detail">' + detail + '</span>' : '<span></span>') +
      '</div>'
    }).join('')
    el('md-frames').innerHTML = rows || '<div class="md-empty">暂无逐局记录</div>'
    var clearTotal = (frames || []).filter(function (f) { return f.is_clear }).length
    el('md-clear-total').textContent = clearTotal > 0 ? '共 ' + clearTotal + ' 次一杆清台' : ''
    el('md-frames-section').style.display = ''
    el('md-rounds-section').style.display = 'none'
  }

  /* ---------- 斯诺克（players/frame_score/frames 结构与中八一致，无清台/犯规统计） ---------- */
  function renderSnooker(container, match, members, frames) {
    var players = (match.players || []).map(function (id) {
      return {
        id: id,
        name: nameOf(members, id),
        score: (match.frame_score || {})[id] || 0,
        isWinner: match.winner === id
      }
    })
    el('md-players').innerHTML = players.map(function (p) {
      return '<div class="md-player-card' + (p.isWinner ? ' is-winner' : '') + '">' +
        '<div class="md-player-head">' +
          '<span class="md-player-name">' + U.escapeHtml(p.name) + '</span>' +
          (p.isWinner ? '<span class="md-winner-tag"><i data-lucide="trophy" style="width:12px;height:12px;"></i>胜方</span>' : '') +
        '</div>' +
        '<div class="md-player-score">' + p.score + '</div>' +
        '<div class="md-player-meta">' + (match.status === 'ongoing' ? '当前局分' : '终场局分') + '</div>' +
      '</div>'
    }).join('')

    var BALL_CLS = { 1: 'red', 2: 'yellow', 3: 'green', 4: 'brown', 5: 'blue', 6: 'pink', 7: 'black' }
    var rows = (frames || []).map(function (f) {
      var detail = ''
      var handicap = f.handicap && (f.handicap.side === 'A' || f.handicap.side === 'B')
        ? '让 ' + (Number(f.handicap.points) || 0) + ' 分'
        : ''
      if (match.mode === 2 && typeof f.score_winner === 'number') {
        detail = f.score_winner + ' : ' + f.score_loser
      }
      var events = Array.isArray(f.events) ? f.events : []
      var flow = ''
      if (events.length) {
        var runs = window.SnookerFlow.scoringBreaks(events).all
        flow = '<div class="md-snooker-flow">' + players.map(function (player, index) {
          var side = index === 0 ? 'A' : 'B'
          var playerRuns = runs.filter(function (run) {
            return run.player === side || run.player === player.id
          })
          var highlights = playerRuns.filter(function (run) {
            return Number(run.points) > 20
          }).map(function (run) {
            var points = Number(run.points)
            return '<strong class="md-flow-break" aria-label="单杆 ' + points + ' 分">单杆 ' + points + ' 分</strong>'
          }).join('')
          var chips = events.filter(function (event) {
            return event.player === player.id
          }).map(function (event) {
            if (event.type === 'turn') return '<span class="md-flow-chip">换手</span>'
            var foul = event.type === 'foul'
            var ball = BALL_CLS[event.pts]
            if (!foul && !ball) return ''
            return '<span class="md-flow-chip' + (index === 1 ? ' md-flow-chip--b' : '') + '">' +
              '<i class="md-flow-chip__dot md-flow-chip__dot--' + (foul ? 'foul' : ball) + '"></i>' +
              (foul ? '<em class="md-flow-chip__label">获罚分</em>' : '') +
              '<b class="md-flow-chip__pts">+' + U.escapeHtml(String(event.pts)) + '</b></span>'
          }).join('')
          return '<div class="md-snooker-player">' +
            '<div class="md-snooker-player-head"><span class="md-frame-winner">' + U.escapeHtml(player.name) + '</span>' +
            highlights + '</div><div class="md-frame-flow">' +
            (chips || '<span class="md-frame-detail">暂无记录</span>') + '</div></div>'
        }).join('') + '</div>'
      }
      return '<div class="md-frame-block">' +
        '<div class="md-frame-row">' +
          '<span class="md-frame-seq">第 ' + f.seq + ' 局</span>' +
          '<span class="md-frame-winner">' + U.escapeHtml(nameOf(members, f.winner)) + '</span>' +
          (handicap ? '<span class="md-frame-handicap">' + handicap + '</span>' : '<span></span>') +
          (detail ? '<strong class="md-frame-score">' + detail + '</strong>' : '<span></span>') +
        '</div>' + flow +
      '</div>'
    }).join('')
    el('md-frames').innerHTML = rows || '<div class="md-empty">暂无逐局记录</div>'
    el('md-clear-total').textContent = ''
    el('md-frames-section').style.display = ''
    el('md-rounds-section').style.display = 'none'
  }

  /* ---------- 九球 ---------- */
  function renderPursuit(container, match, members, rounds) {
    var seats = match.seats || {}
    var seatLetters = ['A', 'B', 'C'].filter(function (s) { return seats[s] })
    var orderedIds = seatLetters.length ? seatLetters.map(function (s) { return seats[s] }) : (match.players || [])
    var foulCount = {}
    ;(rounds || []).forEach(function (r) {
      if (r.score_type === 'fangui') foulCount[r.scorer] = (foulCount[r.scorer] || 0) + 1
    })
    var players = orderedIds.map(function (id, i) {
      return {
        id: id,
        seat: seatLetters[i] || '',
        name: nameOf(members, id),
        score: (match.final_scores || match.balances || {})[id] || 0,
        foul: foulCount[id] || 0
      }
    })
    el('md-players').innerHTML = players.map(function (p) {
      return '<div class="md-player-card">' +
        '<div class="md-player-head">' +
          (p.seat ? '<span class="md-seat">' + p.seat + '</span>' : '') +
          '<span class="md-player-name">' + U.escapeHtml(p.name) + '</span>' +
        '</div>' +
        '<div class="md-player-score">' + p.score + '</div>' +
        '<div class="md-player-meta">' +
          (match.status === 'ongoing' ? '当前余额' : '终场得分') +
          (p.foul > 0 ? ' · 犯规 ' + p.foul + ' 次' : '') +
        '</div>' +
      '</div>'
    }).join('')

    // 倒序：最新一局在前，同局主事件+犯规保持写入顺序
    var rows = (rounds || []).map(function (r, i) {
      var typeName = SCORE_TYPE_NAMES[r.score_type] || r.score_type
      if (r.score_type === 'heibai' && r.negated_type && SCORE_TYPE_NAMES[r.negated_type]) {
        typeName += '（原' + SCORE_TYPE_NAMES[r.negated_type] + '）'
      }
      var flags = []
      if (r.doubled) flags.push('翻倍')
      if (r.let_ball) flags.push('让球')
      if (r.let_ball_foul) flags.push('让球犯规')
      var changes = Object.keys(r.deltas || {})
        .map(function (pid) { return { pid: pid, v: r.deltas[pid] } })
        .filter(function (c) { return c.v !== 0 })
        .map(function (c) {
          return '<span class="md-round-change">' +
            '<span class="name">' + U.escapeHtml(nameOf(members, c.pid)) + '</span>' +
            '<span class="delta ' + (c.v > 0 ? 'pos' : 'neg') + '">' + U.fmtDelta(c.v) + '</span>' +
          '</span>'
        }).join('')
      return '<div class="md-round-row">' +
        '<div class="md-round-head">' +
          '<span class="md-round-seq">第 ' + r.round_seq + ' 局</span>' +
          '<span class="md-round-type">' + U.escapeHtml(typeName) + '</span>' +
          flags.map(function (f) { return '<span class="md-round-flag">' + f + '</span>' }).join('') +
          '<span class="md-round-time">' + fmtClock(r.created_at) + '</span>' +
        '</div>' +
        '<div class="md-round-changes">' + changes + '</div>' +
      '</div>'
    })
    // 同局分组 → 倒序展示
    var groups = []
    rows.forEach(function (row, i) {
      var r = rounds[i]
      var g = groups[groups.length - 1]
      if (g && g.seq === r.round_seq) g.rows.push(row)
      else groups.push({ seq: r.round_seq, rows: [row] })
    })
    var html = ''
    for (var i = groups.length - 1; i >= 0; i--) html += groups[i].rows.join('')
    el('md-rounds').innerHTML = html || '<div class="md-empty">暂无得分流水</div>'
    el('md-rounds-section').style.display = ''
    el('md-frames-section').style.display = 'none'
  }

  /* ---------- 积分流水 ---------- */
  function renderLogs(members, logs) {
    var rows = (logs || []).map(function (l) {
      return '<div class="md-log-row">' +
        '<div class="md-log-name">' + U.escapeHtml(nameOf(members, l.player)) +
          (l.remark ? '<span class="remark">' + U.escapeHtml(l.remark) + '</span>' : '') +
        '</div>' +
        '<span class="md-log-delta ' + (l.delta >= 0 ? 'pos' : 'neg') + '">' + U.fmtDelta(l.delta) + '</span>' +
        '<span class="md-log-after">余额 ' + (l.points_after != null ? l.points_after : '-') + '</span>' +
      '</div>'
    }).join('')
    el('md-logs').innerHTML = rows || '<div class="md-empty">暂无积分变动</div>'
    el('md-logs-section').style.display = ''
  }

  function showError(message) {
    el('md-error-text').textContent = message || '加载失败，请稍后重试'
    el('md-error').style.display = ''
  }

  function renderSnookerLive(match, members) {
    var section = el('md-snooker-live')
    var box = el('md-snooker-live-content')
    if (match.status !== 'ongoing' || !match.progress || !match.progress.snCur) {
      section.style.display = 'none'
      el('md-snooker-sticky').classList.remove('is-visible')
      return
    }
    var current = match.progress.snCur
    var ids = match.players || []
    var a = ids[0] || '', b = ids[1] || ''
    var sa = Number(current.sa) || 0
    var sb = Number(current.sb) || 0
    var active = current.active === 'B' ? 'B' : 'A'
    var events = Array.isArray(current.events) ? current.events : []
    var frameStats = window.SnookerFlow.frameStats(current, Number(match.red_count) || 15)
    var frameScores = match.frame_score || {}
    var completedFrames = Array.isArray(match.progress.snFrames) ? match.progress.snFrames.length : 0
    el('md-snooker-frame-score-a').textContent = String(Number(frameScores[a]) || 0)
    el('md-snooker-frame-score-b').textContent = String(Number(frameScores[b]) || 0)
    el('md-snooker-frame-label').textContent = '第 ' + (completedFrames + 1) + ' 局'
    el('md-snooker-frame-meta').textContent = '抢 ' + (Number(match.best_of) || 1) + ' · ' + (Number(match.red_count) || 15) + ' 红'
    function handicapFor(side) {
      return current.handicap && current.handicap.side === side
        ? '<span class="md-snooker-live-handicap">让 ' + U.escapeHtml(String(Number(current.handicap.points) || 0)) + ' 分</span>'
        : ''
    }
    function eventHtml(side) {
      return events.filter(function (event) { return event.type === 'pot' && event.side === side })
        .map(function (event) {
          var ball = BALL_CLS[event.pts] || 'red'
          return '<span class="md-snooker-pot"><i class="md-flow-chip__dot md-flow-chip__dot--' + ball + '"></i><b>+' + U.escapeHtml(String(event.pts)) + '</b></span>'
        }).join('') || '<span class="md-frame-detail">暂无进球</span>'
    }
    function avatar(id) {
      var value = members[id] && members[id].avatar
      return typeof value === 'string' && (/^https:\/\//.test(value) || /^data:image\//.test(value))
        ? '<img class="md-snooker-live-avatar" src="' + U.escapeHtml(value) + '" alt="' + U.escapeHtml(nameOf(members, id)) + '头像">'
        : '<div class="md-snooker-live-avatar md-snooker-live-avatar--empty">' + U.escapeHtml(nameOf(members, id).slice(0, 1)) + '</div>'
    }
    function stickyAvatar(id) {
      var value = members[id] && members[id].avatar
      return typeof value === 'string' && (/^https:\/\//.test(value) || /^data:image\//.test(value))
        ? '<img src="' + U.escapeHtml(value) + '" alt="' + U.escapeHtml(nameOf(members, id)) + '头像">'
        : U.escapeHtml(nameOf(members, id).slice(0, 1))
    }
    el('md-snooker-sticky-avatar-a').innerHTML = stickyAvatar(a)
    el('md-snooker-sticky-avatar-b').innerHTML = stickyAvatar(b)
    el('md-snooker-sticky-name-a').textContent = nameOf(members, a)
    el('md-snooker-sticky-name-b').textContent = nameOf(members, b)
    el('md-snooker-sticky-score-a').textContent = String(sa)
    el('md-snooker-sticky-score-b').textContent = String(sb)
    el('md-snooker-sticky-frame').textContent = '第 ' + (completedFrames + 1) + ' 局'
    el('md-snooker-sticky-meta').textContent = '局分 ' + (Number(frameScores[a]) || 0) + ' : ' + (Number(frameScores[b]) || 0) + ' · 余红 ' + frameStats.reds
    box.innerHTML =
      '<div class="md-snooker-live-player">' +
        '<div class="md-snooker-live-card ' + (active === 'A' ? 'is-active' : '') + '">' +
          avatar(a) +
          '<div class="md-snooker-live-name">' + U.escapeHtml(nameOf(members, a)) + '</div>' +
          handicapFor('A') +
          '<div class="md-snooker-live-score">' + sa + '</div>' +
          '<div class="md-snooker-live-state">' + (active === 'A' ? '当前击球' : '等待击球') + '</div>' +
        '</div>' +
        '<section class="md-snooker-live-pots" aria-label="' + U.escapeHtml(nameOf(members, a)) + '本局进球"><h3>本局进球</h3><div>' + eventHtml('A') + '</div></section>' +
      '</div>' +
      '<div class="md-snooker-live-center">' +
        '<div class="md-snooker-live-metric">剩余分<strong>' + frameStats.remaining + '</strong></div>' +
        '<div class="md-snooker-live-metric">分差<strong>' + frameStats.gap + '</strong></div>' +
        '<div class="md-snooker-live-metric">余红<strong>' + frameStats.reds + '</strong></div>' +
      '</div>' +
      '<div class="md-snooker-live-player md-snooker-live-player--b">' +
        '<div class="md-snooker-live-card ' + (active === 'B' ? 'is-active' : '') + '">' +
          avatar(b) +
          '<div class="md-snooker-live-name">' + U.escapeHtml(nameOf(members, b)) + '</div>' +
          handicapFor('B') +
          '<div class="md-snooker-live-score">' + sb + '</div>' +
          '<div class="md-snooker-live-state">' + (active === 'B' ? '当前击球' : '等待击球') + '</div>' +
        '</div>' +
        '<section class="md-snooker-live-pots" aria-label="' + U.escapeHtml(nameOf(members, b)) + '本局进球"><h3>本局进球</h3><div>' + eventHtml('B') + '</div></section>' +
      '</div>'
    section.style.display = ''
    syncSnookerSticky()
  }

  function render(data) {
    var match = data && data.match
    if (!match || !match._id) {
      document.body.removeAttribute('data-match-game')
      document.body.dataset.watchMode = '0'
      el('md-title').textContent = '对战详情'
      el('md-subtitle').textContent = '当前无法读取该对局数据'
      el('md-status').innerHTML = ''
      ;['md-players-section', 'md-snooker-live', 'md-frames-section', 'md-rounds-section', 'md-logs-section']
        .forEach(function (id) { el(id).style.display = 'none' })
      stopWatch()
      showError('对局详情暂不可用，请稍后重试')
      return
    }
    var members = data.members || {}
    state.lastStatus = match.status || ''
    document.body.dataset.watchMode = match.status === 'ongoing' ? '1' : '0'
    if (match.game_type === 'snooker') {
      var theme = 'teal'
      try {
        if (window.localStorage.getItem('snooker-score-theme') === 'christmas') theme = 'christmas'
      } catch (_) {}
      document.body.dataset.snookerTheme = theme
      document.body.dataset.matchGame = 'snooker'
    } else {
      document.body.removeAttribute('data-match-game')
    }


    // 头部
    var typeLabel = GAME_TYPE_LABEL[match.game_type] || match.game_type || '对战'
    if (match.game_type === 'nine_ball' && match.ball_count) typeLabel = match.ball_count + '球追分'
    el('md-title').textContent = typeLabel
    var sub = []
    sub.push(fmtDateTime(match.created_at))
    var hint = buildHeadHint(match)
    if (hint) sub.push(hint)
    if (data.creator_name) sub.push('记录人：' + data.creator_name)
    el('md-subtitle').textContent = sub.join(' · ')
    el('md-status').innerHTML = statusBadge(match.status)

    renderSnookerLive(match, members)

    // 选手区
    el('md-players-section').style.display = ''
    if (match.game_type === 'c8') {
      renderC8(el('md-players'), match, members, data.frames || [], data.shots || [])
    } else if (match.game_type === 'snooker') {
      var snookerFrames = data.frames || []
      var progressFrames = match.status === 'ongoing' && match.progress && Array.isArray(match.progress.snFrames)
        ? match.progress.snFrames.map(function (frame, index) {
          var ids = match.players || []
          var events = Array.isArray(frame.events) ? frame.events.map(function (event) {
            return Object.assign({}, event, {
              player: event.player || (event.side === 'A' ? ids[0] : ids[1])
            })
          }) : []
          return {
            seq: index + 1,
            winner: frame.w === 'A' ? ids[0] : ids[1],
            score_winner: Math.max(Number(frame.sa) || 0, Number(frame.sb) || 0),
            score_loser: Math.min(Number(frame.sa) || 0, Number(frame.sb) || 0),
            handicap: frame.handicap || null,
            events: events
          }
        }) : []
      snookerFrames = snookerFrames.concat(progressFrames)
      renderSnooker(el('md-players'), match, members, snookerFrames)
    } else if (match.game_type === 'nine_ball') {
      renderPursuit(el('md-players'), match, members, data.rounds || [])
    }

    // 积分流水（仅已结束展示）
    if (match.status === 'ongoing' && match.game_type === 'snooker') {
      el('md-players-section').style.display = 'none'
    }

    if (match.status === 'finished' && (data.logs || []).length) {
      renderLogs(members, data.logs)
    } else {
      el('md-logs-section').style.display = 'none'
    }

    // 观看模式：进行中启动轮询
    if (match.status === 'ongoing') startWatch()
    else stopWatch()

    if (window.lucide && window.lucide.createIcons) window.lucide.createIcons()
  }

  async function load(silent) {
    if (state.loading) return
    state.loading = true
    if (!silent) {
      el('md-error').style.display = 'none'
      el('md-subtitle').textContent = '加载中…'
    }
    try {
      var data = await window.AppCloud.call('getMatchDetail', { match_id: state.matchId })
      render(data || {})
    } catch (e) {
      if (!silent) {
        el('md-error-text').textContent = '加载失败：' + (e.message || e)
        el('md-error').style.display = ''
        el('md-subtitle').textContent = '无法加载对战详情'
      }
    } finally {
      state.loading = false
    }
  }

  function syncSnookerSticky() {
    var sticky = el('md-snooker-sticky')
    var section = el('md-snooker-live')
    if (!sticky || !section || section.style.display === 'none') return
    var rect = section.getBoundingClientRect()
    sticky.classList.toggle('is-visible', rect.top <= 53 && rect.bottom > 140)
  }

  function startWatch() {
    if (state.timer) return
    state.watch = true
    el('md-watch-tip').style.display = ''
    state.timer = setInterval(function () { load(true) }, WATCH_INTERVAL)
  }

  function stopWatch() {
    state.watch = false
    document.body.dataset.watchMode = '0'
    el('md-watch-tip').style.display = 'none'
    if (state.timer) {
      clearInterval(state.timer)
      state.timer = null
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    U.fixNav('matches')
    U.mountCloudBar(function () { load(false) })
    applyBackLive()
    state.matchId = parseMatchId()
    if (!state.matchId) {
      el('md-error-text').textContent = '缺少 matchId 参数'
      el('md-error').style.display = ''
      el('md-subtitle').textContent = '请从对战记录列表进入'
      return
    }
    var retry = el('md-retry')
    if (retry) retry.addEventListener('click', function () { load(false) })
    load(false)
    window.addEventListener('scroll', syncSnookerSticky, { passive: true })
    window.addEventListener('resize', syncSnookerSticky)
    // 页面隐藏时停止轮询，回到前台时若是观看模式则立即同步一次
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        if (state.timer) { clearInterval(state.timer); state.timer = null }
      } else if (state.watch) {
        load(true)
        if (!state.timer) state.timer = setInterval(function () { load(true) }, WATCH_INTERVAL)
      }
    })
  })

  window.addEventListener('beforeunload', stopWatch)
})()
