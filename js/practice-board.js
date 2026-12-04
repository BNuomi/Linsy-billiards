/*
 * 练球球形图画板（云端同步需 practice_admin 授权）
 * - 竖向球桌画布（背景图旋转 90° 绘制），顶部 170px 控件区（球台之外）
 * - 侧栏球子拖放摆放 / 画布内拖动 / 双击删除
 * - 线条工具：实线 / 虚线 / 箭头，颜色可选；已画线条可平移、拖端点改长度
 * - 画笔工具：自由手绘笔迹（圆头折线），可选色、整体平移、双击删除、撤销
 * - 击球点控件：放大母球 + 虚线分上中下，固定位置不可拖动，点按/滑动设打点
 * - 力量条 / 杆速条控件：轨道点击/拖动调值，左侧标签区拖动换位；控件截图时一并包含
 * - 选中元素删除 / 旋转；撤销 / 清空 / 保存截图；最新 5 张截图以 IndexedDB 持久化
 */
window.PracticeBoard = (function () {
  var LOGICAL_W = 720
  var TABLE_H = 1290 // 与裁剪后球桌区域（旋转）同比例
  var TOP_PAD = 254 // 画布顶部控件区（击球点 / 力量条 / 杆速条），球台之外
  var LOGICAL_H = TOP_PAD + TABLE_H
  /* 背景图球桌裁剪区域（原图 2848×1600 中量取），去掉四周大片绿边 */
  var SRC = { x: 360, y: 265, w: 2130, h: 1190 }
  /* 球子大小档位：整体上移一档（原「大」21 作为「小」，新增 中25 / 大29） */
  var BALL_SIZES = [
    { key: 's', label: '小', r: 21 },
    { key: 'm', label: '中', r: 25 },
    { key: 'l', label: '大', r: 29 }
  ]
  var LINE_W = 4
  var HP_R = 48 // 击球点控件母球半径
  var SHOT_KEY = 'practice-board-shots-v1'
  var STATE_KEY = 'practice-board-state-v1'
  var SKILL_SEL_KEY = 'practice-board-skill-ids-v1'
  var MAX_SKILL_LINKS = 5
  var STATE_VER = 3 // v2：顶部控件区 170；v3：控件区加高至 254（新增杆速条），球/线 y 坐标随控件区高度迁移
  var MAX_SHOTS = 5
  var shots = [], shotDb = null, shotsReady = false, shotBusy = false
  var viewerShots = [], viewerIndex = 0, viewerReturnFocus = null, viewerOverflow = ''

  /* 中八球配色：0=母球，1-7 全色，8 黑，9-15 花色（同 1-7 色） */
  var BALL_DEFS = [
    { num: 0, color: '#f6f6f0' },
    { num: 1, color: '#f7c948' }, { num: 2, color: '#2563eb' },
    { num: 3, color: '#dc2626' }, { num: 4, color: '#7c3aed' },
    { num: 5, color: '#f97316' }, { num: 6, color: '#16a34a' },
    { num: 7, color: '#7c4a2d' }, { num: 8, color: '#171717' },
    { num: 9, color: '#f7c948' }, { num: 10, color: '#2563eb' },
    { num: 11, color: '#dc2626' }, { num: 12, color: '#7c3aed' },
    { num: 13, color: '#f97316' }, { num: 14, color: '#16a34a' },
    { num: 15, color: '#7c4a2d' }
  ]
  var LINE_COLORS = ['#ffffff', '#fde047', '#f87171', '#60a5fa']
  var TOOL_LINE_TYPES = { line: 1, dash: 1, arrow: 1 }

  var canvas, ctx, bgImg = null
  var state = {
    balls: [], lines: [], tool: 'move', lineColor: LINE_COLORS[0], ballSize: 'm', selected: null,
    hitpoint: { x: 100, y: 127, px: 0, py: 0 }, // 击球点控件（位置固定，px,py 归一化 -1..1，0=正中心）
    power: { x: 215, y: 47, w: 490, h: 76, value: 50 }, // 力量条控件（0-100）
    speed: { x: 215, y: 131, w: 490, h: 76, value: 50 } // 杆速条控件（0-100）
  }
  var undoStack = []
  var drag = null // {kind:'ball',id,dx,dy,moved} | {kind:'line',x1,y1,x2,y2}
  var placing = null // {num, ghost, moved}
  var idSeq = 1

  function toast(msg, type) {
    if (window.AppUI && window.AppUI.toast) window.AppUI.toast(msg, type)
  }

  function ballR() {
    for (var i = 0; i < BALL_SIZES.length; i++) {
      if (BALL_SIZES[i].key === state.ballSize) return BALL_SIZES[i].r
    }
    return BALL_SIZES[1].r
  }

  /* ── 持久化 ── */
  function saveState() {
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify({
        v: STATE_VER,
        balls: state.balls, lines: state.lines, ballSize: state.ballSize,
        hitpoint: state.hitpoint, power: state.power, speed: state.speed
      }))
    } catch (e) {}
  }
  function loadState() {
    try {
      var s = JSON.parse(localStorage.getItem(STATE_KEY) || 'null')
      if (!s || !Array.isArray(s.balls) || !Array.isArray(s.lines)) return
      if (s.v !== STATE_VER) {
        /* 旧版坐标迁移：v1（无控件区）→ 当前 +TOP_PAD；v2（控件区 170）→ 当前 +TOP_PAD-170 */
        var dy = TOP_PAD - (s.v === 2 ? 170 : 0)
        s.balls.forEach(function (b) { b.y += dy })
        s.lines.forEach(function (l) {
          if (l.type === 'pen') {
            ;(l.points || []).forEach(function (pt) { pt.y += dy })
            return
          }
          l.y1 += dy; l.y2 += dy
        })
      }
      state.balls = s.balls
      state.lines = s.lines
      if (s.ballSize === 's' || s.ballSize === 'm' || s.ballSize === 'l') state.ballSize = s.ballSize
      if (s.hitpoint && typeof s.hitpoint.px === 'number') {
        /* 仅恢复打点值：母球位置固定不可拖动（v20261103b 起） */
        state.hitpoint.px = s.hitpoint.px
        state.hitpoint.py = typeof s.hitpoint.py === 'number' ? s.hitpoint.py : 0
      }
      if (s.power && typeof s.power.x === 'number') state.power = s.power
      if (s.speed && typeof s.speed.x === 'number') state.speed = s.speed
      s.balls.forEach(function (b) { if (b.id >= idSeq) idSeq = b.id + 1 })
      s.lines.forEach(function (l) { if (l.id >= idSeq) idSeq = l.id + 1 })
    } catch (e) {}
  }

  /* ── 撤销 ── */
  function snapshot() {
    undoStack.push(JSON.stringify({ balls: state.balls, lines: state.lines }))
    if (undoStack.length > 50) undoStack.shift()
  }
  function undo() {
    var prev = undoStack.pop()
    if (!prev) { toast('没有可撤销的操作'); return }
    var s = JSON.parse(prev)
    state.balls = s.balls
    state.lines = s.lines
    state.selected = null
    saveState()
    render()
  }

  /* ── 绘制 ── */
  function drawBackground(c) {
    c.fillStyle = '#0d3a1e'
    c.fillRect(0, 0, LOGICAL_W, LOGICAL_H)
    if (!bgImg) return
    c.save()
    c.translate(LOGICAL_W / 2, TOP_PAD + TABLE_H / 2)
    c.rotate(Math.PI / 2)
    c.drawImage(bgImg, SRC.x, SRC.y, SRC.w, SRC.h, -TABLE_H / 2, -LOGICAL_W / 2, TABLE_H, LOGICAL_W)
    c.restore()
  }

  function drawLine(c, l, highlight) {
    if (l.type === 'pen') { drawPenStroke(c, l, highlight); return }
    c.save()
    c.strokeStyle = l.color
    c.lineWidth = LINE_W
    c.lineCap = 'round'
    if (l.type === 'dash') c.setLineDash([12, 9])
    if (highlight) {
      c.shadowColor = l.color
      c.shadowBlur = 8
      c.lineWidth = LINE_W + 1.5
    }
    c.beginPath()
    c.moveTo(l.x1, l.y1)
    c.lineTo(l.x2, l.y2)
    c.stroke()
    c.setLineDash([])
    if (l.type === 'arrow') {
      var ang = Math.atan2(l.y2 - l.y1, l.x2 - l.x1)
      var hl = 16
      c.beginPath()
      c.moveTo(l.x2, l.y2)
      c.lineTo(l.x2 - hl * Math.cos(ang - 0.42), l.y2 - hl * Math.sin(ang - 0.42))
      c.lineTo(l.x2 - hl * Math.cos(ang + 0.42), l.y2 - hl * Math.sin(ang + 0.42))
      c.closePath()
      c.fillStyle = l.color
      c.fill()
    }
    if (highlight) {
      /* 选中态端点手柄：可拖拽改变长度/方向 */
      c.shadowBlur = 0
      ;[[l.x1, l.y1], [l.x2, l.y2]].forEach(function (pt) {
        c.beginPath()
        c.arc(pt[0], pt[1], 6, 0, Math.PI * 2)
        c.fillStyle = '#ffffff'
        c.fill()
        c.strokeStyle = 'rgba(0,0,0,0.45)'
        c.lineWidth = 1.5
        c.stroke()
      })
    }
    c.restore()
  }

  /* 画笔自由笔迹：圆头折线连接采样点；单点退化为圆点；选中态同色光晕（无端点手柄） */
  function drawPenStroke(c, l, highlight) {
    var pts = l.points || []
    if (!pts.length) return
    c.save()
    c.strokeStyle = l.color
    c.fillStyle = l.color
    c.lineWidth = LINE_W
    c.lineCap = 'round'
    c.lineJoin = 'round'
    if (highlight) {
      c.shadowColor = l.color
      c.shadowBlur = 8
      c.lineWidth = LINE_W + 1.5
    }
    if (pts.length === 1) {
      c.beginPath()
      c.arc(pts[0].x, pts[0].y, LINE_W / 2, 0, Math.PI * 2)
      c.fill()
    } else {
      c.beginPath()
      c.moveTo(pts[0].x, pts[0].y)
      for (var i = 1; i < pts.length; i++) c.lineTo(pts[i].x, pts[i].y)
      c.stroke()
    }
    c.restore()
  }

  function drawBall(c, num, x, y, highlight, angle) {
    c.save()
    c.translate(x, y)
    c.rotate((angle || 0) * Math.PI / 180)
    c.translate(-x, -y)
    var def = BALL_DEFS[num]
    var stripe = num >= 9
    var R = ballR()
    c.save()
    c.beginPath()
    c.arc(x, y, R, 0, Math.PI * 2)
    c.clip()
    if (num === 0 || stripe) {
      c.fillStyle = '#f6f6f0'
      c.fillRect(x - R, y - R, R * 2, R * 2)
    }
    if (num === 0) {
      c.fillStyle = '#c23b3b'
      c.beginPath()
      c.arc(x, y - R * 0.35, R * 0.14, 0, Math.PI * 2)
      c.fill()
    } else if (stripe) {
      c.fillStyle = def.color
      c.fillRect(x - R, y - R * 0.55, R * 2, R * 1.1)
    } else {
      c.fillStyle = def.color
      c.fillRect(x - R, y - R, R * 2, R * 2)
    }
    /* 球面阴影 */
    var g = c.createRadialGradient(x - R * 0.35, y - R * 0.4, R * 0.15, x, y, R * 1.05)
    g.addColorStop(0, 'rgba(255,255,255,0.34)')
    g.addColorStop(0.45, 'rgba(255,255,255,0)')
    g.addColorStop(1, 'rgba(0,0,0,0.4)')
    c.fillStyle = g
    c.fillRect(x - R, y - R, R * 2, R * 2)
    c.restore()

    if (num > 0) {
      c.beginPath()
      c.arc(x, y, R * 0.5, 0, Math.PI * 2)
      c.fillStyle = '#ffffff'
      c.fill()
      c.fillStyle = '#1d1d1f'
      c.font = '700 ' + (num >= 10 ? R * 0.62 : R * 0.72) + 'px JetBrains Mono, monospace'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.fillText(String(num), x, y + 0.5)
    }

    c.beginPath()
    c.arc(x, y, R, 0, Math.PI * 2)
    c.strokeStyle = 'rgba(0,0,0,0.28)'
    c.lineWidth = 1
    c.stroke()
    if (highlight) {
      c.beginPath()
      c.arc(x, y, R + 3.5, 0, Math.PI * 2)
      c.strokeStyle = '#ffffff'
      c.lineWidth = 2.5
      c.stroke()
    }
    c.restore()
  }

  function rr(c, x, y, w, h, r) {
    c.beginPath()
    c.moveTo(x + r, y)
    c.arcTo(x + w, y, x + w, y + h, r)
    c.arcTo(x + w, y + h, x, y + h, r)
    c.arcTo(x, y + h, x, y, r)
    c.arcTo(x, y, x + w, y, r)
    c.closePath()
  }

  /* 击球点控件：放大的母球，虚线分割上/中/下，红点标记当前打点 */
  function drawHitpoint(c) {
    var hp = state.hitpoint
    var R = HP_R
    c.save()
    c.beginPath()
    c.arc(hp.x, hp.y, R, 0, Math.PI * 2)
    c.clip()
    c.fillStyle = '#f6f6f0'
    c.fillRect(hp.x - R, hp.y - R, R * 2, R * 2)
    var g = c.createRadialGradient(hp.x - R * 0.35, hp.y - R * 0.4, R * 0.15, hp.x, hp.y, R * 1.05)
    g.addColorStop(0, 'rgba(255,255,255,0.34)')
    g.addColorStop(0.45, 'rgba(255,255,255,0)')
    g.addColorStop(1, 'rgba(0,0,0,0.4)')
    c.fillStyle = g
    c.fillRect(hp.x - R, hp.y - R, R * 2, R * 2)
    /* 上中下分割虚线（按弦长截断，不出球面） */
    c.strokeStyle = 'rgba(40,40,40,0.5)'
    c.lineWidth = 2
    c.setLineDash([9, 8])
    ;[-1 / 3, 1 / 3].forEach(function (k) {
      var dy = R * k
      var half = Math.sqrt(R * R - dy * dy)
      c.beginPath()
      c.moveTo(hp.x - half, hp.y + dy)
      c.lineTo(hp.x + half, hp.y + dy)
      c.stroke()
    })
    c.setLineDash([])
    c.restore()

    c.beginPath()
    c.arc(hp.x, hp.y, R, 0, Math.PI * 2)
    c.strokeStyle = 'rgba(255,255,255,0.45)'
    c.lineWidth = 2
    c.stroke()

    /* 当前打点亮标（限制在 0.78R 内，保证亮点不超出球面） */
    var mx = hp.x + hp.px * R * 0.78
    var my = hp.y + hp.py * R * 0.78
    c.beginPath()
    c.arc(mx, my, 8, 0, Math.PI * 2)
    c.fillStyle = '#dc2626'
    c.fill()
    c.strokeStyle = '#ffffff'
    c.lineWidth = 2.5
    c.stroke()

    c.fillStyle = 'rgba(255,255,255,0.8)'
    c.font = '600 20px "PingFang SC", "Microsoft YaHei", sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText('击球点', hp.x, hp.y + R + 22)
  }

  /* 仪表条轨道几何（绘制与命中共用；力量/杆速条复用） */
  function meterTrack(m) {
    return { x0: m.x + 64, x1: m.x + m.w - 72, cy: m.y + m.h / 2, h: 16 }
  }

  /* 仪表条控件（力量条 / 杆速条）：左侧标签区为移动手柄，轨道区点击/拖动调值 */
  function drawMeterBar(c, m, label) {
    var t = meterTrack(m)
    c.save()
    rr(c, m.x, m.y, m.w, m.h, 14)
    c.fillStyle = 'rgba(0,0,0,0.38)'
    c.fill()
    c.strokeStyle = 'rgba(255,255,255,0.16)'
    c.lineWidth = 1.5
    c.stroke()

    c.fillStyle = 'rgba(255,255,255,0.85)'
    c.font = '700 22px "PingFang SC", "Microsoft YaHei", sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(label, m.x + 32, m.y + m.h / 2)

    rr(c, t.x0, t.cy - t.h / 2, t.x1 - t.x0, t.h, t.h / 2)
    c.fillStyle = 'rgba(255,255,255,0.18)'
    c.fill()
    var fw = (t.x1 - t.x0) * m.value / 100
    if (fw > 1) {
      var g = c.createLinearGradient(t.x0, 0, t.x1, 0)
      g.addColorStop(0, '#22c55e')
      g.addColorStop(0.55, '#eab308')
      g.addColorStop(1, '#ef4444')
      rr(c, t.x0, t.cy - t.h / 2, fw, t.h, Math.min(t.h / 2, fw / 2))
      c.fillStyle = g
      c.fill()
    }
    c.beginPath()
    c.arc(t.x0 + fw, t.cy, 12, 0, Math.PI * 2)
    c.fillStyle = '#ffffff'
    c.fill()
    c.strokeStyle = 'rgba(0,0,0,0.3)'
    c.lineWidth = 1.5
    c.stroke()

    c.fillStyle = '#ffffff'
    c.font = '700 22px "JetBrains Mono", monospace'
    c.textAlign = 'left'
    c.fillText(m.value + '%', m.x + m.w - 62, m.y + m.h / 2)
    c.restore()
  }

  function paint(c, forExport) {
    c.clearRect(0, 0, LOGICAL_W, LOGICAL_H)
    drawBackground(c)
    state.lines.forEach(function (l) {
      drawLine(c, l, !forExport && state.selected && state.selected.kind === 'line' && state.selected.id === l.id)
    })
    state.balls.forEach(function (b) {
      drawBall(c, b.num, b.x, b.y, !forExport && state.selected && state.selected.kind === 'ball' && state.selected.id === b.id, b.angle)
    })
    if (drag && drag.kind === 'line') {
      drawLine(c, { type: state.tool, color: state.lineColor, x1: drag.x1, y1: drag.y1, x2: drag.x2, y2: drag.y2 }, false)
    }
    if (drag && drag.kind === 'pen') {
      drawPenStroke(c, { type: 'pen', color: state.lineColor, points: drag.points }, false)
    }
    /* 击球点 / 力量条 / 杆速条控件常驻绘制，截图（forExport）时一并包含 */
    drawHitpoint(c)
    drawMeterBar(c, state.power, '力量')
    drawMeterBar(c, state.speed, '杆速')
  }

  function render() {
    renderSelection()
    if (!ctx) return
    ctx.save()
    ctx.setTransform(canvas._dpr, 0, 0, canvas._dpr, 0, 0)
    paint(ctx, false)
    ctx.restore()
    syncColorUI()
  }

  /* 颜色面板高亮：选中线条时跟随该线当前颜色，未选中时跟随新线默认色 state.lineColor */
  function syncColorUI() {
    var hasLineSelected = !!(state.selected && state.selected.kind === 'line')
    var activeColor = state.lineColor
    if (hasLineSelected) {
      var sel = state.lines.filter(function (l) { return l.id === state.selected.id })[0]
      if (sel) activeColor = sel.color
    }
    var colors = document.getElementById('pb-colors')
    if (colors) {
      colors.querySelectorAll('.pb-color').forEach(function (b) {
        b.classList.toggle('is-active', b.title === activeColor)
      })
    }
    var hint = document.getElementById('pb-color-hint')
    if (hint) {
      hint.classList.toggle('is-on', hasLineSelected)
      hint.textContent = hasLineSelected
        ? '已选中一条线条，点击颜色即可更新（支持撤销）'
        : '选择移动工具点选线条后，可在此修改其颜色'
    }
  }

  function selectedElement() {
    if (!state.selected) return null
    var list = state.selected.kind === 'ball' ? state.balls : state.lines
    return list.filter(function (el) { return el.id === state.selected.id })[0] || null
  }
  function elementAngle(el) {
    var angle = state.selected.kind === 'ball' || el.type === 'pen'
      ? (el.angle || 0) : Math.atan2(el.y2 - el.y1, el.x2 - el.x1) * 180 / Math.PI
    return ((angle + 180) % 360 + 360) % 360 - 180
  }
  function renderSelection() {
    var toolbar = document.getElementById('pb-selection')
    var el = selectedElement()
    toolbar.hidden = false
    toolbar.querySelectorAll('button, input').forEach(function (control) { control.disabled = !el })
    if (!el) {
      document.getElementById('pb-selection-label').textContent = '未选中'
      document.getElementById('pb-angle').value = 0
      document.getElementById('pb-angle-value').textContent = '0°'
      return
    }
    document.getElementById('pb-selection-label').textContent = state.selected.kind === 'ball'
      ? (el.num ? el.num + ' 号球' : '母球') : (el.type === 'pen' ? '笔迹' : '线条')
    var angle = Math.round(elementAngle(el))
    document.getElementById('pb-angle').value = angle
    document.getElementById('pb-angle-value').textContent = angle + '°'
  }
  function deleteSelected() {
    if (!selectedElement()) return
    snapshot()
    var id = state.selected.id
    if (state.selected.kind === 'ball') state.balls = state.balls.filter(function (el) { return el.id !== id })
    else state.lines = state.lines.filter(function (el) { return el.id !== id })
    state.selected = null
    saveState()
    render()
  }
  function rotateSelected(degrees) {
    var el = selectedElement()
    if (!el || !degrees) return
    if (state.selected.kind === 'ball') {
      snapshot()
      el.angle = elementAngle(el) + degrees
    } else {
      var pts = el.type === 'pen' ? el.points : [{ x: el.x1, y: el.y1 }, { x: el.x2, y: el.y2 }]
      if (!pts || !pts.length) return
      // 点集质心在旋转后不变，连续正反旋转不会因包围盒变化而漂移。
      var cx = pts.reduce(function (sum, p) { return sum + p.x }, 0) / pts.length
      var cy = pts.reduce(function (sum, p) { return sum + p.y }, 0) / pts.length
      var rad = degrees * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad)
      var rotated = pts.map(function (p) { return { x: cx + (p.x - cx) * cos - (p.y - cy) * sin, y: cy + (p.x - cx) * sin + (p.y - cy) * cos } })
      var xs = rotated.map(function (p) { return p.x }), ys = rotated.map(function (p) { return p.y })
      var minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs)
      var minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys)
      if (maxX - minX > LOGICAL_W || maxY - minY > LOGICAL_H) { toast('旋转后超出画布，请先缩短线条'); renderSelection(); return }
      var dx = minX < 0 ? -minX : (maxX > LOGICAL_W ? LOGICAL_W - maxX : 0)
      var dy = minY < 0 ? -minY : (maxY > LOGICAL_H ? LOGICAL_H - maxY : 0)
      rotated.forEach(function (p) { p.x += dx; p.y += dy })
      snapshot()
      if (el.type === 'pen') { el.points = rotated; el.angle = elementAngle(el) + degrees }
      else { el.x1 = rotated[0].x; el.y1 = rotated[0].y; el.x2 = rotated[1].x; el.y2 = rotated[1].y }
    }
    saveState()
    render()
  }

  /* ── 命中检测 ── */
  function hitBall(x, y) {
    var R = ballR()
    for (var i = state.balls.length - 1; i >= 0; i--) {
      var b = state.balls[i]
      if ((x - b.x) * (x - b.x) + (y - b.y) * (y - b.y) <= (R + 5) * (R + 5)) return b
    }
    return null
  }
  function distToSeg(px, py, x1, y1, x2, y2) {
    var dx = x2 - x1, dy = y2 - y1
    var len2 = dx * dx + dy * dy
    var t = len2 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0
    t = Math.max(0, Math.min(1, t))
    var cx = x1 + t * dx, cy = y1 + t * dy
    return Math.sqrt((px - cx) * (px - cx) + (py - cy) * (py - cy))
  }
  /* 点到画笔笔迹的最短距离（逐段取 min） */
  function distToPen(x, y, l) {
    var pts = l.points || []
    if (!pts.length) return Infinity
    if (pts.length === 1) {
      var dx = x - pts[0].x, dy = y - pts[0].y
      return Math.sqrt(dx * dx + dy * dy)
    }
    var min = Infinity
    for (var i = 0; i < pts.length - 1; i++) {
      var d = distToSeg(x, y, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y)
      if (d < min) min = d
    }
    return min
  }
  function hitLine(x, y) {
    for (var i = state.lines.length - 1; i >= 0; i--) {
      var l = state.lines[i]
      var d = l.type === 'pen' ? distToPen(x, y, l) : distToSeg(x, y, l.x1, l.y1, l.x2, l.y2)
      if (d <= 7) return l
    }
    return null
  }
  /* 命中线条端点手柄（优先选中线，其次全部线；画笔无端点手柄，跳过） */
  function hitLineEndpoint(x, y) {
    function scan(list) {
      for (var i = list.length - 1; i >= 0; i--) {
        var l = list[i]
        if (l.type === 'pen') continue
        if ((x - l.x1) * (x - l.x1) + (y - l.y1) * (y - l.y1) <= 100) return { line: l, end: 1 }
        if ((x - l.x2) * (x - l.x2) + (y - l.y2) * (y - l.y2) <= 100) return { line: l, end: 2 }
      }
      return null
    }
    if (state.selected && state.selected.kind === 'line') {
      var sel = state.lines.filter(function (l) { return l.id === state.selected.id })
      var hit = scan(sel)
      if (hit) return hit
    }
    return scan(state.lines)
  }

  /* 控件命中：击球点母球位置固定，点按/滑动设打点 */
  function hitHitpoint(x, y) {
    var dx = x - state.hitpoint.x, dy = y - state.hitpoint.y
    return dx * dx + dy * dy <= (HP_R + 8) * (HP_R + 8)
  }
  /* 按指针位置设置击打点（归一化并限制在球面 0.78R 内） */
  function setHitpointFromPos(x, y) {
    var hp = state.hitpoint
    var dx = (x - hp.x) / (HP_R * 0.78)
    var dy = (y - hp.y) / (HP_R * 0.78)
    var dl = Math.sqrt(dx * dx + dy * dy)
    if (dl > 1) { dx /= dl; dy /= dl }
    hp.px = Math.round(dx * 100) / 100
    hp.py = Math.round(dy * 100) / 100
  }
  /* 仪表条命中：'move'=左侧标签手柄区拖动换位，'adjust'=轨道区调值（力量/杆速条复用） */
  function hitMeterZone(m, x, y) {
    if (x < m.x || x > m.x + m.w || y < m.y || y > m.y + m.h) return null
    return x < m.x + 56 ? 'move' : 'adjust'
  }
  function setMeterFromX(m, x) {
    var t = meterTrack(m)
    var v = Math.round((x - t.x0) / (t.x1 - t.x0) * 100)
    m.value = Math.max(0, Math.min(100, v))
  }

  function toLogical(e) {
    var r = canvas.getBoundingClientRect()
    return {
      x: (e.clientX - r.left) / r.width * LOGICAL_W,
      y: (e.clientY - r.top) / r.height * LOGICAL_H
    }
  }
  function clampBall(b) {
    var R = ballR()
    b.x = Math.max(R + 1, Math.min(LOGICAL_W - R - 1, b.x))
    b.y = Math.max(TOP_PAD + R + 1, Math.min(LOGICAL_H - R - 1, b.y)) // 球子限制在球台区域（顶部控件区不可放球）
  }
  function clampPoint(p) {
    p.x = Math.max(0, Math.min(LOGICAL_W, p.x))
    p.y = Math.max(0, Math.min(LOGICAL_H, p.y))
  }

  /* ── 画布指针交互 ── */
  function onCanvasDown(e) {
    if (placing) return
    e.preventDefault()
    canvas.setPointerCapture(e.pointerId)
    var p = toLogical(e)
    /* 控件优先：击球点 / 力量条 / 杆速条在任何工具下都可交互 */
    if (hitHitpoint(p.x, p.y)) {
      drag = { kind: 'widget-hp-set' }
      setHitpointFromPos(p.x, p.y)
      render()
      return
    }
    /* 仪表条（力量 / 杆速）：drag.m 直接持有目标条对象引用 */
    var mz = null
    var pz = hitMeterZone(state.power, p.x, p.y)
    if (pz) mz = { m: state.power, z: pz }
    else {
      var sz = hitMeterZone(state.speed, p.x, p.y)
      if (sz) mz = { m: state.speed, z: sz }
    }
    if (mz && mz.z === 'move') {
      drag = { kind: 'widget-meter-move', m: mz.m, dx: mz.m.x - p.x, dy: mz.m.y - p.y, moved: false }
      render()
      return
    }
    if (mz && mz.z === 'adjust') {
      drag = { kind: 'widget-meter-set', m: mz.m }
      setMeterFromX(mz.m, p.x)
      render()
      return
    }
    if (TOOL_LINE_TYPES[state.tool]) {
      drag = { kind: 'line', x1: p.x, y1: p.y, x2: p.x, y2: p.y }
    } else if (state.tool === 'pen') {
      drag = { kind: 'pen', points: [{ x: p.x, y: p.y }] }
    } else {
      var b = hitBall(p.x, p.y)
      if (b) {
        snapshot()
        state.selected = { kind: 'ball', id: b.id }
        drag = { kind: 'ball', id: b.id, dx: b.x - p.x, dy: b.y - p.y, moved: false }
      } else {
        var ep = hitLineEndpoint(p.x, p.y)
        if (ep) {
          snapshot()
          state.selected = { kind: 'line', id: ep.line.id }
          drag = { kind: 'line-end', id: ep.line.id, end: ep.end, moved: false }
        } else {
          var l = hitLine(p.x, p.y)
          if (l) {
            snapshot()
            state.selected = { kind: 'line', id: l.id }
            drag = { kind: 'line-move', id: l.id, sx: p.x, sy: p.y, ox1: l.x1, oy1: l.y1, ox2: l.x2, oy2: l.y2, moved: false }
            /* 画笔平移：快照原始点集，move 时按总位移重设 */
            if (l.type === 'pen') drag.oPts = l.points.map(function (pt) { return { x: pt.x, y: pt.y } })
          } else {
            state.selected = null
          }
        }
      }
    }
    render()
  }
  function onCanvasMove(e) {
    if (!drag) return
    e.preventDefault()
    var p = toLogical(e)
    if (drag.kind === 'widget-hp-set') {
      /* 按住滑动连续微调打点 */
      setHitpointFromPos(p.x, p.y)
    } else if (drag.kind === 'widget-meter-move') {
      var m = drag.m
      m.x = Math.max(0, Math.min(LOGICAL_W - m.w, p.x + drag.dx))
      m.y = Math.max(0, Math.min(LOGICAL_H - m.h, p.y + drag.dy))
      drag.moved = true
    } else if (drag.kind === 'widget-meter-set') {
      setMeterFromX(drag.m, p.x)
    } else if (drag.kind === 'ball') {
      var b = state.balls.filter(function (x) { return x.id === drag.id })[0]
      if (!b) { drag = null; return }
      b.x = p.x + drag.dx
      b.y = p.y + drag.dy
      clampBall(b)
      drag.moved = true
    } else if (drag.kind === 'line-end') {
      var el = state.lines.filter(function (x) { return x.id === drag.id })[0]
      if (!el) { drag = null; return }
      var pt = { x: p.x, y: p.y }
      clampPoint(pt)
      if (drag.end === 1) { el.x1 = pt.x; el.y1 = pt.y } else { el.x2 = pt.x; el.y2 = pt.y }
      drag.moved = true
    } else if (drag.kind === 'line-move') {
      var ml = state.lines.filter(function (x) { return x.id === drag.id })[0]
      if (!ml) { drag = null; return }
      var dx = p.x - drag.sx, dy = p.y - drag.sy
      if (ml.type === 'pen') {
        /* 画笔整体平移：按点集 bounds clamp 位移后从快照重设 */
        var bMinX = Infinity, bMinY = Infinity, bMaxX = -Infinity, bMaxY = -Infinity
        drag.oPts.forEach(function (pt) {
          if (pt.x < bMinX) bMinX = pt.x
          if (pt.x > bMaxX) bMaxX = pt.x
          if (pt.y < bMinY) bMinY = pt.y
          if (pt.y > bMaxY) bMaxY = pt.y
        })
        dx = Math.max(-bMinX, Math.min(LOGICAL_W - bMaxX, dx))
        dy = Math.max(-bMinY, Math.min(LOGICAL_H - bMaxY, dy))
        ml.points = drag.oPts.map(function (pt) { return { x: pt.x + dx, y: pt.y + dy } })
      } else {
        /* 平移后 clamp 到画布内（整线一起限制） */
        var minX = Math.min(drag.ox1, drag.ox2), maxX = Math.max(drag.ox1, drag.ox2)
        var minY = Math.min(drag.oy1, drag.oy2), maxY = Math.max(drag.oy1, drag.oy2)
        dx = Math.max(-minX, Math.min(LOGICAL_W - maxX, dx))
        dy = Math.max(-minY, Math.min(LOGICAL_H - maxY, dy))
        ml.x1 = drag.ox1 + dx; ml.y1 = drag.oy1 + dy
        ml.x2 = drag.ox2 + dx; ml.y2 = drag.oy2 + dy
      }
      drag.moved = true
    } else if (drag.kind === 'pen') {
      /* 画笔采样：距上一点 >3px 才记录，避免点过密 */
      var pts = drag.points
      var lp = pts[pts.length - 1]
      var pdx = p.x - lp.x, pdy = p.y - lp.y
      if (pdx * pdx + pdy * pdy > 9) {
        var np = { x: p.x, y: p.y }
        clampPoint(np)
        pts.push(np)
      }
    } else {
      drag.x2 = p.x
      drag.y2 = p.y
    }
    render()
  }
  function onCanvasUp(e) {
    if (!drag) return
    e.preventDefault()
    if (drag.kind === 'line') {
      var len = Math.sqrt((drag.x2 - drag.x1) * (drag.x2 - drag.x1) + (drag.y2 - drag.y1) * (drag.y2 - drag.y1))
      if (len > 12) {
        snapshot()
        state.lines.push({ id: idSeq++, type: state.tool, color: state.lineColor, x1: drag.x1, y1: drag.y1, x2: drag.x2, y2: drag.y2 })
      }
    }
    if (drag.kind === 'pen' && drag.points.length >= 2) {
      snapshot()
      state.lines.push({ id: idSeq++, type: 'pen', color: state.lineColor, points: drag.points })
    }
    if ((drag.kind === 'ball' || drag.kind === 'line-end' || drag.kind === 'line-move') && !drag.moved) {
      undoStack.pop() // 未移动：撤销本次 snapshot，避免空操作堆栈
    }
    drag = null
    saveState()
    render()
  }
  function onCanvasDblClick(e) {
    e.preventDefault()
    var p = toLogical(e)
    var b = hitBall(p.x, p.y)
    if (b) {
      snapshot()
      state.balls = state.balls.filter(function (x) { return x.id !== b.id })
      state.selected = null
    } else {
      var l = hitLine(p.x, p.y)
      if (l) {
        snapshot()
        state.lines = state.lines.filter(function (x) { return x.id !== l.id })
        state.selected = null
      }
    }
    saveState()
    render()
  }
  function onKeyDown(e) {
    var viewer = document.getElementById('pb-viewer')
    if (!viewer.hidden) {
      if (e.key === 'Escape') { e.preventDefault(); closeViewer() }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); stepViewer(e.key === 'ArrowLeft' ? -1 : 1) }
      if (e.key === 'Tab') {
        var buttons = Array.prototype.filter.call(viewer.querySelectorAll('button'), function (b) { return !b.disabled })
        var index = buttons.indexOf(document.activeElement)
        e.preventDefault()
        buttons[(index + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus()
      }
      return
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && state.selected) {
      var tag = (document.activeElement || {}).tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (document.activeElement || {}).isContentEditable) return
      e.preventDefault()
      deleteSelected()
    }
  }

  /* ── 侧栏球子拖放 ── */
  function ballCss(num) {
    var def = BALL_DEFS[num]
    if (num === 0) return { background: '#f6f6f0' }
    if (num >= 9) {
      return { background: 'linear-gradient(to bottom, #f6f6f0 0 27%, ' + def.color + ' 27% 73%, #f6f6f0 73% 100%)' }
    }
    return { background: def.color }
  }
  function buildPalette() {
    var wrap = document.getElementById('pb-palette')
    BALL_DEFS.forEach(function (def) {
      var el = document.createElement('button')
      el.type = 'button'
      el.className = 'pb-ball' + (def.num === 0 ? ' cue' : '')
      el.dataset.num = def.num
      el.title = def.num === 0 ? '母球' : def.num + ' 号球'
      var css = ballCss(def.num)
      Object.keys(css).forEach(function (k) { el.style[k] = css[k] })
      var no = document.createElement('span')
      no.className = 'no'
      no.textContent = def.num > 0 ? String(def.num) : ''
      el.appendChild(no)
      el.addEventListener('pointerdown', onPaletteDown)
      wrap.appendChild(el)
    })
  }
  function onPaletteDown(e) {
    e.preventDefault()
    var num = parseInt(e.currentTarget.dataset.num, 10)
    var ghost = document.createElement('div')
    ghost.className = 'pb-ghost'
    var css = ballCss(num)
    Object.keys(css).forEach(function (k) { ghost.style[k] = css[k] })
    document.body.appendChild(ghost)
    placing = { num: num, ghost: ghost, sx: e.clientX, sy: e.clientY, moved: false }
    moveGhost(e)
    document.addEventListener('pointermove', onPlacingMove)
    document.addEventListener('pointerup', onPlacingUp, { once: true })
  }
  function moveGhost(e) {
    if (placing && placing.ghost) {
      placing.ghost.style.left = e.clientX + 'px'
      placing.ghost.style.top = e.clientY + 'px'
    }
  }
  function onPlacingMove(e) {
    if (!placing) return
    e.preventDefault()
    if (Math.abs(e.clientX - placing.sx) + Math.abs(e.clientY - placing.sy) > 6) placing.moved = true
    moveGhost(e)
  }
  function onPlacingUp(e) {
    document.removeEventListener('pointermove', onPlacingMove)
    if (!placing) return
    var r = canvas.getBoundingClientRect()
    var inCanvas = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
    var x, y
    if (inCanvas) {
      x = (e.clientX - r.left) / r.width * LOGICAL_W
      y = (e.clientY - r.top) / r.height * LOGICAL_H
    } else if (!placing.moved) {
      /* 纯点击：放到画布中心附近（带少量偏移避免重叠） */
      x = LOGICAL_W / 2 + (Math.random() * 60 - 30)
      y = LOGICAL_H / 2 + (Math.random() * 60 - 30)
    } else {
      placing.ghost.remove()
      placing = null
      return
    }
    snapshot()
    var b = { id: idSeq++, num: placing.num, x: x, y: y }
    clampBall(b)
    state.balls.push(b)
    state.selected = { kind: 'ball', id: b.id }
    placing.ghost.remove()
    placing = null
    saveState()
    render()
  }

  /* ── 工具与颜色 ── */
  function buildTools() {
    document.getElementById('pb-tools').addEventListener('click', function (e) {
      var btn = e.target.closest('.pb-tool')
      if (!btn) return
      state.tool = btn.dataset.tool
      state.selected = null
      document.querySelectorAll('.pb-tool').forEach(function (b) {
        b.classList.toggle('is-active', b === btn)
      })
      canvas.style.cursor = (TOOL_LINE_TYPES[state.tool] || state.tool === 'pen') ? 'crosshair' : 'default'
      render()
    })
    var colors = document.getElementById('pb-colors')
    LINE_COLORS.forEach(function (c, i) {
      var b = document.createElement('button')
      b.type = 'button'
      b.className = 'pb-color' + (i === 0 ? ' is-active' : '')
      b.style.background = c
      b.title = c
      b.addEventListener('click', function () {
        // 已选中画布上的线条（含画笔笔迹）：直接更新该线条颜色，可撤销
        if (state.selected && state.selected.kind === 'line') {
          var target = state.lines.filter(function (l) { return l.id === state.selected.id })[0]
          if (target && target.color !== c) {
            snapshot()
            target.color = c
            saveState()
            render()
            toast('已更新线条颜色', 'success')
          }
          return
        }
        // 未选中线条：设置后续新画线条的默认颜色
        state.lineColor = c
        syncColorUI()
      })
      colors.appendChild(b)
    })

    /* 球子大小档位 */
    var sizes = document.getElementById('pb-sizes')
    if (sizes) {
      BALL_SIZES.forEach(function (s) {
        var b = document.createElement('button')
        b.type = 'button'
        b.className = 'pb-size' + (s.key === state.ballSize ? ' is-active' : '')
        b.textContent = s.label
        b.dataset.size = s.key
        b.addEventListener('click', function () {
          state.ballSize = s.key
          sizes.querySelectorAll('.pb-size').forEach(function (x) { x.classList.toggle('is-active', x === b) })
          /* 换档后球子可能越界，统一 clamp */
          state.balls.forEach(clampBall)
          saveState()
          render()
        })
        sizes.appendChild(b)
      })
    }
  }

  /* ── 截图记录 ── */
  function openShotDb() {
    if (!shotDb) shotDb = new Promise(function (resolve, reject) {
      var req = indexedDB.open('practice-board', 1)
      req.onupgradeneeded = function () { req.result.createObjectStore('screenshots') }
      req.onsuccess = function () { resolve(req.result) }
      req.onerror = function () { reject(req.error) }
    })
    return shotDb
  }
  async function loadShots() {
    var db = await openShotDb()
    var saved = await new Promise(function (resolve, reject) {
      var req = db.transaction('screenshots').objectStore('screenshots').get('recent')
      req.onsuccess = function () { resolve(req.result) }
      req.onerror = function () { reject(req.error) }
    })
    if (Array.isArray(saved)) return saved.slice(0, MAX_SHOTS)
    // 旧版本 localStorage 截图迁移；写入成功后才删除旧数据。
    var legacy = []
    try { legacy = JSON.parse(localStorage.getItem(SHOT_KEY) || '[]') } catch (e) {}
    if (!Array.isArray(legacy)) legacy = []
    legacy = legacy.filter(function (s) { return s && typeof s.dataUrl === 'string' }).slice(0, MAX_SHOTS)
    await saveShots(legacy)
    try { localStorage.removeItem(SHOT_KEY) } catch (e) {}
    return legacy
  }
  async function saveShots(list) {
    var db = await openShotDb()
    return new Promise(function (resolve, reject) {
      var tx = db.transaction('screenshots', 'readwrite')
      tx.objectStore('screenshots').put(list, 'recent')
      tx.oncomplete = resolve
      tx.onerror = function () { reject(tx.error) }
      tx.onabort = function () { reject(tx.error) }
    })
  }
  function fmtTime(ts) {
    var d = new Date(ts)
    function p(n) { return (n < 10 ? '0' : '') + n }
    return (d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
  }
  function renderShots() {
    var wrap = document.getElementById('pb-shots')
    document.getElementById('pb-shot-count').textContent = shots.length + ' / ' + MAX_SHOTS + ' 张'
    if (!shots.length) {
      wrap.innerHTML = '<div class="pb-empty">暂无截图<br>摆好球形后点击「保存截图」</div>'
      return
    }
    wrap.innerHTML = ''
    shots.forEach(function (s) {
      var item = document.createElement('div')
      item.className = 'pb-shot'

      var img = document.createElement('img')
      img.className = 'pb-shot-thumb'
      img.src = s.dataUrl
      img.alt = '截图 ' + fmtTime(s.ts)
      img.tabIndex = 0
      img.setAttribute('role', 'button')
      img.setAttribute('aria-label', '预览截图 ' + fmtTime(s.ts))
      img.addEventListener('click', function () { openViewer(s.id, img) })
      img.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openViewer(s.id, img) }
      })

      var meta = document.createElement('div')
      meta.className = 'pb-shot-meta'
      meta.textContent = fmtTime(s.ts)
      if (s.techniques && s.techniques.length) {
        var tags = document.createElement('div')
        tags.className = 'pb-shot-tags'
        tags.textContent = s.techniques.join(' · ')
        meta.appendChild(tags)
      }

      var ops = document.createElement('div')
      ops.className = 'pb-shot-ops'

      var dl = document.createElement('button')
      dl.type = 'button'
      dl.title = '下载'
      dl.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0l-4-4m4 4l4-4M4 21h16"/></svg>'
      dl.addEventListener('click', function () {
        var a = document.createElement('a')
        var d = new Date(s.ts)
        function p(n) { return (n < 10 ? '0' : '') + n }
        a.href = s.dataUrl
        a.download = '练球球形图-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + '.jpg'
        a.click()
      })

      var del = document.createElement('button')
      del.type = 'button'
      del.title = '删除'
      del.className = 'danger'
      del.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2m1 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6"/></svg>'
      del.addEventListener('click', async function () {
        if (shotBusy) return
        if (!confirm('删除这张截图？')) return
        shotBusy = true
        document.getElementById('pb-save').disabled = true
        try {
          var list = shots.filter(function (x) { return x.id !== s.id })
          await saveShots(list)
          shots = list
          renderShots()
        } catch (e) { toast('截图删除失败，请重试', 'error') }
        finally { shotBusy = false; document.getElementById('pb-save').disabled = false }
      })

      ops.appendChild(dl)
      ops.appendChild(del)
      var challenge = document.createElement('a')
      challenge.className = 'pb-shot-challenge'
      challenge.href = './challenges.html?shot=' + encodeURIComponent(s.id)
      challenge.textContent = '创建挑战'
      challenge.title = '使用这张截图创建悬赏挑战（管理员或裁判扫码授权）'
      meta.appendChild(challenge)
      item.appendChild(img)
      item.appendChild(meta)
      item.appendChild(ops)
      wrap.appendChild(item)
    })
  }
  function exportImage(techniques) {
    var off = document.createElement('canvas')
    var scale = 2
    off.width = LOGICAL_W * scale
    var c = off.getContext('2d')
    c.font = '600 24px "PingFang SC", "Microsoft YaHei", sans-serif'
    var labels = [], text = ''
    if (techniques.length) {
      text = '关联杆法：'
      techniques.forEach(function (t, i) {
        var part = (i ? ' · ' : '') + t
        if (c.measureText(text + part).width > LOGICAL_W - 48) { labels.push(text); text = t }
        else text += part
      })
      labels.push(text)
    }
    var height = LOGICAL_H + (labels.length ? labels.length * 36 + 28 : 0)
    off.height = height * scale
    c.scale(scale, scale)
    paint(c, true)
    if (labels.length) {
      c.fillStyle = '#0d3a1e'
      c.fillRect(0, LOGICAL_H, LOGICAL_W, height - LOGICAL_H)
      c.fillStyle = '#ffffff'
      c.font = '600 24px "PingFang SC", "Microsoft YaHei", sans-serif'
      c.textAlign = 'left'
      c.textBaseline = 'middle'
      labels.forEach(function (label, i) { c.fillText(label, 24, LOGICAL_H + 32 + i * 36) })
    }
    return { dataUrl: off.toDataURL('image/jpeg', 0.85), width: off.width, height: off.height }
  }

  /* ── 云端同步（practice_admin 授权后自动上传） ── */
  function cloudAuth() {
    return window.AppAuth && window.AppAuth.read ? window.AppAuth.read('practice_admin') : null
  }
  function renderCloudBtn() {
    var btn = document.getElementById('pb-cloud')
    if (!btn || !window.AppAuth) { if (btn) btn.style.display = 'none'; return }
    var a = cloudAuth()
    if (a) {
      btn.textContent = '云同步 · ' + (a.name || '已授权')
      btn.classList.add('is-on')
      btn.title = '保存截图时将自动同步到云端截图库（小程序端可浏览）'
    } else {
      btn.textContent = '开启云同步'
      btn.classList.remove('is-on')
      btn.title = '扫码授权后，保存截图自动同步到云端截图库'
    }
  }
  /* ── 关联杆法（目录来自 skillPractice.getCatalog，公开可匿名） ── */
  function readSelectedSkills() {
    try {
      var arr = JSON.parse(localStorage.getItem(SKILL_SEL_KEY) || '[]')
      return Array.isArray(arr) ? arr.slice(0, MAX_SKILL_LINKS) : []
    } catch (e) { return [] }
  }
  function writeSelectedSkills(ids) {
    try { localStorage.setItem(SKILL_SEL_KEY, JSON.stringify(ids.slice(0, MAX_SKILL_LINKS))) } catch (e) {}
  }
  function renderSkillCount() {
    var el = document.getElementById('pb-skill-count')
    if (el) el.textContent = readSelectedSkills().length ? ('已选 ' + readSelectedSkills().length + ' 项') : '未选择'
  }
  function selectedSkillLabels() {
    var select = document.getElementById('pb-skill-select')
    return readSelectedSkills().map(function (id) {
      var option = select && Array.prototype.find.call(select.options, function (o) { return o.value === id })
      return option ? option.textContent.replace(id + ' ', '') : id
    })
  }
  function loadSkillCatalog() {
    if (!window.AppCloud || !window.AppCloud.call) return Promise.resolve()
    return window.AppCloud.call('skillPractice', { action: 'getCatalog' }).then(function (data) {
      var select = document.getElementById('pb-skill-select')
      if (!select) return
      var tierLabel = (data.tier_label || { basic: '基础', intermediate: '进阶', advanced: '高阶' })
      var groups = { basic: [], intermediate: [], advanced: [] }
      ;(data.skills || []).forEach(function (s) { (groups[s.tier] || groups.basic).push(s) })
      var selected = readSelectedSkills()
      var html = Object.keys(groups).map(function (tier) {
        if (!groups[tier].length) return ''
        var opts = groups[tier].map(function (s) {
          var on = selected.indexOf(s.skill_id) >= 0 ? ' selected' : ''
          return '<option value="' + s.skill_id + '"' + on + '>' + s.skill_id + ' ' + s.name + '</option>'
        }).join('')
        return '<optgroup label="' + (tierLabel[tier] || tier) + '">' + opts + '</optgroup>'
      }).join('')
      select.innerHTML = html || '<option>暂无杆法项</option>'
      renderSkillCount()
      select.addEventListener('change', function () {
        var ids = Array.prototype.map.call(select.selectedOptions || select.querySelectorAll('option:checked'), function (o) { return o.value })
        if (ids.length > MAX_SKILL_LINKS) {
          toast('单张球形图最多关联 ' + MAX_SKILL_LINKS + ' 项', 'error')
          // 回退超限选择
          ids.slice(0, MAX_SKILL_LINKS).forEach(function (id) {
            Array.prototype.forEach.call(select.options, function (o) { if (o.value === id) o.selected = true })
          })
          Array.prototype.forEach.call(select.options, function (o) { if (ids.indexOf(o.value) >= MAX_SKILL_LINKS) o.selected = false })
          ids = ids.slice(0, MAX_SKILL_LINKS)
        }
        writeSelectedSkills(ids)
        renderSkillCount()
      })
    }).catch(function () { /* 目录加载失败不阻塞画板 */ })
  }

  function syncShotToCloud(image) {
    var auth = cloudAuth()
    if (!auth) return
    var base64 = image.dataUrl.split(',')[1]
    if (!base64) return
    window.AppAuth.callAuthed('practice_admin', 'practiceShots', {
      action: 'upload',
      image_base64: base64,
      width: image.width,
      height: image.height,
      skill_ids: image.skill_ids || []
    }).then(function () {
      toast(readSelectedSkills().length ? '已同步并关联杆法' : '已同步到云端截图库', 'success')
    }).catch(function (e) {
      toast(e && e.message ? e.message : '云端同步失败，截图已存本地', 'error')
      renderCloudBtn()
    })
  }

  async function saveShot() {
    if (!shotsReady || shotBusy) return
    shotBusy = true
    document.getElementById('pb-save').disabled = true
    try {
      var skillIds = readSelectedSkills().slice()
      var techniques = selectedSkillLabels()
      var image = exportImage(techniques)
      image.skill_ids = skillIds
      var now = Date.now()
      var next = [{ id: now + '-' + Math.random().toString(36).slice(2, 8), ts: now, dataUrl: image.dataUrl, techniques: techniques, skill_ids: skillIds }].concat(shots).slice(0, MAX_SHOTS)
      // 整组写入成功才替换内存；空间不足时保留原截图，不再逐张淘汰重试。
      await saveShots(next)
      shots = next
      renderShots()
      toast('截图已保存（' + shots.length + '/5）', 'success')
      syncShotToCloud(image)
    } catch (e) { toast('截图保存失败，请检查本地存储空间后重试，原截图已保留', 'error') }
    finally { shotBusy = false; document.getElementById('pb-save').disabled = false }
  }
  function renderViewer() {
    var s = viewerShots[viewerIndex]
    if (!s) return
    var img = document.getElementById('pb-viewer-img')
    img.src = s.dataUrl
    img.alt = '截图 ' + fmtTime(s.ts)
    document.getElementById('pb-viewer-caption').textContent = (viewerIndex + 1) + ' / ' + viewerShots.length + ' · ' + fmtTime(s.ts) + ((s.techniques || []).length ? ' · ' + s.techniques.join(' / ') : '')
    document.getElementById('pb-viewer-prev').disabled = viewerIndex === 0
    document.getElementById('pb-viewer-next').disabled = viewerIndex === viewerShots.length - 1
  }
  function stepViewer(delta) {
    viewerIndex = Math.max(0, Math.min(viewerShots.length - 1, viewerIndex + delta))
    renderViewer()
  }
  function openViewer(id, trigger) {
    var viewer = document.getElementById('pb-viewer')
    viewerShots = shots.slice()
    viewerIndex = viewerShots.findIndex(function (s) { return s.id === id })
    if (viewerIndex < 0) return
    viewerReturnFocus = trigger
    viewerOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    renderViewer()
    viewer.hidden = false
    document.getElementById('pb-viewer-close').focus()
  }
  function closeViewer() {
    document.getElementById('pb-viewer').hidden = true
    document.body.style.overflow = viewerOverflow
    if (viewerReturnFocus) viewerReturnFocus.focus()
    viewerShots = []
  }
  function buildViewer() {
    var viewer = document.getElementById('pb-viewer'), start = null
    document.getElementById('pb-viewer-close').addEventListener('click', closeViewer)
    document.getElementById('pb-viewer-prev').addEventListener('click', function () { stepViewer(-1) })
    document.getElementById('pb-viewer-next').addEventListener('click', function () { stepViewer(1) })
    viewer.addEventListener('click', function (e) { if (e.target === viewer) closeViewer() })
    viewer.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button')) return
      start = { x: e.clientX, y: e.clientY, id: e.pointerId }
      viewer.setPointerCapture(e.pointerId)
    })
    viewer.addEventListener('pointerup', function (e) {
      if (!start || start.id !== e.pointerId) return
      var dx = e.clientX - start.x, dy = e.clientY - start.y
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) stepViewer(dx < 0 ? 1 : -1)
      start = null
    })
    viewer.addEventListener('pointercancel', function () { start = null })
  }
  /* ── 初始化 ── */
  function init() {
    canvas = document.getElementById('pb-canvas')
    var dpr = Math.min(window.devicePixelRatio || 1, 3)
    canvas._dpr = dpr
    canvas.width = LOGICAL_W * dpr
    canvas.height = LOGICAL_H * dpr
    ctx = canvas.getContext('2d')

    bgImg = new Image()
    bgImg.onload = render
    bgImg.src = './assets/practice-table-bg.png'

    loadState()
    buildPalette()
    buildTools()
    buildViewer()
    document.getElementById('pb-delete').addEventListener('click', deleteSelected)
    document.getElementById('pb-rotate-left').addEventListener('click', function () { rotateSelected(-15) })
    document.getElementById('pb-rotate-right').addEventListener('click', function () { rotateSelected(15) })
    document.getElementById('pb-angle').addEventListener('change', function () {
      var el = selectedElement()
      if (el) rotateSelected(Number(this.value) - elementAngle(el))
    })
    document.getElementById('pb-angle').addEventListener('input', function () { document.getElementById('pb-angle-value').textContent = this.value + '°' })

    canvas.addEventListener('pointerdown', onCanvasDown)
    canvas.addEventListener('pointermove', onCanvasMove)
    canvas.addEventListener('pointerup', onCanvasUp)
    canvas.addEventListener('pointercancel', onCanvasUp)
    canvas.addEventListener('dblclick', onCanvasDblClick)
    document.addEventListener('keydown', onKeyDown)

    document.getElementById('pb-undo').addEventListener('click', undo)
    document.getElementById('pb-clear').addEventListener('click', function () {
      if (!state.balls.length && !state.lines.length) { toast('画布已是空的'); return }
      if (!confirm('清空画布上的全部球子和线条？')) return
      snapshot()
      state.balls = []
      state.lines = []
      state.selected = null
      saveState()
      render()
    })
    document.getElementById('pb-save').addEventListener('click', saveShot)

    /* 云同步按钮：未授权点击发起扫码授权，已授权点击可重新授权 */
    var cloudBtn = document.getElementById('pb-cloud')
    if (cloudBtn && window.AppAuth) {
      cloudBtn.addEventListener('click', function () {
        window.AppAuth.ensure('practice_admin').then(function () {
          renderCloudBtn()
        }).catch(function () { /* 用户取消 */ })
      })
    }
    renderCloudBtn()

    loadSkillCatalog()
    document.getElementById('pb-save').disabled = true
    loadShots().then(function (saved) {
      shots = saved
      shotsReady = true
      document.getElementById('pb-save').disabled = false
      renderShots()
    }).catch(function () {
      document.getElementById('pb-shots').textContent = '截图记录读取失败，请刷新页面重试'
      toast('截图存储不可用，请检查浏览器存储设置后刷新', 'error')
    })
    render()

    if (window.AppUI && window.AppUI.fixNav) window.AppUI.fixNav('practice')
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init)
  } else {
    init()
  }

  return { render: render, state: state }
})()
