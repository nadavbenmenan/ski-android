package io.github.nadavbenmenan.ski;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** "⏹ עצור" (או החלקה של ההתראה): הצלצול נפסק. */
public class AlarmStopReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        String id = i.getStringExtra(Alarms.EXTRA_ID);
        if (id == null) return;
        if (i.getBooleanExtra("plus", false)) { Alarms.plusMinute(c, id); return; }
        Alarms.cancel(c, id);
        Alarms.markStopped(c, id);
    }
}
