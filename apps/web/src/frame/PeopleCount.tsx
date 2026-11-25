import { useEffect, useState } from 'react';
import { toArabicDigits } from '@qurba/calendar';

// Owner's request (public pages): «في قُربى اليوم N فردًا في أشجار العائلات». N is every person in every tree, from the
// public count (cached ten minutes on the server). Hidden silently when the call fails or N is below 100.
const LRM = '‎';

export function PeopleCount() {
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const r = await fetch('/api/public/stats', { credentials: 'same-origin' });
        if (!r.ok) return;
        const body = (await r.json()) as { people?: unknown };
        if (live && typeof body?.people === 'number') setN(body.people);
      } catch {
        // Hidden: the count is decoration, never a reason for an error.
      }
    })();
    return () => { live = false; };
  }, []);
  if (n === null || n < 100) return null;
  return <p className="people-count">في قُربى اليوم {LRM}{toArabicDigits(n)}{LRM} فردًا في أشجار العائلات</p>;
}
