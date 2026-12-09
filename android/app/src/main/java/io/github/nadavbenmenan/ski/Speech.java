package io.github.nadavbenmenan.ski;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.speech.tts.Voice;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.ArrayList;
import java.util.List;

/** הקראה בעברית (בקשת נדב 8.12.2026): קצב של אדם רגיל, ניקוד נכון למילים הקבועות,
    ובלי לעצור מוזיקה: המוזיקה רק מונמכת לרגע (MAY_DUCK) וחוזרת מיד אחרי המילה. */
final class Speech {
    private static TextToSpeech tts;
    private static boolean ready;
    private static String pending;
    private static AudioFocusRequest focus;
    private static final AudioAttributes ATTR = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
    /** מנוע ההקראה טועה בניקוד של מילים בלי ניקוד, לכן המילים הקבועות נשלחות מנוקדות */
    static final Map<String, String> SAY = new HashMap<>();
    static {
        SAY.put("ניווט", "נִיוּוּט"); SAY.put("סטייה", "סְטִיָּה"); SAY.put("חזרה", "חֲזָרָה"); SAY.put("הגעת", "הִגַּעְתָּ");
        SAY.put("לחזור", "לַחֲזוֹר"); SAY.put("סיום", "סִיּוּם"); SAY.put("שיא", "שִׂיא"); SAY.put("התחלה", "הַתְחָלָה");
        SAY.put("השהייה", "הַשְׁהָיָה"); SAY.put("המשך", "הֶמְשֵׁךְ"); SAY.put("בדיקה", "בְּדִיקָה");
    }

    static synchronized void say(Context c, String text) {
        if (text == null) return;
        final boolean silent = text.trim().isEmpty();
        final Context app = c.getApplicationContext();
        final String t = SAY.containsKey(text.trim()) ? SAY.get(text.trim()) : text;
        if (tts == null) {
            pending = silent ? null : t;
            tts = new TextToSpeech(app, st -> {
                synchronized (Speech.class) {
                    ready = st == TextToSpeech.SUCCESS;
                    if (!ready) return;
                    tts.setLanguage(new Locale("he", "IL"));
                    applyVoice(app);
                    tts.setAudioAttributes(ATTR);
                    tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                        @Override public void onStart(String id) {}
                        @Override public void onDone(String id) { release(app); }
                        @Override public void onError(String id) { release(app); }
                    });
                    if (pending != null) speakNow(app, pending);
                    pending = null;
                }
            });
            return;
        }
        if (silent) return;
        if (ready) speakNow(app, t); else pending = t;
    }

    /** הגדרות הקול (בקשת נדב 9.12.2026): עוצמה 1–10 (לחישה עד חזק), סוג קול מהטלפון, וגובה. נשמרות כדי שגם השירות ברקע ישתמש בהן */
    static SharedPreferences prefs(Context c) { return c.getApplicationContext().getSharedPreferences("speech", Context.MODE_PRIVATE); }
    static synchronized void config(Context c, int vol, String voice, float pitch, float rate) {
        prefs(c).edit().putInt("vol", Math.max(1, Math.min(10, vol))).putString("voice", voice == null ? "" : voice).putFloat("pitch", pitch).putFloat("rate", Math.max(0.5f, Math.min(2.5f, rate))).apply();
        if (tts != null && ready) applyVoice(c);
    }
    /** עוצמה לפי שלב: עקומה, כדי ש-1 יהיה ממש לחישה ו-10 מלא (ביחס לעוצמת המדיה של הטלפון) */
    static float volume(int step) { return (float) Math.pow(Math.max(1, Math.min(10, step)) / 10.0, 1.6); }
    private static void applyVoice(Context c) {
        SharedPreferences p = prefs(c);
        tts.setPitch(p.getFloat("pitch", 1.0f));
        tts.setSpeechRate(p.getFloat("rate", 1.4f));   // מהירות דיבור (בקשת נדב 9.12.2026: "איטי")
        String want = p.getString("voice", "");
        try {
            if (!want.isEmpty() && tts.getVoices() != null) for (Voice v : tts.getVoices()) if (v.getName().equals(want)) { tts.setVoice(v); return; }
            tts.setLanguage(new Locale("he", "IL"));
        } catch (Exception e) {}
    }
    /** הקולות בעברית שיש בטלפון (שם פנימי, ואם צריך חיבור לאינטרנט) */
    static synchronized List<String[]> voices() {
        List<String[]> out = new ArrayList<>();
        if (tts == null || !ready) return out;
        try {
            for (Voice v : tts.getVoices()) {
                Locale l = v.getLocale();
                if (l == null || !("he".equals(l.getLanguage()) || "iw".equals(l.getLanguage()))) continue;
                out.add(new String[]{v.getName(), v.isNetworkConnectionRequired() ? "1" : "0", String.valueOf(v.getQuality())});
            }
        } catch (Exception e) {}
        return out;
    }
    /** מכין את מנוע ההקראה בלי לומר כלום (כדי לקבל את רשימת הקולות) */
    static synchronized void warm(Context c) { if (tts == null) { say(c, " "); } }

    private static void speakNow(Context c, String t) {
        AudioManager am = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
        if (am != null) {
            focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(ATTR).build();
            am.requestAudioFocus(focus);
        }
        Bundle b = new Bundle();
        b.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, volume(prefs(c).getInt("vol", 7)));
        tts.speak(t, TextToSpeech.QUEUE_FLUSH, b, "w" + System.nanoTime());
    }

    private static void release(Context c) {
        AudioManager am = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
        if (am != null && focus != null) am.abandonAudioFocusRequest(focus);
        focus = null;
    }
}
