import { useEffect, useRef, useState } from 'react';
import { useBarHeight } from './useBarHeight';
import { toArabicDigits } from '@qurba/calendar';

// D-125 (owner, 2026-11-17): two tab bars, as in Twitter/X. The bottom bar moves between pages; this bar moves inside a
// page. Each tab may show how many new things wait in it; the count clears when the tab is opened. The tab in use is in
// the address («#need»), so a link or the back button returns to it.

export interface TabItem { key: string; label: string; count?: number }

export function TopTabs({ items, current, onChange, label }: { items: TabItem[]; current: string; onChange: (k: string) => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useBarHeight(ref, '--toptabs-h');
  return (
    <div className="toptabs" role="tablist" aria-label={label} ref={ref}>
      {items.map(t => {
        const n = t.key === current ? 0 : t.count ?? 0;
        return (
          <button key={t.key} type="button" role="tab" id={`tab-${t.key}`} aria-selected={t.key === current} aria-controls={`panel-${t.key}`}
            aria-label={n ? `${t.label}، ${toArabicDigits(n)} جديد` : undefined} onClick={() => onChange(t.key)}>
            <span>{t.label}</span>{n > 0 && <span className="cnt" aria-hidden="true">{toArabicDigits(n > 99 ? 99 : n)}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** The tab named in the address, else the first; changing it updates the address without a new history entry. */
export function useHashTab(keys: string[], fallback = keys[0]!): [string, (k: string) => void] {
  const read = () => { const h = typeof location !== 'undefined' ? location.hash.slice(1) : ''; return keys.includes(h) ? h : fallback; };
  const [tab, setTab] = useState(read);
  useEffect(() => { const on = () => setTab(read()); addEventListener('hashchange', on); return () => removeEventListener('hashchange', on); }, []);
  const go = (k: string) => { setTab(k); try { history.replaceState(null, '', `${location.pathname}${location.search}#${k}`); } catch { /* ignore */ } };
  return [tab, go];
}

/**
 * «New» is remembered on this device only (a convenience, not data): the ids already seen in a tab. Unseen ids make
 * the count; opening the tab marks what it shows as seen.
 */
const KEY = (tab: string) => `qurba.seen.${tab}`;
export function seenIds(tab: string): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(KEY(tab)) ?? '[]') as string[]); } catch { return new Set(); }
}
export function markSeen(tab: string, ids: string[]) {
  try { const s = seenIds(tab); ids.forEach(i => s.add(i)); localStorage.setItem(KEY(tab), JSON.stringify([...s].slice(-500))); } catch { /* private mode */ }
}
export const unseen = (tab: string, ids: string[]) => { const s = seenIds(tab); return ids.filter(i => !s.has(i)).length; };
