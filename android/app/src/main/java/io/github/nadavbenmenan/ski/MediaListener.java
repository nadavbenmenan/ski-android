package io.github.nadavbenmenan.ski;

import android.service.notification.NotificationListenerService;

/**
 * "מה מתנגן" (בקשת נדב 12.12.2026): אנדרואיד נותן לראות איזה שיר מתנגן (ספוטיפיי וכו') ולשלוט בו
 * רק לאפליקציה שיש לה "גישה להתראות". השירות הזה ריק: הוא רק המפתח לגישה. ההתראות עצמן לא נקראות ולא נשמרות.
 */
public class MediaListener extends NotificationListenerService { }
