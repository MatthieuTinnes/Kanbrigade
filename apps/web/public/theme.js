// Sets the theme before the first render (same key and values as lib/theme.ts). A file rather
// than an inline script: the Content-Security-Policy only allows the scripts of the site.
try {
  var pref = null
  try {
    pref = localStorage.getItem('kanbrigade.theme')
  } catch {
    // Storage unavailable (private browsing): the system's theme.
  }
  var dark =
    pref === 'dark' ||
    (pref !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.querySelector('meta[name="theme-color"]').content = dark ? '#181b21' : '#16181d'
} catch {
  // The interface sets the theme again once loaded.
}
