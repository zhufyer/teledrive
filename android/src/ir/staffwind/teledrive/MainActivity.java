package ir.staffwind.teledrive;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.StrictMode;
import android.text.Editable;
import android.text.InputType;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.LinkedHashSet;
import java.util.HashSet;
import java.util.Set;
import android.widget.PopupMenu;
import java.util.Locale;
import java.util.TreeMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Fully native TeleDrive client (no WebView). */
public class MainActivity extends Activity {
    static final int REQ_UPLOAD = 1, REQ_JOIN = 2;
    final ExecutorService io = Executors.newFixedThreadPool(3);
    final Handler ui = new Handler(Looper.getMainLooper());
    Api api;
    String cur = "/";
    boolean dark;
    int BG, SF, SF2, TX, MU, BD;
    static final int AC = 0xFF2AABEE, AC2 = 0xFF6C5CFF, DN = 0xFFEF4565, OK = 0xFF16B47A;
    FrameLayout root;
    LinearLayout listBox, crumbs, stats;
    EditText search;
    TextView title;
    ProgressBar spinner;
    long searchGen = 0;
    LinearLayout nav, selBar;
    TextView selCount;
    /** Multi-select state: null = not selecting. */
    LinkedHashSet<String> selIds = null, selFolders = null;
    JSONArray lastFiles = new JSONArray();
    ArrayList<String> allFolders = new ArrayList<>();

    final BroadcastReceiver done = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) {
            String uri = i.getStringExtra("uri");
            if (uri != null) {
                final Uri u = Uri.parse(uri);
                final String mime = i.getStringExtra("mime");
                new AlertDialog.Builder(MainActivity.this).setTitle(i.getStringExtra("title")).setMessage(i.getStringExtra("text"))
                        .setPositiveButton(t("باز کردن", "Open"), (d, w) -> openFile(u, mime))
                        .setNegativeButton(t("بستن", "Close"), null).show();
            } else toast(i.getStringExtra("title") + " · " + i.getStringExtra("text"));
            if (api != null && listBox != null) load();
        }
    };

    // ---------- lifecycle ----------
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        StrictMode.setVmPolicy(new StrictMode.VmPolicy.Builder().build()); // allow file:// for Android < 10 open
        dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        BG = dark ? 0xFF070B12 : 0xFFF3F6FB;
        SF = dark ? 0xFF0F1621 : 0xFFFFFFFF;
        SF2 = dark ? 0xFF172131 : 0xFFEDF1F7;
        TX = dark ? 0xFFE9F0F8 : 0xFF0C1726;
        MU = dark ? 0xFF8696AB : 0xFF66768A;
        BD = dark ? 0xFF1D2A3B : 0xFFE2E8F0;
        Window w = getWindow();
        w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        w.setStatusBarColor(BG);
        w.setNavigationBarColor(SF);
        if (!dark && Build.VERSION.SDK_INT >= 23) w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        root.setLayoutDirection(T.fa(this) ? View.LAYOUT_DIRECTION_RTL : View.LAYOUT_DIRECTION_LTR);
        setContentView(root);
        root.setOnApplyWindowInsetsListener((v, ins) -> {
            v.setPadding(ins.getSystemWindowInsetLeft(), ins.getSystemWindowInsetTop(), ins.getSystemWindowInsetRight(), ins.getSystemWindowInsetBottom());
            return ins.consumeSystemWindowInsets();
        });
        IntentFilter f = new IntentFilter(TransferService.ACTION_DONE);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(done, f, Context.RECEIVER_NOT_EXPORTED); else registerReceiver(done, f);
        askPermissions();
        api = Api.load(this);
        if (!handleIntent(getIntent())) { if (api == null) showConnect(null); else showMain(); }
    }

    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); handleIntent(i); }

    @Override protected void onDestroy() { unregisterReceiver(done); super.onDestroy(); }

    @Override public void onBackPressed() {
        if (selIds != null) { selEnd(); return; }
        if (api != null && listBox != null && !"/".equals(cur)) { cd(parent(cur)); return; }
        super.onBackPressed();
    }

    void askPermissions() {
        ArrayList<String> p = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) p.add(Manifest.permission.POST_NOTIFICATIONS);
        if (Build.VERSION.SDK_INT <= 28 && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) p.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
        if (!p.isEmpty() && Build.VERSION.SDK_INT >= 23) requestPermissions(p.toArray(new String[0]), 9);
    }

    /** Deep links (teledrive://connect, MCP https links) and Share-to-TeleDrive. */
    boolean handleIntent(Intent i) {
        if (i == null) return false;
        String a = i.getAction();
        if (Intent.ACTION_VIEW.equals(a) && i.getData() != null) {
            String[] sk = Api.parse(i.getData().toString());
            if (sk != null && !sk[1].isEmpty()) { connect(sk[0], sk[1]); return true; }
            showConnect(i.getData().toString());
            return true;
        }
        ArrayList<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(a)) {
            Uri u = i.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
            else if (i.getStringExtra(Intent.EXTRA_TEXT) != null) {
                String[] sk = Api.parse(i.getStringExtra(Intent.EXTRA_TEXT));
                if (sk != null && !sk[1].isEmpty()) { connect(sk[0], sk[1]); return true; }
            }
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(a)) {
            ArrayList<Uri> l = i.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (l != null) uris.addAll(l);
        }
        if (uris.isEmpty()) return false;
        if (api == null) { showConnect(null); toast(t("اول به سرور وصل شوید", "Connect to a server first")); return true; }
        showMain();
        TransferService.upload(this, uris, cur);
        toast(t("آپلود شروع شد", "Upload started"));
        return true;
    }

    // ---------- helpers ----------
    String t(String fa, String en) { return T.t(this, fa, en); }

    int dp(float v) { return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()); }

    void toast(String s) { Toast.makeText(this, s, Toast.LENGTH_SHORT).show(); }

    GradientDrawable round(int color, float r, int stroke) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(r));
        if (stroke != 0) g.setStroke(dp(1), stroke);
        return g;
    }

    GradientDrawable grad(float r) {
        GradientDrawable g = new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[]{AC, AC2});
        g.setCornerRadius(dp(r));
        return g;
    }

    TextView text(String s, float sp, int color, boolean bold) {
        TextView v = new TextView(this);
        v.setText(s);
        v.setTextSize(sp);
        v.setTextColor(color);
        if (bold) v.setTypeface(Typeface.DEFAULT_BOLD);
        v.setTextAlignment(View.TEXT_ALIGNMENT_VIEW_START);
        return v;
    }

    Button button(String s, boolean primary) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextSize(15);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setTextColor(primary ? Color.WHITE : TX);
        b.setBackground(primary ? grad(14) : round(SF, 14, BD));
        b.setPadding(dp(18), dp(10), dp(18), dp(10));
        if (Build.VERSION.SDK_INT >= 21) b.setStateListAnimator(null);
        return b;
    }

    EditText field(String hint) {
        EditText e = new EditText(this);
        e.setHint(hint);
        e.setHintTextColor(MU);
        e.setTextColor(TX);
        e.setTextSize(15);
        e.setSingleLine(true);
        e.setBackground(round(SF2, 14, BD));
        e.setPadding(dp(16), dp(13), dp(16), dp(13));
        return e;
    }

    LinearLayout.LayoutParams lp(int w, int h, int top) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(w, h);
        p.topMargin = dp(top);
        return p;
    }

    static final int MP = ViewGroup.LayoutParams.MATCH_PARENT, WC = ViewGroup.LayoutParams.WRAP_CONTENT;

    ImageView icon(int res, int color, int size) {
        ImageView v = new ImageView(this);
        v.setImageResource(res);
        v.setColorFilter(color);
        v.setLayoutParams(new LinearLayout.LayoutParams(dp(size), dp(size)));
        return v;
    }

    View badge(int res, int color, float size) {
        FrameLayout f = new FrameLayout(this);
        f.setBackground(round(color, 14, 0));
        ImageView i = new ImageView(this);
        i.setImageResource(res);
        i.setColorFilter(Color.WHITE);
        f.addView(i, new FrameLayout.LayoutParams(dp(size * 0.5f), dp(size * 0.5f), Gravity.CENTER));
        f.setLayoutParams(new LinearLayout.LayoutParams(dp(size), dp(size)));
        return f;
    }

    android.graphics.drawable.Drawable tinted(int res, int color, int size) {
        android.graphics.drawable.Drawable d = getDrawable(res).mutate();
        d.setTint(color);
        d.setBounds(0, 0, dp(size), dp(size));
        return d;
    }

    static final Object[][] TYPES = {
            {"(?i).*\\.(jpe?g|png|gif|webp|heic|bmp|svg)$", R.drawable.t_img, 0xFFE0518D}, {"(?i).*\\.(mp4|mkv|mov|avi|webm|m4v)$", R.drawable.t_vid, 0xFF8B5CF6},
            {"(?i).*\\.(mp3|wav|m4a|flac|ogg|opus|aac)$", R.drawable.t_aud, 0xFFF59E0B}, {"(?i).*\\.pdf$", R.drawable.t_pdf, 0xFFE5484D},
            {"(?i).*\\.(zip|rar|7z|tar|gz|xz)$", R.drawable.t_zip, 0xFF64748B}, {"(?i).*\\.(docx?|odt|rtf)$", R.drawable.t_doc, 0xFF2563EB},
            {"(?i).*\\.(xlsx?|csv)$", R.drawable.t_xls, 0xFF16A34A}, {"(?i).*\\.(pptx?)$", R.drawable.t_ppt, 0xFFEA580C},
            {"(?i).*\\.(apk|aab|xapk)$", R.drawable.t_apk, 0xFF20A464}, {"(?i).*\\.(txt|md|json|js|py|html|css|xml|ya?ml|java|c|go|rs|sh)$", R.drawable.t_code, 0xFF0EA5E9}};

    Object[] typeOf(String n) {
        for (Object[] x : TYPES) if (n.matches((String) x[0])) return x;
        return new Object[]{"", R.drawable.t_file, 0xFF94A3B8};
    }

    static String parent(String f) {
        int i = f.lastIndexOf('/');
        return i <= 0 ? "/" : f.substring(0, i);
    }

    static String norm(String f) {
        f = ("/" + (f == null ? "" : f.trim())).replaceAll("/+", "/");
        return f.length() > 1 && f.endsWith("/") ? f.substring(0, f.length() - 1) : f;
    }

    void openFile(Uri u, String mime) {
        try {
            startActivity(Intent.createChooser(new Intent(Intent.ACTION_VIEW).setDataAndType(u, mime == null ? "*/*" : mime)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), t("باز کردن با", "Open with")));
        } catch (Exception e) { toast(t("برنامه‌ای برای باز کردن پیدا نشد", "No app can open this file")); }
    }

    void pick(int req, boolean multi) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
        i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multi);
        startActivityForResult(i, req);
    }

    @Override protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (res != RESULT_OK || data == null) return;
        ArrayList<Uri> uris = new ArrayList<>();
        if (data.getClipData() != null) {
            ClipData c = data.getClipData();
            for (int i = 0; i < c.getItemCount(); i++) uris.add(c.getItemAt(i).getUri());
        } else if (data.getData() != null) uris.add(data.getData());
        if (uris.isEmpty()) return;
        if (req == REQ_UPLOAD) { TransferService.upload(this, uris, cur); toast(t("آپلود شروع شد", "Upload started") + " (" + uris.size() + ")"); }
        else if (req == REQ_JOIN) { TransferService.join(this, uris); toast(t("در حال ساخت فایل اصلی…", "Rebuilding file…")); }
    }

    // ---------- connect screen ----------
    void showConnect(String prefill) {
        listBox = null;
        root.removeAllViews();
        ScrollView sv = new ScrollView(this);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(24), dp(56), dp(24), dp(32));
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        sv.addView(col);
        root.addView(sv);

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.mipmap.ic_launcher);
        col.addView(logo, new LinearLayout.LayoutParams(dp(88), dp(88)));
        TextView h = text("TeleDrive", 28, TX, true);
        h.setGravity(Gravity.CENTER); h.setTextAlignment(View.TEXT_ALIGNMENT_CENTER);
        col.addView(h, lp(MP, WC, 16));
        TextView p = text(t("لینک MCP را بچسبانید تا همه‌چیز خودکار تنظیم شود. یا آدرس سرور و کلید دسترسی را وارد کنید.",
                "Paste your MCP link and everything is set up automatically. Or enter the server address and access key."), 14, MU, false);
        p.setGravity(Gravity.CENTER); p.setTextAlignment(View.TEXT_ALIGNMENT_CENTER);
        col.addView(p, lp(MP, WC, 6));

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(round(SF, 22, BD));
        card.setPadding(dp(18), dp(18), dp(18), dp(18));
        col.addView(card, lp(MP, WC, 24));

        final EditText link = field(t("لینک MCP یا آدرس سرور", "MCP link or server address"));
        link.setTextDirection(View.TEXT_DIRECTION_LTR);
        link.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        final EditText key = field(t("کلید دسترسی (اگر در لینک نیست)", "Access key (if not in the link)"));
        key.setTextDirection(View.TEXT_DIRECTION_LTR);
        key.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        card.addView(link, lp(MP, WC, 0));
        card.addView(key, lp(MP, WC, 10));

        String clip = prefill;
        if (clip == null) {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                if (cm.hasPrimaryClip() && cm.getPrimaryClip().getItemCount() > 0) {
                    CharSequence cs = cm.getPrimaryClip().getItemAt(0).getText();
                    if (cs != null && cs.toString().toLowerCase(Locale.ROOT).contains("/mcp")) clip = cs.toString().trim();
                }
            } catch (Exception ignored) { }
        }
        if (clip != null) link.setText(clip);

        Button go = button(t("اتصال", "Connect"), true);
        card.addView(go, lp(MP, dp(52), 16));
        go.setOnClickListener(v -> {
            String[] sk = Api.parse(link.getText().toString());
            if (sk == null) { toast(t("آدرس نامعتبر است", "Invalid address")); return; }
            String k = key.getText().toString().trim();
            if (k.isEmpty()) k = sk[1];
            if (k.isEmpty()) { toast(t("کلید دسترسی لازم است", "Access key needed")); return; }
            connect(sk[0], k);
        });

        Button join = button(t("ساخت فایل از پارت‌ها (آفلاین)", "Rebuild file from parts (offline)"), false);
        join.setCompoundDrawablesRelative(tinted(R.drawable.i_layers, AC, 20), null, null, null);
        join.setCompoundDrawablePadding(dp(10));
        col.addView(join, lp(MP, dp(52), 16));
        join.setOnClickListener(v -> pick(REQ_JOIN, true));
        Button lang = button(T.fa(this) ? "English" : "فارسی", false);
        col.addView(lang, lp(WC, dp(44), 12));
        lang.setOnClickListener(v -> toggleLang());
    }

    void toggleLang() {
        Api.prefs(this).edit().putString("lang", T.fa(this) ? "en" : "fa").apply();
        recreate();
    }

    void connect(String server, String key) {
        final Api a = new Api(server, key);
        final AlertDialog d = new AlertDialog.Builder(this).setMessage(t("در حال اتصال…", "Connecting…")).setCancelable(false).show();
        io.execute(() -> {
            try {
                a.status();
                ui.post(() -> { d.dismiss(); a.save(this); api = a; cur = "/"; showMain(); toast(t("وصل شد", "Connected")); });
            } catch (Exception e) {
                ui.post(() -> { d.dismiss(); showConnect(server);
                    toast("401".equals(e.getMessage()) ? t("کلید دسترسی اشتباه است", "Wrong access key") : t("اتصال ناموفق: ", "Connection failed: ") + e.getMessage()); });
            }
        });
    }

    // ---------- main screen ----------
    void showMain() {
        root.removeAllViews();
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        root.addView(col, new FrameLayout.LayoutParams(MP, MP));

        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.VERTICAL);
        top.setPadding(dp(16), dp(10), dp(16), dp(8));
        top.setBackgroundColor(BG);
        col.addView(top);
        LinearLayout bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        search = field(t("جستجو در همه فایل‌ها", "Search all files"));
        search.setCompoundDrawablesRelative(tinted(R.drawable.i_search, MU, 18), null, null, null);
        search.setCompoundDrawablePadding(dp(10));
        bar.addView(search, new LinearLayout.LayoutParams(0, dp(48), 1));
        TextView lang = text(T.fa(this) ? "EN" : "فا", 13, TX, true);
        lang.setGravity(Gravity.CENTER); lang.setTextAlignment(View.TEXT_ALIGNMENT_CENTER);
        lang.setBackground(round(SF, 14, BD));
        lang.setOnClickListener(v -> toggleLang());
        LinearLayout.LayoutParams lpL = new LinearLayout.LayoutParams(dp(48), dp(48));
        lpL.setMarginStart(dp(8));
        bar.addView(lang, lpL);
        top.addView(bar);
        HorizontalScrollView hs = new HorizontalScrollView(this);
        hs.setHorizontalScrollBarEnabled(false);
        crumbs = new LinearLayout(this);
        crumbs.setGravity(Gravity.CENTER_VERTICAL);
        hs.addView(crumbs);
        top.addView(hs, lp(MP, dp(40), 6));
        spinner = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        spinner.setIndeterminate(true);
        spinner.setVisibility(View.INVISIBLE);
        col.addView(spinner, new LinearLayout.LayoutParams(MP, dp(3)));
        View hr = new View(this);
        hr.setBackgroundColor(BD);
        col.addView(hr, new LinearLayout.LayoutParams(MP, 1));
        title = new TextView(this);
        search.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
            public void onTextChanged(CharSequence s, int a, int b, int c) { }
            public void afterTextChanged(Editable e) { final long g = ++searchGen; ui.postDelayed(() -> { if (g == searchGen) load(); }, 350); }
        });

        ScrollView sv = new ScrollView(this);
        LinearLayout body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setPadding(dp(18), 0, dp(18), dp(24));
        sv.addView(body);
        col.addView(sv, new LinearLayout.LayoutParams(MP, 0, 1));
        stats = new LinearLayout(this);
        body.addView(stats, lp(MP, WC, 12));
        listBox = new LinearLayout(this);
        listBox.setOrientation(LinearLayout.VERTICAL);
        body.addView(listBox, lp(MP, WC, 4));

        nav = new LinearLayout(this);
        nav.setBackgroundColor(SF);
        nav.setElevation(dp(8));
        nav.setPadding(dp(8), dp(8), dp(8), dp(8));
        nav.setGravity(Gravity.CENTER_VERTICAL);
        View hr2 = new View(this);
        hr2.setBackgroundColor(BD);
        col.addView(hr2, new LinearLayout.LayoutParams(MP, 1));
        col.addView(nav, new LinearLayout.LayoutParams(MP, WC));
        navBtn(nav, R.drawable.i_up, t("آپلود", "Upload"), true, v -> pick(REQ_UPLOAD, true));
        navBtn(nav, R.drawable.i_folder_plus, t("پوشه جدید", "New folder"), false, v -> newFolder());
        navBtn(nav, R.drawable.i_layers, t("ساخت از پارت", "Join parts"), false, v -> pick(REQ_JOIN, true));
        navBtn(nav, R.drawable.i_settings, t("تنظیمات", "Settings"), false, v -> settings());
        selBar = new LinearLayout(this);
        selBar.setBackgroundColor(SF);
        selBar.setElevation(dp(8));
        selBar.setPadding(dp(12), dp(10), dp(12), dp(10));
        selBar.setGravity(Gravity.CENTER_VERTICAL);
        selBar.setVisibility(View.GONE);
        ImageView x = icon(R.drawable.i_close, MU, 26);
        x.setPadding(dp(4), dp(4), dp(4), dp(4));
        x.setLayoutParams(new LinearLayout.LayoutParams(dp(40), dp(40)));
        x.setOnClickListener(v -> selEnd());
        selBar.addView(x);
        selCount = text("", 15, TX, true);
        selCount.setPadding(dp(10), 0, dp(10), 0);
        selBar.addView(selCount, new LinearLayout.LayoutParams(0, WC, 1));
        final Button act = button(t("عملیات ▾", "Actions ▾"), true);
        act.setOnClickListener(v -> selMenu(act));
        selBar.addView(act, new LinearLayout.LayoutParams(WC, dp(46)));
        col.addView(selBar, new LinearLayout.LayoutParams(MP, WC));
        load();
    }

    void navBtn(LinearLayout nav, int icon, String label, boolean primary, View.OnClickListener l) {
        LinearLayout b = new LinearLayout(this);
        b.setOrientation(LinearLayout.VERTICAL);
        b.setGravity(Gravity.CENTER); b.setTextAlignment(View.TEXT_ALIGNMENT_CENTER);
        b.setPadding(0, dp(8), 0, dp(8));
        b.setMinimumHeight(dp(56));
        b.setBackground(primary ? grad(16) : round(SF, 16, 0));
        ImageView i = icon(icon, primary ? Color.WHITE : TX, 22);
        TextView t = text(label, 11, primary ? Color.WHITE : MU, true);
        t.setGravity(Gravity.CENTER); t.setTextAlignment(View.TEXT_ALIGNMENT_CENTER);
        t.setPadding(0, dp(2), 0, 0);
        b.addView(i);
        b.addView(t);
        b.setOnClickListener(l);
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, WC, 1);
        p.setMargins(dp(4), 0, dp(4), 0);
        nav.addView(b, p);
    }

    void cd(String f) { cur = norm(f); if (search != null) search.setText(""); load(); }

    void load() {
        if (api == null || listBox == null) return;
        final String q = search == null ? "" : search.getText().toString().trim();
        final String folder = cur;
        spinner.setVisibility(View.VISIBLE);
        io.execute(() -> {
            try {
                final JSONArray fl = api.files(folder, q), fd = api.folders();
                ui.post(() -> render(fl, fd, q));
            } catch (Exception e) {
                ui.post(() -> {
                    spinner.setVisibility(View.INVISIBLE);
                    if ("401".equals(e.getMessage())) { Api.clear(this); api = null; showConnect(null); toast(t("کلید دسترسی دیگر معتبر نیست", "Access key no longer valid")); return; }
                    listBox.removeAllViews();
                    TextView err = text(t("خطا در دریافت فهرست: ", "Could not load: ") + e.getMessage(), 14, DN, false);
                    err.setPadding(0, dp(30), 0, 0);
                    listBox.addView(err);
                    Button retry = button(t("تلاش دوباره", "Retry"), true);
                    retry.setOnClickListener(v -> load());
                    listBox.addView(retry, lp(WC, WC, 12));
                });
            }
        });
    }

    void render(JSONArray fl, JSONArray fd, String q) {
        spinner.setVisibility(View.INVISIBLE);
        title.setText("/".equals(cur) || !q.isEmpty() ? "TeleDrive" : cur.substring(cur.lastIndexOf('/') + 1));
        // crumbs
        crumbs.removeAllViews();
        if (!q.isEmpty()) crumb(0, t("نتایج جستجو", "Search results"), true, null);
        else {
            crumb(R.drawable.i_home, null, "/".equals(cur), "/");
            String acc = "";
            String[] parts = cur.split("/");
            for (int i = 0; i < parts.length; i++) {
                if (parts[i].isEmpty()) continue;
                acc += "/" + parts[i];
                ImageView sep = icon(R.drawable.i_chev, MU, 16);
                crumbs.addView(sep);
                crumb(0, parts[i], i == parts.length - 1, acc);
            }
        }
        // stats
        long tot = 0, bytes = 0;
        TreeMap<String, long[]> subs = new TreeMap<>();
        String pre = "/".equals(cur) ? "/" : cur + "/";
        lastFiles = fl;
        TreeMap<String, Boolean> af = new TreeMap<>();
        af.put("/", true);
        for (int i = 0; i < fd.length(); i++) {
            JSONObject o = fd.optJSONObject(i);
            String f = o.optString("folder", "/");
            if (f.startsWith("/.")) continue;
            String a = "";
            for (String part : f.split("/")) { if (part.isEmpty()) continue; a += "/" + part; af.put(a, true); }
            tot += o.optLong("files");
            bytes += o.optLong("bytes");
            if (q.isEmpty() && !f.equals(cur) && f.startsWith(pre)) {
                String n = f.substring(pre.length()).split("/")[0];
                long[] s = subs.get(n);
                if (s == null) subs.put(n, s = new long[2]);
                s[0] += o.optLong("files");
                s[1] += o.optLong("bytes");
            }
        }
        allFolders = new ArrayList<>(af.keySet());
        stats.removeAllViews();
        boolean home = "/".equals(cur) && q.isEmpty();
        stats.setVisibility(home ? View.VISIBLE : View.GONE);
        if (home) {
            stat(String.valueOf(tot), t("فایل", "files"));
            stat(Api.human(bytes), t("حجم ذخیره‌شده", "stored"));
        }
        // lists
        listBox.removeAllViews();
        if (!subs.isEmpty()) {
            section(t("پوشه‌ها", "Folders"));
            LinearLayout l = group();
            for (final String n : subs.keySet()) {
                long[] s = subs.get(n);
                final String fp = pre + n;
                View r = row(l, badge(R.drawable.i_folder, 0xFFF2B705, 44), n, s[0] + " " + t("فایل", "files") + " · " + Api.human(s[1]),
                        v -> { if (selIds != null) toggleFolder(fp, v); else cd(fp); }, v -> { if (selIds == null) selStart(null, fp); else toggleFolder(fp, v); return true; },
                        v -> { if (selIds != null) toggleFolder(fp, (View) v.getParent()); else folderSheet(fp); });
                mark(r, selFolders != null && selFolders.contains(fp));
            }
        }
        int shown = 0;
        LinearLayout l = null;
        SimpleDateFormat df = new SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US);
        for (int i = 0; i < fl.length(); i++) {
            final JSONObject f = fl.optJSONObject(i);
            if (f.optString("folder", "/").startsWith("/.")) continue;
            if (l == null) { section(t("فایل‌ها", "Files")); l = group(); }
            Object[] ty = typeOf(f.optString("name"));
            String meta = "ready".equals(f.optString("status")) ? Api.human(f.optLong("size")) + " · " + df.format(new Date(f.optLong("updated_at")))
                    : t("ناقص", "incomplete");
            if (!q.isEmpty()) meta += " · " + f.optString("folder");
            final String fid = f.optString("id");
            View r = row(l, badge((Integer) ty[1], (Integer) ty[2], 44), f.optString("name"), meta,
                    v -> { if (selIds != null) toggleFile(fid, v); else fileSheet(f); }, v -> { if (selIds == null) selStart(fid, null); else toggleFile(fid, v); return true; },
                    v -> { if (selIds != null) toggleFile(fid, (View) v.getParent()); else fileSheet(f); });
            mark(r, selIds != null && selIds.contains(fid));
            shown++;
        }
        if (subs.isEmpty() && shown == 0) {
            TextView e = text(q.isEmpty() ? t("این پوشه خالی است. با دکمه آپلود فایل اضافه کنید.", "This folder is empty. Add files with Upload.")
                    : t("چیزی پیدا نشد.", "Nothing found."), 15, MU, false);
            e.setGravity(Gravity.CENTER); e.setTextAlignment(View.TEXT_ALIGNMENT_CENTER);
            e.setPadding(dp(20), dp(60), dp(20), dp(60));
            listBox.addView(e, new LinearLayout.LayoutParams(MP, WC));
        }
    }

    void crumb(int iconRes, String label, boolean on, final String path) {
        View v;
        if (iconRes != 0) {
            FrameLayout f = new FrameLayout(this);
            ImageView i = new ImageView(this);
            i.setImageResource(iconRes);
            i.setColorFilter(on ? AC : TX);
            f.addView(i, new FrameLayout.LayoutParams(dp(20), dp(20), Gravity.CENTER));
            f.setBackground(round(on ? (AC & 0x00FFFFFF) | 0x22000000 : SF, 12, on ? 0 : BD));
            v = f;
            crumbs.addView(v, new LinearLayout.LayoutParams(dp(40), dp(34)));
        } else {
            TextView c = text(label, 14, on ? AC : TX, on);
            c.setSingleLine(true);
            c.setPadding(dp(8), dp(6), dp(8), dp(6));
            v = c;
            crumbs.addView(v, new LinearLayout.LayoutParams(WC, WC));
        }
        if (path != null && !on) v.setOnClickListener(x -> cd(path));
    }

    void stat(String big, String small) {
        LinearLayout s = new LinearLayout(this);
        s.setOrientation(LinearLayout.VERTICAL);
        s.setBackground(round(SF, 18, BD));
        s.setPadding(dp(16), dp(12), dp(16), dp(12));
        s.addView(text(big, 20, TX, true));
        s.addView(text(small, 12, MU, false));
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, WC, 1);
        if (stats.getChildCount() > 0) p.setMarginStart(dp(10));
        stats.addView(s, p);
    }

    void section(String s) {
        TextView v = text(s, 12, MU, true);
        v.setPadding(dp(6), dp(18), dp(6), dp(8));
        listBox.addView(v);
    }

    LinearLayout group() {
        LinearLayout g = new LinearLayout(this);
        g.setOrientation(LinearLayout.VERTICAL);
        g.setBackground(round(SF, 18, BD));
        g.setClipToOutline(true);
        listBox.addView(g, new LinearLayout.LayoutParams(MP, WC));
        return g;
    }

    View row(LinearLayout g, View icon, String name, String meta, View.OnClickListener click, View.OnLongClickListener lng) { return row(g, icon, name, meta, click, lng, null); }

    View row(LinearLayout g, View icon, String name, String meta, View.OnClickListener click, View.OnLongClickListener lng, View.OnClickListener more) {
        if (g.getChildCount() > 0) {
            View div = new View(this);
            div.setBackgroundColor(BD);
            g.addView(div, new LinearLayout.LayoutParams(MP, 1));
        }
        LinearLayout r = new LinearLayout(this);
        r.setGravity(Gravity.CENTER_VERTICAL);
        r.setPadding(dp(14), dp(12), dp(14), dp(12));
        r.addView(icon);
        LinearLayout tx = new LinearLayout(this);
        tx.setOrientation(LinearLayout.VERTICAL);
        tx.setPadding(dp(14), 0, dp(8), 0);
        TextView n = text(name, 15, TX, true);
        n.setSingleLine(true);
        n.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        n.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG);
        tx.addView(n);
        tx.addView(text(meta, 12, MU, false));
        r.addView(tx, new LinearLayout.LayoutParams(0, WC, 1));
        if (more != null) {
            ImageView m = icon(R.drawable.i_more, MU, 36);
            m.setPadding(dp(7), dp(7), dp(7), dp(7));
            m.setBackground(round(0, 12, 0));
            m.setOnClickListener(more);
            r.addView(m);
        }
        TypedValue tv = new TypedValue();
        getTheme().resolveAttribute(android.R.attr.selectableItemBackground, tv, true);
        r.setForeground(getDrawable(tv.resourceId));
        r.setOnClickListener(click);
        if (lng != null) r.setOnLongClickListener(lng);
        g.addView(r, new LinearLayout.LayoutParams(MP, WC));
        return r;
    }

    void mark(View r, boolean on) { r.setBackgroundColor(on ? ((AC & 0x00FFFFFF) | 0x33000000) : 0); }

    // ---------- file actions ----------
    /** Bottom sheet with SVG (vector) icons. items: {iconRes, label, Runnable, danger?} */
    void sheet(String title, String sub, Object[][] items) {
        final android.app.Dialog d = new android.app.Dialog(this);
        d.requestWindowFeature(Window.FEATURE_NO_TITLE);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setLayoutDirection(root.getLayoutDirection());
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(SF);
        float r = dp(26);
        bg.setCornerRadii(new float[]{r, r, r, r, 0, 0, 0, 0});
        box.setBackground(bg);
        box.setPadding(dp(18), dp(10), dp(18), dp(20));
        View grab = new View(this);
        grab.setBackground(round(BD, 3, 0));
        LinearLayout.LayoutParams gp = new LinearLayout.LayoutParams(dp(42), dp(5));
        gp.gravity = Gravity.CENTER_HORIZONTAL;
        gp.bottomMargin = dp(14);
        box.addView(grab, gp);
        if (title != null) {
            TextView h = text(title, 17, TX, true);
            h.setSingleLine(true);
            h.setEllipsize(TextUtils.TruncateAt.MIDDLE);
            h.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG);
            box.addView(h);
        }
        if (sub != null) { TextView st = text(sub, 12, MU, false); st.setPadding(0, 0, 0, dp(8)); box.addView(st); }
        TypedValue tv = new TypedValue();
        getTheme().resolveAttribute(android.R.attr.selectableItemBackground, tv, true);
        for (final Object[] it : items) {
            boolean danger = it.length > 3 && Boolean.TRUE.equals(it[3]);
            LinearLayout row = new LinearLayout(this);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(8), dp(13), dp(8), dp(13));
            row.addView(icon((Integer) it[0], danger ? DN : AC, 22));
            TextView l = text((String) it[1], 15, danger ? DN : TX, true);
            l.setPadding(dp(14), 0, 0, 0);
            l.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG);
            row.addView(l, new LinearLayout.LayoutParams(0, WC, 1));
            row.setBackgroundResource(tv.resourceId);
            row.setOnClickListener(v -> { d.dismiss(); if (it[2] != null) ((Runnable) it[2]).run(); });
            box.addView(row, new LinearLayout.LayoutParams(MP, WC));
        }
        d.setContentView(box);
        Window w = d.getWindow();
        w.setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(Color.TRANSPARENT));
        w.setLayout(MP, WC);
        w.setGravity(Gravity.BOTTOM);
        d.show();
    }

    void fileSheet(final JSONObject f) {
        final String id = f.optString("id"), name = f.optString("name");
        boolean ready = "ready".equals(f.optString("status"));
        ArrayList<Object[]> it = new ArrayList<>();
        if (ready) {
            it.add(new Object[]{R.drawable.i_dl, t("دانلود", "Download"), (Runnable) () -> { TransferService.download(this, f); toast(t("دانلود شروع شد", "Download started")); }});
            it.add(new Object[]{R.drawable.i_link, t("کپی لینک اشتراک (۲۴ ساعت)", "Copy share link (24h)"), (Runnable) () -> shareLink(id)});
        }
        it.add(new Object[]{R.drawable.i_edit, t("ویرایش مشخصات", "Edit details"), (Runnable) () -> editDetails(f, null)});
        it.add(new Object[]{R.drawable.i_move, t("انتقال", "Move"), (Runnable) () -> pickFolder(t("انتقال", "Move"), name, f.optString("folder", "/"), null, d -> run(() -> api.move(id, d)))});
        it.add(new Object[]{R.drawable.i_select, t("انتخاب چندتایی", "Select multiple"), (Runnable) () -> selStart(id, null)});
        it.add(new Object[]{R.drawable.i_trash, t("حذف", "Delete"), (Runnable) () -> confirm2("«" + name + "»", () -> run(() -> api.delete(id))), true});
        String sub = Api.human(f.optLong("size")) + " · " + f.optInt("chunks") + " " + t("پارت", "parts") + " · " + f.optString("folder");
        sheet(name, sub, it.toArray(new Object[0][]));
    }

    interface Job { void go() throws Exception; }

    interface Str { void on(String s); }

    void run(final Job j) {
        spinner.setVisibility(View.VISIBLE);
        io.execute(() -> {
            try { j.go(); ui.post(this::load); }
            catch (Exception e) { ui.post(() -> { spinner.setVisibility(View.INVISIBLE); toast(t("خطا: ", "Error: ") + e.getMessage()); }); }
        });
    }

    void prompt(String title, String value, final Str done) {
        final EditText e = field("");
        e.setText(value);
        e.setSelectAllOnFocus(true);
        FrameLayout box = new FrameLayout(this);
        box.setPadding(dp(20), dp(8), dp(20), 0);
        box.addView(e);
        new AlertDialog.Builder(this).setTitle(title).setView(box)
                .setPositiveButton(t("تأیید", "OK"), (d, w) -> { String v = e.getText().toString().trim(); if (!v.isEmpty()) done.on(v); })
                .setNegativeButton(t("انصراف", "Cancel"), null).show();
    }

    void shareLink(final String id) {
        io.execute(() -> {
            try {
                String url = api.file(id).optString("download_url", "");
                ui.post(() -> {
                    ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("TeleDrive", url));
                    toast(t("لینک کپی شد", "Link copied"));
                });
            } catch (Exception e) { ui.post(() -> toast(String.valueOf(e.getMessage()))); }
        });
    }

    void newFolder() {
        prompt(t("نام پوشه جدید", "New folder name"), "", v -> {
            final String p = join(cur, v.replace("/", "-"));
            run(() -> api.createFolder(p));
            toast(t("پوشه ساخته شد", "Folder created"));
        });
    }

    static String join(String a, String b) { return ("/".equals(a) ? "" : a) + "/" + b.trim(); }

    static String base(String p) { return p.substring(p.lastIndexOf('/') + 1); }

    // ---------- double confirmation ----------
    void confirm2(String what, final Runnable go) {
        new AlertDialog.Builder(this).setTitle(t("حذف (۱ از ۲)", "Delete (1 of 2)"))
                .setMessage(what + "\n" + t("برای همیشه حذف شود؟", "Delete permanently?"))
                .setPositiveButton(t("ادامه", "Continue"), (d, w) -> new AlertDialog.Builder(this).setTitle(t("تأیید دوم (۲ از ۲)", "Second confirmation (2 of 2)"))
                        .setMessage(t("این کار برگشت‌پذیر نیست و از تلگرام هم پاک می‌شود. حذف شود؟", "This cannot be undone and removes it from Telegram too. Delete?"))
                        .setPositiveButton(t("حذف", "Delete"), (d2, w2) -> go.run())
                        .setNegativeButton(t("انصراف", "Cancel"), null).show())
                .setNegativeButton(t("انصراف", "Cancel"), null).show();
    }

    // ---------- folder picker ----------
    interface Pick { void on(String folder); }

    void pickFolder(final String title, final String sub, String start, final Set<String> exclude, final Pick done) {
        final android.app.Dialog d = new android.app.Dialog(this);
        d.requestWindowFeature(Window.FEATURE_NO_TITLE);
        final String[] at = {allFolders.contains(start) ? start : "/"};
        final LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setLayoutDirection(root.getLayoutDirection());
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(SF);
        float r = dp(26);
        bg.setCornerRadii(new float[]{r, r, r, r, 0, 0, 0, 0});
        box.setBackground(bg);
        box.setPadding(dp(18), dp(14), dp(18), dp(18));
        final Runnable[] draw = new Runnable[1];
        draw[0] = () -> {
            box.removeAllViews();
            TextView h = text(title, 17, TX, true);
            box.addView(h);
            if (sub != null) { TextView st = text(sub, 12, MU, false); st.setSingleLine(true); st.setEllipsize(TextUtils.TruncateAt.MIDDLE); box.addView(st); }
            // path crumbs
            HorizontalScrollView hs = new HorizontalScrollView(this);
            hs.setHorizontalScrollBarEnabled(false);
            LinearLayout cr = new LinearLayout(this);
            cr.setGravity(Gravity.CENTER_VERTICAL);
            hs.addView(cr);
            ImageView home = icon(R.drawable.i_home, "/".equals(at[0]) ? AC : TX, 30);
            home.setPadding(dp(5), dp(5), dp(5), dp(5));
            home.setOnClickListener(v -> { at[0] = "/"; draw[0].run(); });
            cr.addView(home);
            String acc = "";
            for (String part : at[0].split("/")) {
                if (part.isEmpty()) continue;
                acc += "/" + part;
                final String ap = acc;
                cr.addView(icon(R.drawable.i_chev, MU, 14));
                TextView c = text(part, 14, ap.equals(at[0]) ? AC : TX, true);
                c.setPadding(dp(6), dp(6), dp(6), dp(6));
                c.setOnClickListener(v -> { at[0] = ap; draw[0].run(); });
                cr.addView(c);
            }
            box.addView(hs, lp(MP, WC, 8));
            // subfolders
            ScrollView sv = new ScrollView(this);
            LinearLayout lst = new LinearLayout(this);
            lst.setOrientation(LinearLayout.VERTICAL);
            lst.setBackground(round(SF2, 16, BD));
            sv.addView(lst);
            TypedValue tv = new TypedValue();
            getTheme().resolveAttribute(android.R.attr.selectableItemBackground, tv, true);
            ArrayList<String[]> items = new ArrayList<>();
            if (!"/".equals(at[0])) items.add(new String[]{".. " + t("بالا", "Up"), parent(at[0]), "up"});
            String pre = "/".equals(at[0]) ? "/" : at[0] + "/";
            TreeMap<String, Boolean> kids = new TreeMap<>();
            for (String f : allFolders) if (!f.equals(at[0]) && f.startsWith(pre)) kids.put(pre + f.substring(pre.length()).split("/")[0], true);
            for (String k : kids.keySet()) if (exclude == null || !exclude.contains(k)) items.add(new String[]{base(k), k, "f"});
            if (items.isEmpty() || (items.size() == 1 && "up".equals(items.get(0)[2]))) {
                if (items.isEmpty()) { TextView e = text(t("زیرپوشه‌ای ندارد", "No subfolders"), 13, MU, false); e.setPadding(dp(14), dp(14), dp(14), dp(14)); lst.addView(e); }
            }
            for (final String[] it : items) {
                LinearLayout row = new LinearLayout(this);
                row.setGravity(Gravity.CENTER_VERTICAL);
                row.setPadding(dp(12), dp(12), dp(12), dp(12));
                row.addView(icon("up".equals(it[2]) ? R.drawable.i_up : R.drawable.i_folder, "up".equals(it[2]) ? MU : 0xFFF2B705, 22));
                TextView l = text(it[0], 15, TX, true);
                l.setPadding(dp(12), 0, 0, 0);
                l.setTextDirection(View.TEXT_DIRECTION_FIRST_STRONG);
                row.addView(l, new LinearLayout.LayoutParams(0, WC, 1));
                if (!"up".equals(it[2])) row.addView(icon(R.drawable.i_chev, MU, 16));
                row.setBackgroundResource(tv.resourceId);
                row.setOnClickListener(v -> { at[0] = it[1]; draw[0].run(); });
                lst.addView(row, new LinearLayout.LayoutParams(MP, WC));
            }
            box.addView(sv, new LinearLayout.LayoutParams(MP, Math.min(dp(56) * Math.max(items.size(), 1) + dp(4), (int) (getResources().getDisplayMetrics().heightPixels * 0.42))));
            ((LinearLayout.LayoutParams) sv.getLayoutParams()).topMargin = dp(8);
            LinearLayout btns = new LinearLayout(this);
            Button nw = button(t("پوشه جدید اینجا", "New folder here"), false);
            nw.setTextSize(13);
            nw.setOnClickListener(v -> prompt(t("نام پوشه جدید", "New folder name"), "", n -> {
                final String np = join(at[0], n.replace("/", "-"));
                io.execute(() -> {
                    try { api.createFolder(np); ui.post(() -> { if (!allFolders.contains(np)) allFolders.add(np); at[0] = np; draw[0].run(); }); }
                    catch (Exception e) { ui.post(() -> toast(t("خطا: ", "Error: ") + e.getMessage())); }
                });
            }));
            Button ok = button(t("انتقال به اینجا", "Move here"), true);
            ok.setTextSize(13);
            ok.setOnClickListener(v -> { d.dismiss(); done.on(at[0]); });
            LinearLayout.LayoutParams b1 = new LinearLayout.LayoutParams(0, dp(50), 1), b2 = new LinearLayout.LayoutParams(0, dp(50), 1);
            b2.setMarginStart(dp(8));
            btns.addView(nw, b1);
            btns.addView(ok, b2);
            box.addView(btns, lp(MP, WC, 12));
            TextView path = text(at[0], 12, MU, false);
            path.setTextDirection(View.TEXT_DIRECTION_LTR);
            path.setGravity(Gravity.CENTER); path.setTextAlignment(View.TEXT_ALIGNMENT_CENTER);
            box.addView(path, lp(MP, WC, 6));
        };
        draw[0].run();
        d.setContentView(box);
        Window w = d.getWindow();
        w.setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(Color.TRANSPARENT));
        w.setLayout(MP, WC);
        w.setGravity(Gravity.BOTTOM);
        d.show();
    }

    // ---------- edit details ----------
    void editDetails(final JSONObject f, String folderOverride) {
        final String id = f.optString("id");
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(20), dp(8), dp(20), 0);
        final EditText name = field(t("نام فایل", "File name"));
        name.setText(f.optString("name"));
        final EditText folder = field(t("پوشه", "Folder"));
        folder.setText(folderOverride != null ? folderOverride : f.optString("folder", "/"));
        folder.setTextDirection(View.TEXT_DIRECTION_LTR);
        final EditText mime = field("MIME");
        mime.setText(f.optString("mime", ""));
        mime.setTextDirection(View.TEXT_DIRECTION_LTR);
        final EditText note = field(t("توضیحات", "Note"));
        note.setSingleLine(false);
        note.setMinLines(2);
        String nt = f.optString("note", "");
        note.setText("null".equals(nt) ? "" : nt);
        box.addView(label(t("نام فایل", "File name"))); box.addView(name);
        box.addView(label(t("پوشه", "Folder")));
        LinearLayout fr = new LinearLayout(this);
        fr.setGravity(Gravity.CENTER_VERTICAL);
        fr.addView(folder, new LinearLayout.LayoutParams(0, WC, 1));
        Button br = button(t("انتخاب", "Browse"), false);
        br.setTextSize(13);
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(WC, dp(48));
        bp.setMarginStart(dp(8));
        fr.addView(br, bp);
        box.addView(fr);
        box.addView(label(t("نوع (MIME)", "Type (MIME)"))); box.addView(mime);
        box.addView(label(t("توضیحات", "Note"))); box.addView(note);
        final AlertDialog dlg = new AlertDialog.Builder(this).setTitle(t("ویرایش مشخصات", "Edit details")).setView(box)
                .setPositiveButton(t("ذخیره", "Save"), (d, w) -> {
                    try {
                        final JSONObject o = new JSONObject().put("name", name.getText().toString().trim()).put("folder", norm(folder.getText().toString()))
                                .put("mime", mime.getText().toString().trim()).put("note", note.getText().toString());
                        run(() -> api.update(id, o));
                        toast(t("ذخیره شد", "Saved"));
                    } catch (Exception ignored) { }
                })
                .setNegativeButton(t("انصراف", "Cancel"), null).show();
        br.setOnClickListener(v -> {
            try {
                final JSONObject copy = new JSONObject(f.toString()).put("name", name.getText().toString()).put("mime", mime.getText().toString()).put("note", note.getText().toString());
                dlg.dismiss();
                pickFolder(t("انتخاب پوشه", "Choose folder"), copy.optString("name"), norm(folder.getText().toString()), null, p -> editDetails(copy, p));
            } catch (Exception ignored) { }
        });
    }

    TextView label(String s) { TextView v = text(s, 12, MU, false); v.setPadding(dp(4), dp(10), dp(4), dp(4)); return v; }

    // ---------- folder actions ----------
    void folderSheet(final String p) {
        final String n = base(p);
        sheet(n, p, new Object[][]{
                {R.drawable.i_folder, t("باز کردن", "Open"), (Runnable) () -> cd(p)},
                {R.drawable.i_edit, t("تغییر نام پوشه", "Rename folder"), (Runnable) () -> prompt(t("نام جدید", "New name"), n, v -> folderTo(p, join(parent(p), v.replace("/", "-"))))},
                {R.drawable.i_move, t("انتقال پوشه", "Move folder"), (Runnable) () -> {
                    Set<String> ex = new HashSet<>(); ex.add(p);
                    pickFolder(t("انتقال پوشه", "Move folder"), n, parent(p), ex, d -> folderTo(p, join(d, n)));
                }},
                {R.drawable.i_select, t("انتخاب چندتایی", "Select multiple"), (Runnable) () -> selStart(null, p)},
                {R.drawable.i_trash, t("حذف پوشه", "Delete folder"), (Runnable) () -> deleteFolders(new ArrayList<String>() {{ add(p); }}, new ArrayList<String>()), true}});
    }

    void folderTo(final String from, final String to) {
        if (to.equals(from)) { toast(t("همین‌جاست", "Already here")); return; }
        if (to.startsWith(from + "/")) { toast(t("نمی‌شود پوشه را به داخل خودش برد", "A folder cannot go inside itself")); return; }
        run(() -> { api.renameFolder(from, to); if (cur.equals(from) || cur.startsWith(from + "/")) { final String nc = to + cur.substring(from.length()); ui.post(() -> cur = nc); } });
    }

    /** Collects every file inside the folders, asks twice, then deletes files and folders. */
    void deleteFolders(final ArrayList<String> folders, final ArrayList<String> ids) {
        spinner.setVisibility(View.VISIBLE);
        io.execute(() -> {
            try {
                final LinkedHashSet<String> all = new LinkedHashSet<>(ids);
                for (String p : folders) { JSONArray a = api.filesUnder(p); for (int i = 0; i < a.length(); i++) all.add(a.getJSONObject(i).getString("id")); }
                ui.post(() -> {
                    spinner.setVisibility(View.INVISIBLE);
                    String what = all.size() + " " + t("فایل", "files") + (folders.isEmpty() ? "" : " + " + folders.size() + " " + t("پوشه", "folders"));
                    if (folders.size() == 1 && ids.isEmpty()) what = "«" + base(folders.get(0)) + "» (" + all.size() + " " + t("فایل", "files") + ")";
                    confirm2(what, () -> {
                        selEnd();
                        run(() -> {
                            int k = 0;
                            for (String id : all) { api.delete(id); final int kk = ++k; ui.post(() -> toast(t("حذف ", "Deleting ") + kk + "/" + all.size())); }
                            ArrayList<String> fs = new ArrayList<>(folders);
                            java.util.Collections.sort(fs, (x, y) -> y.length() - x.length());
                            for (String p : fs) { try { api.deleteFolder(p); } catch (Exception ignored) { } }
                            for (String p : fs) if (cur.equals(p) || cur.startsWith(p + "/")) { final String np = parent(p); ui.post(() -> cur = np); break; }
                        });
                    });
                });
            } catch (Exception e) { ui.post(() -> { spinner.setVisibility(View.INVISIBLE); toast(t("خطا: ", "Error: ") + e.getMessage()); }); }
        });
    }

    // ---------- multi-select ----------
    void selStart(String id, String folder) {
        selIds = new LinkedHashSet<>();
        selFolders = new LinkedHashSet<>();
        if (id != null) selIds.add(id);
        if (folder != null) selFolders.add(folder);
        nav.setVisibility(View.GONE);
        selBar.setVisibility(View.VISIBLE);
        selUpdate();
        load();
    }

    void selEnd() {
        selIds = null;
        selFolders = null;
        if (selBar != null) selBar.setVisibility(View.GONE);
        if (nav != null) nav.setVisibility(View.VISIBLE);
        load();
    }

    void selUpdate() { if (selCount != null && selIds != null) selCount.setText((selIds.size() + selFolders.size()) + " " + t("انتخاب‌شده", "selected")); }

    void toggleFile(String id, View r) {
        if (!selIds.remove(id)) selIds.add(id);
        mark(r, selIds.contains(id));
        if (selIds.isEmpty() && selFolders.isEmpty()) { selEnd(); return; }
        selUpdate();
    }

    void toggleFolder(String p, View r) {
        if (!selFolders.remove(p)) selFolders.add(p);
        mark(r, selFolders.contains(p));
        if (selIds.isEmpty() && selFolders.isEmpty()) { selEnd(); return; }
        selUpdate();
    }

    void selMenu(View anchor) {
        PopupMenu m = new PopupMenu(this, anchor);
        m.getMenu().add(0, 1, 0, t("انتخاب همه", "Select all"));
        m.getMenu().add(0, 2, 1, t("انتقال", "Move"));
        m.getMenu().add(0, 3, 2, t("حذف", "Delete"));
        m.setOnMenuItemClickListener(it -> {
            if (selIds == null) return true;
            if (it.getItemId() == 1) {
                for (int i = 0; i < lastFiles.length(); i++) { JSONObject f = lastFiles.optJSONObject(i); if (!f.optString("folder", "/").startsWith("/.")) selIds.add(f.optString("id")); }
                String pre = "/".equals(cur) ? "/" : cur + "/";
                for (String f : allFolders) if (!f.equals(cur) && f.startsWith(pre) && !f.substring(pre.length()).contains("/")) selFolders.add(f);
                selUpdate(); load();
            } else if (it.getItemId() == 2) bulkMove();
            else if (it.getItemId() == 3) deleteFolders(new ArrayList<>(selFolders), new ArrayList<>(selIds));
            return true;
        });
        m.show();
    }

    void bulkMove() {
        final ArrayList<String> ids = new ArrayList<>(selIds), fs = new ArrayList<>(selFolders);
        if (ids.isEmpty() && fs.isEmpty()) return;
        pickFolder(t("انتقال", "Move"), (ids.size() + fs.size()) + " " + t("انتخاب‌شده", "selected"), cur, new HashSet<>(fs), d -> {
            selEnd();
            run(() -> {
                if (!ids.isEmpty()) api.moveMany(ids, d);
                for (String p : fs) {
                    if (d.equals(p) || d.startsWith(p + "/")) continue;
                    String to = join(d, base(p));
                    if (!to.equals(p)) api.renameFolder(p, to);
                }
            });
            toast(t("منتقل شد", "Moved"));
        });
    }

    void settings() {
        sheet(t("تنظیمات", "Settings"), "TeleDrive " + BuildInfo.VERSION, new Object[][]{
                {R.drawable.i_globe, api.server, (Runnable) () -> { try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(api.server))); } catch (Exception ignored) { } }},
                {R.drawable.i_link, t("کپی لینک اتصال برای گوشی دیگر", "Copy connect link for another phone"), (Runnable) () -> {
                    ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("TeleDrive", api.connectLink())); toast(t("کپی شد", "Copied")); }},
                {R.drawable.i_layers, t("ساخت فایل از پارت‌ها (آفلاین)", "Rebuild file from parts (offline)"), (Runnable) () -> pick(REQ_JOIN, true)},
                {R.drawable.i_lang, T.fa(this) ? "Language: English" : "زبان: فارسی", (Runnable) this::toggleLang},
                {R.drawable.i_lock, t("خروج / تغییر سرور", "Sign out / change server"), (Runnable) () -> new AlertDialog.Builder(this).setMessage(t("از این سرور خارج می‌شوید.", "You will be signed out of this server."))
                        .setPositiveButton(t("خروج", "Sign out"), (x, y) -> { Api.clear(this); api = null; showConnect(null); })
                        .setNegativeButton(t("انصراف", "Cancel"), null).show(), true}});
    }
}
