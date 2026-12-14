// ============================================================================
//  Coletor E193 — OCORRÊNCIAS EM ANDAMENTO (Monitoramento › Ocorrências)
//
//  Desde dez/2026 o /aodc/oc.php exige login. As pontes do Apps Script que
//  liam a página sem login passaram a receber só a tela "Área de Login", e os
//  monitores (monitor.html, monitor.cbmrs.html) e o painel do CIOSP ficaram
//  vazios.
//
//  Este coletor entra uma vez, fica de olho no oc.php e, a cada leitura,
//  publica dados/AODC_ATIVAS.json no branch "ao-vivo" do repositório do site.
//  As páginas leem pelo raw.githubusercontent.com (sem esperar o GitHub Pages
//  reconstruir o site), então o atraso fica perto do intervalo de leitura.
//
//  Roda por quase 6 horas (limite de um job do GitHub) e o workflow chama a
//  próxima rodada ao terminar.
// ============================================================================

const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { BASE, login, abrirNavegador, salvarDiagnostico } = require('./e193-login');

const URL_OC = BASE + '/aodc/oc.php';
const INTERVALO_S = Number(process.env.INTERVALO_S || 30);       // entre leituras
const DURACAO_MIN = Number(process.env.DURACAO_MIN || 345);      // da rodada inteira
const HEARTBEAT_S = 60;                                          // publica mesmo sem mudança
const REPO_SITE = process.env.REPO_SITE || 'ciabm-1bbm/site2027';
const BRANCH = process.env.BRANCH_AO_VIVO || 'ao-vivo';
const TOKEN = process.env.TOKEN_SITE;
const ARQ = 'dados/AODC_ATIVAS.json';

const dormir = ms => new Promise(r => setTimeout(r, ms));
const SIT = { 'DESLOCAMENTO': 'Desl', 'NO LOCAL': 'Cheg', 'RETORNO': 'Retor' };

// ---------------------------------------------------------------------------
// Leitura de um card do oc.php. O texto de cada <article> vem assim:
//   01 / OC 971570 / 03/12/2026 às 21:21 / ATENDIMENTO PRÉ-HOSPITALAR /
//   GUAÍBA · CENTRO / DONA ANTÔNIA DA SILVA PINHEIRO 172 /
//   2 / viaturas / 3 / no efetivo /
//   ABT-0391 / GUAÍBA / Deslocamento / 21:22 / AR-296 / GUAÍBA / ...
// ---------------------------------------------------------------------------
function lerCard(txt) {
  const L = txt.split('\n').map(s => s.trim()).filter(Boolean);
  const oc = (/OC\s+(\d+)/.exec(txt) || [])[1];
  const dh = /(\d{2})\/(\d{2})\/(\d{4})\s+às\s+(\d{2}:\d{2})/.exec(txt);
  if (!oc || !dh) return null;
  const iDh = L.findIndex(l => l.includes(dh[0]));
  const tipo = (L[iDh + 1] || '').toUpperCase();
  const iLugar = L.findIndex((l, i) => i > iDh && l.includes(' · '));
  const [cidade, bairro] = iLugar >= 0 ? L[iLugar].split(' · ').map(s => s.trim()) : ['', ''];
  const endereco = iLugar >= 0 ? (L[iLugar + 1] || '') : '';
  const iEf = L.findIndex(l => /^no efetivo$/i.test(l));
  const efetivo = iEf > 0 ? Number(L[iEf - 1]) || 0 : 0;

  const viaturas = [];
  for (let i = Math.max(iEf + 1, 0); i < L.length; i++) {
    if (!/^[A-Z]{1,5}-\d{2,6}$/.test(L[i])) continue;
    const v = { prefixo: L[i], unidade: '', situacao: '', sit: '', hora: '' };
    let j = i + 1;
    if (L[j] && !SIT[L[j].toUpperCase()] && !/^[A-Z]{1,5}-\d{2,6}$/.test(L[j])) v.unidade = L[j++];
    if (L[j] && SIT[L[j].toUpperCase()]) { v.situacao = L[j]; v.sit = SIT[L[j].toUpperCase()]; j++; }
    if (L[j] && /^\d{1,2}:\d{2}$/.test(L[j])) v.hora = L[j++];
    viaturas.push(v);
    i = j - 1;
  }
  return {
    id: oc,
    data: `${dh[3]}-${dh[2]}-${dh[1]}`,
    hora: dh[4],
    dataHora: `${dh[1]}/${dh[2]}/${dh[3]} ${dh[4]}`,
    tipo, cidade: (cidade || '').toUpperCase(), bairro: bairro || '', endereco,
    efetivo, viaturas,
  };
}

async function lerPagina(page) {
  await page.goto(URL_OC, { waitUntil: 'domcontentloaded', timeout: 45000 });
  // Sessão caiu? O E193 manda de volta para a tela de login.
  const ok = await page.getByRole('heading', { name: /Ocorrências em andamento/i })
    .waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
  if (!ok) return null;
  await page.waitForTimeout(1500);   // os cards chegam por JavaScript
  const resumo = await page.evaluate(() => {
    const r = {};
    document.querySelectorAll('article').forEach(a => {
      const t = a.innerText.split('\n').map(s => s.trim()).filter(Boolean);
      if (t.length === 2 && /^\d+$/.test(t[0])) r[t[1]] = Number(t[0]);   // cards do resumo
    });
    return r;
  });
  const textos = await page.$$eval('article', els => els.map(e => e.innerText));
  const ocorrencias = textos.map(lerCard).filter(Boolean);
  const abertas = resumo['Ocorrências abertas'];
  // Conferência: o próprio oc.php diz quantas estão abertas. Se não bate,
  // a página não terminou de carregar — melhor esperar a próxima leitura.
  if (abertas !== undefined && abertas !== ocorrencias.length) {
    await page.waitForTimeout(3000);
    const t2 = await page.$$eval('article', els => els.map(e => e.innerText));
    const o2 = t2.map(lerCard).filter(Boolean);
    if (o2.length !== abertas) {
      console.log(`Aviso: resumo diz ${abertas} abertas, li ${o2.length}.`);
    }
    return { resumo, ocorrencias: o2 };
  }
  return { resumo, ocorrencias };
}

// ---------------------------------------------------------------------------
// Publicação: um commit único (sem histórico) no branch ao-vivo, por push
// forçado. O branch serve só de "caixa de correio" para o JSON.
// ---------------------------------------------------------------------------
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ao-vivo-'));
const git = (...a) => execFileSync('git', a, { cwd: DIR, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
function prepararGit() {
  git('init', '-q');
  git('config', 'user.name', 'coletor-aodc');
  git('config', 'user.email', 'actions@users.noreply.github.com');
  git('checkout', '-q', '--orphan', BRANCH);
  fs.mkdirSync(path.join(DIR, 'dados'), { recursive: true });
  fs.writeFileSync(path.join(DIR, 'README.md'),
    'Branch de dados ao vivo (ocorrências em andamento do E193).\n' +
    'Reescrito a cada leitura pelo coletor monitor-aodc.js do repositório guarnicao.\n' +
    'Não edite à mão.\n');
}
function publicar(json) {
  fs.writeFileSync(path.join(DIR, ARQ), JSON.stringify(json));
  git('add', '-A');
  // Sempre um único commit: --amend depois do primeiro.
  const temCommit = (() => { try { git('rev-parse', '-q', '--verify', 'HEAD'); return true; } catch { return false; } })();
  git('commit', '-q', ...(temCommit ? ['--amend'] : []), '-m', 'Ocorrências em andamento — ' + json.lido_em);
  execFileSync('git', ['push', '-q', '--force',
    `https://x-access-token:${TOKEN}@github.com/${REPO_SITE}.git`, `${BRANCH}:${BRANCH}`],
    { cwd: DIR, stdio: ['ignore', 'pipe', 'pipe'] });
}

(async () => {
  if (!TOKEN) { console.error('ERRO: falta TOKEN_SITE.'); process.exit(1); }
  prepararGit();
  const { browser, page } = await abrirNavegador(chromium);
  const fim = Date.now() + DURACAO_MIN * 60000;
  let ultimoConteudo = '', ultimaPub = 0, leituras = 0, falhasSeguidas = 0;

  try {
    await login(page, process.env.E193_USER, process.env.E193_PASS);

    while (Date.now() < fim) {
      const inicio = Date.now();
      try {
        let r = await lerPagina(page);
        if (!r) {
          console.log('Sessão caiu — entrando de novo...');
          await login(page, process.env.E193_USER, process.env.E193_PASS);
          r = await lerPagina(page);
          if (!r) throw new Error('oc.php não abriu nem depois de novo login');
        }
        leituras++; falhasSeguidas = 0;
        const conteudo = JSON.stringify(r.ocorrencias);
        const mudou = conteudo !== ultimoConteudo;
        if (mudou || Date.now() - ultimaPub > HEARTBEAT_S * 1000) {
          publicar({
            lido_em: new Date().toISOString(),
            fonte: 'E193 /aodc/oc.php',
            resumo: r.resumo,
            total: r.ocorrencias.length,
            ocorrencias: r.ocorrencias,
          });
          ultimaPub = Date.now(); ultimoConteudo = conteudo;
          const poa = r.ocorrencias.filter(o => o.cidade === 'PORTO ALEGRE').length;
          console.log(`${new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' })} ` +
                      `publicado: ${r.ocorrencias.length} no RS, ${poa} em POA${mudou ? '' : ' (sem mudança)'}`);
        }
      } catch (e) {
        falhasSeguidas++;
        console.log(`Falha na leitura (${falhasSeguidas} seguida[s]): ${e.message.split('\n')[0]}`);
        if (falhasSeguidas === 1) await salvarDiagnostico(page, 'falha lendo oc.php');
        if (falhasSeguidas >= 10) throw new Error('10 falhas seguidas — encerrando a rodada');
      }
      await dormir(Math.max(1000, INTERVALO_S * 1000 - (Date.now() - inicio)));
    }
    console.log(`✅ Rodada encerrada: ${leituras} leituras.`);
  } catch (err) {
    console.error('Erro:', err.message);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
