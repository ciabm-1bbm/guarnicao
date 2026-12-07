// Diagnóstico: procura no E193 uma tela que liste TODAS as ocorrências do dia
// (abertas, em atendimento e finalizadas). Gera diag/*.html e diag/*.png.
const { chromium } = require('playwright');
const fs = require('fs');
const { BASE, login, abrirNavegador, fecharAvisos } = require('./e193-login');
(async () => {
  const { browser, page } = await abrirNavegador(chromium);
  fs.mkdirSync('diag', { recursive: true });
  const salvar = async (n) => { fs.writeFileSync(`diag/${n}.html`, await page.content()); await page.screenshot({ path: `diag/${n}.png`, fullPage: true }).catch(()=>{}); };
  try {
    await login(page, process.env.E193_USER, process.env.E193_PASS);
    await page.goto(BASE + '/index.php', { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(3000); await fecharAvisos(page);
    await salvar('00-inicio');
    const links = await page.evaluate(() => [...document.querySelectorAll('a,[onclick]')].map(a => ({
      t: (a.innerText || a.title || '').replace(/\s+/g, ' ').trim().slice(0, 80),
      h: a.getAttribute('href') || '', o: (a.getAttribute('onclick') || '').slice(0, 160) }))
      .filter(x => x.t || x.o));
    fs.writeFileSync('diag/menu.json', JSON.stringify(links, null, 1));
    console.log('MENU:'); links.forEach(l => console.log(' -', l.t, '|', l.h, '|', l.o));
    await page.goto(BASE + '/aodc/oc.php', { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(6000);
    await salvar('01-oc');
    const ctrls = await page.evaluate(() => [...document.querySelectorAll('button,select,input,a,[role=tab],label')].map(e => ({
      tag: e.tagName, id: e.id, name: e.name, t: (e.innerText || e.value || '').replace(/\s+/g,' ').trim().slice(0,60),
      h: e.getAttribute('href') || '', o: (e.getAttribute('onclick') || '').slice(0,120),
      opts: e.tagName === 'SELECT' ? [...e.options].map(o => o.value + '=' + o.text).slice(0, 30) : undefined })));
    console.log('OC.PHP CONTROLES:'); ctrls.forEach(c => console.log(' -', JSON.stringify(c)));
    const scripts = await page.evaluate(() => [...document.scripts].map(s => s.src || s.textContent.slice(0, 1500)));
    fs.writeFileSync('diag/oc-scripts.txt', scripts.join('\n\n=====\n\n'));
    const xhr = []; page.on('request', r => { if (/\.php|json/.test(r.url())) xhr.push(r.method() + ' ' + r.url()); });
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(8000);
    console.log('REQUISIÇÕES oc.php:'); [...new Set(xhr)].forEach(x => console.log(' -', x));
  } catch (e) { console.error('Erro:', e.message); await salvar('99-erro'); process.exitCode = 1; }
  finally { await browser.close(); }
})();
