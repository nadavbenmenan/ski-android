/* אתרי הסקי באפליקציה (בקשת נדב 12.12.2026, אפיון "הרחבת אפליקציית הסקי לאתרים נוספים").
   אתר חדש = עוד שורה כאן + קבצי מפה ושטח מ"קוד/נתוני מפה" (python3 "בניית מפה.py" --resort <מזהה>, ואותו דבר ל"בניית שטח.py").
   pfx: מפתח השמירה בטלפון. סלה רונדה נשארת עם 'סקי.' (הנתונים הקיימים שייכים לה, בלי העברה).
   diff: שיטת צבעי הקושי. it = איטליה (כחול, אדום, שחור), fr = צרפת (ירוק, כחול, אדום, שחור).
   trip: ימי הטיול הקבועים. בלי trip: התאריכים נבחרים בהגדרות. */
(function (R) {
  if (typeof module === 'object' && module.exports) { module.exports = R; return; }
  self.SKI_RESORTS = R;
  let id = null; try { id = localStorage.getItem('סקי-אתר'); } catch (e) {}
  self.SKI_RESORT = R.find(r => r.id === id) || R[0];
})([
  {id: 'sella', he: 'סלה רונדה', local: 'Sella Ronda · Dolomiti', country: 'איטליה', flag: '🇮🇹', diff: 'it', pfx: 'סקי.',
   map: 'map.js', terrain: 'terrain.js', trip: 'Dolomites 2027', km: 383, built: '2026-12-08'},
  {id: 'sybelles', he: 'לה סיבל', local: 'Les Sybelles', country: 'צרפת', flag: '🇫🇷', diff: 'fr', pfx: 'סקי-sybelles.',
   map: 'resorts/sybelles-map.js', terrain: 'resorts/sybelles-terrain.js', trip: null, km: 171, built: '2026-12-13', center: [45.255, 6.259]},
]);
