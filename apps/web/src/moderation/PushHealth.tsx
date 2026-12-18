import { useEffect, useRef, useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';
import { aPushHealth, aPushTestPath, aPushTestPathResult, type PushHealthData, type PushOutcome } from './api';

// D-311: in «التنبيهات» of the platform admin page, why pushes were not sent (counts by reason, messages apart), whether
// the sending job runs, and a test that goes the whole way a message goes: queued, then sent by the job.

export const REASON: Record<string, string> = {
  ok: 'وصل إلى جهاز',
  no_device: 'لا يوجد جهاز مفعّل',
  pref_off: 'أوقفها صاحبها لهذا النوع',
  account_inactive: 'الحساب غير نشط',
  send_failed: 'رفضتها خدمة التنبيهات',
  worker_error: 'خطأ في مهمة الإرسال',
  no_push_provider: 'التنبيهات غير مفعّلة في الخادم',
  announcement_ineligible: 'إعلان لا يحق لصاحبه',
  '': 'بلا سبب مسجّل',
};
const reasonText = (o: { state: string; reason: string | null }) => (o.state === 'queued' ? 'ما زال في الانتظار' : REASON[o.reason ?? ''] ?? o.reason ?? '');
const ar = (n: number) => toArabicDigits(n);

function Outcomes({ title, rows }: { title: string; rows: PushOutcome[] }) {
  if (!rows.length) return <p className="hint">{title}: لا شيء في آخر سبعة أيام.</p>;
  return (
    <div>
      <p><b>{title}</b></p>
      <ul className="hint">{rows.map(r => <li key={`${r.state}:${r.reason}`}>{reasonText(r)}: {ar(r.n)}</li>)}</ul>
    </div>
  );
}

export function testPathText(r: { state: string; reason: string | null; waitedS: number; messagesOn: boolean }, gaveUp: boolean): string {
  if (r.state === 'queued') return gaveUp ? 'مرت دقيقة والتنبيه ما زال في الانتظار: مهمة الإرسال لا تعمل في الخادم، فلن تصل تنبيهات الرسائل.' : 'في الانتظار…';
  const off = r.messagesOn ? '' : ' تنبيه الرسائل موقوف في «التنبيهات» لحسابك.';
  if (r.state === 'sent') return `وصل التنبيه إلى جهازك عبر مهمة الإرسال بعد ${ar(r.waitedS)} ثانية، كما تُرسل تنبيهات الرسائل.${off}`;
  return `لم يُرسل التنبيه: ${reasonText(r)}.${off}`;
}

export function PushHealth() {
  const [h, setH] = useState<PushHealthData | null>(null);
  const [test, setTest] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; void aPushHealth().then(x => setH(Array.isArray(x?.outcomes7) && Array.isArray(x?.messages7) ? x : null), () => setH(null)); return () => { alive.current = false; }; }, []);

  async function runTest() {
    setTest('في الانتظار…');
    let id: string;
    try { id = (await aPushTestPath()).id; } catch { setTest('تعذّر البدء. جرّب بعد دقيقة.'); return; }
    for (let i = 0; i < 20 && alive.current; i++) {
      await new Promise(r => setTimeout(r, 3000));
      const r = await aPushTestPathResult(id).catch(() => null);
      if (!r || !alive.current) continue;
      if (r.state !== 'queued' || i === 19) { setTest(testPathText(r, i === 19)); void aPushHealth().then(setH, () => undefined); return; }
    }
  }

  return (
    <section className="flow" aria-label="صحة التنبيهات">
      {h && <>
        <p className={h.queued && h.oldestQueuedS > 300 ? 'alert' : 'hint'}>
          في الانتظار الآن: {ar(h.queued)}{h.queued ? `، أقدمها منذ ${ar(Math.round(h.oldestQueuedS / 60))} دقيقة` : ''}.
          {!h.worker.provider ? ' التنبيهات غير مفعّلة في الخادم.' : !h.worker.on ? ' مهمة الإرسال متوقفة في هذا الخادم.' : ''}
        </p>
        <Outcomes title="تنبيهات الرسائل" rows={h.messages7} />
        <Outcomes title="كل التنبيهات" rows={h.outcomes7} />
      </>}
      <button type="button" className="btn quiet small" onClick={() => void runTest()}>جرّب مسار الرسائل على جهازي</button>
      {test && <p className="note" role="status">{test}</p>}
    </section>
  );
}
