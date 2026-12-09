// ============================================================================
//  Coletor E193 — versão headless (sem PC ligado) — COM DIAGNÓSTICO
//  Se algo der errado, salva "erro.png" (foto da tela) e "erro.html"
//  para descobrirmos o que a página realmente entregou.
//
//  Credenciais vêm das variáveis de ambiente (Secrets do GitHub),
//  nunca escritas aqui.
// ============================================================================

const { chromium } = require('playwright');
const fs = require('fs');
const { login, abrirNavegador } = require('./e193-login');

const USER      = process.env.E193_USER;
const PASS      = process.env.E193_PASS;
const URL_PONTE = process.env.URL_PONTE;

const URL_BASE = 'https://e193.cbm.rs.gov.br/index.php';
const CIDADE   = '325'; // Porto Alegre

// Identifica o robô como um Chrome comum (muitos sites recusam o "headless").
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
          '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

if (!USER || !PASS || !URL_PONTE) {
  console.error('ERRO: faltam variáveis E193_USER, E193_PASS ou URL_PONTE.');
  process.exit(1);
}

async function salvarDiagnostico(page, motivo) {
  try {
    console.log('--- DIAGNÓSTICO (' + motivo + ') ---');
    console.log('URL atual :', page.url());
    console.log('Título    :', await page.title());
    const inputs = await page.$$eval('input', els =>
      els.map(e => e.name || e.id || e.type || '?'));
    console.log('Campos input encontrados:', JSON.stringify(inputs));
    const cidadeVal = await page.evaluate(() => {
      const c = document.getElementById('id_cidade');
      return c ? c.value : '(campo ausente)';
    }).catch(() => '?');
    console.log('Valor de id_cidade:', JSON.stringify(cidadeVal));
    const texto = await page.evaluate(() =>
      (document.body ? document.body.innerText : '').slice(0, 600));
    console.log('Texto visível (início):\n' + texto);
    await page.screenshot({ path: 'erro.png', fullPage: true }).catch(() => {});
    const html = await page.content().catch(() => '');
    fs.writeFileSync('erro.html', html);
    console.log('--- (foto e HTML salvos como erro.png / erro.html) ---');
  } catch (e) {
    console.log('Não consegui salvar o diagnóstico:', e.message);
  }
}

// Um ciclo completo: abre a escala, filtra Porto Alegre, extrai e envia à ponte.
async function ciclo(page) {
    // ----- 1.5) FECHAR AVISOS/MODAIS PÓS-LOGIN -----------------------------
    // O E193 às vezes mostra o modal "Dados Desatualizados" (fechado por
    // FecharSenha()) e avisos em bPopup, que travam a tela inteira. Fechamos
    // tudo antes de navegar.
    await page.evaluate(() => {
      try { if (typeof FecharSenha === 'function') FecharSenha(); } catch (e) {}
      try {
        if (window.jQuery) {
          jQuery('.b-close').trigger('click');
          jQuery('#popup, #aviso_deslocamento').hide();
        }
      } catch (e) {}
      document.querySelectorAll('.modal.show').forEach(m => {
        m.classList.remove('show'); m.style.display = 'none';
      });
      document.querySelectorAll('.modal-backdrop').forEach(b => b.remove());
      document.body.classList.remove('modal-open');
      document.body.style.overflow = '';
      document.body.style.paddingRight = '';
    }).catch(() => {});
    await page.waitForTimeout(1000);

    // ----- 2) NAVEGAR ATÉ A ESCALA (com algumas tentativas) ----------------
    console.log('Navegando para a escala...');
    let chegou = false;
    for (let i = 0; i < 4 && !chegou; i++) {
      await page.evaluate(() => {
        // fecha de novo qualquer aviso que tenha reaparecido
        try { if (typeof FecharSenha === 'function') FecharSenha(); } catch (e) {}
        if (typeof loadModulo === 'function') {
          loadModulo('gua', '23', 'cons_guarnicao.php');
        } else {
          const link = document.querySelector('a[href*="cons_guarnicao.php"]');
          if (link) link.click();
        }
      }).catch(() => {});
      chegou = await page.waitForSelector('input[value="Filtrar"]', { timeout: 20000 })
        .then(() => true).catch(() => false);
    }
    if (!chegou) {
      await salvarDiagnostico(page, 'nao cheguei na tela do filtro (escala)');
      throw new Error('Nao cheguei na tela do filtro');
    }

    // ----- 3) FILTRAR ------------------------------------------------------
    // O campo de cidade é um autocomplete: o NOME aparece na caixa visível, mas
    // o VALOR real (o código) fica no input escondido #id_cidade — que no robô
    // vem vazio. A busca (loadEscalas) lê #id_cidade.value, então colocamos o
    // código de Porto Alegre (325) direto nesse input e chamamos loadEscalas()
    // na mesma hora, sem tocar na parte visual (mexer nela quebrava a busca).
    try {
      await page.waitForSelector('input[value="Filtrar"]', { timeout: 45000 });
    } catch (e) {
      await salvarDiagnostico(page, 'botao Filtrar nao apareceu');
      throw e;
    }
    await page.waitForTimeout(1500);
    console.log('Definindo cidade (325) e filtrando...');
    await page.evaluate((cidade) => {
      const c = document.getElementById('id_cidade');
      if (c) c.value = cidade;
      if (typeof loadEscalas === 'function') loadEscalas();
    }, CIDADE);

    // ----- 4) ESPERAR A TABELA CARREGAR ------------------------------------
    console.log('Aguardando a tabela...');
    try {
      await page.waitForFunction(() => {
        const t = document.getElementById('lista_escala');
        if (!t) return false;
        const visivel = !t.classList.contains('d-none');
        const linhas  = t.querySelectorAll('tr').length;
        return visivel && linhas > 3;
      }, { timeout: 45000 });
    } catch (e) {
      await salvarDiagnostico(page, 'tabela nao carregou');
      throw e;
    }
    await page.waitForTimeout(1500);

    // ----- 5) EXTRAIR (lógica idêntica ao V37) -----------------------------
    console.log('Extraindo dados...');
    const dados = await page.evaluate(() => {
      const tabela = document.getElementById('lista_escala');
      const linhas = tabela.querySelectorAll('tr');
      const out = [];
      let obmAtual = 'GERAL';
      let vtrAtual = 'IND';
      const ts = () => new Date().toISOString();

      for (const tr of linhas) {
        if (tr.classList.contains('dtrg-level-1')) { obmAtual = tr.innerText.trim(); continue; }
        if (tr.classList.contains('dtrg-level-2')) { vtrAtual = tr.innerText.split('(')[0].trim(); continue; }

        if (tr.classList.contains('odd') || tr.classList.contains('even')) {
          const cells = tr.querySelectorAll('td');
          // 1ª coluna da escala = Id Funcional (Id/CPF). Vai na frente do nome
          // ("2994739 SGT TRINDADE"), formato que as páginas já entendem: é por
          // ele que o painel acha a foto 3x4 de cada militar.
          const idf = ((cells[0]?.innerText || '').match(/\b\d{7}\b/) || tr.innerText.match(/\b\d{7}\b/) || [''])[0];
          const comId = n => (idf && n && n !== 'ND') ? idf + ' ' + n : n;
          if (cells.length >= 7) {
            let nome   = cells[1]?.innerText.trim() || '';
            let funcao = cells[2]?.innerText.trim() || '';
            const horaIni = cells[4]?.innerText.trim() || '';
            const horaFim = cells[6]?.innerText.trim() || '';
            const horario = (horaIni && horaFim) ? `${horaIni} ${horaFim}` : (horaIni || '');

            if (!nome || nome === 'ND' || !funcao) {
              const textoLinha = tr.innerText.replace(/\n/g, ' ').trim();
              const m = textoLinha.match(/(SD|CB|SGT|TEN|CAP|MAJ|TC|CEL|ASP|SUB|AL)\s+[^0-9]+/i);
              if (m) nome = m[0].trim();
              if (!funcao) funcao = 'ND';
            }
            if (nome && nome !== 'ND') {
              out.push({ obm: obmAtual, vtr: vtrAtual, nome: comId(nome), func: funcao, horario, id: idf, timestamp_extracao: ts() });
            }
          } else {
            const textoLinha = tr.innerText.replace(/\n/g, ' ').trim();
            const horarios = textoLinha.match(/\b\d{2}:\d{2}\b/g) || [];
            const horario = horarios.join(' ');
            let nome = 'ND';
            const m = textoLinha.match(/(SD|CB|SGT|TEN|CAP|MAJ|TC|CEL|ASP|SUB|AL)\s+[^0-9]+/i);
            if (m) nome = m[0].trim();
            let func = textoLinha;
            if (nome !== 'ND') func = func.replace(nome, '');
            horarios.forEach(h => { func = func.replace(h, ''); });
            func = func.replace(/\d{2}\/\d{2}\/\d{4}/g, '').replace(/[0-9]{7}/g, '').replace(/[-]/g, '').trim();
            if (func.length < 3) func = 'ND';
            if (nome !== 'ND') {
              out.push({ obm: obmAtual, vtr: vtrAtual, nome: comId(nome), func, horario, id: idf, timestamp_extracao: ts() });
            }
          }
        }
      }
      return out;
    });

    if (!dados.length) {
      await salvarDiagnostico(page, 'tabela carregou mas nao extraiu dados');
      throw new Error('Nenhum dado extraído.');
    }

    // ----- 6) ENVIAR PARA A PONTE ------------------------------------------
    console.log(`Extraídos ${dados.length} registros. Enviando para a ponte...`);
    const resp = await fetch(URL_PONTE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dados, timestamp_extracao: new Date().toISOString() }),
    });
    console.log(`Resposta da ponte: HTTP ${resp.status}`);
    if (resp.status !== 200) throw new Error('Ponte respondeu HTTP ' + resp.status);
    console.log(`✅ ${dados.length} registros enviados.`);

}

// Sessão do E193 caiu? A index.php volta a mostrar o link "Entrar" do Keycloak.
async function sessaoCaiu(page) {
  return page.url().includes('/sso/') ||
    (await page.locator('a[href*="keycloak.php?action=login"]').count()) > 0;
}

const dormir = ms => new Promise(r => setTimeout(r, ms));

/* Modo contínuo (CONTINUO_MIN > 0): entra uma vez e repete o ciclo a cada
   INTERVALO_S segundos até completar CONTINUO_MIN minutos. O agendamento do
   GitHub ("a cada 5 min") atrasava horas; rodando direto, a escala na ponte
   fica com poucos minutos de idade. Sem CONTINUO_MIN, faz um ciclo só (como antes). */
const CONTINUO_MIN = Number(process.env.CONTINUO_MIN || 0);
const INTERVALO_S  = Number(process.env.INTERVALO_S || 120);

(async () => {
  const { browser, page } = await abrirNavegador(chromium);
  const fim = Date.now() + CONTINUO_MIN * 60000;
  let ciclos = 0, falhasSeguidas = 0;

  try {
    // ----- 1) LOGIN (Keycloak, módulo compartilhado) -----------------------
    await login(page, USER, PASS);

    do {
      const t0 = Date.now();
      try {
        await page.goto(URL_BASE, { waitUntil: 'networkidle' }).catch(() => {});
        if (await sessaoCaiu(page)) {
          console.log('Sessão caiu — entrando de novo...');
          await login(page, USER, PASS);
          await page.goto(URL_BASE, { waitUntil: 'networkidle' }).catch(() => {});
        }
        await ciclo(page);
        ciclos++; falhasSeguidas = 0;
      } catch (e) {
        falhasSeguidas++;
        console.error(`Falha no ciclo (${falhasSeguidas} seguida[s]): ${e.message.split('\n')[0]}`);
        if (!CONTINUO_MIN) throw e;
        if (falhasSeguidas >= 10) throw new Error('10 falhas seguidas — encerrando a rodada');
      }
      if (!CONTINUO_MIN) break;
      const espera = Math.max(5000, INTERVALO_S * 1000 - (Date.now() - t0));
      if (Date.now() + espera >= fim) break;
      await dormir(espera);
    } while (Date.now() < fim);

    if (CONTINUO_MIN) console.log(`Rodada encerrada: ${ciclos} ciclos.`);
  } catch (err) {
    console.error('Erro durante a coleta:', err.message);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
