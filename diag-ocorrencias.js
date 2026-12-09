// ============================================================================
//  Escala por dia — guarda a escala de serviço de cada data.
//
//  O coletor contínuo (poa.js) só manda à ponte a escala "do momento"; depois
//  da meia-noite o E193 já mostra o serviço do dia seguinte, ainda sendo
//  lançado. Este coletor lê a escala de datas específicas (filtro de data da
//  tela cons_guarnicao.php) e grava escalas/AAAA-MM-DD.json, que o relatório
//  do adjunto (aba Serviço Operacional) usa quando se escolhe uma data.
//
//  DATAS: lista "AAAA-MM-DD,AAAA-MM-DD" (padrão: hoje e ontem, em Brasília).
//  DIAG=1: só descreve o formulário da tela (para ajustar o filtro).
// ============================================================================

const { chromium } = require('playwright');
const fs = require('fs');
const { BASE, login, abrirNavegador, fecharAvisos, salvarDiagnostico } = require('./e193-login');

const USER = process.env.E193_USER, PASS = process.env.E193_PASS;
const CIDADE = '325';   // Porto Alegre
const DIAG = process.env.DIAG === '1';
if (!USER || !PASS) { console.error('Faltam E193_USER / E193_PASS.'); process.exit(1); }

function hojeBR(deslocDias = 0) {
  const d = new Date(Date.now() - 3 * 3600e3 + deslocDias * 86400e3);
  return d.toISOString().slice(0, 10);
}
const DATAS = (process.env.DATAS || `${hojeBR(0)},${hojeBR(-1)}`)
  .split(/[\s,]+/).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x));

async function abrirTelaEscala(page) {
  await page.goto(BASE + '/index.php', { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForTimeout(2500);
  await fecharAvisos(page);
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => {
      try { if (typeof FecharSenha === 'function') FecharSenha(); } catch (e) {}
      if (typeof loadModulo === 'function') loadModulo('gua', '23', 'cons_guarnicao.php');
      else { const a = document.querySelector('a[href*="cons_guarnicao.php"]'); if (a) a.click(); }
    }).catch(() => {});
    if (await page.waitForSelector('input[value="Filtrar"]', { timeout: 20000 }).then(() => true).catch(() => false)) return;
  }
  await salvarDiagnostico(page, 'nao cheguei na tela da escala');
  throw new Error('Não cheguei na tela da escala');
}

async function descreverFormulario(page) {
  const campos = await page.evaluate(() => {
    const f = document.querySelector('input[value="Filtrar"]');
    const raiz = (f && (f.closest('form') || f.closest('.card') || f.parentElement.parentElement.parentElement)) || document;
    return [...raiz.querySelectorAll('input,select')].map(e => ({
      tag: e.tagName, type: e.type, id: e.id, name: e.name, value: e.value,
      ph: e.placeholder || '', cls: e.className,
      onclick: (e.getAttribute('onclick') || '').slice(0, 120),
      label: (e.labels && e.labels[0] ? e.labels[0].innerText : (e.closest('div') ? e.closest('div').innerText.slice(0, 60) : '')).trim()
    }));
  });
  console.log('Campos do filtro:\n' + JSON.stringify(campos, null, 1));
  const fn = await page.evaluate(() => typeof loadEscalas === 'function' ? loadEscalas.toString().slice(0, 2500) : '(loadEscalas ausente)');
  console.log('loadEscalas():\n' + fn);
  await page.screenshot({ path: 'erro.png', fullPage: true }).catch(() => {});
  fs.writeFileSync('erro.html', await page.content());
}

// Data Inicial e Data Final (input type=date, AAAA-MM-DD) iguais à data pedida.
async function definirData(page, iso) {
  const ok = await page.evaluate((iso) => {
    const r = [];
    for (const id of ['dt_inicial', 'dt_final']) {
      const e = document.getElementById(id);
      if (!e) continue;
      e.value = iso;
      e.dispatchEvent(new Event('input', { bubbles: true }));
      e.dispatchEvent(new Event('change', { bubbles: true }));
      r.push(id + '=' + e.value);
    }
    return r.join(' ');
  }, iso);
  if (!ok) throw new Error('Campos de data (dt_inicial/dt_final) não encontrados');
  console.log('Datas definidas:', ok);
}

async function filtrarELer(page) {
  await page.evaluate((cidade) => {
    const c = document.getElementById('id_cidade'); if (c) c.value = cidade;
    const b = document.querySelector('input[value="Filtrar"]');
    if (b) b.click(); else if (typeof loadEscalas === 'function') loadEscalas();
  }, CIDADE);
  await page.waitForFunction(() => {
    const t = document.getElementById('lista_escala');
    return t && !t.classList.contains('d-none') && t.querySelectorAll('tr').length > 3;
  }, { timeout: 45000 });
  await page.waitForTimeout(1500);
  return page.evaluate(() => {
    const t = document.getElementById('lista_escala');
    const cab = [...t.querySelectorAll('thead th')].map(th => th.innerText.trim());
    const linhas = [...t.querySelectorAll('tr.odd, tr.even')].slice(0, 5).map(tr =>
      [...tr.querySelectorAll('td')].map(td => td.innerText.replace(/\s+/g, ' ').trim().slice(0, 50) + ' ||| ' + td.innerHTML.replace(/\s+/g, ' ').slice(0, 220)));
    let dt = null;
    try { const api = jQuery('#lista_escala').DataTable(); dt = { cols: api.columns().header().toArray().map(h => h.innerText), vis: api.columns().visible().toArray(), row0: api.row(0).data(), row1: api.row(1).data() }; } catch (e) { dt = 'sem DataTable: ' + e.message; }
    return [{ obm: 'DIAG', vtr: '', nome: JSON.stringify({ cab, linhas, dt }), func: '', horario: '' }];
  });
}

(async () => {
  const { browser, page } = await abrirNavegador(chromium);
  try {
    await login(page, USER, PASS);
    await abrirTelaEscala(page);
    if (DIAG) { await descreverFormulario(page); return; }
    fs.mkdirSync('escalas', { recursive: true });
    let gravados = 0;
    for (const iso of DATAS) {
      try {
        await abrirTelaEscala(page);
        await page.waitForTimeout(1200);
        await definirData(page, iso);
        const dados = await filtrarELer(page);
        if (!dados.length) throw new Error('nenhuma linha');
        console.log('DUMP', dados[0].nome);
        console.log(`✅ ${iso}: ${dados.length} linhas`);
        gravados++;
      } catch (e) {
        console.error(`❌ ${iso}: ${e.message.split('\n')[0]}`);
        await salvarDiagnostico(page, 'falha em ' + iso);
      }
    }
    if (!gravados) process.exitCode = 1;
  } catch (e) {
    console.error('Erro:', e.message);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
