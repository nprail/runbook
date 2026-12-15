/* global window, localStorage, document */
// Applies this device's theme (System, Light or Dark) before the app paints.
// Kept outside the bundle because the Content-Security-Policy forbids inline scripts.
;(function () {
  var KEY = 'runbook.theme'
  var media = window.matchMedia('(prefers-color-scheme: light)')
  function pref() {
    try {
      var p = localStorage.getItem(KEY)
      return p === 'light' || p === 'dark' ? p : 'system'
    } catch {
      return 'system'
    }
  }
  function apply() {
    var p = pref()
    var theme = p === 'system' ? (media.matches ? 'light' : 'dark') : p
    document.documentElement.dataset.theme = theme
    var meta = document.querySelector('meta[name="theme-color"]')
    if (meta)
      meta.setAttribute('content', theme === 'light' ? '#F3F5F8' : '#0E1116')
  }
  apply()
  media.addEventListener('change', apply)
  window.addEventListener('storage', function (e) {
    if (e.key === KEY) apply()
  })
  window.__runbookApplyTheme = apply
})()
