package io.github.nadavbenmenan.ski;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AlarmPlugin.class);
        registerPlugin(PhonePlugin.class);
        super.onCreate(savedInstanceState);
        Alarms.rememberOpen(this, getIntent());
        // כפתור "הקודם": האפליקציה מחליטה (סוגרת חלון פתוח, או שואלת אם לצאת). אם הדף לא נטען, יוצאים
        getOnBackPressedDispatcher().addCallback(this, new androidx.activity.OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (bridge == null || bridge.getWebView() == null) { finish(); return; }
                bridge.getWebView().evaluateJavascript("(window.onNativeBack?(onNativeBack(),1):0)", v -> { if (!"1".equals(v)) finish(); });
            }
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        Alarms.rememberOpen(this, intent);
    }
}
