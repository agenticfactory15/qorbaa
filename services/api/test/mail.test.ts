import { createServer, type AddressInfo, type Server } from 'node:net';
import { createTransport } from 'nodemailer';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkEnv } from '../src/config/env';
import { composeMail, mailSenderFromEnv, NoMailSender, SmtpMailSender, smtpSettingsFromEnv } from '../src/identity/mail';

// Mail sending (D-084, D-301: Resend through its SMTP relay). No external service is contacted here: a small local
// SMTP server stands in for the provider, so the real nodemailer client, the MIME encoding and the failure path are
// exercised end to end. Synthetic addresses only (D-057).

const LINK = 'https://qurba.test/reset/AbCdEf0123456789-_AbCdEf0123456789-_AbCdEf01';
const smtpEnv = { MAIL_TRANSPORT: 'smtp', SMTP_HOST: 'smtp.resend.com', SMTP_PORT: '465', SMTP_USER: 'resend', SMTP_PASS: 're_synthetic_key', MAIL_FROM: 'قربى <no-reply@qorbaa.test>' };

/** A minimal SMTP server: records each message, and refuses recipients whose address starts with "refuse". */
function fakeSmtp() {
  const messages: { from: string; to: string[]; raw: string }[] = [];
  const server: Server = createServer(sock => {
    let buf = '', data = false, from = '', to: string[] = [], raw = '';
    sock.write('220 fake ESMTP\r\n');
    sock.on('data', chunk => {
      buf += chunk.toString('utf8');
      for (;;) {
        if (data) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          raw = buf.slice(0, end); buf = buf.slice(end + 5); data = false;
          messages.push({ from, to, raw }); to = [];
          sock.write('250 queued\r\n');
          continue;
        }
        const nl = buf.indexOf('\r\n');
        if (nl < 0) return;
        const line = buf.slice(0, nl); buf = buf.slice(nl + 2);
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO' || cmd === 'HELO') sock.write('250-fake\r\n250 8BITMIME\r\n');
        else if (cmd === 'MAIL') { from = line; sock.write('250 ok\r\n'); }
        else if (cmd === 'RCPT') {
          if (/<refuse/i.test(line)) sock.write(`550 5.1.1 Recipient ${line.slice(8)} rejected\r\n`);
          else { to.push(line); sock.write('250 ok\r\n'); }
        }
        else if (cmd === 'DATA') { data = true; sock.write('354 go\r\n'); }
        else if (cmd === 'QUIT') { sock.end('221 bye\r\n'); return; }
        else if (cmd === 'RSET' || cmd === 'NOOP') sock.write('250 ok\r\n');
        else sock.write('502 no\r\n');
      }
    });
  });
  return { server, messages };
}

/** Decodes one header (RFC 2047, base64 or Q) and the text/plain part of a raw message. */
function decode(raw: string): { subject: string; text: string } {
  const unfolded = raw.replace(/\r\n[ \t]+/g, ' ');
  const subj = /^Subject: (.*)$/m.exec(unfolded)?.[1] ?? '';
  const subject = subj.replace(/=\?UTF-8\?([BQ])\?([^?]*)\?=\s*/gi, (_m, enc: string, s: string) =>
    enc.toUpperCase() === 'B' ? Buffer.from(s, 'base64').toString('utf8')
      : Buffer.from(s.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (_x, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8'));
  const part = raw.split(/\r\n--/).find(p => /Content-Type: text\/plain/i.test(p)) ?? '';
  const [head, ...bodyParts] = part.split('\r\n\r\n');
  const body = bodyParts.join('\r\n\r\n');
  const enc = /Content-Transfer-Encoding: (\S+)/i.exec(head ?? '')?.[1]?.toLowerCase();
  const text = enc === 'base64' ? Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8')
    : enc === 'quoted-printable' ? Buffer.from(body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/gi, (_x, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8')
    : body;
  return { subject, text };
}

describe('the Arabic messages', () => {
  it('reset and verify carry the link, say how long it works and what to do if not asked for', () => {
    const r = composeMail('reset', LINK);
    expect(r.subject).toBe('رابط تغيير كلمة المرور في قربى');
    expect(r.text).toContain(LINK);
    expect(r.text).toMatch(/مرة واحدة خلال ساعة/);
    expect(r.text).toMatch(/إن لم تطلب ذلك فتجاهل/);
    expect(r.html).toContain('dir="rtl"');
    expect(r.html).toContain(`href="${LINK}"`);
    const v = composeMail('verify', LINK);
    expect(v.subject).toBe('أكّد بريدك في قربى');
    expect(v.text).toMatch(/ثلاثة أيام/);
  });
  it('escapes the link in the HTML part', () => {
    const m = composeMail('reset', 'https://qurba.test/reset/x"><script>');
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&quot;&gt;&lt;script&gt;');
  });
});

describe('SMTP settings', () => {
  it('accepts a complete Resend setting and builds a TLS sender with short time limits', () => {
    expect(smtpSettingsFromEnv(smtpEnv).errors).toEqual([]);
    const s = mailSenderFromEnv(smtpEnv) as SmtpMailSender;
    expect(s).toBeInstanceOf(SmtpMailSender);
    expect(s.enabled).toBe(true);
    const opts = (s as unknown as { transport: { transporter: { options: Record<string, unknown> } } }).transport.transporter.options;
    expect(opts).toMatchObject({ host: 'smtp.resend.com', port: 465, secure: true, connectionTimeout: 10_000, socketTimeout: 15_000 });
    const starttls = (mailSenderFromEnv({ ...smtpEnv, SMTP_PORT: '587' }) as unknown as { transport: { transporter: { options: Record<string, unknown> } } }).transport.transporter.options;
    expect(starttls).toMatchObject({ port: 587, secure: false, requireTLS: true });
  });
  it('refuses a missing or unsafe setting without echoing the key', () => {
    const { errors } = smtpSettingsFromEnv({ ...smtpEnv, SMTP_PASS: '', SMTP_PORT: '25', MAIL_FROM: 'no address' });
    expect(errors).toHaveLength(3);
    expect(() => mailSenderFromEnv({ ...smtpEnv, SMTP_HOST: '' })).toThrow(/SMTP_HOST/);
    expect(JSON.stringify(smtpSettingsFromEnv({ ...smtpEnv, SMTP_HOST: 'x' }).errors)).not.toContain('re_synthetic_key');
  });
  it('without MAIL_TRANSPORT nothing is sent', () => {
    expect(mailSenderFromEnv({})).toBeInstanceOf(NoMailSender);
  });
  it('production refuses to start with an incomplete or unknown mail setting, and stops warning once mail is set', () => {
    const good = { NODE_ENV: 'production', DATABASE_URL: 'postgres://x', APP_ORIGIN: 'https://qurba.example', NOTES_KEY: Buffer.alloc(32, 1).toString('base64') };
    expect(checkEnv({ ...good, ...smtpEnv }).errors).toEqual([]);
    expect(checkEnv({ ...good, ...smtpEnv }).warnings.join(' ')).not.toMatch(/No mail provider/);
    expect(checkEnv({ ...good, ...smtpEnv, SMTP_PASS: '' }).errors).toEqual(['SMTP_PASS is required with MAIL_TRANSPORT=smtp']);
    expect(checkEnv({ ...good, MAIL_TRANSPORT: 'resend' }).errors).toEqual(['MAIL_TRANSPORT must be smtp, or unset for no mail']);
  });
});

describe('sending through SMTP (local stand-in for the provider)', () => {
  const { server, messages } = fakeSmtp();
  let port = 0;
  beforeAll(async () => { await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); port = (server.address() as AddressInfo).port; });
  afterAll(async () => { await new Promise(r => server.close(r)); });
  afterEach(() => { vi.restoreAllMocks(); messages.length = 0; });
  const sender = () => new SmtpMailSender(createTransport({ host: '127.0.0.1', port, secure: false, ignoreTLS: true }), 'قربى <no-reply@qorbaa.test>');

  it('delivers one Arabic message to the member only, from the configured sender', async () => {
    expect(await sender().send('fahd@example.test', 'reset', LINK)).toBe(true);
    expect(messages).toHaveLength(1);
    expect(messages[0]!.to).toEqual(['RCPT TO:<fahd@example.test>']);
    expect(messages[0]!.from).toMatch(/<no-reply@qorbaa\.test>/);
    const m = decode(messages[0]!.raw);
    expect(m.subject).toBe('رابط تغيير كلمة المرور في قربى');
    expect(m.text).toContain(LINK);
    expect(m.text).toMatch(/مرة واحدة خلال ساعة/);
  });

  it('a refused message returns false and the log has neither the address nor the provider text', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await sender().send('refuse.me@example.test', 'reset', LINK)).toBe(false);
    expect(err).toHaveBeenCalledTimes(1);
    const line = String(err.mock.calls[0]![0]);
    expect(line).toMatch(/^mail send failed: kind=reset code=\S+ response=550$/);
    expect(line).not.toContain('example.test');
    expect(line).not.toContain(LINK);
  });

  it('an unreachable provider returns false instead of hanging', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const closed = createServer(); await new Promise<void>(r => closed.listen(0, '127.0.0.1', r));
    const p = (closed.address() as AddressInfo).port; await new Promise(r => closed.close(r));
    const s = new SmtpMailSender(createTransport({ host: '127.0.0.1', port: p, secure: false, ignoreTLS: true, connectionTimeout: 2000 }), 'no-reply@qorbaa.test');
    expect(await s.send('fahd@example.test', 'verify', LINK)).toBe(false);
  });
});
