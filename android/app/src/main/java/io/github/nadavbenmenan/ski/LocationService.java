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
 * ניווט לפי תוכנית (כמו באופניים, 8.12.2026): cfg.route = נקודות המסלול [[lat,lon],...], cfg.routeName. גם כשהמסך כבוי:
 * ההתראה מראה אחוז והמרחק שנשאר, סטייה של יותר מ-60 מ׳ במשך 20 שניות = התראה עם רטט והקראה, וגם "חזרת למסלול" ו"הגעת".
 * כשהאפליקציה על המסך היא מתריעה בעצמה, ולכן כאן שותקים.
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
    // ניווט
    double[][] route = null; double[] cum = null; String routeName = ""; int rk = 0; long offSince = 0, routeAt = 0, lastNotif = 0; boolean offAlerted = false, arrived = false, joined = false;
    static final int NAV_ID = 7207;
    android.speech.tts.TextToSpeech tts; boolean ttsReady = false, voice = true;

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try { if (intent != null && intent.getStringExtra("cfg") != null) cfg = new JSONObject(intent.getStringExtra("cfg")); } catch (Exception ignored) { }
        voice = cfg.optBoolean("voice", true); navVoice = cfg.optBoolean("navVoice", true);   // קול כבוי בהגדרות (8.12.2026)
        gpsMs = cfg.optLong("gpsMs", 2000); stillGpsMs = cfg.optLong("stillGpsMs", 10000); minM = (float) cfg.optDouble("gpsMinM", 0);
        String sh = cfg.optString("share", "");
        try { share = sh.isEmpty() ? null : new JSONObject(sh); } catch (Exception e) { share = null; }
        loadRoute();
        startFg();
        running = true;
        try { if (wake == null) { wake = ((android.os.PowerManager) getSystemService(Context.POWER_SERVICE)).newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "ski:track"); wake.setReferenceCounted(false); } if (!wake.isHeld()) wake.acquire(12 * 3600_000L); } catch (Exception ignored) { }
        if (fused == null) fused = LocationServices.getFusedLocationProviderClient(this);
        request(gpsMs);
        return START_STICKY;
    }

    void channels(NotificationManager nm) {
        if (Build.VERSION.SDK_INT < 26) return;
        if (nm.getNotificationChannel("track") == null) {
            NotificationChannel ch = new NotificationChannel("track", "הקלטת גלישה", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("מוצגת כל עוד ההקלטה פועלת");
            nm.createNotificationChannel(ch);
        }
        if (nm.getNotificationChannel("nav") == null) {
            NotificationChannel ch = new NotificationChannel("nav", "ניווט לפי תוכנית", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("סטייה מהמסלול והגעה, גם כשהמסך כבוי");
            ch.enableVibration(true); ch.setVibrationPattern(new long[]{0, 300, 150, 300});
            nm.createNotificationChannel(ch);
        }
    }
    PendingIntent openApp() {
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(this, 7202, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    void startFg() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        channels(nm);
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 7202, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new NotificationCompat.Builder(this, "track")
                .setSmallIcon(R.drawable.ic_stat_notify).setColor(0xFF1565C0)
                .setContentTitle(cfg.optString("title", "⛷️ מקליט גלישה"))
                .setContentText(route != null ? navText() : share != null ? "המיקום משותף עם הקבוצה" : "המיקום נשאר בטלפון")
                .setOngoing(true).setOnlyAlertOnce(true).setContentIntent(pi).build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        else startForeground(NOTIF_ID, n);
    }

    void loadRoute() {
        org.json.JSONArray a = cfg.optJSONArray("route");
        String nm = cfg.optString("routeName", "");
        if (a == null || a.length() < 2) { route = null; cum = null; return; }
        if (route != null && nm.equals(routeName) && a.length() == route.length && cfg.optLong("routeAt", 0) == routeAt) return;   // אותו מסלול: לא מתחילים מחדש
        routeAt = cfg.optLong("routeAt", 0);
        route = new double[a.length()][]; cum = new double[a.length()];
        for (int i = 0; i < a.length(); i++) { org.json.JSONArray q = a.optJSONArray(i); route[i] = new double[]{q.optDouble(0), q.optDouble(1)}; cum[i] = i == 0 ? 0 : cum[i - 1] + dist(route[i - 1][0], route[i - 1][1], route[i][0], route[i][1]); }
        routeName = nm; rk = cfg.optInt("routeK", 0); offSince = 0; offAlerted = false; arrived = false; joined = rk > 0 || cfg.optBoolean("joined", false);
        navTrail.clear(); turnNext = 0;
        org.json.JSONArray tu = cfg.optJSONArray("turns"); int n = tu == null ? 0 : tu.length();
        turnsAt = new double[n]; turnsTxt = new String[n];
        for (int i = 0; i < n; i++) { org.json.JSONArray q = tu.optJSONArray(i); turnsAt[i] = q == null ? 0 : q.optDouble(0); turnsTxt[i] = q == null ? "" : q.optString(1, ""); }
    }
    /** נקודה חדשה: איפה אני על המסלול (מחפשים קדימה, ואם רחוק מכל ההמשך: בכל המסלול) */
    // הנחיות קוליות ברקע (בקשת נדב 12.12.2026): "שמאלה ל-16" כ-60 מ׳ לפני הפנייה, רק כשהאפליקציה לא על המסך (על המסך: הדף אומר)
    double[] turnsAt = new double[0]; String[] turnsTxt = new String[0]; int turnNext = 0; boolean navVoice = true;
    // הכיוון שלי ב-20 השניות האחרונות {t, lat, lon}: מצטרפים למסלול רק בכיוון שלו (בקשת נדב 12.12.2026)
    final ArrayDeque<double[]> navTrail = new ArrayDeque<>();
    double myBearing() {
        double[] p = navTrail.peekLast(); if (p == null) return Double.NaN;
        for (double[] q : navTrail) if (dist(q[1], q[2], p[1], p[2]) >= 8) return bearing(q[1], q[2], p[1], p[2]);
        return Double.NaN;
    }
    static double bearing(double la1, double lo1, double la2, double lo2) {
        double k = Math.cos(Math.toRadians(la1));
        return (Math.toDegrees(Math.atan2((lo2 - lo1) * k, la2 - la1)) + 360) % 360;
    }
    static double angDiff(double a, double b) { double d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }
    // סטייה (18.12.2026): 60 מ׳ במשך 10 שניות, כמו ליבה.navUpdate (היה 20 שניות). אחרי "חזרה": זמן כפול
    static final double OFF_M = 60; static final long OFF_SEC = 10_000; long backAt = 0;
    android.os.PowerManager.WakeLock wake;   // המעבד ער בזמן הקלטה, כדי שהמיקום יגיע גם כשהמסך כבוי
    /** המרחק מהקטע i..i+1 במסלול (במטרים) */
    double segDist(double lat, double lon, int i) {
        if (i >= route.length - 1) return dist(lat, lon, route[i][0], route[i][1]);
        double k = Math.cos(Math.toRadians(lat)), ax = route[i][1] * k, ay = route[i][0], bx = route[i + 1][1] * k, by = route[i + 1][0], px = lon * k, py = lat;
        double dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, f = L == 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L));
        return dist(lat, lon, ay + dy * f, (ax + dx * f) / k);
    }
    void navPoint(double lat, double lon) {
        if (route == null) return;
        int best = -1; double bd = Double.MAX_VALUE;
        int end = Math.min(route.length - 1, rk + 80);
        // המרחק לקטע בין שתי נקודות במסלול, ולא לנקודה עצמה (18.12.2026)
        for (int i = rk; i <= end; i++) { double d = segDist(lat, lon, i); if (d < bd - 3) { bd = d; best = i; } }
        if (bd > OFF_M) for (int i = 0; i < route.length; i++) { double d = segDist(lat, lon, i); if (d < OFF_M && d < bd) { bd = d; best = i; } }
        long now = System.currentTimeMillis();
        navTrail.addLast(new double[]{now, lat, lon}); while (navTrail.size() > 1 && now - navTrail.peekFirst()[0] > 20_000) navTrail.pollFirst();
        // הצטרפות ראשונה: עד 25 מ׳ ובכיוון המסלול (עומד: עד 12 מ׳), כמו ליבה.navUpdate. עד אז זו לא "סטייה"
        if (!joined && best >= 0) {
            double hd = myBearing(); int b2 = Math.min(route.length - 1, best + 1), b1 = b2 == best ? Math.max(0, best - 1) : best;
            double rh = bearing(route[b1][0], route[b1][1], route[b2][0], route[b2][1]);
            boolean ok = bd <= 25 && (Double.isNaN(hd) ? bd <= 12 : angDiff(hd, rh) <= 70);
            if (!ok) bd = Math.max(bd, 61);
        }
        boolean off = bd > (offAlerted ? OFF_M * 0.7 : OFF_M);   // חזרה רק כשממש קרוב, כדי שרעש לא יקפיץ סטייה-חזרה
        if (!off) joined = true;
        if (off && !joined) { offSince = 0; }
        else if (!off) { rk = best; if (offAlerted) { say("⚠️", "חזרת למסלול", false, "חזרה"); backAt = now; } offSince = 0; offAlerted = false; }
        else { if (offSince == 0) offSince = now; else if (!offAlerted && now - offSince >= (now - backAt < 30_000 ? 2 : 1) * OFF_SEC) { offAlerted = true; buzz(); say("⚠️ סטית מהמסלול", "", false, "סטייה"); } }   // סטייה: בלי התראה, רק רטט והקראה (בקשת נדב 13.12.2026)
        double total = cum[cum.length - 1], done = cum[rk];
        if (joined && !off) {
            while (turnNext < turnsAt.length && turnsAt[turnNext] < done - 5) turnNext++;   // פניות שכבר עברו
            if (turnNext < turnsAt.length && turnsAt[turnNext] - done <= 60) { String t = turnsTxt[turnNext++]; if (!MainActivity.visible && voice && navVoice) Speech.say(this, t); }
        }
        if (!arrived && !off && total - done < 30) { arrived = true; say("🏁 הגעת", routeName, true, "הגעת"); }
        if (now - lastNotif > 10_000) { lastNotif = now; startFg(); }
    }
    String navText() {
        double total = cum[cum.length - 1], done = cum[rk];
        return "🧭 " + routeName + " · " + Math.round(100 * done / Math.max(1, total)) + "% · עוד " + String.format(Locale.US, "%.1f", (total - done) / 1000) + " ק״מ" + (offAlerted ? " · ⚠️ מחוץ למסלול" : "");
    }
    void buzz() {
        if (MainActivity.visible) return;
        try { android.os.Vibrator v = (android.os.Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null) v.vibrate(android.os.VibrationEffect.createWaveform(new long[]{0, 300, 150, 300}, -1)); } catch (Exception e) {}
    }
    void say(String title, String text, boolean loud, String w) {
        if (MainActivity.visible) return;
        NotificationManager nm = getSystemService(NotificationManager.class); channels(nm);
        if (loud) {
            nm.notify(NAV_ID, new NotificationCompat.Builder(this, "nav").setSmallIcon(R.drawable.ic_stat_notify).setColor(0xFF1565C0)
                    .setContentTitle(title).setContentText(text).setVibrate(new long[]{0, 300, 150, 300})
                    .setContentIntent(openApp()).setAutoCancel(true).build());
        } else nm.cancel(NAV_ID);
        if (!voice) return;   // מילה אחת (בקשת נדב 8.12.2026)
        Speech.say(this, w);   // קצב רגיל, ניקוד, בלי לעצור מוזיקה (8.12.2026)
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
        if (!l.hasAccuracy() || l.getAccuracy() <= 40) navPoint(l.getLatitude(), l.getLongitude());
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
        try { if (wake != null && wake.isHeld()) wake.release(); } catch (Exception ignored) { }
        if (tts != null) tts.shutdown();
        if (fused != null && cb != null) fused.removeLocationUpdates(cb);
        super.onDestroy();
    }
}
