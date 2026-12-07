// Diagnóstico 3: o que as telas de ocorrências devolvem (pendentes, consulta,
// dashboard e mapa de ativas). Registra as respostas JSON/HTML das chamadas.
const { chromium } = require('playwright');
const fs = require('fs');
const { BASE, login, abrirNavegador, fecharAvisos } = require('./e193-login');
(async () => {
  const { browser, page } = await abrirNavegador(chromium);
  fs.mkdirSync('diag', { recursive: true });
  const salvar = async (n) => { fs.writeFileSync(`diag/${n}.html`, await page.content()); await page.screenshot({ path: `diag/${n}.png`, fullPage: true }).catch(()=>{}); };
  page.on('response', async r => {
    const u = r.url(); if (!/\.php/.test(u) || /heartbeat|notifica|listar_not/.test(u)) return;
    try { const t = await r.text(); if (t.length < 50) return;
      console.log(`RESP ${r.request().method()} ${u.replace(BASE,'')} [${t.length}] ${r.request().postData() ? 'POST=' + String(r.request().postData()).slice(0,300).replace(/\s+/g,' ') : ''}\n   ${t.slice(0, 700).replace(/\s+/g,' ')}`);
      fs.appendFileSync('diag/respostas.txt', `\n\n##### ${u}\n${r.request().postData() || ''}\n${t.slice(0, 20000)}`);
    } catch (e) {}
  });
  try {
    await login(page, process.env.E193_USER, process.env.E193_PASS);
    console.log('\n=== PENDENTES ===');
    await page.goto(BASE + '/index.php?modulo=.%2Fmodulos%2Fgestao%2Fbusca_ocorrencias.php&rotina=57&complemento=', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000); await fecharAvisos(page);
    const escopo = await page.$eval('#escopo_pendencias', e => e.value).catch(() => '?'); console.log('escopo inicial', escopo);
    await page.click('#btn_cons').catch(e => console.log('sem btn', e.message)); await page.waitForTimeout(8000); await salvar('10-pendentes-obm');
    await page.click('#alternar_escopo_pendencias').catch(()=>{}); await page.waitForTimeout(3000);
    console.log('escopo depois', await page.$eval('#escopo_pendencias', e => e.value).catch(() => '?'), await page.$eval('#alternar_escopo_pendencias', e => e.innerText).catch(()=>'?'));
    await page.click('#btn_cons').catch(()=>{}); await page.waitForTimeout(8000); await salvar('11-pendentes-esc2');
    const linhas = await page.evaluate(() => [...document.querySelectorAll('table tbody tr')].slice(0, 25).map(tr => tr.innerText.replace(/\s+/g,' ').trim().slice(0, 240)));
    console.log('LINHAS:'); linhas.forEach(l => console.log(' -', l));
    console.log('\n=== CONSULTA OCORRENCIAS ===');
    await page.goto(BASE + '/index.php?modulo=.%2Fmodulos%2Fgestao%2Fconsultas%2Focorrencias.php&rotina=80&complemento=', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6000); await salvar('20-consulta');
    const ctr = await page.evaluate(() => [...document.querySelectorAll('button,select,input')].map(e => `${e.tagName}#${e.id}[${e.name}] ${e.type} = ${(e.value||e.innerText||'').slice(0,40)} ${e.tagName==='SELECT'?[...e.options].map(o=>o.value+'='+o.text).slice(0,15).join(';'):''} ${(e.getAttribute('onclick')||'').slice(0,80)}`));
    ctr.forEach(c => console.log(' -', c));
    console.log('\n=== DASHBOARD ===');
    await page.goto(BASE + '/aodc/dashboard_ocorrencias.php', { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(9000); await salvar('30-dashboard');
    console.log('TEXTO:', (await page.evaluate(() => document.body.innerText)).replace(/\s+/g,' ').slice(0, 2500));
    console.log('\n=== MAPA ATIVAS ===');
    await page.goto(BASE + '/painel/painel.php', { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(9000); await salvar('40-mapa');
    console.log('TEXTO:', (await page.evaluate(() => document.body.innerText)).replace(/\s+/g,' ').slice(0, 1500));
  } catch (e) { console.error('Erro:', e.message); await salvar('99-erro'); process.exitCode = 1; }
  finally { await browser.close(); }
})();
