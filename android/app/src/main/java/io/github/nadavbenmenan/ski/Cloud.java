package io.github.nadavbenmenan.ski;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * רשימות משותפות (Firebase): בדיקה ברקע בערך כל רבע שעה, גם כשהאפליקציה סגורה.
 * אצל הבעלים: בקשות חדשות להצטרף. אצל מי שביקש: האם אישרו. על כל אחד התראה אחת בלבד.
 * מה לבדוק מגיע מהאפליקציה (AlarmPlugin.cloud): מזהה הפרויקט, מפתח הכניסה של המשתמש האנונימי, הרשימות והבקשות.
 * קורא רק את הבקשות להצטרף. לא קורא את הקניות ולא שום דבר אחר.
 */
public final class Cloud {
    static final String FIRE = "io.github.nadavbenmenan.ski.CLOUD";

    static PendingIntent pending(Context c) {
        Intent i = new Intent(c, CloudReceiver.class).setAction(FIRE);
        return PendingIntent.getBroadcast(c, 6300, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static String cfg(Context c) { return Alarms.prefs(c).getString("cloud", ""); }

    static void arm(Context c) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        am.cancel(pending(c));
        if (cfg(c).isEmpty()) return;
        am.setInexactRepeating(AlarmManager.RTC_WAKEUP, System.currentTimeMillis() + AlarmManager.INTERVAL_FIFTEEN_MINUTES,
                AlarmManager.INTERVAL_FIFTEEN_MINUTES, pending(c));
    }

    static Set<String> seen(Context c) { return new HashSet<>(Alarms.prefs(c).getStringSet("cloudSeen", new HashSet<>())); }

    /** רץ ברקע (CloudReceiver). */
    static void check(Context c) throws Exception {
        String s = cfg(c);
        if (s.isEmpty()) return;
        JSONObject o = new JSONObject(s);
        String key = o.getString("apiKey"), proj = o.getString("projectId"), uid = o.getString("uid");
        JSONObject t = http("POST", "https://securetoken.googleapis.com/v1/token?key=" + key,
                "grant_type=refresh_token&refresh_token=" + URLEncoder.encode(o.getString("refresh"), "UTF-8"), "application/x-www-form-urlencoded", null);
        if (t == null) return;
        String tok = t.getString("id_token");
        String base = "https://firestore.googleapis.com/v1/projects/" + proj + "/databases/(default)/documents/groups/";
        Set<String> seen = seen(c);
        JSONArray js = o.optJSONArray("seen");
        if (js != null) for (int i = 0; i < js.length(); i++) seen.add(js.getString(i));
        boolean changed = false;
        JSONArray w = o.optJSONArray("watch");
        for (int i = 0; w != null && i < w.length(); i++) {
            JSONObject l = w.getJSONObject(i);
            String gid = l.getString("gid");
            JSONObject r = http("GET", base + gid + "/requests", null, null, tok);
            JSONArray docs = r == null ? null : r.optJSONArray("documents");
            int fresh = 0; String who = "";
            for (int k = 0; docs != null && k < docs.length(); k++) {
                JSONObject d = docs.getJSONObject(k), f = d.optJSONObject("fields");
                if (f == null || !"pending".equals(str(f, "status"))) continue;
                String name = d.getString("name"), rid = name.substring(name.lastIndexOf('/') + 1), sk = "r:" + gid + "/" + rid;
                if (seen.add(sk)) { fresh++; who = str(f, "name"); changed = true; }
            }
            if (fresh == 1) notify(c, "👥 בקשה להצטרף", (who.isEmpty() ? "מישהו" : who) + " מבקש/ת להצטרף ל\"" + l.getString("name") + "\"");
            else if (fresh > 1) notify(c, "👥 בקשות להצטרף", fresh + " בקשות להצטרף ל\"" + l.getString("name") + "\"");
        }
        JSONArray p = o.optJSONArray("pend");
        for (int i = 0; p != null && i < p.length(); i++) {
            JSONObject l = p.getJSONObject(i);
            String gid = l.getString("gid"), sk = "a:" + gid;
            if (seen.contains(sk)) continue;
            JSONObject r = http("GET", base + gid + "/requests/" + uid, null, null, tok);
            JSONObject f = r == null ? null : r.optJSONObject("fields");
            String st = f == null ? "" : str(f, "status");
            if ("approved".equals(st)) { notify(c, "✅ אושרת", "הרשימה \"" + l.getString("name") + "\" משותפת עכשיו. אפשר לערוך ביחד"); seen.add(sk); changed = true; }
            else if ("denied".equals(st)) { notify(c, "הבקשה לא אושרה", "הבקשה להצטרף ל\"" + l.getString("name") + "\" לא אושרה"); seen.add(sk); changed = true; }
        }
        if (changed) Alarms.prefs(c).edit().putStringSet("cloudSeen", seen).apply();
    }

    static String str(JSONObject fields, String k) {
        JSONObject v = fields.optJSONObject(k);
        return v == null ? "" : v.optString("stringValue", "");
    }

    static JSONObject http(String method, String url, String body, String ctype, String tok) {
        HttpURLConnection h = null;
        try {
            h = (HttpURLConnection) new URL(url).openConnection();
            h.setRequestMethod(method); h.setConnectTimeout(15000); h.setReadTimeout(15000);
            if (tok != null) h.setRequestProperty("Authorization", "Bearer " + tok);
            if (body != null) {
                h.setDoOutput(true); h.setRequestProperty("Content-Type", ctype);
                try (OutputStream os = h.getOutputStream()) { os.write(body.getBytes(StandardCharsets.UTF_8)); }
            }
            if (h.getResponseCode() >= 400) return null;
            try (InputStream is = h.getInputStream()) {
                ByteArrayOutputStream b = new ByteArrayOutputStream(); byte[] buf = new byte[8192]; int n;
                while ((n = is.read(buf)) > 0) b.write(buf, 0, n);
                return new JSONObject(b.toString("UTF-8"));
            }
        } catch (Exception e) { return null; }
        finally { if (h != null) h.disconnect(); }
    }

    static void notify(Context c, String title, String body) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel("cloud") == null) {
            NotificationChannel ch = new NotificationChannel("cloud", "קבוצה", NotificationManager.IMPORTANCE_DEFAULT);
            ch.setDescription("בקשות להצטרף לקבוצה, ואישור לבקשה שלך");
            nm.createNotificationChannel(ch);
        }
        Intent i = new Intent(c, MainActivity.class).putExtra("hash", "#lists").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(c, 6301, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder n = new NotificationCompat.Builder(c, "cloud")
                .setSmallIcon(R.drawable.ic_stat_notify).setColor(0xFF1565C0)
                .setContentTitle(title).setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setAutoCancel(true).setContentIntent(pi);
        try { nm.notify(6310 + Math.abs((title + body).hashCode() % 500), n.build()); } catch (SecurityException ignored) { }
    }
}
