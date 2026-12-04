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

// Põe a data no campo de data do filtro. Aceita input date (AAAA-MM-DD) ou
// texto (DD/MM/AAAA); dispara os eventos para os plugins de calendário.
async function definirData(page, iso) {
  const [y, m, d] = iso.split('-');
  const ok = await page.evaluate(({ iso, br }) => {
    const cand = [...document.querySelectorAll('input')].filter(e =>
      e.type === 'date' || /data|dt_|dia/i.test(e.id + ' ' + e.name));
    if (!cand.length) return null;
    const e = cand[0];
    e.value = e.type === 'date' ? iso : br;
    if (window.jQuery) { try { jQuery(e).datepicker && jQuery(e).datepicker('setDate', br); } catch (x) {} }
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
    return (e.id || e.name) + '=' + e.value;
  }, { iso, br: `${d}/${m}/${y}` });
  if (!ok) throw new Error('Campo de data não encontrado no filtro');
  console.log('Data definida:', ok);
}

async function filtrarELer(page) {
  await page.evaluate((cidade) => {
    const c = document.getElementById('id_cidade'); if (c) c.value = cidade;
    if (typeof loadEscalas === 'function') loadEscalas();
  }, CIDADE);
  await page.waitForFunction(() => {
    const t = document.getElementById('lista_escala');
    return t && !t.classList.contains('d-none') && t.querySelectorAll('tr').length > 3;
  }, { timeout: 45000 });
  await page.waitForTimeout(1500);
  // Mesma extração do poa.js (formato que a ponte e as páginas já entendem).
  return page.evaluate(() => {
    const linhas = document.getElementById('lista_escala').querySelectorAll('tr');
    const out = []; let obm = 'GERAL', vtr = 'IND';
    const RE = /(SD|CB|SGT|TEN|CAP|MAJ|TC|CEL|ASP|SUB|AL)\s+[^0-9]+/i;
    for (const tr of linhas) {
      if (tr.classList.contains('dtrg-level-1')) { obm = tr.innerText.trim(); continue; }
      if (tr.classList.contains('dtrg-level-2')) { vtr = tr.innerText.split('(')[0].trim(); continue; }
      if (!(tr.classList.contains('odd') || tr.classList.contains('even'))) continue;
      const c = tr.querySelectorAll('td');
      if (c.length >= 7) {
        let nome = c[1]?.innerText.trim() || '', func = c[2]?.innerText.trim() || '';
        const hi = c[4]?.innerText.trim() || '', hf = c[6]?.innerText.trim() || '';
        if (!nome || nome === 'ND' || !func) {
          const m = tr.innerText.replace(/\n/g, ' ').match(RE); if (m) nome = m[0].trim(); if (!func) func = 'ND';
        }
        if (nome && nome !== 'ND') out.push({ obm, vtr, nome, func, horario: hi && hf ? `${hi} ${hf}` : hi });
      } else {
        const tx = tr.innerText.replace(/\n/g, ' ').trim();
        const hs = tx.match(/\b\d{2}:\d{2}\b/g) || [];
        const m = tx.match(RE);
        if (m) out.push({ obm, vtr, nome: m[0].trim(), func: 'ND', horario: hs.join(' ') });
      }
    }
    return out;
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
        fs.writeFileSync(`escalas/${iso}.json`, JSON.stringify({ data: iso, geradoEm: new Date().toISOString(), dados }));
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
