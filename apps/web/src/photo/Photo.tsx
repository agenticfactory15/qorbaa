import { useEffect, useState } from 'react';

// Profile photo (D-087). The server decides who may see it; a 404 simply shows the initial instead.

export function Avatar({ personId, name, size = 56 }: { personId: string; name: string; size?: number }) {
  const [ok, setOk] = useState(true);
  useEffect(() => setOk(true), [personId]);
  return ok
    ? <img className="avatar" src={`/api/persons/${personId}/photo`} alt={`صورة ${name}`} width={size} height={size} onError={() => setOk(false)} />
    : <span className="avatar avatar-initial" style={{ width: size, height: size }} aria-hidden="true">{name.slice(0, 1)}</span>;
}

/** Resizes to at most 800 px and re-encodes as JPEG so the upload stays well under 1 MB. */
async function shrink(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 800 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('encode'))), 'image/jpeg', 0.85));
}

export function PhotoPicker({ personId, name }: { personId: string; name: string }) {
  const [v, setV] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <section className="card flow" aria-labelledby="ph-h">
      <h2 id="ph-h" className="subtitle">صورتك</h2>
      <Avatar key={v} personId={personId} name={name} size={72} />
      <p className="hint">تظهر لمن تختاره في «من يرى صوري وأخباري؟» من خصوصيتي.</p>
      <label className="btn quiet file-btn">اختر صورة
        <input type="file" accept="image/jpeg,image/png,image/webp" onChange={async e => {
          const f = e.target.files?.[0]; e.target.value = '';
          if (!f) return;
          try {
            const body = await shrink(f).catch(() => f);
            const r = await fetch('/api/profile/photo', { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': body.type || 'image/jpeg' }, body });
            setMsg(r.ok ? 'حُفظت صورتك.' : r.status === 413 ? 'الصورة كبيرة جدًا.' : 'تعذّر حفظ الصورة.'); setV(x => x + 1);
          } catch { setMsg('تعذّر حفظ الصورة.'); }
        }} />
      </label>
      <button type="button" className="link-btn muted-link" onClick={() => fetch('/api/profile/photo', { method: 'DELETE', credentials: 'same-origin' }).then(() => { setMsg('حُذفت الصورة.'); setV(x => x + 1); }, () => undefined)}>احذف الصورة</button>
      {msg && <p className="note" role="status">{msg}</p>}
    </section>
  );
}
