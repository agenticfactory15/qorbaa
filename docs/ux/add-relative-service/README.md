# خدمة «أضف قريبًا» — تصور للجوال

- [معاينة الشاشات](add-relative-service-preview.png)
- [النموذج التفاعلي](add-relative-service.html). نزّل HTML من GitHub وافتحه في المتصفح. الخطوط والشعار ضمن الملف.

اختر شخصًا من قائمة النموذج لتتغير الصلات المتاحة. جرّب «تعبئة مثال» في شاشة الاسم ثم في شاشة اسم الأب أو الجد إذا ظهرت. لتجربة اختيار الأم من زوجات الأب، استخدم بطاقة خالد. لتجربة الزوج استخدم بطاقة ريم. ولتجربة إضافة أب استخدم بطاقة عمر.

هذا تصور مستقل ببيانات اصطناعية. حالات المطابقة والحفظ والمراجعة أمثلة ثابتة محلية. عقد الواجهة والصلاحيات وإثبات السماح بكل أثر تُراجع في التطبيق عند تنفيذ التذكرة. يُطبق مصدر الحقيقة المعتمد في `AGENTS.md`.

الملف يتضمن IBM Plex Sans Arabic وReem Kufi مع إشعاري ترخيص الخطين المرفقين.


## Claude review revision · 2026-12-03

The interactive HTML adds the required parent choice, explicit review and confirmation, duplicate safeguards, and separate pending and rejected examples. The original PNG is retained as the initial storyboard. All states use synthetic demo data. Five independent Chromium scenarios passed with no external requests. Server-side preview, idempotent confirmation, and complete affected-family authorization still require application acceptance.
