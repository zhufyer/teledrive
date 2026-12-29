package ir.staffwind.teledrive;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.IBinder;
import android.os.PowerManager;
import android.provider.MediaStore;
import android.provider.OpenableColumns;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

public class TransferService extends Service {
    static final String ACT_UPLOAD = "up", ACT_DOWNLOAD = "down";
    static final String CH = "transfers", CH_DONE = "done";
    private final ExecutorService pool = Executors.newSingleThreadExecutor();
    private final AtomicInteger pending = new AtomicInteger();
    private NotificationManager nm;
    private PowerManager.WakeLock wl;
    private static int nextId = 100;

    @Override
    public void onCreate() {
        super.onCreate();
        nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel(CH, tr("انتقال فایل", "Transfers"), NotificationManager.IMPORTANCE_LOW));
            nm.createNotificationChannel(new NotificationChannel(CH_DONE, tr("پایان انتقال", "Finished transfers"), NotificationManager.IMPORTANCE_DEFAULT));
        }
        wl = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "teledrive:transfer");
    }

    @Override public IBinder onBind(Intent i) { return null; }

    private Notification.Builder nb(String ch) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, ch) : new Notification.Builder(this);
        Intent open = new Intent(this, MainActivity.class);
        b.setSmallIcon(R.drawable.ic_stat).setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE));
        return b;
    }

    private void fg(String title) {
        Notification n = nb(CH).setContentTitle(title).setProgress(100, 0, true).setOngoing(true).build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        else startForeground(1, n);
    }

    @Override
    public int onStartCommand(Intent in, int flags, int startId) {
        if (in == null) { stopSelf(); return START_NOT_STICKY; }
        fg(tr("در حال آماده‌سازی…", "Preparing…"));
        pending.incrementAndGet();
        if (!wl.isHeld()) wl.acquire(6 * 60 * 60 * 1000L);
        final Intent i = in;
        pool.execute(() -> {
            try {
                if (ACT_UPLOAD.equals(i.getAction())) {
                    ArrayList<Uri> uris = i.getParcelableArrayListExtra("uris");
                    String folder = i.getStringExtra("folder");
                    if (uris != null) for (Uri u : uris) upload(u, folder);
                } else if (ACT_DOWNLOAD.equals(i.getAction())) {
                    download(i.getStringExtra("id"), i.getStringExtra("name"), i.getIntExtra("chunks", 1), i.getLongExtra("size", 0), i.getStringExtra("mime"));
                }
            } finally {
                if (pending.decrementAndGet() == 0) {
                    if (wl.isHeld()) wl.release();
                    if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE); else stopForeground(true);
                    stopSelf();
                }
            }
        });
        return START_NOT_STICKY;
    }

    private String tr(String fa, String en) { return MainActivity.tr(this, fa, en); }

    private String key() { return MainActivity.prefs(this).getString("key", ""); }

    private void progress(String title, long done, long total) {
        int p = total > 0 ? (int) (done * 100 / total) : 0;
        nm.notify(1, nb(CH).setContentTitle(title).setContentText(p + "% · " + fmt(done) + " / " + fmt(total)).setProgress(100, p, false).setOngoing(true).build());
    }

    private void finished(String title, String text) {
        nm.notify(nextId++, nb(CH_DONE).setContentTitle(title).setContentText(text).setAutoCancel(true).build());
        MainActivity.notifyDone();
    }

    static String fmt(long b) {
        String[] u = {"B", "KB", "MB", "GB", "TB"};
        double v = b; int i = 0;
        while (v >= 1024 && i < 4) { v /= 1024; i++; }
        return i == 0 ? (b + " B") : String.format(java.util.Locale.US, "%.1f %s", v, u[i]);
    }

    // ---------------- HTTP ----------------
    private HttpURLConnection open(String method, String path) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(MainActivity.server(this) + path).openConnection();
        c.setRequestMethod(method);
        c.setRequestProperty("x-key", key());
        c.setConnectTimeout(20000);
        c.setReadTimeout(120000);
        return c;
    }

    private String readAll(InputStream is) throws IOException {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        byte[] b = new byte[8192]; int n;
        while ((n = is.read(b)) > 0) o.write(b, 0, n);
        return o.toString("UTF-8");
    }

    private JSONObject call(String method, String path, String json, byte[] body, int len) throws Exception {
        HttpURLConnection c = open(method, path);
        if (json != null) {
            byte[] d = json.getBytes("UTF-8");
            c.setDoOutput(true);
            c.setRequestProperty("content-type", "application/json");
            c.setFixedLengthStreamingMode(d.length);
            try (OutputStream o = c.getOutputStream()) { o.write(d); }
        } else if (body != null) {
            c.setDoOutput(true);
            c.setRequestProperty("content-type", "application/octet-stream");
            c.setFixedLengthStreamingMode(len);
            try (OutputStream o = c.getOutputStream()) { o.write(body, 0, len); }
        }
        int code = c.getResponseCode();
        String r = readAll(code < 400 ? c.getInputStream() : c.getErrorStream());
        c.disconnect();
        JSONObject j = new JSONObject(r.isEmpty() ? "{}" : r);
        if (code >= 400) throw new IOException(j.optString("error", "HTTP " + code));
        return j;
    }

    // ---------------- upload ----------------
    private void upload(Uri u, String folder) {
        ContentResolver cr = getContentResolver();
        String name = "file"; long size = -1;
        try (Cursor cur = cr.query(u, null, null, null, null)) {
            if (cur != null && cur.moveToFirst()) {
                int ni = cur.getColumnIndex(OpenableColumns.DISPLAY_NAME), si = cur.getColumnIndex(OpenableColumns.SIZE);
                if (ni >= 0 && cur.getString(ni) != null) name = cur.getString(ni);
                if (si >= 0 && !cur.isNull(si)) size = cur.getLong(si);
            }
        } catch (Exception ignored) {}
        String title = tr("آپلود ", "Uploading ") + name;
        try {
            String mime = cr.getType(u);
            JSONObject req = new JSONObject();
            req.put("name", name); req.put("folder", folder == null ? "/" : folder); req.put("size", Math.max(size, 0)); req.put("mime", mime == null ? "application/octet-stream" : mime);
            JSONObject f = call("POST", "/api/files", req.toString(), null, 0);
            String id = f.getString("id");
            int cs = f.getInt("chunkSize");
            byte[] buf = new byte[cs];
            long done = 0; int idx = 0;
            try (InputStream is = cr.openInputStream(u)) {
                if (is == null) throw new IOException("cannot open file");
                while (true) {
                    int fill = 0, n;
                    while (fill < cs && (n = is.read(buf, fill, cs - fill)) > 0) fill += n;
                    if (fill == 0 && idx > 0) break;
                    for (int t = 0; ; t++) {
                        try { call("PUT", "/api/files/" + id + "/chunks/" + idx, null, buf, fill); break; }
                        catch (Exception e) { if (t >= 4) throw e; Thread.sleep(2000L * (t + 1)); }
                    }
                    idx++; done += fill;
                    progress(title, done, size > 0 ? size : done);
                    if (fill < cs) break;
                }
            }
            call("POST", "/api/files/" + id + "/complete", "{}", null, 0);
            finished(tr("آپلود شد ✓", "Uploaded ✓"), name + " · " + fmt(done));
        } catch (Exception e) {
            finished(tr("خطا در آپلود", "Upload failed"), name + ": " + e.getMessage());
        }
    }

    // ---------------- download ----------------
    private void download(String id, String name, int chunks, long size, String mime) {
        String title = tr("دانلود ", "Downloading ") + name;
        Uri item = null;
        try {
            OutputStream out;
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.Downloads.DISPLAY_NAME, name);
                if (mime != null && !mime.isEmpty()) v.put(MediaStore.Downloads.MIME_TYPE, mime.split(";")[0]);
                v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/TeleDrive");
                v.put(MediaStore.Downloads.IS_PENDING, 1);
                item = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                out = getContentResolver().openOutputStream(item);
            } else {
                File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "TeleDrive");
                dir.mkdirs();
                out = new FileOutputStream(new File(dir, name));
            }
            long done = 0;
            byte[] b = new byte[64 * 1024];
            try (OutputStream o = out) {
                for (int i = 0; i < chunks; i++) {
                    for (int t = 0; ; t++) {
                        try {
                            HttpURLConnection c = open("GET", "/api/files/" + URLEncoder.encode(id, "UTF-8") + "/chunks/" + i);
                            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
                            ByteArrayOutputStream part = new ByteArrayOutputStream();
                            try (InputStream is = c.getInputStream()) { int n; while ((n = is.read(b)) > 0) part.write(b, 0, n); }
                            c.disconnect();
                            part.writeTo(o);
                            done += part.size();
                            break;
                        } catch (Exception e) { if (t >= 4) throw e; Thread.sleep(2000L * (t + 1)); }
                    }
                    progress(title, done, size > 0 ? size : done);
                }
            }
            if (item != null) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.Downloads.IS_PENDING, 0);
                getContentResolver().update(item, v, null, null);
            }
            finished(tr("دانلود شد ✓", "Downloaded ✓"), name + " → Download/TeleDrive");
        } catch (Exception e) {
            if (item != null) try { getContentResolver().delete(item, null, null); } catch (Exception ignored) {}
            finished(tr("خطا در دانلود", "Download failed"), name + ": " + e.getMessage());
        }
    }
}
