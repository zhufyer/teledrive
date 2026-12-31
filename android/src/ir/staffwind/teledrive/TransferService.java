package ir.staffwind.teledrive;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.IBinder;
import android.os.PowerManager;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Native uploads, downloads and offline part joining, in a foreground service with progress notifications. */
public class TransferService extends Service {
    public static final String ACTION_DONE = "ir.staffwind.teledrive.DONE";
    static final String CH = "transfers", CH_DONE = "done";
    static final AtomicInteger IDS = new AtomicInteger(100);
    private final ExecutorService exec = Executors.newSingleThreadExecutor();
    private final AtomicInteger running = new AtomicInteger();
    private NotificationManager nm;
    private PowerManager.WakeLock wl;

    public static void upload(Context c, ArrayList<Uri> uris, String folder) {
        Intent i = new Intent(c, TransferService.class).putExtra("op", "up").putParcelableArrayListExtra("uris", uris).putExtra("folder", folder);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        start(c, i);
    }

    public static void download(Context c, JSONObject f) {
        start(c, new Intent(c, TransferService.class).putExtra("op", "dl").putExtra("file", f.toString()));
    }

    public static void join(Context c, ArrayList<Uri> uris) {
        Intent i = new Intent(c, TransferService.class).putExtra("op", "join").putParcelableArrayListExtra("uris", uris);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        start(c, i);
    }

    static void start(Context c, Intent i) {
        ArrayList<Uri> l = i.getParcelableArrayListExtra("uris");
        if (l != null && !l.isEmpty()) {
            android.content.ClipData cd = android.content.ClipData.newRawUri("uris", l.get(0));
            for (int k = 1; k < l.size(); k++) cd.addItem(new android.content.ClipData.Item(l.get(k)));
            i.setClipData(cd);
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        }
        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
    }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public void onCreate() {
        super.onCreate();
        nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel(CH, T.t(this, "انتقال فایل", "Transfers"), NotificationManager.IMPORTANCE_LOW));
            nm.createNotificationChannel(new NotificationChannel(CH_DONE, T.t(this, "پایان انتقال", "Finished"), NotificationManager.IMPORTANCE_DEFAULT));
        }
        wl = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "teledrive:transfer");
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        Notification fg = builder(CH).setContentTitle("TeleDrive").setContentText(T.t(this, "در صف…", "Queued…")).setProgress(0, 0, true).build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, fg, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        else startForeground(1, fg);
        if (intent == null) { maybeStop(); return START_NOT_STICKY; }
        running.incrementAndGet();
        if (!wl.isHeld()) wl.acquire(6 * 60 * 60 * 1000L);
        exec.execute(() -> {
            try {
                String op = intent.getStringExtra("op");
                if ("up".equals(op)) {
                    ArrayList<Uri> uris = intent.getParcelableArrayListExtra("uris");
                    for (Uri u : uris) doUpload(u, intent.getStringExtra("folder"));
                } else if ("dl".equals(op)) {
                    doDownload(new JSONObject(intent.getStringExtra("file")));
                } else if ("join".equals(op)) {
                    doJoin(intent.getParcelableArrayListExtra("uris"));
                }
            } catch (Exception e) {
                notifyDone(T.t(this, "خطا", "Error"), String.valueOf(e.getMessage()), null, null);
            } finally {
                running.decrementAndGet();
                maybeStop();
            }
        });
        return START_NOT_STICKY;
    }

    private void maybeStop() {
        if (running.get() <= 0) {
            if (wl.isHeld()) wl.release();
            stopForeground(true);
            stopSelf();
        }
    }

    @SuppressWarnings("deprecation")
    Notification.Builder builder(String ch) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, ch) : new Notification.Builder(this);
        return b.setSmallIcon(R.drawable.ic_stat).setOnlyAlertOnce(true);
    }

    void progress(String title, long done, long total) {
        int pct = total > 0 ? (int) (done * 100 / total) : 0;
        nm.notify(1, builder(CH).setContentTitle(title).setContentText(pct + "% · " + Api.human(done) + " / " + Api.human(total))
                .setProgress(100, pct, total <= 0).setOngoing(true).build());
    }

    void notifyDone(String title, String text, Uri open, String mime) {
        Notification.Builder b = builder(CH_DONE).setContentTitle(title).setContentText(text).setAutoCancel(true);
        if (open != null) {
            Intent v = new Intent(Intent.ACTION_VIEW).setDataAndType(open, mime == null ? "*/*" : mime)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            b.setContentIntent(PendingIntent.getActivity(this, IDS.incrementAndGet(), v, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        }
        nm.notify(IDS.incrementAndGet(), b.build());
        sendBroadcast(new Intent(ACTION_DONE).setPackage(getPackageName()).putExtra("title", title).putExtra("text", text)
                .putExtra("uri", open == null ? null : open.toString()).putExtra("mime", mime));
    }

    // ---------- upload ----------
    void doUpload(Uri uri, String folder) throws Exception {
        Api api = Api.load(this);
        if (api == null) throw new Exception(T.t(this, "به سرور وصل نیستید", "Not connected"));
        ContentResolver cr = getContentResolver();
        String name = displayName(uri);
        long size = size(uri);
        String mime = cr.getType(uri);
        if (mime == null) mime = "application/octet-stream";
        JSONObject f = api.create(name, folder == null ? "/" : folder, size, mime);
        String id = f.getString("id");
        int chunk = f.optInt("chunkSize", Api.CHUNK);
        byte[] buf = new byte[chunk];
        long done = 0;
        int idx = 0;
        String title = T.t(this, "آپلود: ", "Uploading: ") + name;
        progress(title, 0, size);
        try (InputStream in = cr.openInputStream(uri)) {
            while (true) {
                int fill = 0, n;
                while (fill < chunk && (n = in.read(buf, fill, chunk - fill)) > 0) fill += n;
                if (fill == 0 && idx > 0) break;
                for (int k = 0; ; k++) {
                    try { api.putChunk(id, idx, buf, fill); break; } catch (Exception e) {
                        if (k >= 4) throw e;
                        Thread.sleep(2000L * (k + 1));
                    }
                }
                idx++;
                done += fill;
                progress(title, done, size);
                if (fill < chunk) break;
            }
        }
        api.complete(id);
        notifyDone(T.t(this, "آپلود شد", "Uploaded"), name + " · " + Api.human(done), null, null);
    }

    // ---------- download ----------
    void doDownload(JSONObject f) throws Exception {
        Api api = Api.load(this);
        if (api == null) throw new Exception("not connected");
        String id = f.getString("id"), name = f.getString("name");
        int chunks = f.optInt("chunks", 1);
        long size = f.optLong("size", 0);
        String mime = mimeOf(name, f.optString("mime", null));
        Out out = Out.create(this, name, mime);
        String title = T.t(this, "دانلود: ", "Downloading: ") + name;
        long done = 0;
        byte[] buf = new byte[65536];
        try (OutputStream os = out.stream) {
            for (int i = 0; i < chunks; i++) {
                for (int k = 0; ; k++) {
                    long start = done;
                    try {
                        HttpURLConnection c = api.chunk(id, i);
                        try (InputStream in = c.getInputStream()) {
                            int n;
                            while ((n = in.read(buf)) > 0) { os.write(buf, 0, n); done += n; if ((done & 0xFFFFF) < 65536) progress(title, done, size); }
                        }
                        c.disconnect();
                        break;
                    } catch (Exception e) {
                        if (k >= 3 || done != start) throw e; // only retry if nothing was written for this part
                        Thread.sleep(2000L * (k + 1));
                    }
                }
            }
        }
        out.finish(this);
        notifyDone(T.t(this, "دانلود شد", "Downloaded"), name + " · " + T.t(this, "برای باز کردن بزنید", "tap to open"), out.uri, mime);
    }

    // ---------- offline joiner ----------
    static final Pattern P_TD = Pattern.compile("^(.*)\\.([0-9a-f]{16})\\.p(\\d{1,6})$", Pattern.CASE_INSENSITIVE);
    static final Pattern P_NUM = Pattern.compile("^(.*)\\.(?:part)?(\\d{1,4})$", Pattern.CASE_INSENSITIVE);

    void doJoin(List<Uri> uris) throws Exception {
        Map<String, List<Object[]>> groups = new LinkedHashMap<>();
        Map<String, String> names = new LinkedHashMap<>();
        for (Uri u : uris) {
            String dn = displayName(u);
            Matcher m = P_TD.matcher(dn);
            String key, orig;
            int idx;
            if (m.matches()) { orig = m.group(1); key = m.group(2).toLowerCase(); idx = Integer.parseInt(m.group(3)); }
            else if ((m = P_NUM.matcher(dn)).matches()) { orig = m.group(1); key = "n:" + orig; idx = Integer.parseInt(m.group(2)); }
            else throw new Exception(T.t(this, "نام پارت نامعتبر: ", "Not a part file: ") + dn);
            names.put(key, orig);
            List<Object[]> g = groups.get(key);
            if (g == null) groups.put(key, g = new ArrayList<>());
            g.add(new Object[]{idx, u});
        }
        for (Map.Entry<String, List<Object[]>> e : groups.entrySet()) {
            List<Object[]> parts = e.getValue();
            Collections.sort(parts, (a, b) -> Integer.compare((Integer) a[0], (Integer) b[0]));
            int first = (Integer) parts.get(0)[0];
            List<Integer> missing = new ArrayList<>();
            for (int i = 0, want = first; i < parts.size(); i++, want++) {
                int have = (Integer) parts.get(i)[0];
                while (want < have) missing.add(want++);
            }
            if (first > 1) missing.add(0, 0);
            String orig = names.get(e.getKey());
            if (!missing.isEmpty()) {
                notifyDone(T.t(this, "پارت‌ها ناقص است", "Parts missing"), orig + " · " + T.t(this, "کم است: ", "missing: ") + missing, null, null);
                continue;
            }
            long total = 0;
            for (Object[] p : parts) total += size((Uri) p[1]);
            String mime = mimeOf(orig, null);
            Out out = Out.create(this, orig, mime);
            String title = T.t(this, "ساخت: ", "Joining: ") + orig;
            long done = 0;
            byte[] buf = new byte[262144];
            try (OutputStream os = out.stream) {
                for (Object[] p : parts) {
                    try (InputStream in = getContentResolver().openInputStream((Uri) p[1])) {
                        int n;
                        while ((n = in.read(buf)) > 0) { os.write(buf, 0, n); done += n; }
                    }
                    progress(title, done, total);
                }
            }
            out.finish(this);
            notifyDone(T.t(this, "فایل اصلی ساخته شد", "File rebuilt"), orig + " · " + Api.human(done), out.uri, mime);
        }
    }

    // ---------- helpers ----------
    String displayName(Uri u) {
        try (Cursor c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) return c.getString(0);
        } catch (Exception ignored) { }
        String s = u.getLastPathSegment();
        return s == null ? "file" : s.substring(s.lastIndexOf('/') + 1);
    }

    long size(Uri u) {
        try (Cursor c = getContentResolver().query(u, new String[]{OpenableColumns.SIZE}, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getLong(0);
        } catch (Exception ignored) { }
        return 0;
    }

    static String mimeOf(String name, String given) {
        if (given != null && !given.isEmpty() && !given.startsWith("application/octet")) return given.split(";")[0];
        int d = name.lastIndexOf('.');
        String m = d < 0 ? null : MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(d + 1).toLowerCase());
        return m == null ? "application/octet-stream" : m;
    }

    /** Output file in Download/TeleDrive (MediaStore on Android 10+, plain file before). */
    static final class Out {
        OutputStream stream;
        Uri uri;

        static Out create(Context c, String name, String mime) throws Exception {
            Out o = new Out();
            String safe = name.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", "_");
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                v.put(MediaStore.Downloads.MIME_TYPE, mime);
                v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/TeleDrive");
                v.put(MediaStore.Downloads.IS_PENDING, 1);
                o.uri = c.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (o.uri == null) throw new Exception("cannot create file");
                o.stream = c.getContentResolver().openOutputStream(o.uri);
            } else {
                @SuppressWarnings("deprecation")
                File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "TeleDrive");
                dir.mkdirs();
                File f = new File(dir, safe);
                for (int i = 1; f.exists(); i++) f = new File(dir, i + "_" + safe);
                o.stream = new FileOutputStream(f);
                o.uri = Uri.fromFile(f);
            }
            return o;
        }

        void finish(Context c) {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.Downloads.IS_PENDING, 0);
                c.getContentResolver().update(uri, v, null, null);
            }
        }
    }
}
