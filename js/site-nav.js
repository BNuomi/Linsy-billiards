/* 全站主导航：页面只声明 data-site-nav，菜单、主题和高亮在此维护。 */
window.SiteNav = (function () {
  var ITEMS = [
    { key: 'rankings', label: '积分排行', href: './rankings.html' },
    { key: 'matches', label: '对战记录', href: './match-records.html' },
    { key: 'competitions', label: '比赛', href: './competitions.html' },
    { key: 'banner', label: '轮播图', href: './banner.html' },
    { key: 'practice', label: '练球图', href: './practice-board.html' },
    { key: 'challenges', label: '悬赏挑战', href: './challenges.html' },
    { key: 'skill', label: '杆法管理', href: './skill-admin.html' },
    { key: 'member', label: '会员详情', href: './member-detail.html' },
    { key: 'home', label: '首页', href: './index.html' }
  ]
  var root = document.documentElement
  var navScript = document.currentScript && document.currentScript.src
  var captureReady
  if (/Edge\/\d/.test(navigator.userAgent) || !window.CSS || !window.CSS.supports || !window.CSS.supports('display', 'grid')) {
    root.classList.add('legacy-web')
  }

  function capturePage(button) {
    if (button.disabled) return
    button.disabled = true
    var originalLabel = button.textContent
    button.textContent = '截图中…'

    function load(file) {
      return new Promise(function (resolve, reject) {
        var script = document.createElement('script')
        script.src = navScript ? new URL(file, navScript).href : './js/' + file
        script.onload = resolve
        script.onerror = function () { script.remove(); reject(new Error('截图组件加载失败，请重试')) }
        document.head.appendChild(script)
      })
    }
    if (!captureReady) {
      var resources = [load('vendor/html2canvas.min.js?v=1.4.1'), load('page-capture.js?v=20261217a')]
      if (!window.AppAuth) resources.push(load('auth.js?v=20261216a'))
      captureReady = Promise.all(resources).catch(function (error) { captureReady = null; throw error })
    }
    function reset() {
      button.disabled = false
      button.textContent = originalLabel
    }
    captureReady.then(function () { return window.PageCapture.save() }).then(reset, function (error) {
      reset()
      if (/取消/.test(error.message || '')) return
      if (window.AppUI) window.AppUI.toast(error.message || '截图失败', 'error')
      else window.alert(error.message || '截图失败')
    })
  }

  var saved = null
  try { saved = localStorage.getItem('billiards-theme') } catch (e) {}
  var initial = saved === 'dark' || saved === 'light' ? saved
    : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')

  function applyTheme(theme, broadcast) {
    root.classList.remove('light', 'dark')
    root.classList.add(theme)
    document.querySelectorAll('[data-site-theme]').forEach(function (button) {
      var label = theme === 'dark' ? '切换浅色主题' : '切换深色主题'
      button.setAttribute('aria-label', label)
      button.title = label
    })
    if (broadcast) document.dispatchEvent(new CustomEvent('themechange', { detail: { theme: theme } }))
  }
  applyTheme(initial, false)

  function highlight(nav) {
    var active = nav.getAttribute('data-site-nav')
    nav.querySelectorAll('[data-nav-key]').forEach(function (link) {
      if (link.getAttribute('data-nav-key') === active) link.setAttribute('aria-current', 'page')
      else link.removeAttribute('aria-current')
    })
  }

  function setActive(key) {
    document.querySelectorAll('[data-site-nav]').forEach(function (nav) {
      // 页面声明优先，详情/计分页及旧调用 fixNav('') 不会清掉所属菜单。
      if (!nav.getAttribute('data-site-nav') && key) nav.setAttribute('data-site-nav', key)
      highlight(nav)
    })
  }

  function browserDetails() {
    var ua = navigator.userAgent
    var browser = ua.match(/(EdgA?|EdgiOS|Edge|OPR|SamsungBrowser|Firefox|FxiOS|CriOS|Chrome|MSIE)\/([\d.]+)/) ||
      ua.match(/(MSIE) ([\d.]+)/) ||
      (/Trident/.test(ua) && ua.match(/(rv):([\d.]+)/)) ||
      (/Safari/.test(ua) && ua.match(/(Version)\/([\d.]+)/))
    // Chromium 浏览器和微信内置浏览器的标记通常出现在 Chrome 标记之后。
    browser = ua.match(/(MicroMessenger|EdgA?|EdgiOS|Edge|OPR|SamsungBrowser)\/([\d.]+)/) || browser
    var names = { MicroMessenger: '微信', Edge: 'Edge Legacy', Edg: 'Edge', EdgA: 'Edge', EdgiOS: 'Edge',
      OPR: 'Opera', SamsungBrowser: 'Samsung Internet', FxiOS: 'Firefox', CriOS: 'Chrome',
      Version: 'Safari', MSIE: 'Internet Explorer', rv: 'Internet Explorer' }
    var visual = window.visualViewport
    var screen = window.screen
    var supports = function (condition) {
      return window.CSS && typeof window.CSS.supports === 'function' && window.CSS.supports(condition)
    }
    function size(width, height) { return width + ' × ' + height + ' CSS px' }
    function rounded(value) { return Math.round(value * 100) / 100 }
    var features = [
      ['Grid', supports('display: grid')],
      ['Grid 模板区域', supports('grid-template-areas: "a b"')],
      [':has()', supports('selector(:has(*))')],
      ['clamp()', supports('font-size: clamp(1rem, 2vw, 2rem)')],
      ['aspect-ratio', supports('aspect-ratio: 1')],
      ['dvh', supports('height: 100dvh')],
      ['原生 dialog', typeof window.HTMLDialogElement !== 'undefined' && typeof window.HTMLDialogElement.prototype.showModal === 'function']
    ]
    return [
      '浏览器：' + (browser ? (names[browser[1]] || browser[1]) + ' ' + browser[2] : '未知（见 User-Agent）'),
      '页面：' + location.pathname,
      '布局视口（内部宽高）：' + size(window.innerWidth, window.innerHeight),
      '页面可用区域（不含滚动条）：' + size(root.clientWidth, root.clientHeight),
      '可视视口：' + (visual ? size(rounded(visual.width), rounded(visual.height)) + ' · 缩放倍数 ' + rounded(visual.scale) : 'API 不支持'),
      '屏幕尺寸：' + size(screen.width, screen.height),
      '屏幕可用区域：' + size(screen.availWidth, screen.availHeight),
      '视口方向：' + (window.innerHeight >= window.innerWidth ? '竖屏' : '横屏'),
      '设备像素比（DPR）：' + (window.devicePixelRatio || 1),
      '平台：' + ((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '未知'),
      '触摸点上限：' + (navigator.maxTouchPoints || 0),
      '兼容性：' + features.map(function (feature) { return feature[0] + ' ' + (feature[1] ? '支持' : '不支持') }).join(' · '),
      'User-Agent：' + ua
    ].join('\n')
  }

  function showBrowserInfo(trigger) {
    var details = browserDetails()
    var modal = document.createElement('div')
    modal.className = 'site-browser-info'
    modal.innerHTML = '<div class="site-browser-info__panel" role="dialog" aria-modal="true" aria-labelledby="site-browser-info-title">' +
      '<h2 id="site-browser-info-title">浏览器信息</h2>' +
      '<textarea readonly aria-label="浏览器诊断参数" spellcheck="false" rows="12"></textarea>' +
      '<div class="site-browser-info__actions"><span role="status"></span>' +
      '<button type="button" data-copy-browser>复制信息</button><button type="button" data-close-browser>关闭</button></div></div>'
    var field = modal.querySelector('textarea')
    var status = modal.querySelector('[role="status"]')
    var copy = modal.querySelector('[data-copy-browser]')
    var closeButton = modal.querySelector('[data-close-browser]')
    field.value = details
    function close() {
      modal.remove()
      trigger.focus()
    }
    function copyFallback() {
      field.focus()
      field.select()
      try {
        if (document.execCommand('copy')) {
          status.textContent = '已复制'
          return
        }
      } catch (_) {}
      status.textContent = '已选中，请手动复制'
    }
    copy.addEventListener('click', function () {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(details).then(function () { status.textContent = '已复制' }, copyFallback)
      } else copyFallback()
    })
    closeButton.addEventListener('click', close)
    modal.addEventListener('click', function (event) { if (event.target === modal) close() })
    modal.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' || event.key === 'Esc') close()
      if (event.key !== 'Tab') return
      if (event.shiftKey && event.target === field) {
        event.preventDefault()
        closeButton.focus()
      } else if (!event.shiftKey && event.target === closeButton) {
        event.preventDefault()
        field.focus()
      }
    })
    document.body.appendChild(modal)
    closeButton.focus()
  }

  function mount() {
    if (document.querySelector('[data-site-nav]')) root.classList.add('has-site-nav')
    document.querySelectorAll('[data-site-nav]').forEach(function (nav) {
      if (nav.getAttribute('data-nav-mounted') === '1') { highlight(nav); return }
      if (!nav.getAttribute('data-site-nav')) {
        var file = location.pathname.split('/').pop()
        var item = ITEMS.filter(function (entry) { return entry.href === './' + file })[0]
        if (item) nav.setAttribute('data-site-nav', item.key)
      }
      nav.classList.add('site-nav', 'rk-nav')
      nav.setAttribute('aria-label', '台球协会主导航')
      nav.innerHTML = '<div class="site-nav__inner">' +
        '<a class="site-nav__brand" href="./index.html" aria-label="台球协会首页">' +
        '<svg viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="10" fill="currentColor"/>' +
        '<circle cx="18" cy="18" r="11" fill="#fff"/><circle cx="18" cy="18" r="5" fill="currentColor"/></svg>台球协会</a>' +
        '<div class="site-nav__links" tabindex="0" aria-label="主菜单，可左右滚动">' + ITEMS.map(function (item) {
          return '<a class="site-nav__link" data-nav-key="' + item.key + '" href="' + item.href + '">' + item.label + '</a>'
        }).join('') + '</div>' +
        '<div class="site-nav__actions"><button class="site-nav__browser" data-site-capture data-capture-ignore type="button">截图</button>' +
        '<button class="site-nav__browser" data-site-browser type="button" aria-haspopup="dialog">浏览器信息</button>' +
        '<button class="site-nav__theme" id="theme-toggle" data-site-theme type="button">' +
        '<svg class="site-nav__moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z"/></svg>' +
        '<svg class="site-nav__sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></svg>' +
        '</button></div></div>'
      var captureButton = nav.querySelector('[data-site-capture]')
      captureButton.addEventListener('click', function () { capturePage(captureButton) })
      var browserInfo = nav.querySelector('[data-site-browser]')
      browserInfo.addEventListener('click', function () { showBrowserInfo(browserInfo) })
      nav.querySelector('[data-site-theme]').addEventListener('click', function () {
        var next = root.classList.contains('dark') ? 'light' : 'dark'
        try { localStorage.setItem('billiards-theme', next) } catch (e) {}
        applyTheme(next, true)
      })
      nav.setAttribute('data-nav-mounted', '1')
      highlight(nav)
      var current = nav.querySelector('[aria-current="page"]')
      if (current) {
        var links = nav.querySelector('.site-nav__links')
        links.scrollLeft = Math.max(0, current.offsetLeft - links.offsetLeft - (links.clientWidth - current.offsetWidth) / 2)
      }
    })
    applyTheme(root.classList.contains('dark') ? 'dark' : 'light', false)
  }

  window.addEventListener('storage', function (event) {
    if (event.key === 'billiards-theme' && (event.newValue === 'dark' || event.newValue === 'light')) applyTheme(event.newValue, true)
  })
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount)
  else mount()
  return { mount: mount, setActive: setActive }
})()
