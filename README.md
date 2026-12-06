# משימות: אפליקציית אנדרואיד

עטיפה (Capacitor) לאפליקציה https://nadavbenmenan.github.io/mesimot/ . המסכים נטענים מהאתר, כך שכל עדכון באתר מגיע לבד.
מה שנוסף כאן (קוד נייטיב, `android/app/src/main/java/.../`):
- טיימר מתכון = שעון מעורר (`Alarms.java`): AlarmManager.setAlarmClock, ערוץ "טיימרים" עם צליל שעון מעורר שחוזר עד "עצור"
  (FLAG_INSISTENT), מסך מלא כשהטלפון נעול, ושמירה אחרי הפעלה מחדש (`BootReceiver`).
- תזכורות משימות ותרופות: @capacitor/local-notifications, ערוץ לכל סוג.
- האתר מזהה שהוא בתוך האפליקציה (`window.Capacitor`) ומתזמן הכול בטלפון (index.html: nativeInit, nativeSchedule).

אין כאן נתונים ואין אסימונים. מפתח החתימה בסודות המאגר (KEYSTORE_B64, KEYSTORE_PASSWORD), ולא בקוד.
בנייה: כל push ל-main בונה שני APK ב-Actions: mesimot-apk (ניהול שיגרה) ו-kniyot-apk (רשימת קניות).
"רשימת קניות" היא flavor בשם kniyot (מזהה io.github.nadavbenmenan.kniyot). ב-android/app/src/kniyot יש:
- שם וסמלים.
- מניפסט שמסיר ווידג'ט, מיקום, יומן וזמני מסך.
- mode.js (window.SHOP_APP = 1), שגובר על זה של www.
