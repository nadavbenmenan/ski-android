package io.github.nadavbenmenan.ski;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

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
        if (text == null || text.trim().isEmpty()) return;
        final Context app = c.getApplicationContext();
        final String t = SAY.containsKey(text.trim()) ? SAY.get(text.trim()) : text;
        if (tts == null) {
            pending = t;
            tts = new TextToSpeech(app, st -> {
                synchronized (Speech.class) {
                    ready = st == TextToSpeech.SUCCESS;
                    if (!ready) return;
                    tts.setLanguage(new Locale("he", "IL"));
                    tts.setSpeechRate(1.15f);
                    tts.setPitch(1.0f);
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
        if (ready) speakNow(app, t); else pending = t;
    }

    private static void speakNow(Context c, String t) {
        AudioManager am = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
        if (am != null) {
            focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(ATTR).build();
            am.requestAudioFocus(focus);
        }
        tts.speak(t, TextToSpeech.QUEUE_FLUSH, null, "w" + System.nanoTime());
    }

    private static void release(Context c) {
        AudioManager am = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
        if (am != null && focus != null) am.abandonAudioFocusRequest(focus);
        focus = null;
    }
}
