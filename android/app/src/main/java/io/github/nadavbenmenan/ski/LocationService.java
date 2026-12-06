package io.github.nadavbenmenan.ski;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.os.Build;
import android.os.IBinder;
import android.os.Looper;
import androidx.core.app.NotificationCompat;
import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import org.json.JSONObject;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayDeque;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/**
 * הקלטת גלישה ברקע: שירות בחזית (עם התראה קבועה), שממשיך כשהמסך כבוי או האפליקציה ממוזערת.
 * כל נקודה נכתבת ל-files/track/<יום לפי שעון איטליה>.jsonl, והאפליקציה קוראת אותן (Phone.trackRead) ומנתחת.
 * תדירות ה-GPS לפי רמת העדכון שנבחרה (gpsMs), ובעמידה של יותר מ-3 דקות מאטה לבד (stillGpsMs).
 * שיתוף מיקום עם הקבוצה ברקע (share): כתיבה ישירה ל-Firestore (REST), באותו מבנה כמו באפליקציה: groups/{gid}/loc/{uid} = {j, u, by}.
 * בלי share (או "ללא אינטרנט"): שום דבר לא יוצא מהטלפון.
 */
public class LocationService extends Service {
    static volatile boolean running = false;
    static final int NOTIF_ID = 7201;
    FusedLocationProviderClient fused;
    LocationCallback cb;
    JSONObject cfg = new JSONObject(), share = null;
    long gpsMs = 2000, stillGpsMs = 10000, curMs = 0; float minM = 0;
    final ArrayDeque<double[]> recent = new ArrayDeque<>();   // {t, lat, lon, alt}
    Location lastSent = null; long lastSentAt = 0; String lastSt = "";
    String idToken = null; long tokenAt = 0;

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try { if (intent != null && intent.getStringExtra("cfg") != null) cfg = new JSONObject(intent.getStringExtra("cfg")); } catch (Exception ignored) { }
        gpsMs = cfg.optLong("gpsMs", 2000); stillGpsMs = cfg.optLong("stillGpsMs", 10000); minM = (float) cfg.optDouble("gpsMinM", 0);
        String sh = cfg.optString("share", "");
        try { share = sh.isEmpty() ? null : new JSONObject(sh); } catch (Exception e) { share = null; }
        startFg();
        running = true;
        if (fused == null) fused = LocationServices.getFusedLocationProviderClient(this);
        request(gpsMs);
        return START_STICKY;
    }

    void startFg() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel("track") == null) {
            NotificationChannel ch = new NotificationChannel("track", "הקלטת גלישה", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("מוצגת כל עוד ההקלטה פועלת");
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 7202, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new NotificationCompat.Builder(this, "track")
                .setSmallIcon(R.drawable.ic_stat_notify).setColor(0xFF1565C0)
                .setContentTitle(cfg.optString("title", "⛷️ מקליט גלישה"))
                .setContentText(share != null ? "המיקום משותף עם הקבוצה" : "המיקום נשאר בטלפון")
                .setOngoing(true).setContentIntent(pi).build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        else startForeground(NOTIF_ID, n);
    }

    void request(long ms) {
        if (ms == curMs && cb != null) return;
        if (cb != null) fused.removeLocationUpdates(cb);
        curMs = ms;
        LocationRequest req = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, ms)
                .setMinUpdateIntervalMillis(Math.max(500, ms / 2)).setMinUpdateDistanceMeters(minM).build();
        cb = new LocationCallback() {
            @Override public void onLocationResult(LocationResult r) { for (Location l : r.getLocations()) onPoint(l); }
        };
        try { fused.requestLocationUpdates(req, cb, Looper.getMainLooper()); } catch (SecurityException e) { stopSelf(); }
    }

    static String day(long t) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("Europe/Rome"));
        return f.format(new Date(t));
    }

    void onPoint(Location l) {
        long t = l.getTime();
        try {
            JSONObject p = new JSONObject();
            p.put("t", t); p.put("lat", round(l.getLatitude(), 6)); p.put("lon", round(l.getLongitude(), 6));
            if (l.hasAltitude()) p.put("alt", round(l.getAltitude(), 1));
            if (l.hasAccuracy()) p.put("acc", round(l.getAccuracy(), 1));
            if (l.hasSpeed()) p.put("spd", round(l.getSpeed(), 2));
            File d = new File(getFilesDir(), "track"); d.mkdirs();
            try (FileOutputStream out = new FileOutputStream(new File(d, day(t) + ".jsonl"), true)) {
                out.write((p.toString() + "\n").getBytes(StandardCharsets.UTF_8));
            }
        } catch (Exception ignored) { }
        recent.addLast(new double[]{t, l.getLatitude(), l.getLongitude(), l.hasAltitude() ? l.getAltitude() : Double.NaN});
        while (!recent.isEmpty() && recent.peekFirst()[0] < t - 180_000) recent.pollFirst();
        // עמידה ממושכת (3 דקות בתוך 20 מ׳): GPS לאט. תזוזה: חוזרים לקצב הרגיל
        boolean still = recent.size() > 2 && recent.peekFirst()[0] < t - 170_000 && maxMove() < 20;
        request(still ? stillGpsMs : gpsMs);
        if (share != null) maybeShare(l, status(l), still);
    }

    double maxMove() {
        double[] a = recent.peekLast(); double m = 0;
        for (double[] b : recent) m = Math.max(m, dist(a[1], a[2], b[1], b[2]));
        return m;
    }

    /** סטטוס פשוט לחברים: ברכבל (עלייה), גולש (ירידה מהירה), הולך, במנוחה */
    String status(Location l) {
        double[] a = recent.peekFirst(), b = recent.peekLast();
        double vz = 0;
        for (double[] x : recent) if (x[0] >= b[0] - 20_000) { a = x; break; }
        if (a != null && b != null && b[0] > a[0] && !Double.isNaN(a[3]) && !Double.isNaN(b[3])) vz = (b[3] - a[3]) / ((b[0] - a[0]) / 1000.0);
        float v = l.hasSpeed() ? l.getSpeed() : 0;
        if (vz > 0.35) return "lift";
        if (v > 2.2 && vz < -0.25) return "ski";
        if (v > 0.6) return "walk";
        return "rest";
    }

    void maybeShare(Location l, String st, boolean still) {
        long now = System.currentTimeMillis(), dt = (now - lastSentAt) / 1000;
        double d = lastSent == null ? 1e9 : dist(lastSent.getLatitude(), lastSent.getLongitude(), l.getLatitude(), l.getLongitude());
        boolean send = lastSent == null || (dt >= share.optLong("minSec", 5) && (!st.equals(lastSt) || d >= share.optDouble("jump", 150)
                || dt >= (d >= share.optDouble("moveM", 25) ? share.optLong("moving", 20) : share.optLong("still", 120))));
        if (!send) return;
        lastSent = l; lastSentAt = now; lastSt = st;
        final double lat = round(l.getLatitude(), 5), lon = round(l.getLongitude(), 5), alt = l.hasAltitude() ? Math.round(l.getAltitude()) : Double.NaN;
        final long t = l.getTime();
        new Thread(() -> push(lat, lon, alt, st, t)).start();
    }

    void push(double lat, double lon, double alt, String st, long t) {
        try {
            String key = share.getString("apiKey"), proj = share.getString("projectId"), gid = share.getString("gid"), uid = share.getString("uid");
            if (idToken == null || System.currentTimeMillis() - tokenAt > 45 * 60_000L) {
                JSONObject tk = http("POST", "https://securetoken.googleapis.com/v1/token?key=" + key,
                        "grant_type=refresh_token&refresh_token=" + URLEncoder.encode(share.getString("refresh"), "UTF-8"), "application/x-www-form-urlencoded", null);
                if (tk == null) return;
                idToken = tk.getString("id_token"); tokenAt = System.currentTimeMillis();
            }
            SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US); iso.setTimeZone(TimeZone.getTimeZone("UTC"));
            String u = iso.format(new Date());
            JSONObject rec = new JSONObject();
            rec.put("id", uid); rec.put("uid", uid); rec.put("lat", lat); rec.put("lon", lon);
            if (!Double.isNaN(alt)) rec.put("alt", alt); else rec.put("alt", JSONObject.NULL);
            rec.put("st", st); rec.put("el", ""); rec.put("t", t); rec.put("bg", true); rec.put("updatedAt", u);
            if (share.optBoolean("battery", false)) {
                android.os.BatteryManager bm = (android.os.BatteryManager) getSystemService(Context.BATTERY_SERVICE);
                if (bm != null) rec.put("bat", bm.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY));
            } else rec.put("bat", JSONObject.NULL);
            JSONObject f = new JSONObject();
            f.put("j", new JSONObject().put("stringValue", rec.toString()));
            f.put("u", new JSONObject().put("stringValue", u));
            f.put("by", new JSONObject().put("stringValue", uid));
            String url = "https://firestore.googleapis.com/v1/projects/" + proj + "/databases/(default)/documents/groups/" + gid + "/loc/" + uid;
            http("PATCH", url, new JSONObject().put("fields", f).toString(), "application/json", idToken);
        } catch (Exception ignored) { }
    }

    static JSONObject http(String method, String url, String body, String ctype, String tok) {
        HttpURLConnection h = null;
        try {
            h = (HttpURLConnection) new URL(url).openConnection();
            // HttpURLConnection לא תומך ב-PATCH: שולחים POST עם החלפה (Google APIs מכבדים את הכותרת)
            if ("PATCH".equals(method)) { h.setRequestMethod("POST"); h.setRequestProperty("X-HTTP-Method-Override", "PATCH"); }
            else h.setRequestMethod(method);
            h.setConnectTimeout(15000); h.setReadTimeout(15000);
            if (tok != null) h.setRequestProperty("Authorization", "Bearer " + tok);
            if (body != null) {
                h.setDoOutput(true); h.setRequestProperty("Content-Type", ctype);
                try (OutputStream os = h.getOutputStream()) { os.write(body.getBytes(StandardCharsets.UTF_8)); }
            }
            if (h.getResponseCode() >= 400) return null;
            try (InputStream is = h.getInputStream()) {
                java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream(); byte[] buf = new byte[8192]; int n;
                while ((n = is.read(buf)) > 0) b.write(buf, 0, n);
                return new JSONObject(b.toString("UTF-8"));
            }
        } catch (Exception e) { return null; }
        finally { if (h != null) h.disconnect(); }
    }

    static double dist(double a1, double o1, double a2, double o2) {
        double r = Math.PI / 180, x = (o2 - o1) * r * Math.cos((a1 + a2) / 2 * r), y = (a2 - a1) * r;
        return Math.sqrt(x * x + y * y) * 6371000;
    }
    static double round(double v, int d) { double m = Math.pow(10, d); return Math.round(v * m) / m; }

    @Override
    public void onDestroy() {
        running = false;
        if (fused != null && cb != null) fused.removeLocationUpdates(cb);
        super.onDestroy();
    }
}
