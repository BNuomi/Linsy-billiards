/* 比赛对阵列表页：报名名单 / 比赛日（管理员可编辑）/ 抽签对阵与赛程进程 */
;(function () {
  var U = window.AppUI
  var WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  var COMP = null // 当前比赛（供 CompAdmin 编辑比赛日读取）
  var FX_BY_ID = {} // 当前对阵按 _id 索引（调整排序入口取数）
  var LAST_DATA = null // 最近一次 getFixtures 返回（搜索重渲染复用，不重复请求）
  var QUERY = '' // 对局搜索关键词（选手姓名 / 场次号）
  // 多选观看：mode=选择模式（进行中卡片可点选）；sel=已选 fixtureId → true（同时观看跳转 multi-watch 看板）
  var MW = { mode: false, sel: {} }

  function el(id) { return document.getElementById(id) }

  function compId() {
    var m = /[?&]id=([^&]+)/.exec(window.location.search || '')
    return m ? decodeURIComponent(m[1]) : ''
  }

  var STAGE_LABEL = { qualifier: '附加赛', group: '小组赛', r16: '16强赛', qf: '1/4决赛', semi: '半决赛', third: '季军赛', final: '决赛', ko: '淘汰赛' }
  // 卡片阶段 chip 标签（16强/1/4决赛归入淘汰赛）
  var CARD_STAGE_LABEL = { qualifier: '附加赛', group: '小组赛', r16: '淘汰赛', qf: '淘汰赛', semi: '半决赛', third: '季军赛', final: '决赛', ko: '淘汰赛' }

  function p2(n) { return String(n).padStart(2, '0') }

  function todayStr() {
    var d = new Date()
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate())
  }

  // 排期顺序（与云端 updateFixture 同口径）：已排期按 时间→台号→场次，待定按场次编号排最后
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

  function fmtDay(ts) {
    var d = new Date(ts)
    return p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + WEEKDAYS[d.getDay()]
  }

  function fmtClock(ts) {
    var d = new Date(ts)
    return p2(d.getHours()) + ':' + p2(d.getMinutes())
  }

  function statusOf(f) {
    if (f.match_status === 'ongoing') return { text: '进行中', cls: 'live' }
    if (f.match_status === 'void') return { text: '已作废', cls: 'void' }
    if (f.match_status === 'done') return { text: '已结束', cls: 'done' }
    return { text: '预告', cls: 'pending' }
  }

  // 对阵阶段：fixture.stage 显式优先（小组赛制落库），结构推导兜底（逐轮抽签旧数据）
  function stageOf(fixtures, f) {
    if (f.stage && STAGE_LABEL[f.stage]) return f.stage
    var count = fixtures.filter(function (x) {
      return x.round === f.round && x.status !== 'bye' && (x.players || []).length >= 2
    }).length
    return count <= 1 ? 'final' : (count === 2 ? 'semi' : 'group')
  }

  // 局数设定标记：读取比赛 race_*（中八）
  function raceOf(fixtures, comp, f) {
    if (!comp || comp.game_type === 'nine_ball') return ''
    var stage = stageOf(fixtures, f)
    var v = Number(comp['race_' + stage])
    return Number.isInteger(v) && v > 0 ? '抢' + v : ''
  }

  function isGK(comp) {
    return comp && comp.format === 'groups_knockout' && comp.game_type !== 'nine_ball'
  }

  // 自由循环约赛：不抽签，手动创建对局关联比赛，云端 getFixtures 返回虚拟对阵 + 全局积分榜
  function isFree(comp) {
    return comp && comp.format === 'free_round'
  }
  // 循环赛：全员单循环，一次排阵生成全部对阵 + 全局积分榜
  function isRR(comp) { return comp && comp.format === 'round_robin' }
  // 淘汰赛：单败签表
  function isKO(comp) { return comp && comp.format === 'knockout' }
  // 完整签表赛制（一次抽签生成，不可逐轮补抽）
  function isBracket(comp) { return isRR(comp) || isKO(comp) || isGK(comp) }
  // 全局积分榜赛制（自由约赛/循环赛）
  function isGlobalBoard(comp) { return isFree(comp) || isRR(comp) }

  // 解析 score_text 为与选手同序的分数数组：中八「3:1」按 ':' 拆；九球「王建国 +12 / 李志强 -5」取段尾带符号数
  function parseScores(scoreText, playerCount) {
    if (!scoreText) return null
    var nums
    if (scoreText.indexOf(' / ') >= 0) {
      nums = scoreText.split(' / ').map(function (seg) {
        var m = seg.match(/([+-]?\d+)\s*$/)
        return m ? { num: parseInt(m[1], 10), text: m[1] } : { num: 0, text: '0' }
      })
    } else {
      nums = scoreText.split(':').map(function (t) {
        var n = parseInt(t, 10) || 0
        return { num: n, text: String(n) }
      })
    }
    return nums.length === playerCount ? nums : null
  }

  // 对阵卡片组队展示 chips：互选合并「甲⇄乙 0/+2」，单向「甲→乙 +2」；0 分不附分值
  // 口径与小程序 utils/competition.js teamChipsOf 一致
  function teamChipsOf(f) {
    var entries = ((f && f.teams) || []).filter(function (t) { return t && t.pid && t.tid })
    var used = {}
    var chips = []
    function fmt(v) { return (v > 0 ? '+' : '') + v }
    entries.forEach(function (t) {
      if (used[t.pid]) return
      var back = entries.find(function (x) { return x.pid === t.tid && x.tid === t.pid && !used[x.pid] })
      if (back) {
        used[t.pid] = true; used[back.pid] = true
        var hasPts = (t.points || 0) !== 0 || (back.points || 0) !== 0
        var pts = hasPts ? ' ' + fmt(t.points || 0) + '/' + fmt(back.points || 0) : ''
        chips.push(t.name + '⇄' + t.tname + pts)
      } else {
        used[t.pid] = true
        chips.push(t.name + '→' + t.tname + (t.points ? ' ' + fmt(t.points) : ''))
      }
    })
    return chips
  }

  // 赛制说明：循环赛 / 淘汰赛 / 自由约赛 / 小组+淘汰
  function formatDesc(comp, participantCount) {
    var n = participantCount || 0
    if (isFree(comp)) {
      if (!n) return '报名后自行约赛 · 手动创建对局关联比赛 · 按胜场/净胜局排名'
      return n + ' 人自由约赛 · 约 ' + (n * (n - 1) / 2) + ' 场 · 手动创建对局关联 · 胜场/净胜局排名'
    }
    if (isRR(comp)) {
      if (!n) return '全员单循环 · 每人与其他人各赛一场 · 按胜场/净胜局排名'
      var rounds = n % 2 === 0 ? n - 1 : n
      return n + ' 人单循环 · ' + rounds + ' 轮共 ' + (n * (n - 1) / 2) + ' 场 · 胜场/净胜分/相互战绩排名'
    }
    if (isKO(comp)) {
      if (!n) return '单败淘汰 · 一次生成签表，胜者晋级负者出局'
      var cap = 1; while (cap < n) cap *= 2
      var bye = cap - n
      var matches = n - 1 + (cap === n && n >= 4 ? 1 : 0)
      return n + ' 人单败淘汰 · 共 ' + matches + ' 场' + (bye ? '（首轮 ' + bye + ' 人轮空）' : '') +
        (cap === n && n >= 4 ? '（含季军赛）' : '') + ' · 一场定胜负'
    }
    if (!isGK(comp)) return ''
    var gs = Number(comp.group_size) > 1 ? Number(comp.group_size) : 4
    var adv = Number(comp.advance_count) > 0 ? Number(comp.advance_count) : 2
    if (!n) return gs + ' 人小组循环 · 前 ' + adv + ' 出线进淘汰赛'
    var nGroups = Math.max(1, Math.round(n / gs))
    var base = Math.floor(n / nGroups)
    var rem = n - base * nGroups
    var groupMatches = 0
    for (var i = 0; i < nGroups; i++) {
      var size = base + (rem-- > 0 ? 1 : 0)
      groupMatches += size * (size - 1) / 2
    }
    var qualified = nGroups * adv
    var ko = Math.max(qualified - 1, 0)
    return gs + ' 人小组 × ' + nGroups + ' 组 · 前 ' + adv + ' 出线 · 共 ' + (groupMatches + ko) + ' 场（小组 ' + groupMatches + ' + 淘汰 ' + ko + '）'
  }

  // 抽签完成后的名单分组（与小程序端 competition-fixtures 同口径）：
  // 小组归属 = 小组赛对阵实名选手 + 占位对阵中 player 槽位（附加赛占位对阵的直进选手）；
  // 附加赛选手单列；报名但未入组/未进附加赛的归入「未入组」。无小组赛对阵返回 null（保持平铺名单）
  function groupRosterOf(fixtures, participants) {
    var byGroup = new Map()
    var inGroup = {}
    fixtures.forEach(function (f) {
      if (f.stage !== 'group') return
      var gno = f.group_no || 'A'
      var ids = (f.players || []).map(function (p) { return p.id })
      ;(f.slots || []).forEach(function (s) { if (s && s.type === 'player' && s.id) ids.push(s.id) })
      if (!byGroup.has(gno)) byGroup.set(gno, [])
      ids.forEach(function (id) {
        if (inGroup[id]) return
        inGroup[id] = true
        byGroup.get(gno).push(id)
      })
    })
    if (!byGroup.size) return null
    var inQualifier = {}
    fixtures.forEach(function (f) {
      if (f.stage !== 'qualifier') return
      ;(f.players || []).forEach(function (p) { inQualifier[p.id] = true })
    })
    var nameOf = {}
    participants.forEach(function (p) { nameOf[p.member_id] = p.name })
    var label = function (id) { return { id: id, name: nameOf[id] || '' } }
    var groups = [...byGroup.keys()].sort().map(function (gno) {
      return { group_no: gno, members: byGroup.get(gno).map(label) }
    })
    return {
      groups: groups,
      qualifier: Object.keys(inQualifier).map(label),
      unassigned: participants.filter(function (p) { return !inGroup[p.member_id] && !inQualifier[p.member_id] })
    }
  }

  function showError(msg) {
    el('fx-error-text').textContent = msg || '加载失败，请稍后重试'
    el('fx-error').style.display = ''
  }

  function refreshIcons() {
    if (window.lucide) window.lucide.createIcons()
  }

  // 对局搜索过滤：选手姓名（含占位文案）/ 场次号命中即保留；轮空随分区展示不过滤
  function matchQuery(f, q) {
    if (String(f.match_no || '').indexOf(q) >= 0) return true
    var names = (f.players || []).map(function (p) { return p.name || '' }).concat(f.placeholders || [])
    return names.some(function (n) { return n.toLowerCase().indexOf(q) >= 0 })
  }

  function render(d) {
    LAST_DATA = d
    var comp = d.competition || {}
    COMP = comp
    var participants = d.participants || []
    var fixtures = d.fixtures || []

    el('fx-name').textContent = (comp.name || '比赛') + ' · 对阵列表'
    var sub = []
    if (comp.start_date || comp.end_date) sub.push((comp.start_date || '未定') + ' 至 ' + (comp.end_date || '未定'))
    if (comp.venue) sub.push(comp.venue)
    el('fx-subtitle').textContent = sub.join(' · ')
    document.title = (comp.name || '比赛') + '对阵 - 台球协会'
    el('fx-back').href = './competition-detail.html?id=' + encodeURIComponent(comp._id || compId())

    // 名单区：未抽签平铺报名 chips；抽签完成后改展示晋级名单（每组前 N 名，紧凑一行一组），
    // 详细积分排名见下方「小组积分榜 · 晋级名单」分区
    var chipsHtml = function (list) {
      return list.map(function (p) { return '<span class="fx-chip">' + U.escapeHtml(p.name) + '</span>' }).join('')
    }
    var free = isFree(comp)
    var rr = isRR(comp)
    var ko = isKO(comp)
    var bracket = isBracket(comp)
    var globalBoard = isGlobalBoard(comp)
    // 自由约赛/循环赛名单始终平铺（不分组不晋级）
    var roster = (free || rr) ? null : groupRosterOf(fixtures, participants)
    var drawn = !!(roster && participants.length)
    var standings0 = d.group_standings || []
    el('fx-part-title').textContent = (free || rr)
      ? '报名名单（' + participants.length + ' 人）'
      : (drawn ? '晋级名单' : '报名名单（' + participants.length + ' 人）')
    var rosterHtml
    if (free || rr) {
      rosterHtml = participants.length
        ? '<div class="fx-chips">' + chipsHtml(participants) + '</div>'
        : '<div class="fx-empty-inline">暂无报名</div>'
      rosterHtml += '<div class="fx-format">' + U.escapeHtml(formatDesc(comp, participants.length) || '') + '</div>'
      el('fx-roster').innerHTML = rosterHtml
      el('fx-part-section').style.display = ''
    } else if (drawn) {
      rosterHtml = standings0.length
        ? '<div class="fx-advsum">' + standings0.map(function (g) {
            var names
            if (g.complete || g.played_matches) {
              names = g.rows.slice(0, g.advance).map(function (p) {
                return '<span class="fx-chip' + (g.complete ? ' fx-chip--adv' : '') + '">' + U.escapeHtml(p.name) + '</span>'
              }).join('') + (g.complete ? '' : '<span class="fx-advsum-tbd">暂列</span>')
            } else {
              names = '<span class="fx-advsum-tbd">待定</span>'
            }
            return '<div class="fx-advsum-row"><span class="fx-advsum-g">' + U.escapeHtml(g.group_no) + '组</span>' +
              '<span class="fx-advsum-names">' + names + '</span></div>'
          }).join('') + '</div>'
        : '<div class="fx-empty-inline">暂无小组数据</div>'
    } else {
      rosterHtml = participants.length
        ? '<div class="fx-chips">' + chipsHtml(participants) + '</div>'
        : '<div class="fx-empty-inline">暂无报名</div>'
    }
    // 赛制说明（自由约赛/循环赛分支已内联说明，避免重复）
    var fd = formatDesc(comp, participants.length)
    if (fd && !(free || rr)) rosterHtml += '<div class="fx-format">赛制：' + U.escapeHtml(fd) + '</div>'
    if (!(free || rr)) {
      el('fx-roster').innerHTML = rosterHtml
      el('fx-part-section').style.display = ''
    }

    // 抽签按钮状态：完整签表赛制首抽后禁用；逐轮制可逐轮补抽
    var gk = isGK(comp)
    var drawBtn = el('fx-draw-btn')
    // 自由循环约赛：隐藏抽签/重抽/抽签条件按钮（不抽签、不排期）
    if (free) {
      drawBtn.style.display = 'none'
      var rb0 = el('fx-redraw-btn'); if (rb0) rb0.style.display = 'none'
      var dc0 = el('fx-drawcfg-btn'); if (dc0) dc0.style.display = 'none'
    }
    if (drawBtn && !free) {
      var groupSize = comp.game_type === 'nine_ball' ? 3 : 2
      var maxRound = fixtures.reduce(function (mx, f) { return Math.max(mx, f.round || 0) }, 0)
      var drawLabel = '开始抽签'
      var drawDisabled = participants.length < groupSize
      if (gk) {
        if (maxRound > 0) { drawLabel = '签表已生成'; drawDisabled = true } else { drawLabel = '小组抽签' }
      } else if (rr) {
        drawLabel = maxRound > 0 ? '对阵已生成' : '循环赛排阵'
        if (maxRound > 0) drawDisabled = true
      } else if (ko) {
        drawLabel = maxRound > 0 ? '签表已生成' : '淘汰赛抽签'
        if (maxRound > 0) drawDisabled = true
      } else if (fixtures.length) {
        drawLabel = '抽下一轮'
      }
      el('fx-draw-label').textContent = drawLabel
      drawBtn.disabled = drawDisabled
    }
    // 重抽按钮：完整签表赛制须全部对阵未开打（清空重建）；逐轮制须最新一轮未开打
    var redrawBtn = el('fx-redraw-btn')
    if (redrawBtn && !free) {
      var canRedraw = maxRound > 0 && (bracket
        ? fixtures.every(function (f) { return !f.match_id })
        : fixtures.filter(function (f) { return f.round === maxRound }).every(function (f) { return !f.match_id }))
      redrawBtn.style.display = fixtures.length ? '' : 'none'
      redrawBtn.disabled = !canRedraw
      el('fx-redraw-label').textContent = bracket ? '重新抽签' : '重抽本轮'
    }
    // 抽签条件入口：仅小组赛制（条件按组别/半区生效）
    var drawcfgBtn = el('fx-drawcfg-btn')
    if (drawcfgBtn) drawcfgBtn.style.display = gk ? '' : 'none'

    // 积分榜：自由约赛/循环赛=全局积分榜（无晋级/无调整）；小组赛制=小组积分榜·晋级名单
    var compDone0 = !!(comp.end_date && todayStr() > comp.end_date)
    var standings = d.group_standings || []
    if (globalBoard && standings.length) {
      el('fx-adv').innerHTML = standings.map(function (g) {
        var rowsHtml = g.rows.map(function (p, i) {
          return '<div class="fx-stand-row">' +
            '<span class="fx-stand-rank">' + (i + 1) + '</span>' +
            '<span class="fx-stand-name">' + U.escapeHtml(p.name) + '</span>' +
            '<span class="fx-stand-stat">' + p.wins + ' 胜 · 净' + (p.net >= 0 ? '+' : '') + p.net + ' · ' + p.played + ' 场</span></div>'
        }).join('')
        var meta = g.complete
          ? '循环已完赛'
          : '已赛 ' + g.played_matches + ' 场（全员循环共 ' + g.total_matches + ' 场）'
        return '<div class="fx-stand-card">' +
          '<div class="fx-stand-head"><span class="fx-stand-title">全员排名</span>' +
          '<span class="fx-stand-meta">' + meta + '</span></div>' +
          '<div class="fx-stand-rows">' + rowsHtml + '</div></div>'
      }).join('')
      el('fx-adv-section').style.display = ''
      var advTitle = document.getElementById('fx-adv-title')
      if (advTitle) advTitle.textContent = free ? '循环约赛积分榜' : '循环赛积分榜'
    } else if (gk && standings.length) {
      el('fx-adv').innerHTML = standings.map(function (g) {
        var chipOf = function (i) {
          if (!g.complete && !g.played_matches) return ''
          if (i < g.advance) {
            return g.complete
              ? '<span class="fx-stand-chip">' + (g.overridden ? '晋级 · 手动' : '晋级') + '</span>'
              : '<span class="fx-stand-chip is-provisional">暂列</span>'
          }
          return ''
        }
        var rowsHtml = g.rows.map(function (p, i) {
          return '<div class="fx-stand-row' + (i < g.advance && (g.complete || g.played_matches) ? ' is-adv' : '') + '">' +
            '<span class="fx-stand-rank">' + (i + 1) + '</span>' +
            '<span class="fx-stand-name">' + U.escapeHtml(p.name) + '</span>' +
            '<span class="fx-stand-stat">' + p.wins + ' 胜 · 净' + (p.net >= 0 ? '+' : '') + p.net + '</span>' +
            chipOf(i) + '</div>'
        }).join('')
        var meta = g.complete ? '小组赛已完赛' : (g.played_matches ? '进行中 ' + g.played_matches + '/' + g.total_matches + ' 场' : '尚未开赛')
        var editBtn = (g.complete && !compDone0)
          ? '<button class="fx-adv-edit" type="button" data-group="' + U.escapeHtml(g.group_no) + '"><i data-lucide="pencil"></i>调整晋级</button>'
          : ''
        return '<div class="fx-stand-card">' +
          '<div class="fx-stand-head"><span class="fx-stand-title">' + U.escapeHtml(g.group_no) + '组</span>' +
          '<span class="fx-stand-meta">' + meta + '</span>' + editBtn + '</div>' +
          '<div class="fx-stand-rows">' + rowsHtml + '</div></div>'
      }).join('')
      el('fx-adv-section').style.display = ''
    } else {
      el('fx-adv-section').style.display = 'none'
    }

    // 比赛日（自由循环约赛无排期，整区隐藏）
    var daysSection = document.getElementById('fx-days-section')
    if (daysSection && free) daysSection.style.display = 'none'
    var days = comp.match_days || []
    if (!free && days.length) {
      var tables = Number(comp.table_count) > 0 ? Number(comp.table_count) : 4
      el('fx-days').innerHTML = days.map(function (d0) {
        return '<div class="fx-day-row"><span class="fx-day-date">' + U.escapeHtml(d0.date) + '</span>' +
          '<span class="fx-day-desc">' + U.escapeHtml(d0.start_time) + ' 起 · 每场 ' + d0.slot_minutes + ' 分钟 · ' + d0.slot_count + ' 场</span></div>'
      }).join('') + '<div class="fx-day-row"><span class="fx-day-date">同时开赛</span>' +
        '<span class="fx-day-desc">' + tables + ' 个球台 · 每台每日约 ' + (days[0].slot_count || 3) + ' 场</span></div>'
      el('fx-days-section').style.display = ''
    }

    // 对阵：无记录（自由约赛=还没有约赛对局；传统赛制=尚未抽签）
    if (!fixtures.length) {
      var emptyEl = el('fx-empty')
      if (free) emptyEl.textContent = '还没有约赛记录，请约好对手后由裁判/管理员创建对局并关联本比赛'
      emptyEl.style.display = ''
      el('fx-search-bar').style.display = 'none'
      refreshIcons()
      return
    }
    el('fx-search-bar').style.display = ''

    // 赛程进度（自由约赛不显示待排期告警）
    var real = fixtures.filter(function (f) { return f.status !== 'bye' })
    if (real.length) {
      var done = real.filter(function (f) { return f.match_status === 'done' }).length
      var live = real.filter(function (f) { return f.match_status === 'ongoing' }).length
      var unscheduled = free ? 0 : real.filter(function (f) { return !f.match_id && !f.slot_at }).length
      el('fx-progress').innerHTML = '共 <b>' + real.length + '</b> 场 · 已结束 <b>' + done + '</b> · 进行中 <b>' + live + '</b> · 预告 <b>' + (real.length - done - live) + '</b>' +
        (unscheduled ? '<span class="warn">（' + unscheduled + ' 场待排期）</span>' : '')
      el('fx-progress').style.display = ''
    }

    // 搜索过滤：仅影响对阵卡片展示；抽签门控/赛程进度/名单分组仍按完整对阵计算
    var q = QUERY.trim().toLowerCase()
    var view = q ? fixtures.filter(function (f) { return f.status === 'bye' || matchQuery(f, q) }) : fixtures
    var hitCount = q ? view.filter(function (f) { return f.status !== 'bye' }).length : 0
    el('fx-search-count').textContent = q ? '命中 ' + hitCount + ' 场' : ''

    // 分区：GK = 小组赛合并单分区（按时间排序，不再按组区分）/ 淘汰赛按轮；rounds = 按轮
    var sections = new Map()
    view.forEach(function (f) {
      var key, title, order
      if (gk && f.stage === 'qualifier') {
        key = 'qualifier'
        title = '附加赛'
        order = 0
      } else if (gk && f.stage === 'group') {
        key = 'group_all'
        title = '小组赛'
        order = 1
      } else if (gk) {
        key = 'ko_' + f.round
        title = '淘汰赛 · ' + (STAGE_LABEL[f.stage] || ('第' + f.round + '轮'))
        order = 100 + f.round
      } else if (free) {
        key = 'free_all'
        title = '约赛记录'
        order = 1
      } else {
        key = 'round_' + f.round
        title = '第 ' + f.round + ' 轮'
        order = f.round
      }
      if (!sections.has(key)) sections.set(key, { title: title, order: order, byes: [], items: [] })
      var sec = sections.get(key)
      if (f.status === 'bye') {
        sec.byes.push(U.escapeHtml((f.players[0] && f.players[0].name) || (f.placeholders || [])[0] || ''))
      } else {
        sec.items.push(f)
      }
    })

    var compDone = !!(comp.end_date && todayStr() > comp.end_date)
    FX_BY_ID = {}
    fixtures.forEach(function (f) { FX_BY_ID[f._id] = f })

    // 多选观看联动：入口仅在进行中对局 >0 时展示；所选对局结束/移除自动出选；
    // 多选模式下进行中对局清零自动退出（在卡片渲染前处理，重渲染自然去掉选中态）
    var liveCount = fixtures.filter(function (f) { return f.match_status === 'ongoing' }).length
    var multiBtn = el('fx-multi-btn')
    if (multiBtn) multiBtn.style.display = liveCount > 0 ? '' : 'none'
    var selChanged = false
    var liveIds = {}
    fixtures.forEach(function (f) { if (f.match_status === 'ongoing') liveIds[f._id] = true })
    Object.keys(MW.sel).forEach(function (id) {
      if (!liveIds[id]) { delete MW.sel[id]; selChanged = true }
    })
    if (MW.mode && !liveCount) {
      exitMwMode(false)
      U.toast('进行中的对局已全部结束', 'success')
    } else if (selChanged) {
      paintMwBar()
    }

    var nonEmpty = [...sections.values()].filter(function (sec) { return sec.items.length || sec.byes.length })
    var html = nonEmpty.sort(function (a, b) { return a.order - b.order }).map(function (sec) {
      var dayMap = new Map()
      // 按排期顺序排序（时间→台号→场次），日期分组随之按时间先后呈现，时间待定在最后
      sec.items.slice().sort(cmpSched).forEach(function (f) {
        var key = f.slot_at ? U.fmtDate(f.slot_at) : '时间待定'
        if (!dayMap.has(key)) dayMap.set(key, [])
        dayMap.get(key).push(f)
      })
      var dayHtml = [...dayMap.entries()].map(function ([day, items]) {
        var cards = items.map(function (f) {
          var st = statusOf(f)
          var race = raceOf(fixtures, comp, f)
          // 选手+比分行：比分随选手同序展示在右侧，领先侧（唯一最高分）高亮；
          // 淘汰赛占位：选手未填充时展示槽位文案（A组第1名 / 第49场胜者），赛况推进后自动替换实名
          var playersRow
          if ((f.players || []).length) {
            var nums = parseScores(f.score_text, f.players.length)
            var leadIdx = -1
            if (nums) {
              var max = Math.max.apply(null, nums.map(function (n) { return n.num }))
              var leaders = nums.map(function (n, i) { return n.num === max ? i : -1 }).filter(function (i) { return i >= 0 })
              if (leaders.length === 1) leadIdx = leaders[0]
            }
            var sidesHtml = f.players.map(function (p, i) {
              return (i ? '<span class="fx-vs">vs</span>' : '') +
                '<span class="fx-side' + (i === leadIdx ? ' is-lead' : '') + '">' + U.escapeHtml(p.name) + '</span>'
            }).join('')
            var scoreHtml = nums
              ? '<span class="fx-score' + (st.cls === 'done' ? ' fx-score--done' : '') + '">' + nums.map(function (n, i) {
                  return (i ? '<span class="fx-score-sep">:</span>' : '') +
                    '<span class="fx-score-num' + (i === leadIdx ? ' is-lead' : '') + '">' + n.text + '</span>'
                }).join('') + '</span>'
              : ''
            playersRow = '<div class="fx-players"><div class="fx-sides">' + sidesHtml + '</div>' + scoreHtml + '</div>'
          } else {
            var phHtml = (f.placeholders || []).map(function (t) { return '<span class="fx-ph">' + U.escapeHtml(t) + '</span>' }).join('<span class="fx-vs">vs</span>')
            playersRow = '<div class="fx-players fx-players--ph"><div class="fx-sides">' + phHtml + '</div></div>'
          }
          var noChip = f.match_no ? '<span class="fx-chip-slot no">No.' + f.match_no + '</span>' : ''
          var stageChip = (gk && f.stage && CARD_STAGE_LABEL[f.stage])
            ? '<span class="fx-chip-slot stage">' + CARD_STAGE_LABEL[f.stage] + '</span>'
            : ''
          var groupChip = (gk && f.stage === 'group' && f.group_no)
            ? '<span class="fx-chip-slot group">' + U.escapeHtml(f.group_no) + '组</span>'
            : ''
          var slotChips = f.slot_at
            ? '<span class="fx-chip-slot date">' + fmtDay(f.slot_at) + '</span>' +
              '<span class="fx-chip-slot time">' + fmtClock(f.slot_at) + '</span>' +
              (f.table_no ? '<span class="fx-chip-slot table">' + f.table_no + '号台</span>' : '') +
              (f.session_no ? '<span class="fx-chip-slot session">第' + f.session_no + '场</span>' : '')
            : '<span class="fx-chip-slot tbd">时间待定</span>'
          var teamChips = teamChipsOf(f)
          var teamHtml = teamChips.length
            ? '<div class="fx-teams">' + teamChips.map(function (c) { return '<span class="fx-team">' + U.escapeHtml(c) + '</span>' }).join('') + '</div>'
            : ''
          // 作废备注条
          var voidHtml = (st.cls === 'void' && f.void_remark)
            ? '<div class="fx-void-remark">作废原因：' + U.escapeHtml(f.void_remark) + '</div>'
            : ''
          // 操作区：预告态可调整排序；进行中/已结束且未完成的比赛可作废（已作废不再显示）
          var ops = []
          if (st.cls === 'pending' && !compDone) {
            ops.push('<button class="fx-resched" type="button" data-fixture-id="' + U.escapeHtml(f._id) + '">调整排序</button>')
          }
          if ((st.cls === 'live' || st.cls === 'done') && !compDone && f.match_id) {
            ops.push('<button class="fx-void" type="button" data-void-id="' + U.escapeHtml(f._id) + '">作废</button>')
          }
          var opsHtml = ops.length ? '<div class="fx-card-ops">' + ops.join('') + '</div>' : ''
          return '<div class="fx-card' + (st.cls === 'live' ? ' is-live' : '') + (st.cls === 'void' ? ' is-void' : '') +
            ((st.cls === 'live' && MW.sel[f._id]) ? ' is-selected' : '') + '" data-fxid="' + U.escapeHtml(f._id) + '">' +
            (st.cls === 'live' ? '<span class="fx-check"></span>' : '') +
            '<div class="fx-card-head"><div class="fx-card-tags">' + noChip + stageChip + groupChip + '</div>' +
            '<span class="fx-status ' + st.cls + '">' + st.text + '</span></div>' +
            '<div class="fx-card-chips">' + slotChips + (race ? '<span class="fx-race">' + race + '</span>' : '') + '</div>' +
            playersRow + teamHtml + voidHtml + opsHtml + '</div>'
        }).join('')
        return '<div class="fx-day-group"><div class="fx-day-label">' + day + '</div><div class="fx-grid">' + cards + '</div></div>'
      }).join('')
      var byeHtml = sec.byes.length ? '<div class="fx-bye">轮空：' + sec.byes.join('、') + '</div>' : ''
      return '<section class="section"><div class="section-eyebrow">' + sec.title + '</div>' + byeHtml + dayHtml + '</section>'
    }).join('')

    el('fx-rounds').innerHTML = html ||
      '<div class="fx-empty-box">未找到与「' + U.escapeHtml(QUERY.trim()) + '」相关的对局</div>'
    refreshIcons()
  }

  // ---------- 多选观看：多场进行中对局 → 同时观看看板 ----------
  function enterMwMode() {
    var hasLive = Object.keys(FX_BY_ID).some(function (id) { return FX_BY_ID[id].match_status === 'ongoing' })
    if (!hasLive) {
      U.toast('当前没有进行中的对局', 'error')
      return
    }
    MW.mode = true
    MW.sel = {}
    document.body.classList.add('fx-mw-mode')
    el('fx-mw-bar').style.display = ''
    paintMwBar()
  }

  // 退出多选模式：clear=true 同时清空已选（渲染流程内调用 false，选中态随卡片重渲染自然消失）
  function exitMwMode(clear) {
    MW.mode = false
    if (clear) {
      MW.sel = {}
      var grid = el('fx-rounds')
      if (grid) grid.querySelectorAll('.fx-card.is-selected').forEach(function (c) { c.classList.remove('is-selected') })
    }
    document.body.classList.remove('fx-mw-mode')
    el('fx-mw-bar').style.display = 'none'
    paintMwBar()
  }

  function paintMwBar() {
    var n = Object.keys(MW.sel).length
    el('fx-mw-count').textContent = '已选 ' + n + ' 场'
    el('fx-mw-go').disabled = n === 0
  }

  function toggleMwSel(fxid) {
    if (MW.sel[fxid]) delete MW.sel[fxid]
    else MW.sel[fxid] = true
    var card = null
    el('fx-rounds').querySelectorAll('.fx-card[data-fxid]').forEach(function (c) {
      if (c.getAttribute('data-fxid') === fxid) card = c
    })
    if (card) card.classList.toggle('is-selected', !!MW.sel[fxid])
    paintMwBar()
  }

  function goMultiWatch() {
    var ids = Object.keys(MW.sel)
    if (!ids.length) return
    location.href = './multi-watch.html?cid=' + encodeURIComponent(compId()) + '&fix=' + encodeURIComponent(ids.join(','))
  }

  function onMwCardClick(ev) {
    if (!MW.mode) return
    // 「调整排序」按钮（预告卡）不在多选范围，不受影响
    if (ev.target.closest('.fx-resched')) return
    var card = ev.target.closest('.fx-card[data-fxid]')
    if (!card) return
    var f = FX_BY_ID[card.getAttribute('data-fxid')]
    if (!f || f.match_status !== 'ongoing') {
      U.toast('仅进行中的对局可加入观看', 'error')
      return
    }
    toggleMwSel(f._id)
  }

  async function load() {
    var id = compId()
    if (!id) {
      showError('缺少比赛参数')
      return
    }
    try {
      var d = await window.AppCloud.call('getFixtures', { competition_id: id })
      render(d || {})
    } catch (e) {
      showError(e.message || '加载失败，请稍后重试')
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    U.fixNav('competitions')
    U.mountCloudBar(load)
    if (window.CompAdmin) {
      window.CompAdmin.init({
        getComp: function () { return COMP },
        onChanged: load
      })
    }
    el('fx-retry').addEventListener('click', function () {
      el('fx-error').style.display = 'none'
      load()
    })
    // 对局搜索：输入即过滤（复用最近数据重渲染，不重复请求云端）
    el('fx-search').addEventListener('input', function (ev) {
      QUERY = ev.target.value || ''
      if (LAST_DATA) render(LAST_DATA)
    })
    // 多选观看：入口按钮 / 底部操作条 / 卡片点选（仅进行中对局）
    el('fx-multi-btn').addEventListener('click', enterMwMode)
    el('fx-mw-go').addEventListener('click', goMultiWatch)
    el('fx-mw-cancel').addEventListener('click', function () { exitMwMode(true) })
    el('fx-rounds').addEventListener('click', onMwCardClick)
    // 对局卡片「调整排序」（扫码鉴权由 CompAdmin 处理）
    el('fx-rounds').addEventListener('click', function (ev) {
      var btn = ev.target.closest('.fx-resched')
      if (!btn || !window.CompAdmin || typeof window.CompAdmin.openReorder !== 'function') return
      var f = FX_BY_ID[btn.getAttribute('data-fixture-id')]
      if (f) window.CompAdmin.openReorder(f)
    })
    // 对局卡片「作废」（扫码鉴权由 CompAdmin 处理，备注必填在弹窗内校验）
    el('fx-rounds').addEventListener('click', function (ev) {
      var btn = ev.target.closest('.fx-void')
      if (!btn || !window.CompAdmin || typeof window.CompAdmin.openVoid !== 'function') return
      var f = FX_BY_ID[btn.getAttribute('data-void-id')]
      if (f) window.CompAdmin.openVoid(f)
    })
    // 晋级名单「调整晋级」（扫码鉴权由 CompAdmin 处理）
    el('fx-adv').addEventListener('click', function (ev) {
      var btn = ev.target.closest('.fx-adv-edit')
      if (!btn || !window.CompAdmin || typeof window.CompAdmin.openAdvance !== 'function') return
      window.CompAdmin.openAdvance(btn.getAttribute('data-group'))
    })
    load()
  })
})()
