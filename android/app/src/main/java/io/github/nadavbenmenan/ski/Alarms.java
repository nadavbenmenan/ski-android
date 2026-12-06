package io.github.nadavbenmenan.ski;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * טיימר של מתכון כמו בשעון של אנדרואיד: AlarmManager.setAlarmClock (מדויק, גם במצב שינה),
 * והתראה בערוץ "טיימרים" עם צליל השעון המעורר, שחוזר עד "עצור" (FLAG_INSISTENT), ומסך מלא כשהטלפון נעול.
 * הטיימרים נשמרים ב-SharedPreferences, כדי לחזור אחרי הפעלה מחדש של הטלפון.
 */
public final class Alarms {
    static final String CHANNEL = "timer_alarm";
    static final String RUNNING = "timer_running";
    static final String PREFS = "alarms";
    static final String EXTRA_ID = "alarm_id";

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    static int code(String id) { return ("tm:" + id).hashCode(); }

    /** הצליל שנבחר באפליקציה (snd_kitchen...), או "" לשעון המעורר של הטלפון. לכל צליל ערוץ משלו. */
    static String sound(Context c) { String s = prefs(c).getString("sound", ""); return s.matches("snd_[a-z]+(_v[1-3])?") ? s : ""; }
    static String channel(Context c) { String s = sound(c); return s.isEmpty() ? CHANNEL : "timer_" + s; }
    static void setSound(Context c, String s) { if (s != null) prefs(c).edit().putString("sound", s.matches("snd_[a-z]+(_v[1-3])?") ? s : "").apply(); }

    static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(RUNNING) == null) {
            NotificationChannel r = new NotificationChannel(RUNNING, "טיימר רץ", NotificationManager.IMPORTANCE_LOW);
            r.setDescription("ספירה לאחור של טיימר פעיל, בלי צליל");
            r.setShowBadge(false);
            nm.createNotificationChannel(r);
        }
        String id = channel(c), snd = sound(c);
        // ערוצים של צלילים קודמים: נמחקים, כדי שבהגדרות הטלפון יהיה רק "טיימרים" אחד
        for (NotificationChannel old : nm.getNotificationChannels())
            if ((old.getId().equals(CHANNEL) || old.getId().startsWith("timer_snd_")) && !old.getId().equals(id)) nm.deleteNotificationChannel(old.getId());
        if (nm.getNotificationChannel(id) != null) return;
        NotificationChannel ch = new NotificationChannel(id, "טיימרים", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("טיימר של מתכון: מצלצל כמו שעון מעורר עד שעוצרים");
        Uri sound = snd.isEmpty() ? RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                : Uri.parse("android.resource://" + c.getPackageName() + "/raw/" + snd);
        if (sound == null) sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        ch.setSound(sound, new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        ch.enableVibration(true);
        ch.setVibrationPattern(new long[]{0, 800, 400, 800, 400, 800});
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        ch.setBypassDnd(true);
        nm.createNotificationChannel(ch);
    }

    static void save(Context c, String id, long at, String title, String body) {
        try {
            JSONObject o = new JSONObject();
            o.put("at", at); o.put("title", title); o.put("body", body);
            prefs(c).edit().putString("a:" + id, o.toString()).apply();
        } catch (Exception ignored) { }
    }

    static JSONObject load(Context c, String id) {
        try { String s = prefs(c).getString("a:" + id, null); return s == null ? null : new JSONObject(s); }
        catch (Exception e) { return null; }
    }

    static PendingIntent firePending(Context c, String id) {
        Intent i = new Intent(c, AlarmReceiver.class).putExtra(EXTRA_ID, id);
        return PendingIntent.getBroadcast(c, code(id), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static PendingIntent openPending(Context c, String id) {
        Intent i = new Intent(c, MainActivity.class).putExtra(EXTRA_ID, id)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, code(id) + 1, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void schedule(Context c, String id, long at, String title, String body) {
        save(c, id, at, title, body);
        arm(c, id, at);
        showRunning(c, id, at, title);
    }

    /** בזמן שהטיימר רץ: התראה קבועה בלוח ההתראות עם ספירה לאחור (כמו בשעון של הטלפון), ו"ביטול". */
    static void showRunning(Context c, String id, long at, String title) {
        ensureChannel(c);
        Intent stop = new Intent(c, AlarmStopReceiver.class).putExtra(EXTRA_ID, id);
        PendingIntent stopPi = PendingIntent.getBroadcast(c, code(id) + 2, stop, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, RUNNING)
                .setSmallIcon(R.drawable.ic_stat_notify)
                .setColor(0xFF5B5BF7)
                .setContentTitle("⏱ " + title)
                .setContentText("טיימר פעיל")
                .setWhen(at)
                .setShowWhen(true)
                .setUsesChronometer(true)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
                .setContentIntent(openRunningPending(c, id))
                .addAction(0, "ביטול", stopPi)
                .addAction(0, "+1 דקה", plusPending(c, id));
        if (Build.VERSION.SDK_INT >= 24) b.setChronometerCountDown(true);
        try { c.getSystemService(NotificationManager.class).notify(code(id) + 3, b.build()); } catch (SecurityException ignored) { }
    }

    /** פתיחה מהספירה לאחור: רק פותח את האפליקציה (לא עוצר כלום). */
    static PendingIntent openRunningPending(Context c, String id) {
        Intent i = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, code(id) + 4, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void arm(Context c, String id, long at) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        PendingIntent fire = firePending(c, id);
        try {
            am.setAlarmClock(new AlarmManager.AlarmClockInfo(at, openPending(c, id)), fire);
        } catch (SecurityException e) {
            // בלי הרשאת שעון מעורר: מדויק פחות, אבל עדיין מצלצל
            if (Build.VERSION.SDK_INT >= 23) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, fire);
            else am.set(AlarmManager.RTC_WAKEUP, at, fire);
        }
    }

    /** ביטול או עצירה: מבטל את ההתראה העתידית, מפסיק צלצול, ושוכח את הטיימר. */
    static void cancel(Context c, String id) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        am.cancel(firePending(c, id));
        c.getSystemService(NotificationManager.class).cancel(code(id));
        c.getSystemService(NotificationManager.class).cancel(code(id) + 3);
        prefs(c).edit().remove("a:" + id).apply();
    }

    static void ring(Context c, String id) {
        JSONObject o = load(c, id);
        if (o == null) return;
        ensureChannel(c);
        c.getSystemService(NotificationManager.class).cancel(code(id) + 3);   // הספירה לאחור נגמרה
        Intent stop = new Intent(c, AlarmStopReceiver.class).putExtra(EXTRA_ID, id);
        PendingIntent stopPi = PendingIntent.getBroadcast(c, code(id) + 2, stop, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, channel(c))
                .setSmallIcon(R.drawable.ic_stat_notify)
                .setColor(0xFF5B5BF7)
                .setContentTitle("⏱ " + o.optString("title", "הטיימר הסתיים"))
                .setContentText(o.optString("body", "הזמן עבר"))
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setAutoCancel(true)
                .setContentIntent(openPending(c, id))
                .setFullScreenIntent(openPending(c, id), true)
                .setDeleteIntent(stopPi)
                .addAction(0, "⏹ עצור", stopPi)
                .addAction(0, "+1 דקה", plusPending(c, id));
        Notification n = b.build();
        n.flags |= Notification.FLAG_INSISTENT;   // הצליל חוזר עד שעוצרים
        try { c.getSystemService(NotificationManager.class).notify(code(id), n); } catch (SecurityException ignored) { }
    }

    static PendingIntent plusPending(Context c, String id) {
        Intent i = new Intent(c, AlarmStopReceiver.class).putExtra(EXTRA_ID, id).putExtra("plus", true);
        return PendingIntent.getBroadcast(c, code(id) + 5, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** "+1 דקה": בזמן ספירה מוסיף דקה, ובזמן צלצול מצלצל שוב בעוד דקה. האפליקציה מעדכנת את המאגר כשהיא נפתחת. */
    static void plusMinute(Context c, String id) {
        JSONObject o = load(c, id);
        if (o == null) return;
        long now = System.currentTimeMillis(), at = Math.max(o.optLong("at", now), now) + 60_000L;
        c.getSystemService(NotificationManager.class).cancel(code(id));   // מפסיק לצלצל
        schedule(c, id, at, o.optString("title", "טיימר"), o.optString("body", "הזמן עבר"));
        SharedPreferences p = prefs(c);
        try {
            JSONObject ext = new JSONObject(p.getString("extended", "{}"));
            ext.put(id, at);
            p.edit().putString("extended", ext.toString()).apply();
        } catch (Exception ignored) { }
    }

    /** נעצר מההתראה: האפליקציה תסמן stopped בפעם הבאה שהיא נפתחת. */
    static void markStopped(Context c, String id) {
        SharedPreferences p = prefs(c);
        try {
            JSONArray a = new JSONArray(p.getString("stopped", "[]"));
            a.put(id);
            p.edit().putString("stopped", a.toString()).apply();
        } catch (Exception ignored) { }
    }

    static void rememberOpen(Context c, Intent i) {
        if (i == null) return;
        // מהווידג'ט (＋) או משיתוף מאפליקציה אחרת
        if (i.getStringExtra("hash") != null) prefs(c).edit().putString("openHash", i.getStringExtra("hash")).apply();
        if (Intent.ACTION_SEND.equals(i.getAction()) && i.getStringExtra(Intent.EXTRA_TEXT) != null) {
            try {
                JSONObject o = new JSONObject();
                o.put("text", i.getStringExtra(Intent.EXTRA_TEXT));
                o.put("subject", i.getStringExtra(Intent.EXTRA_SUBJECT) == null ? "" : i.getStringExtra(Intent.EXTRA_SUBJECT));
                o.put("t", System.currentTimeMillis());
                prefs(c).edit().putString("shared", o.toString()).apply();
            } catch (Exception ignored) { }
            i.setAction(Intent.ACTION_MAIN);   // לא לקלוט שוב בסיבוב מסך
        }
        if (i.getStringExtra(EXTRA_ID) == null) return;
        String id = i.getStringExtra(EXTRA_ID);
        c.getSystemService(NotificationManager.class).cancel(code(id));   // נפתח מההתראה: הצלצול נפסק
        prefs(c).edit().putString("opened", id).remove("a:" + id).apply();
        markStopped(c, id);
    }
}
