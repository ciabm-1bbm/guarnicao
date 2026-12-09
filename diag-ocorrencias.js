// Diagnóstico: colunas da tabela da escala (cons_guarnicao) — onde está o Id Funcional?
const { chromium } = require('playwright');
const { BASE, login, abrirNavegador, fecharAvisos } = require('./e193-login');
(async () => {
  const { browser, page } = await abrirNavegador(chromium);
  try {
    await login(page, process.env.E193_USER, process.env.E193_PASS);
    await page.goto(BASE + '/index.php', { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(2500); await fecharAvisos(page);
    await page.evaluate(() => { try { loadModulo('gua', '23', 'cons_guarnicao.php'); } catch (e) {} });
    await page.waitForSelector('input[value="Filtrar"]', { timeout: 30000 });
    await page.evaluate(() => { const c = document.getElementById('id_cidade'); if (c) c.value = '325'; document.querySelector('input[value="Filtrar"]').click(); });
    await page.waitForFunction(() => { const t = document.getElementById('lista_escala'); return t && t.querySelectorAll('tr').length > 3; }, { timeout: 45000 });
    await page.waitForTimeout(2000);
    const r = await page.evaluate(() => {
      const t = document.getElementById('lista_escala');
      const cab = [...t.querySelectorAll('thead th')].map(th => th.innerText.trim());
      const linhas = [...t.querySelectorAll('tr.odd, tr.even')].slice(0, 6).map(tr =>
        [...tr.querySelectorAll('td')].map(td => ({ txt: td.innerText.replace(/\s+/g, ' ').trim().slice(0, 60),
          html: td.innerHTML.replace(/\s+/g, ' ').slice(0, 260) })));
      // DataTables: colunas escondidas e dados brutos da linha
      let dt = null;
      try { const api = jQuery('#lista_escala').DataTable(); dt = { cols: api.columns().header().toArray().map(h => h.innerText), vis: api.columns().visible().toArray(), row0: api.row(0).data() }; } catch (e) { dt = 'sem DataTable: ' + e.message; }
      return { cab, linhas, dt };
    });
    console.log(JSON.stringify(r, null, 1));
  } catch (e) { console.error('Erro:', e.message); process.exitCode = 1; }
  finally { await browser.close(); }
})();
