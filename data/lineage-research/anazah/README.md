# نطاق بحث عنزة المستقل

تفويض المالك في 2026-11-21 يوسع البحث التاريخي إلى عنزة، دون نشر أو دمج أو تعديل إنتاج. لا يغير حزمة D-108 أو صلاحيات D-111 الخاصة ببني خالد.

الأحدث: `REPORT_ROUND3_AR.md` و`COVERAGE_ROUND3.json` و`SOURCE_ACCESS_ROUND3.json`. الجولتان السابقتان محفوظتان للمقارنة. تقرير الجولة الأولى محفوظ للمقارنة. اقرأ `REPORT_AR.md` و`SOURCE_ACCESS_AUDIT.json` و`COVERAGE.json`. الأرقام سجلات مصدرية مرشحة وليست عوائل فريدة محققة. ملفات البيانات خارج Git، ولا تضاف إلى fixtures.

المحرك يستخدم `--scope anazah` مع `--state` مستقل إلزامي. النطاق الافتراضي ما زال القبائل الأربع، ويرفض تبديل نطاق حالة موجودة. لا نحتاج ترحيل جداول: النموذج الشبكي القائم يدعم هذه البيانات، ولا يكتب في الأشخاص أو العضويات.

```sh
node tools/lineage-research/cli.mjs ingest --scope anazah \
  --state /private/anazah/state.json --source S08 \
  --input /private/anazah/inputs/S08-sa-candidates.jsonl --write --resume
node tools/lineage-research/cli.mjs validate --state /private/anazah/state.json
node tools/lineage-research/cli.mjs export --state /private/anazah/state.json \
  --output /private/anazah/export --write
node tools/lineage-research/catalog.mjs /private/anazah/state.json /private/anazah/catalog
```

لا تستخدم مستوردي D-108/D-111 على هذه البيانات؛ كلاهما مقيد ببصمة حزمة بني خالد. مصدر S08 مسجل بترخيص كتاب غير محسوم، والأساس factual_research مع صفر مقتطفات. إعلان MIT للمجموعة لا يُعد ترخيص إعادة نشر الكتب.
