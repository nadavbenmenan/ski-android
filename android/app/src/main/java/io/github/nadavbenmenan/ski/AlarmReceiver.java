package io.github.nadavbenmenan.ski;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** הגיע הזמן: מצלצל. */
public class AlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        String id = i.getStringExtra(Alarms.EXTRA_ID);
        if (id != null) Alarms.ring(c, id);
    }
}
