package io.github.nadavbenmenan.ski;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** כל רבע שעה בערך: בודקים ברקע בקשות להצטרף לרשימות משותפות, ותשובות לבקשות שלי (Cloud). */
public class CloudReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        final PendingResult pr = goAsync();
        new Thread(() -> {
            try { Cloud.check(c); } catch (Exception ignored) { }
            finally { pr.finish(); }
        }).start();
    }
}
