package io.github.nadavbenmenan.ski;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import org.json.JSONObject;
import java.util.Map;

/** אחרי הפעלה מחדש של הטלפון: הטיימרים שעוד לא הגיעו נקבעים שוב. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        Cloud.arm(c);
        long now = System.currentTimeMillis();
        for (Map.Entry<String, ?> e : Alarms.prefs(c).getAll().entrySet()) {
            if (!e.getKey().startsWith("a:")) continue;
            String id = e.getKey().substring(2);
            try {
                long at = new JSONObject(String.valueOf(e.getValue())).getLong("at");
                if (at > now) Alarms.arm(c, id, at);
                else if (at > now - 10 * 60_000L) Alarms.ring(c, id);
                else Alarms.prefs(c).edit().remove(e.getKey()).apply();
            } catch (Exception ignored) { }
        }
    }
}
