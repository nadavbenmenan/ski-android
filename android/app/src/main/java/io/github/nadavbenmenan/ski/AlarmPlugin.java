package io.github.nadavbenmenan.ski;

import android.content.SharedPreferences;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;

/** מהאפליקציה (JavaScript): Capacitor.Plugins.Alarm.schedule / cancel / takeEvents. */
@CapacitorPlugin(name = "Alarm")
public class AlarmPlugin extends Plugin {
    @PluginMethod
    public void schedule(PluginCall call) {
        String id = call.getString("id");
        // הזמן מגיע מ-JavaScript כמספר שלם גדול (Long). getDouble מחזיר null למספר שלם, ולכן קוראים ישירות
        long at = (long) call.getData().optDouble("at", -1);
        if (id == null || at <= 0) { call.reject("id ו-at חובה"); return; }
        Alarms.setSound(getContext(), call.getString("sound"));
        Alarms.ensureChannel(getContext());
        Alarms.schedule(getContext(), id, at, call.getString("title", "טיימר"), call.getString("body", "הזמן עבר"));
        call.resolve();
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id");
        if (id != null) Alarms.cancel(getContext(), id);
        call.resolve();
    }

    /** מה קרה בזמן שהאפליקציה הייתה סגורה: אילו טיימרים נעצרו, ומאיזה טיימר היא נפתחה. מתרוקן אחרי הקריאה. */
    @PluginMethod
    public void takeEvents(PluginCall call) {
        SharedPreferences p = Alarms.prefs(getContext());
        JSObject r = new JSObject();
        try { r.put("stopped", new JSArray(new JSONArray(p.getString("stopped", "[]")).toString())); }
        catch (Exception e) { r.put("stopped", new JSArray()); }
        r.put("opened", p.getString("opened", null));
        try { r.put("extended", new JSObject(p.getString("extended", "{}"))); } catch (Exception e) { r.put("extended", new JSObject()); }
        r.put("hash", p.getString("openHash", null));
        try { String sh = p.getString("shared", null); r.put("shared", sh == null ? null : new JSObject(sh)); } catch (Exception e) { r.put("shared", null); }
        p.edit().remove("stopped").remove("opened").remove("extended").remove("openHash").remove("shared").apply();
        call.resolve(r);
    }

    /** פותח את מסך ההגדרות של האפליקציה (הרשאות, התראות, מסך מלא). */
    @PluginMethod
    public void openSettings(PluginCall call) {
        android.content.Intent i;
        if ("listener".equals(call.getString("what")))
            i = new android.content.Intent(android.provider.Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        else if ("app".equals(call.getString("what")))
            i = new android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:" + getContext().getPackageName()));
        else if ("battery".equals(call.getString("what")))
            // בלי חיסכון סוללה לאפליקציה: התזכורות מגיעות בזמן גם כשהטלפון במצב שינה (בלי זה סמסונג מעכבת בכמה דקות)
            i = new android.content.Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, android.net.Uri.parse("package:" + getContext().getPackageName()));
        else if ("usage".equals(call.getString("what")))
            i = new android.content.Intent(android.provider.Settings.ACTION_USAGE_ACCESS_SETTINGS);
        else if (android.os.Build.VERSION.SDK_INT >= 34 && "fullscreen".equals(call.getString("what")))
            i = new android.content.Intent(android.provider.Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, android.net.Uri.parse("package:" + getContext().getPackageName()));
        else if (android.os.Build.VERSION.SDK_INT >= 26)
            i = new android.content.Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
        else
            i = new android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:" + getContext().getPackageName()));
        i.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
        try { getContext().startActivity(i); call.resolve(); } catch (Exception e) { call.reject(e.getMessage()); }
    }

    /** האם מותר מסך מלא כשהטלפון נעול (באנדרואיד 14 צריך אישור בהגדרות). */
    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        boolean fs = true;
        if (android.os.Build.VERSION.SDK_INT >= 34)
            fs = getContext().getSystemService(android.app.NotificationManager.class).canUseFullScreenIntent();
        r.put("fullScreen", fs);
        android.app.NotificationManager nm = getContext().getSystemService(android.app.NotificationManager.class);
        r.put("notifications", nm.areNotificationsEnabled());
        boolean exact = true;
        if (android.os.Build.VERSION.SDK_INT >= 31)
            exact = ((android.app.AlarmManager) getContext().getSystemService(android.content.Context.ALARM_SERVICE)).canScheduleExactAlarms();
        r.put("exact", exact);
        r.put("sdk", android.os.Build.VERSION.SDK_INT);
        r.put("usage", usageAllowed());
        r.put("battery", ((android.os.PowerManager) getContext().getSystemService(android.content.Context.POWER_SERVICE)).isIgnoringBatteryOptimizations(getContext().getPackageName()));
        call.resolve(r);
    }

    /** רשימות משותפות: מה לבדוק ברקע (ריק = כלום). מחזיר מה שכבר הוצגה עליו התראה. */
    @PluginMethod
    public void cloud(PluginCall call) {
        String cfg = call.getString("cfg", "");
        Alarms.prefs(getContext()).edit().putString("cloud", cfg == null ? "" : cfg).apply();
        Cloud.arm(getContext());
        JSArray a = new JSArray();
        for (String k : Cloud.seen(getContext())) a.put(k);
        JSObject r = new JSObject();
        r.put("seen", a);
        call.resolve(r);
    }

    /** התראה מיידית מהרשימות המשותפות (כשהאפליקציה ברקע). */
    @PluginMethod
    public void cloudNotify(PluginCall call) {
        Cloud.notify(getContext(), call.getString("title", ""), call.getString("body", ""));
        call.resolve();
    }


    boolean usageAllowed() {
        android.app.AppOpsManager ops = (android.app.AppOpsManager) getContext().getSystemService(android.content.Context.APP_OPS_SERVICE);
        int m = android.os.Build.VERSION.SDK_INT >= 29
                ? ops.unsafeCheckOpNoThrow(android.app.AppOpsManager.OPSTR_GET_USAGE_STATS, android.os.Process.myUid(), getContext().getPackageName())
                : ops.checkOpNoThrow(android.app.AppOpsManager.OPSTR_GET_USAGE_STATS, android.os.Process.myUid(), getContext().getPackageName());
        return m == android.app.AppOpsManager.MODE_ALLOWED;
    }

    /** שעות השינה: מתי המסך נדלק, כבה, ומתי הטלפון נפתח (מנעילה). רק אחרי אישור "גישה לנתוני שימוש". רק זמנים, בלי שמות אפליקציות. */
    @PluginMethod
    public void screenEvents(PluginCall call) {
        if (!usageAllowed()) { call.reject("אין אישור לנתוני שימוש"); return; }
        long to = System.currentTimeMillis(), from = (long) call.getData().optDouble("from", to - 10L * 86400_000L);
        android.app.usage.UsageStatsManager um = (android.app.usage.UsageStatsManager) getContext().getSystemService(android.content.Context.USAGE_STATS_SERVICE);
        android.app.usage.UsageEvents ev = um.queryEvents(from, to);
        android.app.usage.UsageEvents.Event e = new android.app.usage.UsageEvents.Event();
        JSArray out = new JSArray();
        while (ev.hasNextEvent()) {
            ev.getNextEvent(e);
            int t = e.getEventType();
            String k = t == 15 ? "on" : t == 16 ? "off" : t == 18 ? "unlock" : null;   // SCREEN_INTERACTIVE, SCREEN_NON_INTERACTIVE, KEYGUARD_HIDDEN
            if (k == null) continue;
            JSObject o = new JSObject(); o.put("t", e.getTimeStamp()); o.put("k", k); out.put(o);
        }
        JSObject r = new JSObject(); r.put("events", out); call.resolve(r);
    }

    /** הודעות שנראות כמו פגישה (MeetingListener). מתרוקן אחרי הקריאה. */
    @PluginMethod
    public void takeMessages(PluginCall call) {
        SharedPreferences p = Alarms.prefs(getContext());
        JSObject r = new JSObject();
        try { r.put("messages", new JSArray(p.getString("msgs", "[]"))); } catch (Exception e) { r.put("messages", new JSArray()); }
        p.edit().remove("msgs").apply();
        getContext().getSystemService(android.app.NotificationManager.class).cancel(4242);
        call.resolve(r);
    }

    /** יציאה מהאפליקציה (אחרי אישור בכפתור "הקודם"). */
    @PluginMethod
    public void exit(PluginCall call) {
        call.resolve();
        getActivity().runOnUiThread(() -> getActivity().finish());
    }
}
