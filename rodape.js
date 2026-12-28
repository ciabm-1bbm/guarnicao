/* Rodapé de créditos — Sistema desenvolvido por Sd Medeiros · 1º BBM */
(function () {
  function por() {
    if (document.getElementById('rodape-medeiros')) return;
    var ano = new Date().getFullYear();
    var p = document.createElement('div');
    p.id = 'rodape-medeiros';
    p.textContent = 'Sistema desenvolvido por Sd Medeiros · 1º BBM · ' + (ano > 2026 ? '2026–' + ano : '2026');
    p.style.cssText = 'clear:both;text-align:center;font:12px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;' +
      'color:#8a8f98;letter-spacing:.02em;padding:18px 12px 14px;margin:0;opacity:.9';
    document.body.appendChild(p);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', por); else por();
})();
