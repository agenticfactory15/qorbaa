import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Owner's report: the messages page did not read right-to-left (my bubbles sat on the left). The page is RTL from
// <html dir="rtl">; no messages file may turn it to LTR, and «my» bubbles sit on the start side (right in RTL).
const root = join(__dirname, '..', '..');
const css = readFileSync(join(root, 'src/styles/app.css'), 'utf8');
const src = ['src/messages/Messages.tsx', 'src/messages/Inbox.tsx'].map(f => readFileSync(join(root, f), 'utf8'));

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(^|\\})\\s*${esc}\\s*\\{([^}]*)\\}`, 'm').exec(css);
  if (!m) throw new Error(`no rule for ${selector}`);
  return m[2] ?? '';
}

describe('messages page is right-to-left', () => {
  it('my bubbles sit on the start (right) side; theirs on the end side', () => {
    expect(rule('.msg.me')).toMatch(/align-self:\s*flex-start/);
    expect(rule('.msg.them')).toMatch(/align-self:\s*flex-end/);
    expect(rule('.msg-row.me')).toMatch(/align-items:\s*flex-start/);
    expect(rule('.msg-row.them')).toMatch(/align-items:\s*flex-end/);
  });

  it('bubble text is aligned to the start, never to the left', () => {
    expect(rule('.msg.me')).toMatch(/text-align:\s*start/);
    expect(rule('.msg.me')).not.toMatch(/text-align:\s*left/);
  });

  it('no messages file forces left-to-right', () => {
    for (const s of src) {
      expect(s).not.toMatch(/dir=["']ltr["']/);
      expect(s).not.toMatch(/direction:\s*ltr/);
      expect(s).not.toMatch(/row-reverse/);
    }
  });
});
