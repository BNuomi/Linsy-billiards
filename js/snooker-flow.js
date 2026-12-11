(function () {
  'use strict'

  // 根据进球、换手及余红修正推算，不计未来可能获得的罚分。
  function frameStats(cur, redCount) {
    var reds = redCount
    var colourFor = ''
    var nextColour = 2
    var events = cur.events
    for (var i = 0; i < events.length; i++) {
      var ev = events[i]
      if (ev.type === 'reds') {
        reds = ev.reds
        if (reds > 0) nextColour = 2
        continue
      }
      var pending = colourFor && colourFor === ev.side
      colourFor = ''
      if (ev.type === 'turn') continue
      if (ev.type === 'foul') {
        // 只剩最后一颗黑球时，得分或犯规均结束这一阶段。
        if (!reds && nextColour === 7) nextColour++
        continue
      }
      if (ev.pts === 1 && reds > 0) {
        reds--
        colourFor = ev.side
      } else if (!reds && !pending && ev.pts === nextColour) {
        nextColour++
      }
    }
    var gap = Math.abs(cur.sa - cur.sb)
    var remaining = reds * 8
    if (colourFor && colourFor === cur.active) remaining += 7
    for (var colour = nextColour; colour <= 7; colour++) remaining += colour
    if (remaining === 0 && gap === 0) remaining = 7 // 平分重置黑球
    return { gap: gap, remaining: remaining, reds: reds }
  }

  // 每次换手、犯规或得分方变化结束当前一杆。兼容没有换手记录的旧对局。
  function scoringBreaks(events) {
    var breaks = []
    var current = null
    for (var i = 0; i < events.length; i++) {
      var ev = events[i]
      if (ev.type === 'reds') continue
      if (ev.type !== 'pot') {
        current = null
        continue
      }
      var player = ev.side || ev.player
      if (!current || current.player !== player) {
        current = { player: player, points: 0 }
        breaks.push(current)
      }
      current.points += ev.pts
    }
    return { all: breaks, current: current }
  }

  function normalizeHandicap(value) {
    if (!value || (value.side !== 'A' && value.side !== 'B')) return null
    return Number.isSafeInteger(value.points) && value.points > 0 ? value : null
  }

  function hasFrameScore(cur) {
    return !!cur && cur.sa + cur.sb > (cur.handicap ? cur.handicap.points : 0)
  }

  function setFrameHandicap(cur, handicap) {
    return Object.assign({}, cur, {
      handicap: handicap,
      sa: handicap && handicap.side === 'B' ? handicap.points : 0,
      sb: handicap && handicap.side === 'A' ? handicap.points : 0
    })
  }

  function newFrame(completedCount, handicap) {
    return setFrameHandicap({ active: completedCount % 2 === 0 ? 'A' : 'B', events: [] }, handicap)
  }

  window.SnookerFlow = { frameStats: frameStats, scoringBreaks: scoringBreaks,
    normalizeHandicap: normalizeHandicap, hasFrameScore: hasFrameScore, setFrameHandicap: setFrameHandicap, newFrame: newFrame }
})()
