(function () {
  try {
    var saved = localStorage.getItem('tk-theme');
    var dark =
      saved === 'dark' ||
      ((saved === null || saved === 'system') &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', dark);
  } catch (e) {
    /* storage blocked: keep the light theme */
  }
})();
