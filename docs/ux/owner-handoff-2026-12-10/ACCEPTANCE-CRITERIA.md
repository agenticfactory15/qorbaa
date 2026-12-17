# مصفوفة قبول النموذج
كل بند حالة قابلة للتجربة، لا يعتبر ناجحًا بلا دليل. سجّل route/scenario، expected، actual، pass/fail، screenshot أو test log. حالات الخادم تحاكى فقط؛ الاختبارات الإنتاجية لاحقة. 
| ID | السيناريو/النتيجة المطلوبة | مرجع |
|---|---|---|
| UX01 | أربع بطاقات RTL swipe/arrows/dots، pause بعد التفاعل، footer، 3 CTAs منفصلة | U01 |
| UX02 | كل intent → بحث موجود/متعدد/غائب/خطأ → الطريقة المناسبة؛ لا حساب قبل البحث | U02 |
| UX03 | مؤسس جديد GEDCOM/Excel/صورة/يدوي حتى التطبيق والدعوة؛ tree intent يتغير CTA | U02/U07 |
| UX04 | عضو موجود لا يحصل على صلاحية تخصيص غير مستحقة؛ مشرف موجود يعيد استخدام الشجرة | U02/U05 |
| UX05 | دعوة عامة/خاصة editable، رابط محفوظ، preview بلا اسم خاص، copy/QR محاكاة | U03 |
| UX06 | واتساب Android/iOS → متصفح خارجي → تثبيت → فتح؛ cancel/resume؛ iOS قديم لا يخلط push | U03 |
| UX07 | اجتماعي قائم/شجرة كبيرة/جديد، إحصاءات مصرح بها فقط، لا تسرب small counts | U03 |
| UX08 | push mandatory/optional/deny/old unsupported/network retry/accessibility/later loss؛ general fallback لا bypass | U03/SA8 |
| UX09 | رابط ضائع/غير صالح/منتهي/مستخدم/ليس لي؛ حفظ السياق ورفض الرابط غير المطابق | U03 |
| UX10 | عامة اسم+أب ثم جد عند الحاجة، خاصة سؤال آمن، لا عائلة مكررة، حدود المحاولات | U04/#234 |
| UX11 | حساب سابق/Google/email/later/cancel/عودة دون تكرار؛ multi eligible وprimary واحد | U04 |
| UX12 | nonlineage verified من دعوة عامة/خاصة إلى عام/تطبيقه، لا target privileges؛ نمو اختياري | FB-AC01–04/09 |
| UX13 | نسب غائب matching → pending، موجتان 3/7d، اعتراض، لا أعرف، scope زوج/أبناء؛ لا duplicate | FB-AC05–08 |
| UX14 | welcome بعد التحقق، عدد مصرح به، tree/news/complete اختياري، modules respected | U04 |
| UX15 | defaults preview، تخصيص مطوي، هوية مشتركة/مستقلة، contrast/slug/name/entitlement، إخفاء news | U05 |
| UX16 | تنبيه عنوان قبل النشر، pre-install change، first install lock حتى uninstall، unknown محافظ | U05 |
| UX17 | publish success vs pending/error، share/copy/QR/open، no auto-send | U05 |
| UX18 | console metrics ثم تسع وظائف، إعلان preview/confirm بلا quota، privacy generic/small cells | U05 |
| UX19 | version/rollback/revoke confirmations، entitlement suspend/reactivate، grace غير محددة، offline | U05 |
| UX20 | direct slot وgeneral لجميع التسع، الأب المعروف لا يطلب، خيارات parent/side/other/unknown | FB-AC10 |
| UX21 | أم من زوجات الأب، طفل موجود، صلة زوج/أبناء اختيارية، رضاع موجود/جديد، لا كتابة قبل confirm | FB-AC10 |
| UX22 | عائلة متعددة/غائبة، سجل مطابق/غائب/ملتبس/مكرر، privacy no leak، back preserved | FB-AC10 |
| UX23 | حفظ/ربط/عدم إضافة/موافقة/رفض/تأجيل متميزة؛ طلباتي؛ دعوة eligible فقط | FB-AC10 |
| UX24 | bulk mixed genders/parent choices، preview per-row، independent/pending/ambiguous/dependent، retry idempotent mock | FB-AC11 |
| UX25 | اقتراحات نقص مأذون بها، dismiss، تختفي بعد الإنجاز، no paid AI | FB-AC12 |
| UX26 | 3 مراحل import، encoding correct/fail، Excel template، photo assistance pending، manual route | FB-AC13 |
| UX27 | anchor self/verified relative/absent/ambiguous، explicit confirmation؛ no auto merge | FB-AC13 |
| UX28 | safe default + advanced، defer cascade، nonlineage، pagination/search >500، full review | FB-AC14–15 |
| UX29 | draft resume/discard/expired 14d، committed deferred separate، stale plan blocks، atomic mock، rollback | FB-AC15–16 |
| UX30 | actual disposition counts، invite/app primary by intent، no pending as member | FB-AC16 |
| UX31 | ring/account/welcome/tree contextual، no compulsory onboarding، one recommendation، done collapsed | U08 |
| UX32 | 13 equal weights، 1/.5/0/none، confirm multi category، unknown، close/reopen، no hidden record disclosure | U08 |
| UX33 | add/import/approval refresh؛ actual count delta only؛ invite stats separate؛ reminder life/done not factual change | U08 |
| UX34 | دعوات غير المنضمين المؤهلين فقط، editable، no auto-send or false sent، close reminder no join change | U08 |
| UX35 | founder setup real state، optional app، console consistency | U09 |
| UX36 | RTL mobile 320–430/desktop، keyboard/focus، reduced motion، offline/loading/retry، no console/page errors | U10 |
| UX37 | regression جميع المسارات الحالية A–F و#234 FB-AC01–16، لا branch/fakhth R1 | U10 |
اختبارات مقترحة لا نتائج: assert interaction/state transitions، no mutation before preview confirmation، simulate reload/resume، compare aggregate counts، privacy negative cases. راجع OWNER-DECISIONS وcanonical #234 للحدود الدقيقة. لا تعدل الاختبارات المحمية ولا تعتبر هذه المصفوفة بديلًا لمصنع الجودة.