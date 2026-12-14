package br.rs.cbm.ciabm1bbm;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * Site da CIA — 1º BBM em tela cheia, sem navegador.
 * Feito para a Android TV da sala (controle remoto): o direcional navega
 * pelos cards, OK abre, VOLTAR volta uma página. Funciona também em celular.
 * A tela não apaga enquanto o app está aberto (painel de situação na TV).
 */
public class MainActivity extends Activity {

    private static final String INICIO = "https://ciabm-1bbm.github.io/site2027/";
    // O site reconhece esta marca e monta as páginas como numa tela Full HD
    // (1920 px), em vez do leiaute de celular.
    private static final String MARCA_APP = " CIA1BBM-TV/1.0";

    private WebView web;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private String urlComErro = null;

    @Override
    protected void onCreate(Bundle salvo) {
        super.onCreate(salvo);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_FULLSCREEN);

        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(10, 23, 48));
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setTextZoom(100);
        s.setUserAgentString(s.getUserAgentString() + MARCA_APP);
        if (Build.VERSION.SDK_INT >= 21) s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);

        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return abrirFora(req.getUrl());
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView v, String url) {
                return abrirFora(Uri.parse(url));
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError err) {
                if (Build.VERSION.SDK_INT >= 21 && req.isForMainFrame()) semConexao(req.getUrl().toString());
            }

            @Override
            @SuppressWarnings("deprecation")
            public void onReceivedError(WebView v, int codigo, String desc, String url) {
                semConexao(url);
            }
        });

        setContentView(web);
        telaImersiva();
        if (salvo != null) web.restoreState(salvo);
        else web.loadUrl(INICIO);
    }

    /** WhatsApp, telefone e e-mail vão para o app do aparelho (se houver); o resto abre aqui. */
    private boolean abrirFora(Uri uri) {
        String esq = uri.getScheme() == null ? "" : uri.getScheme();
        String host = uri.getHost() == null ? "" : uri.getHost();
        boolean externo = !(esq.equals("http") || esq.equals("https"))
                || host.endsWith("wa.me") || host.endsWith("whatsapp.com");
        if (!externo) return false;
        try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (Exception ignorado) { }
        return true;
    }

    /** Sem internet: mostra um aviso e tenta de novo a cada 15 s. */
    private void semConexao(String url) {
        if (url == null || url.startsWith("data:")) return;
        urlComErro = url;
        String html = "<html><body style='margin:0;background:#0a1730;color:#e9eef7;font-family:sans-serif;"
                + "display:flex;align-items:center;justify-content:center;height:100vh;text-align:center'>"
                + "<div><div style='font-size:64px'>📡</div><h1 style='color:#d4a537'>Sem conexão com a internet</h1>"
                + "<p style='font-size:22px'>Tentando de novo em alguns segundos…</p></div></body></html>";
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
        handler.removeCallbacksAndMessages(null);
        handler.postDelayed(() -> { if (urlComErro != null) { String u = urlComErro; urlComErro = null; web.loadUrl(u); } }, 15000);
    }

    private void telaImersiva() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    @Override
    public void onWindowFocusChanged(boolean foco) {
        super.onWindowFocusChanged(foco);
        if (foco) telaImersiva();
    }

    @Override
    public boolean onKeyDown(int tecla, KeyEvent ev) {
        // MENU ou o botão vermelho do controle: volta para o início do site.
        if (tecla == KeyEvent.KEYCODE_MENU || tecla == KeyEvent.KEYCODE_PROG_RED) { web.loadUrl(INICIO); return true; }
        // Botão verde: recarrega a página atual.
        if (tecla == KeyEvent.KEYCODE_PROG_GREEN) { web.reload(); return true; }
        return super.onKeyDown(tecla, ev);
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onSaveInstanceState(Bundle estado) {
        super.onSaveInstanceState(estado);
        web.saveState(estado);
    }

    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onPause() { web.onPause(); super.onPause(); }
}
