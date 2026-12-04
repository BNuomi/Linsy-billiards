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
        '<button class="site-nav__theme" id="theme-toggle" data-site-theme type="button">' +
        '<svg class="site-nav__moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z"/></svg>' +
        '<svg class="site-nav__sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></svg>' +
        '</button></div>'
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
