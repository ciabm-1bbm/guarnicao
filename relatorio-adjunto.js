// ============================================================================
//  Coletor E193 — RELATÓRIO OPERACIONAL DO ADJUNTO (1º BBM)
//
//  Junta as ocorrências do 1º BBM de ONTEM e HOJE, com hora e pelotão, e
//  grava dados/RELATORIO_ADJUNTO.json. A página relatorio-adjunto.html (no
//  repositório do site) lê esse arquivo e monta a mensagem de WhatsApp de
//  qualquer turno (08h–20h ou 20h–08h) que caiba nesses dois dias.
//
//  Duas fontes:
//   1) Relatórios › Parametrizado Geral, abrangência BBM — ocorrências
//      FINALIZADAS, com as colunas Obm. e Hora (que vêm escondidas na tela).
//   1b) Relatórios › Ocorrências Pendentes, escopo BBM — abertas e ainda não
//      finalizadas (em andamento ou encerradas aguardando finalização).
//   2) Monitoramento › Ocorrências (/aodc/oc.php) — as que ainda estão
//      ABERTAS em Porto Alegre, para o relatório não sair baixo só porque a
//      guarnição ainda não fechou o atendimento. Vão marcadas "em andamento".
// ============================================================================

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { BASE, login, abrirNavegador, fecharAvisos, salvarDiagnostico } = require('./e193-login');

const SAIDA = 'dados/RELATORIO_ADJUNTO.json';
const URL_PARAM = BASE + '/index.php?modulo=.%2Fmodulos%2Fgestao%2Frelatorios%2Fparametrizado_geral.php&rotina=64&complemento=';
const URL_ABERTAS = BASE + '/aodc/oc.php';

// Datas no fuso de Brasília, não no do servidor do GitHub (UTC).
function dataBR(offsetDias = 0) {
  const d = new Date(Date.now() + offsetDias * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d); // AAAA-MM-DD
}
const brParaIso = s => { const m = /(\d{2})\/(\d{2})\/(\d{4})/.exec(s || ''); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
const ultimoTrecho = s => (s || '').split('/').pop().trim();

// Só o 1º BBM (Porto Alegre). O E193 às vezes devolve o estado inteiro mesmo
// com a abrangência em BBM, então o filtro final é sempre pela OBM da linha.
const eh1BBM = obm => /^\s*1\s*[º°o]?\s*BBM\b/i.test(String(obm || ''));

async function coletarFinalizadas(page, inicio, fim) {
  console.log(`Parametrizado Geral (BBM) de ${inicio} até ${fim}...`);
  await page.goto(URL_PARAM, { waitUntil: 'networkidle' });
  await fecharAvisos(page);

  await page.getByLabel('Data Inicial:').fill(inicio);
  await page.getByLabel('Data Final:').fill(fim);

  // O botão alterna OBM → BBM → CBMRS. Queremos BBM (= 1º BBM, o do usuário).
  const abr = page.getByRole('button', { name: /Abrangência atual/ });
  for (let i = 0; i < 4; i++) {
    const nome = (await abr.getAttribute('aria-label').catch(() => '')) || (await abr.innerText());
    if (/atual:\s*BBM\b/i.test(nome) || /^\s*BBM\s*$/m.test(await abr.innerText())) break;
    await abr.click();
    await page.waitForTimeout(400);
  }
  const abrFinal = (await abr.getAttribute('aria-label').catch(() => '')) || (await abr.innerText());
  console.log('Abrangência:', abrFinal.replace(/\s+/g, ' ').trim());
  if (!/\bBBM\b/.test(abrFinal) || /CBMRS/.test(abrFinal)) {
    await salvarDiagnostico(page, 'nao consegui pôr a abrangência em BBM');
    throw new Error('Abrangência não ficou em BBM');
  }

  await page.getByRole('button', { name: 'Consultar', exact: true }).click();

  // Espera a tabela (DataTables) cujo cabeçalho tem "Nº Oc.".
  try {
    await page.waitForFunction(() => {
      const $ = window.jQuery;
      if (!$ || !$.fn.dataTable) return false;
      return $.fn.dataTable.tables().some(t => /Nº Oc/.test(t.tHead ? t.tHead.innerText : ''));
    }, { timeout: 120000 });
  } catch (e) {
    await salvarDiagnostico(page, 'a consulta nao devolveu tabela');
    throw e;
  }
  await page.waitForTimeout(1500);

  // Obm. e Hora vêm ocultas: manda o DataTables mostrar todas as colunas e
  // todas as linhas, e lê o texto renderizado (rows().data() traz dado bruto).
  const res = await page.evaluate(async () => {
    const $ = window.jQuery;
    const t = $.fn.dataTable.tables().find(x => /Nº Oc/.test(x.tHead ? x.tHead.innerText : ''));
    const dt = $(t).DataTable();
    dt.columns().visible(true, false);
    dt.page.len(-1).draw(false);
    await new Promise(r => setTimeout(r, 1200));
    const cab = [...t.tHead.querySelectorAll('th')].map(th => th.innerText.trim());
    const linhas = [];
    t.tBodies[0].querySelectorAll('tr').forEach(tr => {
      const tds = tr.querySelectorAll('td');
      if (tds.length < cab.length - 1) return;           // linha de agrupamento por cidade
      const o = {};
      cab.forEach((c, i) => { o[c] = tds[i] ? tds[i].innerText.replace(/\s+/g, ' ').trim() : ''; });
      linhas.push(o);
    });
    const info = (document.querySelector('.dataTables_info') || {}).innerText || '';
    return { cab, linhas, info, total: dt.rows().count() };
  });

  console.log('Colunas:', JSON.stringify(res.cab));
  console.log(`Linhas lidas: ${res.linhas.length} de ${res.total}. Rodapé: ${res.info.trim()}`);
  const precisa = ['Nº Oc.', 'Data', 'Emergência', 'Obm.', 'Hora'];
  const faltam = precisa.filter(c => !res.cab.includes(c));
  if (faltam.length) {
    await salvarDiagnostico(page, 'faltam colunas: ' + faltam.join(', '));
    throw new Error('Colunas fora do esperado: faltam ' + faltam.join(', '));
  }

  // Uma ocorrência com duas viaturas vem em duas linhas: agrupa pelo número.
  const porOc = new Map();
  let fora = 0;
  for (const l of res.linhas) {
    const oc = l['Nº Oc.'];
    if (!/^\d+$/.test(oc)) continue;
    if (!eh1BBM(l['Obm.'])) { fora++; continue; }
    const viat = (l['Viaturas'] || '').trim();
    if (porOc.has(oc)) {
      const o = porOc.get(oc);
      if (viat && !o.viaturas.includes(viat)) o.viaturas.push(viat);
      continue;
    }
    porOc.set(oc, {
      oc,
      data: brParaIso(l['Data']),
      hora: (l['Hora'] || '').slice(0, 5),
      tipo: l['Emergência'],
      bairro: l['Bairro'] || '',
      local: l['Local'] || '',
      viaturas: viat ? [viat] : [],
      obm: l['Obm.'],
      pelotao: ultimoTrecho(l['Obm.']),
      situacao: 'finalizada',
    });
  }
  if (fora) console.log(`Descartadas ${fora} linhas de outras OBMs (fora do 1º BBM).`);
  return [...porOc.values()];
}

// Ocorrências PENDENTES (abertas e ainda não finalizadas no E193), da tela
// Relatórios › Ocorrências Pendentes, com escopo BBM. Cobre o buraco entre o
// Parametrizado (só finalizadas) e o oc.php (só com viatura empenhada agora):
// ocorrência já encerrada pela guarnição mas ainda não finalizada não aparecia
// em nenhuma das duas.
const URL_PENDENTES = BASE + '/index.php?modulo=.%2Fmodulos%2Fgestao%2Fbusca_ocorrencias.php&rotina=57&complemento=';
async function coletarPendentes(page, inicioBR, fimBR) {
  console.log('Ocorrências pendentes (busca_ocorrencias, escopo BBM)...');
  await page.goto(URL_PENDENTES, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#btn_cons', { timeout: 30000 });
  await page.waitForTimeout(2500);
  await fecharAvisos(page).catch(() => {});
  // Escopo: OBM (só a lotação do usuário) → BBM (o batalhão inteiro).
  for (let i = 0; i < 2; i++) {
    const esc = await page.$eval('#escopo_pendencias', e => e.value).catch(() => '');
    if (esc === 'bbm') break;
    await page.click('#alternar_escopo_pendencias').catch(() => {});
    await page.waitForTimeout(2500);
  }
  const iso = br => br.split('/').reverse().join('-');
  await page.evaluate(([a, b]) => {
    for (const [id, v] of [['dt_inicial', a], ['dt_final', b]]) {
      const e = document.getElementById(id); if (!e) continue;
      e.value = v; e.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }, [iso(inicioBR), iso(fimBR)]);
  const [resp] = await Promise.all([
    page.waitForResponse(r => r.url().includes('cons_ocorrencias.php'), { timeout: 45000 }),
    page.click('#btn_cons'),
  ]);
  const lista = await resp.json().catch(() => null);
  if (!Array.isArray(lista)) throw new Error('resposta das pendentes fora do esperado');
  const porOc = new Map();
  for (const l of lista) {
    const oc = String(l.id_ocorrencia || '');
    if (!/^\d+$/.test(oc) || !eh1BBM(l.nm_obm)) continue;
    const vtr = String(l.nm_viatura || '').trim();
    if (porOc.has(oc)) { const o = porOc.get(oc); if (vtr && !o.viaturas.includes(vtr)) o.viaturas.push(vtr); continue; }
    const encerrada = /ENCERRAD/i.test(l.de_encerrada || '');
    porOc.set(oc, {
      oc, data: brParaIso(l.dt_ocorrencia || ''), hora: String(l.tm_ocorrencia || '').slice(0, 5),
      tipo: l.nm_tp_emergencia || '', bairro: l.nm_bairro || '', local: String(l.nm_logra || '').trim(),
      viaturas: vtr ? [vtr] : [], obm: l.nm_obm || '', pelotao: ultimoTrecho(l.nm_obm || ''),
      situacao: encerrada ? 'encerrada (aguardando finalização)' : 'em andamento',
    });
  }
  console.log(`Pendentes do 1º BBM: ${porOc.size} (${lista.length} linhas)`);
  return [...porOc.values()];
}

async function coletarAbertas(page) {
  console.log('Ocorrências em andamento (oc.php)...');
  await page.goto(URL_ABERTAS, { waitUntil: 'domcontentloaded' }); // a página se atualiza sozinha: nunca fica "networkidle"
  await page.waitForSelector('article', { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(1500);

  const cards = await page.$$eval('article', els => els.map(e => e.innerText));
  const out = [];
  for (const txt of cards) {
    const linhas = txt.split('\n').map(s => s.trim()).filter(Boolean);
    const oc = (/OC\s+(\d+)/.exec(txt) || [])[1];
    const dh = /(\d{2}\/\d{2}\/\d{4})\s+às\s+(\d{2}:\d{2})/.exec(txt);
    if (!oc || !dh) continue;
    const iDh = linhas.findIndex(l => l.includes(dh[0]));
    const tipo = linhas[iDh + 1] || '';
    const lugar = linhas.find(l => l.includes(' · ')) || '';
    const [cidade, bairro] = lugar.split(' · ').map(s => (s || '').trim());
    if (cidade !== 'PORTO ALEGRE') continue;
    // Viaturas: "ABT-0594" seguido do nome da unidade ("TERESÓPOLIS").
    const viaturas = [], unidades = [];
    linhas.forEach((l, i) => {
      if (/^[A-Z]{2,5}-\d{3,5}$/.test(l)) { viaturas.push(l); unidades.push(linhas[i + 1] || ''); }
    });
    out.push({
      oc, data: brParaIso(dh[1]), hora: dh[2], tipo, bairro: bairro || '', local: '',
      viaturas, obm: unidades[0] || '', pelotao: unidades[0] || '', situacao: 'em andamento',
    });
  }
  console.log(`Em andamento em Porto Alegre: ${out.length}`);
  return out;
}

(async () => {
  const { browser, page } = await abrirNavegador(chromium);
  try {
    await login(page, process.env.E193_USER, process.env.E193_PASS);

    const inicio = dataBR(-1), fim = dataBR(0);
    const finalizadas = await coletarFinalizadas(page, inicio, fim);
    if (!finalizadas.length) {
      // Dois dias inteiros do 1º BBM sem nenhuma ocorrência = sessão/filtro falhou.
      await salvarDiagnostico(page, 'tabela veio vazia');
      throw new Error('Nenhuma ocorrência lida — arquivo anterior mantido');
    }

    let pendentes = [];
    try { pendentes = await coletarPendentes(page, inicio, fim); }
    catch (e) { console.log('Aviso: não li as ocorrências pendentes:', e.message); await salvarDiagnostico(page, 'pendentes: ' + e.message); }
    let abertas = [];
    try { abertas = await coletarAbertas(page); }
    catch (e) { console.log('Aviso: não li as ocorrências em andamento:', e.message); }
    const jaTem = new Set(finalizadas.map(o => o.oc));
    pendentes = pendentes.filter(o => !jaTem.has(o.oc));
    pendentes.forEach(o => jaTem.add(o.oc));
    // oc.php completa a viatura/situação ao vivo e pega o que ainda não caiu nas pendentes
    const porOcPend = new Map(pendentes.map(o => [o.oc, o]));
    abertas = abertas.filter(o => {
      const p = porOcPend.get(o.oc);
      if (p) { o.viaturas.forEach(v => { if (!p.viaturas.includes(v)) p.viaturas.push(v); }); p.situacao = 'em andamento'; return false; }
      return !jaTem.has(o.oc);
    });
    const naoFinalizadas = [...pendentes, ...abertas];

    const ocorrencias = [...finalizadas, ...naoFinalizadas]
      .sort((a, b) => (a.data + a.hora).localeCompare(b.data + b.hora) || a.oc.localeCompare(b.oc));

    const saida = {
      geradoEm: new Date().toISOString(),
      periodo: { inicio, fim },
      fonte: 'E193 — Parametrizado Geral (finalizadas, BBM) + Ocorrências Pendentes (abertas não finalizadas, BBM) + /aodc/oc.php (em andamento, Porto Alegre)',
      totalFinalizadas: finalizadas.length,
      totalEmAndamento: naoFinalizadas.length,
      totalPendentes: pendentes.length,
      ocorrencias,
    };
    fs.mkdirSync(path.dirname(SAIDA), { recursive: true });
    fs.writeFileSync(SAIDA, JSON.stringify(saida, null, 1), 'utf8');
    console.log(`✅ Gravado ${SAIDA}: ${finalizadas.length} finalizadas + ${naoFinalizadas.length} não finalizadas (${pendentes.length} das pendentes).`);
  } catch (err) {
    console.error('Erro durante a coleta:', err.message);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
