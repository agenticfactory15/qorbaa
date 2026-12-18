import { useEffect, useState } from 'react';
import { currentErrorRef, dismissErrorRef, onErrorRef } from './error-ref';

// D-311: after an error on our side, the number to give whoever helps the member, with a copy button.
export function ErrorRefBar() {
  const [ref, setRef] = useState<string | null>(currentErrorRef());
  const [copied, setCopied] = useState(false);
  useEffect(() => onErrorRef(r => { setRef(r); setCopied(false); }), []);
  if (!ref) return null;
  return (
    <aside className="error-ref" role="status" aria-label="رقم الخطأ">
      <p>حدث خطأ من جهتنا. إن تواصلت معنا فاذكر رقم الخطأ: <b dir="ltr">{ref}</b></p>
      <div className="row">
        <button type="button" className="btn quiet small" onClick={() => { void navigator.clipboard?.writeText(ref).then(() => setCopied(true), () => undefined); }}>{copied ? 'نُسخ الرقم' : 'انسخ الرقم'}</button>
        <button type="button" className="link-btn" onClick={dismissErrorRef}>إغلاق</button>
      </div>
    </aside>
  );
}
