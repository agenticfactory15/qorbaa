import { useEffect, useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { ApiError } from '../auth/api';
import { getQuality, type QualityCode, type QualityIssue } from './api';
import { count, NOUNS } from '../ui/count';
import { FactsSheet } from './TreeActions';

// Owner's note of 2026-11-24: «سهّل الوصول للبيانات التي جودتها غير سليمة… وإتاحة تصحيحها». Only his verified relatives
// he may see are checked, on the server (a woman whose name he may not see is never listed, D-101). Each line opens the
// editor that corrects it on that person's card. D-307 (owner, 2026-12-18): his own entries outside his tree have no card
// in it, so each shows its nasab, family and link to his tree, and «عدّل» opens the facts editor here.

const num = (n: number) => toArabicDigits(n);
const GROUPS: { code: QualityCode; title: string; hint: string }[] = [
  // #305 (owner, 2026-12-19): lineage errors first; each opens the facts sheet, whose «علاقاته» undoes a wrong link (D-313).
  { code: 'two_fathers', title: 'مسجّل له أكثر من أب', hint: 'خطأ في النسب. افتح «علاقاته» واحذف الأب غير الصحيح.' },
  { code: 'mother_not_wife', title: 'أمه ليست من زوجات أبيه', hint: 'إما أن الأم خطأ، أو أن زواج الأب بها لم يُسجَّل.' },
  { code: 'no_mother', title: 'لم تُحدَّد أمه', hint: 'لأبيه زوجات مسجّلات. حدّد أمه منهن.' },
  { code: 'no_family', title: 'غير مرتبط بعائلة', hint: 'اختر عائلته.' },
  { code: 'status_unknown_old', title: 'عمره ١٠٠ سنة أو أكثر ولم تُسجَّل حالته', hint: 'سجّل هل هو حي أو متوفى.' },
  { code: 'death_before_birth', title: 'الوفاة قبل الميلاد', hint: 'سنة الوفاة أقدم من سنة الميلاد.' },
  { code: 'born_after_child', title: 'وُلد بعد أحد أبنائه', hint: 'سنة ميلاده بعد سنة ميلاد ابنه أو بنته.' },
  { code: 'parent_too_young', title: 'أصغر من ١٢ سنة عند ميلاد ابنه', hint: 'غالبًا خطأ في إحدى السنتين.' },
  { code: 'born_after_father_death', title: 'وُلد بعد وفاة أبيه بأكثر من سنة', hint: 'راجع سنة الميلاد أو سنة وفاة الأب.' },
  { code: 'birth_future', title: 'سنة ميلاد في المستقبل', hint: 'لعلها كُتبت بالتقويم الآخر.' },
  { code: 'maybe_hijri', title: 'سنة ميلادية قديمة جدًا', hint: 'لعلها هجرية كُتبت ميلادية.' },
  { code: 'too_old', title: 'عمره أكثر من ١١٠ سنوات ولم يُسجَّل متوفى', hint: 'سجّل الوفاة أو صحّح سنة الميلاد.' },
  { code: 'no_father', title: 'لم يُسجَّل أبوه', hint: 'أضف أباه ليتصل نسبه بالعائلة.' },
  { code: 'spouse_in_family', title: 'متزوج من العائلة ومحفوظ فيها', hint: 'من تزوّج من خارج العائلة يُربط بعائلته هو.' },
  { code: 'duplicate', title: 'قد يكون مكررًا', hint: 'إخوة من الأب نفسه بالاسم نفسه.' },
  { code: 'not_connected', title: 'أضفتهم ولا يتصلون بشجرتك', hint: 'استيراد ينتظر تأكيد ربطه، أو قريب أضفته ولم يتصل بشجرتك. يظهر بجانب كل اسم نسبه وعائلته وصلته بشجرتك.' },
];
const FIX_LABEL: Record<NonNullable<QualityIssue['fix']>, string> = { facts: 'صحّح البيانات', father: 'أضف الأب', dup: 'هل هو مكرر؟', family: 'غيّر العائلة', import: 'افتح الاستيراد' };

export function fixHref(x: QualityIssue): string | null {
  if (x.href) return x.href;
  if (!x.fix) return null;
  return `/tree/${x.personId}?fix=${x.fix === 'family' ? 'facts' : x.fix}`;
}

export function DataQuality() {
  const [data, setData] = useState<Awaited<ReturnType<typeof getQuality>> | null>(null);
  const [error, setError] = useState<'out' | 'offline' | null>(null);
  const [editing, setEditing] = useState<QualityIssue | null>(null);
  const load = () => getQuality().then(setData, e => setError(e instanceof ApiError && e.status === 401 ? 'out' : 'offline'));
  useEffect(() => { void load(); }, []);
  if (error === 'out') return <main className="screen"><h1 className="title">لست داخلًا</h1><a className="btn primary" href="/sign-in">الدخول</a></main>;
  const total = data?.issues.length ?? 0;
  return (
    <main className="screen flow" aria-busy={!data && !error}>
      <h1 className="title">جودة البيانات</h1>
      <p className="lead">ما يحتاج تصحيحًا في شجرة أقاربك الذين تراهم. اضغط الزر بجانب الاسم لتصحيحه.</p>
      {error === 'offline' && <p className="alert" role="alert">تعذّر الاتصال. أعد المحاولة.</p>}
      {data && total === 0 && <p className="note" role="status">لم نجد ما يحتاج تصحيحًا لدى {count(data.people, NOUNS.person)}.</p>}
      {data && GROUPS.map(g => {
        const list = data.issues.filter(x => x.code === g.code);
        if (!list.length) return null;
        const n = data.counts[g.code] ?? list.length;
        return (
          <details key={g.code} className="card flow" open={list.length <= 5}>
            <summary className="subtitle">{g.title} ({num(n)})</summary>
            <p className="hint">{g.hint}{n > list.length ? ` يظهر أول ${num(list.length)}.` : ''}</p>
            <ul className="issue-list">
              {list.map(x => {
                const href = fixHref(x);
                return (
                  <li key={`${x.code}${x.personId}`} className="imp-row">
                    <span><b>{x.nasab}</b>{x.detail ? <small className="hint"> · {x.detail}</small> : null}{x.own ? <small className="hint"> · يصحّحه بنفسه من ملفه</small> : null}</span>
                    {x.edit && <button type="button" className="btn quiet small" onClick={() => setEditing(x)} aria-label={`عدّل بيانات ${x.nasab}`}>عدّل</button>}
                    {href && x.fix && <a className="btn quiet small" href={href}>{FIX_LABEL[x.fix]}</a>}
                  </li>
                );
              })}
            </ul>
          </details>
        );
      })}
      <a className="btn quiet" href="/tree">الشجرة</a>
      {editing && <FactsSheet node={{ id: editing.personId, name: editing.name, gender: editing.gender ?? 'm' }} onClose={() => setEditing(null)} onSaved={() => void load()} />}
    </main>
  );
}
