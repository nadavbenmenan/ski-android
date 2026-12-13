package io.github.nadavbenmenan.ski;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.TimeZone;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaScannerConnection;
import android.util.Size;
import java.io.ByteArrayOutputStream;
import org.json.JSONArray;
import java.util.ArrayList;
import com.getcapacitor.JSArray;

/**
 * האפליקציה העצמאית: הנתונים נשמרים בקבצים בטלפון (files/data), ההקלטות ב-files/track (קובץ ליום),
 * והגיבוי ב-files/backup (נכנס לגיבוי האוטומטי של גוגל) ובתיקיית ההורדות. מיקום ברקע: LocationService.
 */
@CapacitorPlugin(name = "Phone", permissions = {
        @Permission(alias = "location", strings = {Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION})})
public class PhonePlugin extends Plugin {

    File dir(String sub) { File d = new File(getContext().getFilesDir(), sub); d.mkdirs(); return d; }

    static String readAll(File f) throws Exception {
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] b = new byte[(int) f.length()]; int n = 0;
            while (n < b.length) { int r = in.read(b, n, b.length - n); if (r < 0) break; n += r; }
            return new String(b, 0, n, StandardCharsets.UTF_8);
        }
    }

    static void writeAtomic(File f, byte[] data) throws Exception {
        File tmp = new File(f.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) { out.write(data); out.getFD().sync(); }
        if (!tmp.renameTo(f)) { f.delete(); if (!tmp.renameTo(f)) throw new Exception("שמירה נכשלה"); }
    }

    File docFile(String path) throws Exception {
        if (path == null || path.contains("..")) throw new Exception("נתיב לא תקין");
        File f = new File(dir("docs"), path);
        f.getParentFile().mkdirs();
        return f;
    }

    /** פתיחת קישור בדפדפן של הטלפון (ולא בתוך האפליקציה). קישור ההתקנה הוא באותה כתובת כמו האפליקציה, ובלי זה הוא נפתח בפנים ולא יורד. */
    @PluginMethod
    public void openUrl(PluginCall call) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(call.getString("url", ""))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    /** עדכון מתוך האפליקציה: מוריד את קובץ ההתקנה ל-cache/update ופותח את מסך ההתקנה של אנדרואיד (אותה חתימה, הנתונים נשמרים).
     *  בפעם הראשונה אנדרואיד מבקש לאשר "התקנת אפליקציות לא מוכרות": פותחים את המסך הזה ומחזירים needPermission. */
    @PluginMethod
    public void installApk(PluginCall call) {
        Context c = getContext();
        String url = call.getString("url", "");
        if (!url.startsWith("https://nadavbenmenan.github.io/")) { call.reject("bad url"); return; }
        if (!c.getPackageManager().canRequestPackageInstalls()) {
            try {
                c.startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + c.getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } catch (Exception e) { /* אין מסך כזה: ננסה בכל זאת */ }
            JSObject r = new JSObject(); r.put("needPermission", true); call.resolve(r); return;
        }
        new Thread(() -> {
            try {
                File d = new File(c.getCacheDir(), "update"); d.mkdirs();
                File f = new File(d, "update.apk"), tmp = new File(d, "update.part");
                HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
                h.setConnectTimeout(20000); h.setReadTimeout(60000); h.setUseCaches(false);
                if (h.getResponseCode() != 200) throw new Exception("HTTP " + h.getResponseCode());
                try (InputStream in = h.getInputStream(); OutputStream out = new FileOutputStream(tmp)) {
                    byte[] b = new byte[65536]; int n; while ((n = in.read(b)) > 0) out.write(b, 0, n);
                } finally { h.disconnect(); }
                if (tmp.length() < 1000000) throw new Exception("short file");
                f.delete(); if (!tmp.renameTo(f)) throw new Exception("rename");
                Uri u = FileProvider.getUriForFile(c, c.getPackageName() + ".fileprovider", f);
                c.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(u, "application/vnd.android.package-archive")
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK));
                call.resolve();
            } catch (Exception e) { call.reject(e.getMessage()); }
        }).start();
    }

    @PluginMethod
    public void read(PluginCall call) {
        try {
            File f = new File(dir("data"), call.getString("name", "mirror") + ".json");
            JSObject r = new JSObject(); r.put("text", f.exists() ? readAll(f) : null); call.resolve(r);
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    @PluginMethod
    public void write(PluginCall call) {
        try {
            writeAtomic(new File(dir("data"), call.getString("name", "mirror") + ".json"), call.getString("text", "").getBytes(StandardCharsets.UTF_8));
            call.resolve();
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    @PluginMethod
    public void writeFile(PluginCall call) {
        try { writeAtomic(docFile(call.getString("path")), Base64.decode(call.getString("b64", ""), Base64.DEFAULT)); call.resolve(); }
        catch (Exception e) { call.reject(e.getMessage()); }
    }

    @PluginMethod
    public void readFile(PluginCall call) {
        try {
            File f = docFile(call.getString("path"));
            JSObject r = new JSObject();
            if (f.exists()) {
                byte[] b = new byte[(int) f.length()];
                try (FileInputStream in = new FileInputStream(f)) { int n = 0; while (n < b.length) { int x = in.read(b, n, b.length - n); if (x < 0) break; n += x; } }
                r.put("b64", Base64.encodeToString(b, Base64.NO_WRAP));
            } else r.put("b64", null);
            call.resolve(r);
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    @PluginMethod
    public void deleteFile(PluginCall call) {
        try { docFile(call.getString("path")).delete(); call.resolve(); } catch (Exception e) { call.reject(e.getMessage()); }
    }

    /** פתיחת קובץ שמור (כרטיס טיסה, אישור מלון) באפליקציה המתאימה בטלפון: עותק זמני ב-cache/open עם השם המקורי. */
    @PluginMethod
    public void openFile(PluginCall call) {
        try {
            File src = docFile(call.getString("path"));
            if (!src.exists()) throw new Exception("הקובץ לא נמצא בטלפון");
            String name = call.getString("name", src.getName()).replaceAll("[\\\\/:*?\"<>|]", "_");
            File d = new File(getContext().getCacheDir(), "open"); d.mkdirs();
            File[] old = d.listFiles(); if (old != null) for (File x : old) x.delete();
            File out = new File(d, name);
            try (FileInputStream in = new FileInputStream(src); OutputStream o = new FileOutputStream(out)) {
                byte[] b = new byte[65536]; int n; while ((n = in.read(b)) > 0) o.write(b, 0, n);
            }
            Context c = getContext();
            Uri u = FileProvider.getUriForFile(c, c.getPackageName() + ".fileprovider", out);
            Intent v = new Intent(Intent.ACTION_VIEW).setDataAndType(u, call.getString("mime", "application/octet-stream"))
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(Intent.createChooser(v, name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            call.resolve();
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    /** גיבוי: files/backup/latest.json (נכנס לגיבוי של גוגל), ועותק בהורדות/טיול סקי. */
    @PluginMethod
    public void backup(PluginCall call) {
        try {
            byte[] data = call.getString("text", "").getBytes(StandardCharsets.UTF_8);
            writeAtomic(new File(dir("backup"), "latest.json"), data);
            String where = "בטלפון";
            String name = call.getString("file");
            if (name != null && Build.VERSION.SDK_INT >= 29) {
                ContentResolver cr = getContext().getContentResolver();
                String rel = Environment.DIRECTORY_DOWNLOADS + "/" + getContext().getString(R.string.app_name) + "/";
                Uri coll = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
                // אותו שם כבר קיים (גיבוי שני באותו יום): מחליפים
                try (Cursor c = cr.query(coll, new String[]{MediaStore.MediaColumns._ID},
                        MediaStore.MediaColumns.DISPLAY_NAME + "=? AND " + MediaStore.MediaColumns.RELATIVE_PATH + "=?", new String[]{name, rel}, null)) {
                    if (c != null) while (c.moveToNext()) cr.delete(ContentUris.withAppendedId(coll, c.getLong(0)), null, null);
                } catch (Exception ignored) { }
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, rel);
                Uri u = cr.insert(coll, v);
                if (u != null) { try (OutputStream out = cr.openOutputStream(u)) { out.write(data); } where = "בטלפון ובהורדות"; }
            }
            JSObject r = new JSObject(); r.put("where", where); call.resolve(r);
        } catch (Exception e) { call.reject(e.getMessage()); }
    }


    /** ייצוא נתונים (אקסל): נשמר בהורדות/טיול סקי, ונפתח "שיתוף" (דרייב, מייל, וואטסאפ, פתיחה באקסל). */
    @PluginMethod
    public void exportFile(PluginCall call) {
        try {
            String name = call.getString("name", "ייצוא.xlsx"), mime = call.getString("mime", "application/octet-stream");
            byte[] data = Base64.decode(call.getString("b64", ""), Base64.DEFAULT);
            File out = new File(dir("export"), name);
            writeAtomic(out, data);
            boolean saved = false;
            if (Build.VERSION.SDK_INT >= 29) {
                try {
                    ContentResolver cr = getContext().getContentResolver();
                    String rel = Environment.DIRECTORY_DOWNLOADS + "/" + getContext().getString(R.string.app_name) + "/";
                    Uri coll = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
                    try (Cursor c = cr.query(coll, new String[]{MediaStore.MediaColumns._ID},
                            MediaStore.MediaColumns.DISPLAY_NAME + "=? AND " + MediaStore.MediaColumns.RELATIVE_PATH + "=?", new String[]{name, rel}, null)) {
                        if (c != null) while (c.moveToNext()) cr.delete(ContentUris.withAppendedId(coll, c.getLong(0)), null, null);
                    } catch (Exception ignored) { }
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                    v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                    v.put(MediaStore.MediaColumns.RELATIVE_PATH, rel);
                    Uri u = cr.insert(coll, v);
                    if (u != null) { try (OutputStream o = cr.openOutputStream(u)) { o.write(data); } saved = true; }
                } catch (Exception ignored) { }
            }
            Uri u = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", out);
            Intent s = new Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, u)
                    .putExtra(Intent.EXTRA_SUBJECT, name).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getContext().startActivity(Intent.createChooser(s, name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            JSObject r = new JSObject(); r.put("downloads", saved); call.resolve(r);
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    /** שליחת קובץ הגיבוי (לדרייב, למייל, לוואטסאפ). */
    @PluginMethod
    public void shareBackup(PluginCall call) {
        try {
            File f = new File(dir("backup"), "latest.json");
            if (!f.exists()) { call.reject("אין עדיין גיבוי"); return; }
            File out = new File(dir("backup"), call.getString("file", "גיבוי.json"));
            writeAtomic(out, readAll(f).getBytes(StandardCharsets.UTF_8));
            Uri u = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", out);
            Intent s = new Intent(Intent.ACTION_SEND).setType("application/json").putExtra(Intent.EXTRA_STREAM, u)
                    .putExtra(Intent.EXTRA_SUBJECT, "גיבוי " + getContext().getString(R.string.app_name)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent ch = Intent.createChooser(s, "שמירת הגיבוי").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(ch);
            call.resolve();
        } catch (Exception e) { call.reject(e.getMessage()); }
    }

    /* ---------- טיול סקי: הקלטה ושיתוף מיקום ברקע (LocationService), הקראה, סוללה ---------- */

    /** הרשאת מיקום (בזמן שימוש). השירות רץ בחזית עם התראה קבועה, ולכן לא צריך "תמיד". */
    @PluginMethod
    public void locPerm(PluginCall call) {
        if (getPermissionState("location") == PermissionState.GRANTED) { JSObject r = new JSObject(); r.put("granted", true); call.resolve(r); return; }
        requestPermissionForAlias("location", call, "locPermDone");
    }
    @PermissionCallback
    private void locPermDone(PluginCall call) {
        JSObject r = new JSObject(); r.put("granted", getPermissionState("location") == PermissionState.GRANTED); call.resolve(r);
    }

    /** הפעלה / עדכון של ההקלטה: gpsMs, gpsMinM, stillGpsMs, share (JSON או ריק: מה לשלוח לחברים ברקע), title */
    @PluginMethod
    public void trackStart(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) { call.reject("אין הרשאת מיקום"); return; }
        Intent i = new Intent(getContext(), LocationService.class);
        i.putExtra("cfg", call.getData().toString());
        if (Build.VERSION.SDK_INT >= 26) getContext().startForegroundService(i); else getContext().startService(i);
        call.resolve();
    }
    @PluginMethod
    public void trackStop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), LocationService.class));
        call.resolve();
    }
    /** הנקודות שנאספו מאז (from = מספר נקודות שכבר נקראו ביום הזה). day = YYYY-MM-DD */
    @PluginMethod
    public void trackRead(PluginCall call) {
        try {
            String day = call.getString("day", "");
            int from = call.getInt("from", 0);
            File f = new File(dir("track"), day + ".jsonl");
            JSObject r = new JSObject();
            StringBuilder sb = new StringBuilder("[");
            int n = 0, added = 0;
            if (f.exists()) {
                for (String line : readAll(f).split("\n")) {
                    if (line.trim().isEmpty()) continue;
                    if (n++ < from) continue;
                    if (added++ > 0) sb.append(',');
                    sb.append(line);
                }
            }
            sb.append(']');
            r.put("points", sb.toString()); r.put("total", n); r.put("running", LocationService.running);
            call.resolve(r);
        } catch (Exception e) { call.reject(e.getMessage()); }
    }
    @PluginMethod
    public void trackDays(PluginCall call) {
        JSArray a = new JSArray();
        String[] names = dir("track").list();
        if (names != null) for (String n : names) if (n.endsWith(".jsonl")) a.put(n.replace(".jsonl", ""));
        JSObject r = new JSObject(); r.put("days", a); r.put("running", LocationService.running); call.resolve(r);
    }
    @PluginMethod
    public void trackDelete(PluginCall call) {
        new File(dir("track"), call.getString("day", "x") + ".jsonl").delete();
        call.resolve();
    }

    /** הקראה בעברית (TextToSpeech של אנדרואיד) */
    android.speech.tts.TextToSpeech tts; boolean ttsReady = false; String ttsPending = null;
    @PluginMethod
    public void speak(PluginCall call) {
        Speech.say(getContext(), call.getString("text", ""));   // קצב רגיל, ניקוד, בלי לעצור מוזיקה (8.12.2026)
        call.resolve();
    }

    /** הגדרות הקול (9.12.2026): vol 1–10, voice (שם קול בטלפון או ריק = ברירת מחדל), pitch */
    @PluginMethod
    public void voiceCfg(PluginCall call) {
        Speech.config(getContext(), call.getInt("vol", 7), call.getString("voice", ""), call.getFloat("pitch", 1.0f), call.getFloat("rate", 1.4f));
        call.resolve();
    }
    /** הקולות בעברית שבטלפון. מנוע ההקראה עולה בפעם הראשונה, ולכן מחכים לו עד 4 שניות */
    @PluginMethod
    public void voices(PluginCall call) {
        Speech.warm(getContext());
        final android.os.Handler h = new android.os.Handler(android.os.Looper.getMainLooper());
        final long t0 = System.currentTimeMillis();
        h.post(new Runnable() { public void run() {
            java.util.List<String[]> v = Speech.voices();
            if (v.isEmpty() && System.currentTimeMillis() - t0 < 4000) { h.postDelayed(this, 300); return; }
            com.getcapacitor.JSArray a = new com.getcapacitor.JSArray();
            for (String[] x : v) { JSObject o = new JSObject(); o.put("name", x[0]); o.put("net", "1".equals(x[1])); o.put("q", Integer.parseInt(x[2])); a.put(o); }
            JSObject r = new JSObject(); r.put("voices", a); call.resolve(r);
        }});
    }

    /** אחוז סוללה (נשלח לחברים רק באישור) */
    @PluginMethod
    public void battery(PluginCall call) {
        android.os.BatteryManager bm = (android.os.BatteryManager) getContext().getSystemService(Context.BATTERY_SERVICE);
        JSObject r = new JSObject(); r.put("level", bm == null ? -1 : bm.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY) / 100.0);
        call.resolve(r);
    }

    /** המסך לא נכבה (ניווט, חימום) */
    /** בניווט: מדליקים את המסך ורואים את האפליקציה לפני פתיחת הנעילה (בקשת נדב 13.12.2026). הנעילה עצמה נשארת */
    @PluginMethod
    public void showOnLock(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT >= 27) getActivity().setShowWhenLocked(on);
            else if (on) getActivity().getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
            else getActivity().getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
            call.resolve();
        });
    }
    @PluginMethod
    public void keepAwake(PluginCall call) {
        boolean on = call.getBoolean("on", false);
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
        call.resolve();
    }
    /* ===== מה מתנגן (בקשת נדב 12.12.2026): השיר מספוטיפיי (או כל נגן) למעלה באפליקציה, עם הקודם / עצירה / הבא =====
       צריך "גישה להתראות" (MediaListener). באפליקציה שלא מהחנות, באנדרואיד 13 ומעלה, קודם: פרטי האפליקציה ← ⋮ ← "התרת הגדרות מוגבלות" */
    boolean mediaAccess() {
        return androidx.core.app.NotificationManagerCompat.getEnabledListenerPackages(getContext()).contains(getContext().getPackageName());
    }
    android.media.session.MediaController mediaNow() {
        android.media.session.MediaSessionManager m = (android.media.session.MediaSessionManager) getContext().getSystemService(Context.MEDIA_SESSION_SERVICE);
        java.util.List<android.media.session.MediaController> list = m.getActiveSessions(new android.content.ComponentName(getContext(), MediaListener.class));
        android.media.session.MediaController any = null;
        for (android.media.session.MediaController c : list) {
            if (c.getPackageName().equals(getContext().getPackageName())) continue;
            android.media.session.PlaybackState st = c.getPlaybackState();
            if (st != null && st.getState() == android.media.session.PlaybackState.STATE_PLAYING) return c;
            if (any == null && c.getMetadata() != null) any = c;
        }
        return any;
    }
    @PluginMethod
    public void nowPlaying(PluginCall call) {
        JSObject r = new JSObject();
        try {
            if (!mediaAccess()) {   // בלי גישה: רק אם משהו מתנגן עכשיו (לא צריך הרשאה), כדי לבקש את הגישה רק כששיר באמת מתנגן
                r.put("access", false);
                android.media.AudioManager am = (android.media.AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
                r.put("active", am != null && am.isMusicActive());
                call.resolve(r); return;
            }
            r.put("access", true);
            android.media.session.MediaController c = mediaNow();
            if (c == null || c.getMetadata() == null) { call.resolve(r); return; }
            android.media.MediaMetadata md = c.getMetadata();
            android.media.session.PlaybackState st = c.getPlaybackState();
            String pkg = c.getPackageName(), app = pkg;
            try { app = getContext().getPackageManager().getApplicationLabel(getContext().getPackageManager().getApplicationInfo(pkg, 0)).toString(); } catch (Exception ignored) { }
            r.put("pkg", pkg); r.put("app", app);
            r.put("title", md.getString(android.media.MediaMetadata.METADATA_KEY_TITLE));
            String ar = md.getString(android.media.MediaMetadata.METADATA_KEY_ARTIST);
            r.put("artist", ar != null ? ar : md.getString(android.media.MediaMetadata.METADATA_KEY_ALBUM_ARTIST));
            r.put("playing", st != null && st.getState() == android.media.session.PlaybackState.STATE_PLAYING);
            // כמו במסך הנעילה (12.12.2026): מיקום בשיר, אורך, ועטיפת האלבום (רק כשהשיר התחלף: key)
            r.put("dur", md.getLong(android.media.MediaMetadata.METADATA_KEY_DURATION));
            if (st != null) { r.put("pos", st.getPosition()); r.put("speed", (double) st.getPlaybackSpeed()); r.put("at", System.currentTimeMillis() - (android.os.SystemClock.elapsedRealtime() - st.getLastPositionUpdateTime())); }
            String key = pkg + "|" + md.getString(android.media.MediaMetadata.METADATA_KEY_TITLE) + "|" + ar;
            r.put("key", key);
            if (!key.equals(call.getString("artKey", ""))) {
                android.graphics.Bitmap bm = md.getBitmap(android.media.MediaMetadata.METADATA_KEY_ALBUM_ART);
                if (bm == null) bm = md.getBitmap(android.media.MediaMetadata.METADATA_KEY_ART);
                if (bm == null) bm = md.getBitmap(android.media.MediaMetadata.METADATA_KEY_DISPLAY_ICON);
                if (bm != null) {
                    int w = bm.getWidth(), h = bm.getHeight(), side = 240; float k = side / (float) Math.max(w, h);
                    android.graphics.Bitmap sm = android.graphics.Bitmap.createScaledBitmap(bm, Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)), true);
                    java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream(); sm.compress(android.graphics.Bitmap.CompressFormat.JPEG, 80, o);
                    r.put("art", "data:image/jpeg;base64," + android.util.Base64.encodeToString(o.toByteArray(), android.util.Base64.NO_WRAP));
                } else r.put("art", "");
            }
            call.resolve(r);
        } catch (Exception e) { r.put("access", false); r.put("err", e.getMessage()); call.resolve(r); }
    }
    /** שליטה: act = play | pause | next | prev | open (פותח את הנגן) */
    @PluginMethod
    public void mediaCtl(PluginCall call) {
        try {
            android.media.session.MediaController c = mediaNow();
            if (c == null) { call.reject("אין נגן פעיל"); return; }
            String a = call.getString("act", "");
            android.media.session.MediaController.TransportControls t = c.getTransportControls();
            if ("play".equals(a)) t.play(); else if ("pause".equals(a)) t.pause(); else if ("next".equals(a)) t.skipToNext(); else if ("prev".equals(a)) t.skipToPrevious();
            else if ("open".equals(a)) { Intent i = getContext().getPackageManager().getLaunchIntentForPackage(c.getPackageName()); if (i != null) { i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); getContext().startActivity(i); } }
            call.resolve();
        } catch (Exception e) { call.reject(e.getMessage()); }
    }
    /** פותח את המסך "גישה להתראות" כדי לאשר את האפליקציה */
    @PluginMethod
    public void mediaAccessOpen(PluginCall call) {
        try {
            Intent i = new Intent(android.provider.Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i); call.resolve();
        } catch (Exception e) { call.reject(e.getMessage()); }
    }
    /** פרטי האפליקציה (שם: ⋮ ← "התרת הגדרות מוגבלות", באנדרואיד 13 ומעלה) */
    @PluginMethod
    public void appInfoOpen(PluginCall call) {
        try {
            Intent i = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i); call.resolve();
        } catch (Exception e) { call.reject(e.getMessage()); }
    }
}
