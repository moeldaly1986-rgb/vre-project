حزمة GitHub Pages الخفيفة لخريطة VRE Developments / SMR
========================================================
رقم نسخة الأصول والتخزين المؤقت (Cache-Busting): 1798390612864

محتويات الحزمة (ارفعها مباشرة إلى جذر المستودع):
- index.html          (الصفحة الرئيسية — تفتح تلقائياً على رابط المستودع)
- assets/projects/    (كل الصور والشعارات وصور VRE AI Sales + placeholder.webp)
- data/portfolio.json (بيانات المشروعات بمسارات نسبية ./assets/...)
- data/master.json    (بيانات الوحدات والأنظمة والشركات والمستشار)
- icon.svg و apple-touch-icon.png

مميزات النسخة:
- window.__VRE_EMBEDDED_ASSETS__ مفرّغ تماماً ({}) — بدون أي Base64 داخل HTML.
- جميع المسارات نسبية تبدأ بـ "./" لتعمل داخل أي مستودع فرعي على GitHub Pages.
- صور المعاينة والكروت الثانوية تستخدم loading="lazy" و onerror للعودة إلى placeholder.webp.
- ربط Google Apps Script قابل للتهيئة عبر window.__VRE_DIRECT_SCRIPT_URL__ بدون أي أسرار داخل الكود.

خطوات سريعة للرفع وتحديث رقم النسخة بعد تعديل أي صورة لاحقاً:
1. استبدل الصورة داخل assets/projects/ بنفس الاسم والامتداد.
2. افتح index.html وغيّر قيمة window.__VRE_ASSET_VERSION__ إلى رقم جديد (مثلاً 1798390612864_2).
3. ارفع التغييرات إلى GitHub:
   git add .
   git commit -m "Update project assets v1798390612864"
   git push
4. افتح رابط GitHub Pages واضغط تحديث (سيُتجاوز الكاش تلقائياً بفضل ?v=).
