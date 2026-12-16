window.SnookerDialog = {
  bind: function (dialog) {
    var previousFocus
    var backdrop
    function close() {
      if (!dialog.hasAttribute('open')) return
      if (typeof dialog.close === 'function') {
        dialog.close()
      } else {
        dialog.removeAttribute('open')
        if (backdrop) backdrop.remove()
        dialog.dispatchEvent(new Event('close'))
        if (previousFocus) previousFocus.focus()
      }
    }

    return {
      close: close,
      open: function () {
        if (dialog.hasAttribute('open')) return
        if (typeof dialog.showModal === 'function') {
          dialog.showModal()
          return
        }
        previousFocus = document.activeElement
        backdrop = document.createElement('div')
        backdrop.className = 'sn-dialog-backdrop'
        dialog.parentNode.insertBefore(backdrop, dialog)
        dialog.classList.add('sn-dialog-fallback')
        dialog.setAttribute('open', '')
        dialog.setAttribute('role', 'dialog')
        dialog.tabIndex = -1
        dialog.focus()
        dialog.onkeydown = function (event) {
          if (event.key === 'Escape' || event.key === 'Esc') close()
        }
      }
    }
  }
}
