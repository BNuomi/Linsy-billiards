window.PageCapture = (function () {
  var maxBase64 = 700 * 1024
  var sensitive = 'dialog,[role="dialog"],.site-browser-info,.contact-qr-pop,.sn-avatar[data-avatar-kind="qr"],[data-capture-ignore]'

  function compress(canvas) {
    for (var quality = 0.9; quality > 0.3; quality -= 0.12) {
      var source = canvas.toDataURL('image/jpeg', quality)
      var base64 = source.split(',')[1]
      if (base64 && base64.length <= maxBase64) return base64
    }
    throw new Error('截图过大，无法上传')
  }

  async function save() {
    if (!window.AppAuth || !window.AppUI) throw new Error('页面尚未加载，请稍后重试')
    var width = window.innerWidth
    var height = window.innerHeight
    var offset = document.body.getBoundingClientRect()
    var target = location.pathname.split('/').pop() || 'index.html'
    var canvas = await window.html2canvas(document.body, {
      width: width,
      height: height,
      x: -offset.left,
      y: -offset.top,
      scrollX: window.pageXOffset,
      scrollY: window.pageYOffset,
      scale: Math.min(1, 1920 / Math.max(width, height)),
      useCORS: true,
      allowTaint: false,
      imageTimeout: 5000,
      logging: false,
      ignoreElements: function (node) { return node.matches && node.matches(sensitive) }
    })
    if (!canvas.width || !canvas.height) throw new Error('未取得画面，请重试')
    var image = compress(canvas)
    await window.AppAuth.ensure('banner_admin')
    var result = await window.AppAuth.callAuthed('banner_admin', 'manageBanners', {
      action: 'save_capture', page_file: target, title: document.title, image_base64: image
    })
    if (!result || !result.id) throw new Error('云端未确认保存，请重试')
    window.AppUI.toast('已保存到轮播图管理 → 页面截图', 'success')
    document.dispatchEvent(new CustomEvent('pagecaptured'))
  }

  return { save: save }
})()
