import { useEffect, useState } from 'react';
import { getFamily, type FamilyPage } from '../pages/api';
import { toArabicDigits } from '@qurba/calendar';
import { count, NOUNS } from '../ui/count';

/** A tree this small is «almost empty»: the hub then offers the import first (D-298). */
export const ALMOST_EMPTY = 10;

type Entry = [href: string, title: string, sub: string];
export interface HubPerson { id: string; family: string | null; familyId?: string | null; tribe?: { id: string; name: string } | null; alone?: boolean }

/**
 * D-126, D-295 (6), D-298: «عائلتي» is the one place for everything about the family as a whole. The tree's old «⋯» menu,
 * the repeats on the family page and the list in «حسابي» are gathered here, each destination once, in four groups.
 * Who sees an entry is the server's answer (`canImport`, `canSettings`); a link nobody else can act on is not shown.
 */
export function FamilyHub({ person, canImport, canSettings, onShare }: { person: HubPerson; canImport: boolean; canSettings: boolean; onShare: () => void }) {
  const [f, setF] = useState<FamilyPage | null>(null);
  useEffect(() => { if (person.familyId) getFamily(person.familyId).then(setF, () => setF(null)); }, [person.familyId]);
  const fam = person.familyId;
  // Import first when the tree is almost empty: his own small tree (server flag) or a family of ten names or fewer.
  const importFirst = canImport && (person.alone === true || (!!f && f.stats.total <= ALMOST_EMPTY));
  const groups: [string, Entry[]][] = [
    ['عن العائلة', [
      ...(fam ? [[`/family/${fam}`, 'صفحة العائلة', 'تاريخها ونبذتها وإحصاؤها وكتيّبها'] as Entry,
        [`/family/${fam}/in-laws`, 'أصهار العائلة', 'العائلات التي تصاهرت معها عائلتك'] as Entry] : []),
      ['/elders', 'كبار العائلة', 'من تجاوز السبعين'],
      ['/relatives/city', 'أقاربي في مدينة', 'من يسكن مدينتك أو مدينة تزورها'],
      ['/tree/family-connections', 'أقاربي عبر العائلات', 'المقرّبون الذين تربطك بهم صلة'],
      person.tribe ? [`/family/${person.tribe.id}`, `قبيلة ${person.tribe.name}`, 'عوائلها في قُربى'] : ['/tribes', 'القبائل', 'روايات الأنساب بمصادرها'],
    ]],
    ['الشجرة والتعديلات', [
      ...(fam ? [[`/tree/changes?family=${fam}`, 'التعديلات', 'ما تغيّر في شجرة العائلة ومن غيّره'] as Entry] : []),
      ['/tree/edits', 'تعديلاتي', 'ما غيّرته في الشجرة، وطلباتك التي تنتظر الموافقة'],
      ['/approvals', 'بانتظار جوابك', 'تعديلات تنتظر موافقتك، وتأكيدات النسب'],
      ['/tree/quality', 'جودة البيانات', 'ما يحتاج تصحيحًا فيما تراه من الشجرة'],
      [`/tree/print?root=${person.id}`, 'اطبع الشجرة', 'رسمة أو قائمة، من A4 إلى A0'],
    ]],
    ['الدعوة', [
      ['/invite', 'ادعُ أقاربك', 'الأقرب إليك أولًا'],
      ...(!fam ? [['/join?ownFamily=1', 'ابحث عن عائلتك أو ابدأ شجرتها', 'تابع من حسابك الحالي'] as Entry] : []),
    ]],
    ['الإدارة', [
      ...(fam && canSettings ? [[`/family-settings?family=${fam}`, 'إعدادات العائلة', 'كيف تُعتمد التعديلات في الشجرة'] as Entry] : []),
      ...(canImport && fam ? [['/family-setup', 'تجهيز العائلة', 'ما بقي ليبدأ أقاربك'] as Entry] : []),
      ...(canImport && !importFirst ? [['/import', 'استيراد ملف شجرة', 'GEDCOM'] as Entry] : []),
    ]],
  ];
  return (
    <>
      {importFirst && (
        <section className="card flow" aria-labelledby="hub-import">
          <h2 className="subtitle" id="hub-import">عندك شجرة العائلة في ملف؟</h2>
          <p className="hint">استوردها مرة واحدة بدل إدخال الأسماء واحدًا واحدًا، وتراجع ما فيها قبل حفظه.</p>
          <a className="btn primary small" href="/import">استيراد ملف شجرة</a>
        </section>
      )}
      <section className="card flow">
        <p className="lead"><b>{person.family ? `عائلة ${person.family}` : 'عائلتك'}</b>{person.tribe ? ` · قبيلة ${person.tribe.name}` : ''}</p>
        {f && <dl className="readout"><dt>في الشجرة</dt><dd>{count(f.stats.total, NOUNS.name)} في {count(f.generations, NOUNS.generation)}</dd><dt>انضم منهم</dt><dd>{toArabicDigits(f.stats.registered)}</dd>{f.founder && <><dt>المؤسس</dt><dd>{f.founder.name}</dd></>}</dl>}
        <button type="button" className="btn primary small" onClick={onShare}>شارك شجرة العائلة</button>
      </section>
      {groups.filter(([, list]) => list.length > 0).map(([title, list]) => (
        <nav key={title} className="flow" aria-label={title}>
          <h2 className="subtitle">{title}</h2>
          <ul className="needs">{list.map(([href, t, sub]) => (
            <li key={href} className="need plain"><a className="t" href={href}><b>{t}</b><small>{sub}</small></a><span aria-hidden="true">←</span></li>
          ))}</ul>
        </nav>
      ))}
      <p className="hint">صدّر ما تراه من الشجرة: <a href="/api/tree/export.xlsx" download>ملف Excel</a> · <a href="/api/tree/export.ged" download>ملف GEDCOM</a>. النساء اللواتي لا يحق لك رؤية أسمائهن يظهرن باسم «كريمة».</p>
    </>
  );
}
