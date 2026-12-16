window.SnookerAvatars = (function () {
  function mount(board) {
    var matchId = ''
    var editable = false
    var request = 0
    var timer
    var dialog = document.getElementById('sn-avatar-dialog')
    var modal = window.SnookerDialog.bind(dialog)
    var zoomed
    dialog.querySelector('button').addEventListener('click', function () { modal.close() })
    dialog.addEventListener('close', function () {
      zoomed = null
      dialog.querySelector('img').removeAttribute('src')
    })
    var seats = ['A', 'B'].map(function (side) {
      var element = board.querySelector('[data-avatar-side="' + side + '"]')
      var seat = {
        side: side,
        element: element,
        image: element.querySelector('img'),
        switchView: element.querySelector('[data-avatar-switch]'),
        note: element.querySelector('[role="status"]'),
        open: element.querySelector('[data-avatar-open]'),
        clear: element.querySelector('[data-avatar-clear]'),
        approve: element.querySelector('[data-avatar-approve]'),
        zoom: element.querySelector('[data-avatar-zoom]'),
        revision: '',
        sequence: 0,
        status: 'empty'
      }
      element.addEventListener('click', function (event) {
        if (event.target === seat.switchView) {
          if (seat.fallback) manage(seat, 'open')
          else displayDefault(seat)
        }
        if (event.target === seat.open) {
          if (seat.boardError) poll()
          else manage(seat, 'open')
        }
        if (event.target === seat.clear) manage(seat, 'clear')
        if (event.target === seat.approve) manage(seat, 'approve')
        if (event.target === seat.zoom && seat.qr && Date.now() < seat.expires) {
          zoomed = seat
          dialog.querySelector('h2').textContent = '微信扫码授权 ' + seat.side + ' 位头像'
          dialog.querySelector('img').src = seat.qr
          modal.open()
        }
      })
      return seat
    })

    function call(data) {
      var auth = window.AppAuth.read('match_ops')
      if (!auth || !auth.token) return Promise.reject(Object.assign(new Error('网页对局授权已失效'), { code: 401 }))
      return window.AppCloud.call('snookerAvatar', Object.assign({ match_id: matchId, web_token: auth.token }, data))
    }

    function showImage(seat, source, label, kind) {
      if (source) {
        if (seat.image.getAttribute('src') !== source) seat.image.src = source
        seat.image.alt = label
      } else {
        seat.image.removeAttribute('src')
        seat.image.alt = ''
      }
      seat.image.hidden = !source
      seat.element.dataset.avatarKind = kind || ''
    }

    function paint(seat) {
      var portrait = seat.status === 'approved' || seat.status === 'review'
      var fallback = !portrait && seat.fallback
      var waiting = !fallback && seat.status === 'pending' && seat.qr && Date.now() < seat.expires
      if (portrait && seat.url) {
        showImage(seat, seat.url, seat.side + ' 位选手头像', 'portrait')
      } else if (waiting) {
        showImage(seat, seat.qr, '微信扫码授权 ' + seat.side + ' 位头像', 'qr')
      } else if (fallback && seat.fallbackUrl) {
        showImage(seat, seat.fallbackUrl, seat.side + ' 位默认卡通头像', 'fallback')
      } else if (!seat.receivedStatus && seat.profileUrl) {
        showImage(seat, seat.profileUrl, seat.side + ' 位选手头像', 'portrait')
      } else {
        showImage(seat)
      }

      seat.switchView.hidden = !editable || !(waiting || (fallback && seat.fallbackUrl))
      seat.switchView.disabled = !!seat.busy
      seat.switchView.setAttribute('aria-label', waiting ? '切换到默认卡通头像' : '刷新头像二维码')
      seat.note.textContent = seat.error || (seat.busy ? '处理中…' :
        seat.status === 'review' ? '待大屏确认' : seat.status === 'approved' && seat.url ? '' :
        waiting ? '微信扫码 · 点击切换卡通' : fallback ? (seat.fallbackUrl ? '点击刷新二维码' : '正在加载卡通头像…') :
        portrait ? '头像无法加载' : !matchId ? '建局后可扫码' : editable ? '等待头像' : '暂无头像')
      seat.open.hidden = !matchId || (!seat.boardError && (!editable || portrait || waiting || (fallback && !!seat.fallbackUrl)))
      seat.open.textContent = seat.boardError ? '重试加载' : fallback || seat.status === 'expired' || seat.error ? '重新生成' : '生成二维码'
      seat.clear.hidden = !editable || (!portrait && !waiting)
      seat.clear.textContent = seat.status === 'review' ? '拒绝' : waiting ? '换码' : '清除'
      seat.approve.hidden = !editable || seat.status !== 'review' || !seat.url
      seat.zoom.hidden = !waiting
      if (zoomed === seat && (!waiting || seat.busy)) modal.close()
      ;[seat.open, seat.clear, seat.approve].forEach(function (btn) { btn.disabled = !!seat.busy })
    }

    function stopDefault(seat) {
      seat.fallback = null
      seat.fallbackUrl = ''
    }

    async function displayDefault(seat) {
      if (!editable || !matchId || seat.fallback || seat.status === 'review' || seat.status === 'approved') return
      clearTimeout(seat.expiryTimer)
      var attempt = {}
      seat.fallback = attempt
      seat.error = ''
      paint(seat)
      try {
        var image = await call({ action: 'fallback', side: seat.side, previous: seat.fallbackFile })
        if (seat.fallback !== attempt) return
        seat.fallbackFile = image.file
        seat.fallbackUrl = image.url
      } catch (error) {
        if (seat.fallback !== attempt) return
        seat.error = error.message || '默认头像暂不可用'
      }
      paint(seat)
    }

    function watchExpiry(seat) {
      clearTimeout(seat.expiryTimer)
      var revision = seat.revision
      seat.expiryTimer = setTimeout(function () {
        if (seat.status === 'pending' && seat.revision === revision) displayDefault(seat)
      }, Math.max(0, seat.expires - Date.now()))
    }

    async function manage(seat, action) {
      if (!matchId || !editable || seat.busy) return
      var current = matchId
      seat.sequence++
      var rotate = action === 'clear' && seat.status === 'pending'
      var cleared = false
      seat.busy = true
      seat.error = ''
      paint(seat)
      try {
        var result = await call({ action: action, side: seat.side, revision: seat.revision, refresh: action === 'open' && !!seat.fallback })
        if (matchId !== current) return
        if (action === 'open') {
          stopDefault(seat)
          seat.status = 'pending'
          if (!result || !result.image_base64 || result.expire_at <= Date.now()) throw new Error('未收到有效头像二维码，请重试')
          seat.qr = 'data:' + (result.image_mime === 'image/jpeg' ? 'image/jpeg' : 'image/png') + ';base64,' + result.image_base64
          seat.expires = result.expire_at
          seat.revision = result.revision
          watchExpiry(seat)
        } else if (action === 'clear') {
          clearTimeout(seat.expiryTimer)
          stopDefault(seat)
          seat.status = 'expired'
          seat.url = ''
          seat.qr = ''
          seat.revision = ''
          cleared = true
        }
      } catch (error) {
        if (matchId === current) seat.error = error.message || '头像操作失败，请重试'
      } finally {
        if (matchId === current) {
          seat.sequence++
          seat.busy = false
          paint(seat)
          if (rotate && cleared) manage(seat, 'open')
          else if (action !== 'open') poll()
        }
      }
    }

    async function poll() {
      clearTimeout(timer)
      if (!matchId || document.hidden) return
      var current = ++request
      try {
        var known = {}
        var sequence = {}
        seats.forEach(function (seat) {
          sequence[seat.side] = seat.sequence
          if (seat.url) known[seat.side] = seat.revision
        })
        var result = await call({ action: 'board', known: known })
        if (current !== request) return
        if (!result || !Array.isArray(result.seats)) throw new Error('头像服务未返回有效数据')
        editable = result.editable
        result.seats.forEach(function (remote) {
          var seat = seats.find(function (item) { return item.side === remote.side })
          if (seat.busy || seat.sequence !== sequence[seat.side]) return
          if (seat.boardError) seat.error = ''
          seat.boardError = false
          seat.receivedStatus = true
          if (seat.revision !== remote.revision) {
            seat.url = ''
            seat.qr = ''
          }
          seat.revision = remote.revision
          seat.status = remote.status
          if (remote.url) seat.url = remote.url
          if (remote.status === 'review' || remote.status === 'approved') {
            clearTimeout(seat.expiryTimer)
            stopDefault(seat)
            seat.error = ''
          }
          paint(seat)
          if (editable && remote.status === 'expired' && !seat.fallback) displayDefault(seat)
          if (editable && !seat.fallback && !seat.autoOpen && (remote.status === 'empty' || remote.status === 'pending') && !seat.qr) {
            seat.autoOpen = true
            manage(seat, 'open')
          }
        })
      } catch (error) {
        if (current !== request) return
        if (error.code === 410 || error.code === 401) {
          editable = false
          seats.forEach(function (seat) {
            clearTimeout(seat.expiryTimer)
            stopDefault(seat)
            seat.url = ''
            seat.qr = ''
            seat.status = 'empty'
            seat.error = error.message
            paint(seat)
          })
          return
        }
        seats.forEach(function (seat) {
          if (!seat.url && !seat.qr) {
            seat.boardError = true
            seat.error = error.code === 500 ? '头像服务异常，请重试' : '头像加载失败，请重试'
            paint(seat)
          }
        })
      }
      if (current === request) timer = setTimeout(poll, 3000)
    }

    function setMatch(next, profiles) {
      if (matchId === next) return
      matchId = next
      request++
      editable = false
      seats.forEach(function (seat) {
        seat.sequence++
        clearTimeout(seat.expiryTimer)
        stopDefault(seat)
        seat.fallbackFile = ''
        var picture = profiles && profiles[seat.side]
        seat.profileUrl = typeof picture === 'string' && /^https:\/\//i.test(picture) ? picture : ''
        seat.receivedStatus = false
        seat.boardError = false
        Object.assign(seat, { url: '', qr: '', revision: '', status: 'empty', error: '', autoOpen: false, busy: false })
        paint(seat)
      })
      poll()
    }

    document.addEventListener('visibilitychange', poll)
    window.addEventListener('pagehide', function () { clearTimeout(timer) })
    window.addEventListener('pageshow', function (event) { if (event.persisted) poll() })
    seats.forEach(paint)
    return { setMatch: setMatch }
  }

  return { mount: mount }
})()
