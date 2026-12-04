(function () {
  var box = document.getElementById('pb-challenges'), C = window.ChallengeCards
  if (!box || !C) return
  function load() {
    window.AppCloud.call('bountyChallenges', { action: 'list', limit: 2 }).then(function (d) {
      box.innerHTML = '<div class="pb-challenge-heading"><strong>悬赏挑战</strong><a href="./challenges.html">查看全部挑战 →</a></div>' + ((d.tasks || []).length ? '<div class="pb-challenge-list">' + d.tasks.map(function (t) {
        return '<a class="pb-challenge-entry" href="./challenges.html?id=' + encodeURIComponent(t.id) + '">' + (t.url ? '<img src="' + C.esc(t.url) + '" alt="球形缩略图">' : '') + '<div><strong>' + C.esc(t.title) + '</strong><span>发布于 ' + C.time(t.published_at) + '</span><span>奖品范围：' + C.esc(t.prize) + '</span></div></a>'
      }).join('') + '</div>' : '<p>暂无悬赏任务，<a href="./challenges.html">进入挑战页发布</a></p>')
    }).catch(function () { box.innerHTML = '<strong>悬赏挑战</strong><p>挑战暂时加载失败。<a href="./challenges.html">进入挑战列表</a> 或 <button type="button" id="pb-challenge-retry">重试</button></p>'; document.getElementById('pb-challenge-retry').onclick = load })
  }
  load()
})()
