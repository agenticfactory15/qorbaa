import { useEffect, useState } from 'react';
import { getMe, type Me } from './api';

/**
 * D-092: until a member saves his sign-in (email and password, or Google) he can enter only from this device, and any
 * relative may invite him again, which moves his account to the new device. Shown on the home screen until he saves it.
 */
export function SaveSignInNudge() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => { getMe().then(setMe, () => setMe(null)); }, []);
  if (!me || me.password || me.google) return null;
  return (
    <aside className="note nudge" aria-labelledby="nudge-title">
      <p><b id="nudge-title">احفظ دخولك.</b> اربط حسابك ببريدك أو بحساب Google لتدخل من أي جهاز بسهولة، ولا يستطيع غيرك الدخول باسمك. قبل ذلك يُعدّ حسابك غير محفوظ، ويمكن لأي قريب أن يرسل لك دعوة جديدة.</p>
      <a className="btn primary small" href="/account">احفظ دخولي الآن</a>
    </aside>
  );
}
