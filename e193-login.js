// ============================================================================
//  Login no E193 — compartilhado pelos coletores (poa.js, Ocorrencias.js,
//  relatorio-adjunto.js).
//
//  Desde nov/2026 o E193 entra pelo Keycloak (realm e193, cliente e193-web):
//  a index.php mostra só um link "Entrar", que leva a uma página separada
//  (/sso/realms/e193/...) com os campos "Id Funcional" e "Senha".
//  O formulário antigo (#login / #senha / startE193) não existe mais, e era
//  nele que os coletores travavam com "campo de login nao apareceu".
// ============================================================================

const fs = require('fs');

const BASE = 'https://e193.cbm.rs.gov.br';
const URL_LOGIN = BASE + '/auth/keycloak.php?action=login';

// Identifica o robô como um Chrome comum (muitos sites recusam o "headless").
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
           '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function salvarDiagnostico(page, motivo) {
  try {
    console.log('--- DIAGNÓSTICO (' + motivo + ') ---');
    console.log('URL atual :', page.url().replace(/([?&](code|state|session_state)=)[^&]+/g, '$1…'));
    console.log('Título    :', await page.title());
    const inputs = await page.$$eval('input', els =>
      els.map(e => e.name || e.id || e.type || '?'));
    console.log('Campos input encontrados:', JSON.stringify(inputs));
    const texto = await page.evaluate(() =>
      (document.body ? document.body.innerText : '').slice(0, 600));
    console.log('Texto visível (início):\n' + texto);
    await page.screenshot({ path: 'erro.png', fullPage: true }).catch(() => {});
    fs.writeFileSync('erro.html', await page.content().catch(() => ''));
    console.log('--- (foto e HTML salvos como erro.png / erro.html) ---');
  } catch (e) {
    console.log('Não consegui salvar o diagnóstico:', e.message);
  }
}

// Fecha os avisos e modais que o E193 às vezes abre depois do login e que
// travam a tela inteira.
async function fecharAvisos(page) {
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
}

// Abre o navegador com o mesmo perfil que os coletores sempre usaram.
async function abrirNavegador(chromium) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    timezoneId: 'America/Sao_Paulo',
    locale: 'pt-BR',
    userAgent: UA,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(45000);
  return { browser, context, page };
}

async function login(page, user, pass) {
  if (!user || !pass) throw new Error('faltam E193_USER ou E193_PASS nos Secrets');

  console.log('Abrindo a página de login (Keycloak)...');
  await page.goto(URL_LOGIN, { waitUntil: 'domcontentloaded' });

  const campoUser = page.locator('#username, input[name="username"]').first();
  const campoSenha = page.locator('#password, input[name="password"], input[type="password"]').first();

  try {
    await campoUser.waitFor({ state: 'visible', timeout: 30000 });
  } catch (e) {
    // Pode já estar logado (sessão reaproveitada) — aí o Keycloak devolve direto.
    if (!page.url().includes('/sso/')) {
      console.log('Já estava logado.');
      return;
    }
    await salvarDiagnostico(page, 'campo Id Funcional nao apareceu no Keycloak');
    throw e;
  }

  await campoUser.fill(user);
  await campoSenha.fill(pass);
  console.log('Fazendo login...');

  const botao = page.locator('#kc-login, button[type="submit"], input[type="submit"]').first();
  await Promise.all([
    page.waitForURL(u => !String(u).includes('/sso/'), { timeout: 45000 }).catch(() => {}),
    botao.click(),
  ]);

  if (page.url().includes('/sso/')) {
    const msg = await page.locator('#input-error, .kc-feedback-text, [class*="alert-error"], [id*="error"]')
      .first().innerText().catch(() => '');
    await salvarDiagnostico(page, 'login nao avancou' + (msg ? ' — Keycloak disse: ' + msg.trim() : ''));
    throw new Error('Login no Keycloak não avançou (confira E193_USER / E193_PASS nos Secrets)');
  }

  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(1500);
  await fecharAvisos(page);
  console.log('Login OK. Página:', (await page.title()) || page.url());
}

module.exports = { BASE, UA, login, abrirNavegador, fecharAvisos, salvarDiagnostico };
