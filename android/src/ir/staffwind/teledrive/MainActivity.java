package ir.staffwind.teledrive;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Locale;

public class MainActivity extends Activity {
    static MainActivity current;
    static final String CONNECT_PAGE = "file:///android_asset/connect.html";
    private static final int REQ_PICK = 11, REQ_CHOOSER = 12;
    private WebView web;
    private String pendingFolder = "/";
    private ValueCallback<Uri[]> chooserCb;

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("teledrive", MODE_PRIVATE); }
    static String server(Context c) { return prefs(c).getString("server", ""); }
    static String lang(Context c) {
        String l = prefs(c).getString("lang", "");
        if (l.isEmpty()) l = "fa".equals(Locale.getDefault().getLanguage()) ? "fa" : "en";
        return l;
    }
    static String tr(Context c, String fa, String en) { return "fa".equals(lang(c)) ? fa : en; }

    static String normalize(String s) {
        s = s.trim();
        if (!s.startsWith("http://") && !s.startsWith("https://")) s = "https://" + s;
        while (s.endsWith("/")) s = s.substring(0, s.length() - 1);
        return s;
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        current = this;
        getWindow().setStatusBarColor(Color.parseColor("#1d6fd6"));
        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setUserAgentString(s.getUserAgentString() + " TeleDriveApp/1.1");
        web.addJavascriptInterface(new Bridge(), "TGApp");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                String srv = server(MainActivity.this);
                if ("teledrive".equals(u.getScheme())) { handleConnectUri(u); return true; }
                if (u.toString().startsWith("file:///android_asset/")) return false;
                if (!srv.isEmpty()) {
                    Uri su = Uri.parse(srv);
                    String path = u.getPath() == null ? "" : u.getPath();
                    if (su.getHost() != null && su.getHost().equals(u.getHost()) && !path.startsWith("/dl/") && !path.equals("/app.apk")) return false;
                }
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (chooserCb != null) chooserCb.onReceiveValue(null);
                chooserCb = cb;
                try { startActivityForResult(p.createIntent(), REQ_CHOOSER); } catch (Exception e) { chooserCb = null; return false; }
                return true;
            }
        });
        if (b != null) web.restoreState(b);
        else if (!handleConnectIntent(getIntent())) openHome();
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
        handleShare(getIntent());
    }

    void openHome() {
        String srv = server(this);
        String key = prefs(this).getString("key", "");
        web.loadUrl(srv.isEmpty() || key.isEmpty() ? CONNECT_PAGE : srv + "/");
    }

    @Override protected void onSaveInstanceState(Bundle o) { super.onSaveInstanceState(o); web.saveState(o); }
    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); setIntent(i); if (!handleConnectIntent(i)) handleShare(i); }
    @Override protected void onDestroy() { if (current == this) current = null; super.onDestroy(); }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("(function(){var s=document.getElementById('sheet');if(s&&s.classList.contains('on')){closeSheet();return 1}return 0})()", v -> {
            if ("1".equals(v)) return;
            if (web.canGoBack()) web.goBack(); else MainActivity.super.onBackPressed();
        });
    }

    private boolean handleConnectIntent(Intent i) {
        if (i == null || i.getData() == null || !"teledrive".equals(i.getData().getScheme())) return false;
        handleConnectUri(i.getData());
        i.setData(null);
        return true;
    }

    private void handleConnectUri(Uri u) {
        String srv = u.getQueryParameter("server"), key = u.getQueryParameter("key");
        if (srv == null || key == null) { web.loadUrl(CONNECT_PAGE); return; }
        doConnect(srv, key);
    }

    void doConnect(String srvIn, String key) {
        final String srv = normalize(srvIn);
        new Thread(() -> {
            String err = null;
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(srv + "/api/status").openConnection();
                c.setRequestProperty("x-key", key.trim());
                c.setConnectTimeout(15000);
                c.setReadTimeout(20000);
                int code = c.getResponseCode();
                if (code == 401) err = tr(this, "کلید اشتباه است", "Wrong key");
                else if (code != 200) err = tr(this, "این آدرس یک سرور TeleDrive نیست", "This address is not a TeleDrive server") + " (" + code + ")";
                else {
                    InputStream is = c.getInputStream();
                    ByteArrayOutputStream o = new ByteArrayOutputStream();
                    byte[] buf = new byte[4096]; int n;
                    while ((n = is.read(buf)) > 0) o.write(buf, 0, n);
                    new JSONObject(o.toString("UTF-8"));
                }
                c.disconnect();
            } catch (Exception e) {
                err = tr(this, "اتصال برقرار نشد", "Couldn't connect") + ": " + e.getMessage();
            }
            final String fe = err;
            runOnUiThread(() -> {
                if (fe != null) {
                    if (web.getUrl() != null && web.getUrl().startsWith(CONNECT_PAGE))
                        web.evaluateJavascript("onConnectError(" + JSONObject.quote(fe) + ")", null);
                    else { toast(fe); web.loadUrl(CONNECT_PAGE); }
                    return;
                }
                prefs(this).edit().putString("server", srv).putString("key", key.trim()).apply();
                web.clearHistory();
                web.loadUrl(srv + "/");
                toast(tr(this, "وصل شد", "Connected"));
            });
        }).start();
    }

    private void handleShare(Intent i) {
        if (i == null) return;
        String a = i.getAction();
        ArrayList<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(a)) {
            Uri u = i.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(a)) {
            ArrayList<Uri> l = i.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (l != null) uris.addAll(l);
        } else return;
        i.setAction(null);
        if (uris.isEmpty()) { toast(tr(this, "فایلی دریافت نشد", "No file received")); return; }
        if (server(this).isEmpty() || prefs(this).getString("key", "").isEmpty()) { toast(tr(this, "ابتدا به سرور وصل شوید، سپس دوباره Share کنید", "Connect to a server first, then share again")); return; }
        startUpload(uris, "/");
    }

    void startUpload(ArrayList<Uri> uris, String folder) {
        Intent s = new Intent(this, TransferService.class);
        s.setAction(TransferService.ACT_UPLOAD);
        s.putParcelableArrayListExtra("uris", uris);
        s.putExtra("folder", folder);
        ClipData cd = null;
        for (Uri u : uris) { if (cd == null) cd = ClipData.newRawUri("f", u); else cd.addItem(new ClipData.Item(u)); }
        if (cd != null) s.setClipData(cd);
        s.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if (Build.VERSION.SDK_INT >= 26) startForegroundService(s); else startService(s);
        toast(tr(this, uris.size() + " فایل در صف آپلود", uris.size() + " file(s) queued for upload"));
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_CHOOSER) {
            if (chooserCb != null) chooserCb.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
            chooserCb = null;
            return;
        }
        if (req == REQ_PICK && res == RESULT_OK && data != null) {
            ArrayList<Uri> uris = new ArrayList<>();
            if (data.getClipData() != null) {
                ClipData c = data.getClipData();
                for (int k = 0; k < c.getItemCount(); k++) uris.add(c.getItemAt(k).getUri());
            } else if (data.getData() != null) uris.add(data.getData());
            for (Uri u : uris) {
                try { getContentResolver().takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION); } catch (Exception ignored) {}
            }
            if (!uris.isEmpty()) startUpload(uris, pendingFolder);
        }
    }

    void toast(String t) { runOnUiThread(() -> Toast.makeText(this, t, Toast.LENGTH_SHORT).show()); }

    static void notifyDone() {
        MainActivity m = current;
        if (m != null) m.runOnUiThread(() -> m.web.evaluateJavascript("window.onNativeDone&&onNativeDone()", null));
    }

    class Bridge {
        @JavascriptInterface public String getKey() { return prefs(MainActivity.this).getString("key", ""); }
        @JavascriptInterface public String getServer() { return server(MainActivity.this); }
        @JavascriptInterface public String getLang() { return lang(MainActivity.this); }
        @JavascriptInterface public void setLang(String l) { prefs(MainActivity.this).edit().putString("lang", "fa".equals(l) ? "fa" : "en").apply(); }
        @JavascriptInterface public void setKey(String k) { prefs(MainActivity.this).edit().putString("key", k == null ? "" : k).apply(); if (k == null || k.isEmpty()) runOnUiThread(() -> web.loadUrl(CONNECT_PAGE)); }
        @JavascriptInterface public void connect(String srv, String key) { doConnect(srv, key); }
        @JavascriptInterface public void changeServer() { runOnUiThread(() -> web.loadUrl(CONNECT_PAGE)); }
        @JavascriptInterface public void pickFiles(String folder) {
            pendingFolder = folder == null ? "/" : folder;
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                startActivityForResult(i, REQ_PICK);
            });
        }
        @JavascriptInterface public void download(String id, String name, int chunks, double size, String mime) {
            if (Build.VERSION.SDK_INT < 29 && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, 2));
                toast(tr(MainActivity.this, "اجازه ذخیره را بدهید و دوباره دانلود کنید", "Allow storage access, then download again"));
                return;
            }
            Intent s = new Intent(MainActivity.this, TransferService.class);
            s.setAction(TransferService.ACT_DOWNLOAD);
            s.putExtra("id", id); s.putExtra("name", name); s.putExtra("chunks", chunks); s.putExtra("size", (long) size); s.putExtra("mime", mime);
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(s); else startService(s);
        }
        @JavascriptInterface public void shareText(String t) {
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(Intent.EXTRA_TEXT, t);
            startActivity(Intent.createChooser(i, tr(MainActivity.this, "اشتراک لینک", "Share link")));
        }
        @JavascriptInterface public void copy(String t) {
            ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            cm.setPrimaryClip(ClipData.newPlainText("text", t));
        }
    }
}
