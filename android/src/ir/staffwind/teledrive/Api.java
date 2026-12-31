package ir.staffwind.teledrive;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.util.Locale;

/** TeleDrive REST client + connection settings. */
public final class Api {
    public static final int CHUNK = 19 * 1024 * 1024;
    public final String server, key;

    public Api(String server, String key) { this.server = trim(server); this.key = key; }

    static String trim(String s) {
        s = s == null ? "" : s.trim();
        while (s.endsWith("/")) s = s.substring(0, s.length() - 1);
        return s;
    }

    // ---------- settings ----------
    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("td", Context.MODE_PRIVATE); }

    public static Api load(Context c) {
        SharedPreferences p = prefs(c);
        String s = p.getString("server", ""), k = p.getString("key", "");
        return s.isEmpty() || k.isEmpty() ? null : new Api(s, k);
    }

    public void save(Context c) { prefs(c).edit().putString("server", server).putString("key", key).apply(); }

    public static void clear(Context c) { prefs(c).edit().remove("server").remove("key").apply(); }

    /**
     * Parses anything the user may paste: an MCP link (https://host/mcp/KEY, /v1/MCP/KEY, /mcp?key=KEY),
     * a teledrive://connect?server=..&key=.. link, or a bare server address (key given separately).
     * Returns {server, key} (key may be empty) or null.
     */
    public static String[] parse(String raw) {
        if (raw == null) return null;
        raw = raw.trim();
        if (raw.isEmpty()) return null;
        try {
            Uri u = Uri.parse(raw);
            if ("teledrive".equals(u.getScheme())) {
                String s = u.getQueryParameter("server"), k = u.getQueryParameter("key");
                return s == null ? null : new String[]{trim(s), k == null ? "" : k};
            }
            if (!raw.startsWith("http")) { raw = "https://" + raw; u = Uri.parse(raw); }
            String host = u.getScheme() + "://" + u.getAuthority();
            String path = u.getEncodedPath() == null ? "" : u.getEncodedPath();
            String key = u.getQueryParameter("key");
            String low = path.toLowerCase(Locale.ROOT);
            int i = low.indexOf("/v1/mcp/");
            if (i >= 0) key = URLDecoder.decode(path.substring(i + 8).split("/")[0], "UTF-8");
            else if ((i = low.indexOf("/mcp/")) >= 0) key = URLDecoder.decode(path.substring(i + 5).split("/")[0], "UTF-8");
            return new String[]{host, key == null ? "" : key};
        } catch (Exception e) {
            return null;
        }
    }

    public String connectLink() {
        try {
            return "teledrive://connect?server=" + URLEncoder.encode(server, "UTF-8") + "&key=" + URLEncoder.encode(key, "UTF-8");
        } catch (Exception e) { return ""; }
    }

    // ---------- http ----------
    public HttpURLConnection open(String method, String path) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(server + path).openConnection();
        c.setRequestMethod(method);
        c.setConnectTimeout(20000);
        c.setReadTimeout(120000);
        c.setRequestProperty("Authorization", "Bearer " + key);
        c.setRequestProperty("User-Agent", "TeleDrive-Android/" + BuildInfo.VERSION);
        return c;
    }

    static byte[] readAll(InputStream in) throws Exception {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
        in.close();
        return b.toByteArray();
    }

    String call(String method, String path, String json) throws Exception {
        HttpURLConnection c = open(method, path);
        if (json != null) {
            byte[] body = json.getBytes("UTF-8");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            c.setFixedLengthStreamingMode(body.length);
            OutputStream o = c.getOutputStream();
            o.write(body);
            o.close();
        }
        int code = c.getResponseCode();
        InputStream in = code < 400 ? c.getInputStream() : c.getErrorStream();
        String s = in == null ? "" : new String(readAll(in), "UTF-8");
        c.disconnect();
        if (code >= 400) {
            String msg = s;
            try { msg = new JSONObject(s).optString("error", s); } catch (Exception ignored) { }
            throw new Exception(code == 401 ? "401" : "HTTP " + code + ": " + msg);
        }
        return s;
    }

    public JSONObject status() throws Exception { return new JSONObject(call("GET", "/api/status", null)); }

    public JSONArray folders() throws Exception { return new JSONArray(call("GET", "/api/folders", null)); }

    public JSONArray files(String folder, String q) throws Exception {
        String qs = q != null && !q.isEmpty() ? "q=" + URLEncoder.encode(q, "UTF-8")
                : "folder=" + URLEncoder.encode(folder, "UTF-8") + "&exact=1";
        return new JSONArray(call("GET", "/api/files?" + qs, null));
    }

    public JSONObject file(String id) throws Exception { return new JSONObject(call("GET", "/api/files/" + id, null)); }

    public JSONObject create(String name, String folder, long size, String mime) throws Exception {
        JSONObject o = new JSONObject().put("name", name).put("folder", folder).put("size", size).put("mime", mime);
        return new JSONObject(call("POST", "/api/files", o.toString()));
    }

    public void putChunk(String id, int idx, byte[] data, int len) throws Exception {
        HttpURLConnection c = open("PUT", "/api/files/" + id + "/chunks/" + idx);
        c.setDoOutput(true);
        c.setReadTimeout(300000);
        c.setRequestProperty("Content-Type", "application/octet-stream");
        c.setFixedLengthStreamingMode(len);
        OutputStream o = c.getOutputStream();
        o.write(data, 0, len);
        o.close();
        int code = c.getResponseCode();
        if (code >= 400) {
            InputStream e = c.getErrorStream();
            String s = e == null ? "" : new String(readAll(e), "UTF-8");
            c.disconnect();
            throw new Exception("HTTP " + code + " " + s);
        }
        readAll(c.getInputStream());
        c.disconnect();
    }

    public void complete(String id) throws Exception { call("POST", "/api/files/" + id + "/complete", "{}"); }

    public void rename(String id, String name) throws Exception { call("PATCH", "/api/files/" + id, new JSONObject().put("name", name).toString()); }

    public void move(String id, String folder) throws Exception { call("PATCH", "/api/files/" + id, new JSONObject().put("folder", folder).toString()); }

    public void delete(String id) throws Exception { call("DELETE", "/api/files/" + id, null); }

    public void update(String id, JSONObject o) throws Exception { call("PATCH", "/api/files/" + id, o.toString()); }

    public void moveMany(java.util.Collection<String> ids, String folder) throws Exception {
        call("POST", "/api/move", new JSONObject().put("ids", new JSONArray(ids)).put("folder", folder).toString());
    }

    public void createFolder(String path) throws Exception { call("POST", "/api/folders", new JSONObject().put("path", path).toString()); }

    public void deleteFolder(String path) throws Exception { call("DELETE", "/api/folders?path=" + URLEncoder.encode(path, "UTF-8"), null); }

    public void renameFolder(String from, String to) throws Exception {
        call("POST", "/api/folders/rename", new JSONObject().put("from", from).put("to", to).toString());
    }

    /** Every file in a folder and its subfolders. */
    public JSONArray filesUnder(String folder) throws Exception {
        return new JSONArray(call("GET", "/api/files?folder=" + URLEncoder.encode(folder, "UTF-8") + "&limit=1000", null));
    }

    public HttpURLConnection chunk(String id, int idx) throws Exception {
        HttpURLConnection c = open("GET", "/api/files/" + id + "/chunks/" + idx);
        c.setReadTimeout(300000);
        int code = c.getResponseCode();
        if (code >= 400) throw new Exception("HTTP " + code);
        return c;
    }

    public static String human(long b) {
        String[] u = {"B", "KB", "MB", "GB", "TB"};
        double n = b;
        int i = 0;
        while (n >= 1024 && i < 4) { n /= 1024; i++; }
        return i == 0 ? b + " B" : String.format(Locale.US, "%.1f %s", n, u[i]);
    }
}
