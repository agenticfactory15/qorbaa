// D-290: what a link-preview crawler (WhatsApp, Telegram…) sees for a family invite link /f/:slug. The edge routes only
// crawlers here; people get the app as before. The preview names the family (or the published family app on its own host)
// and nothing personal: no member names, no counts.

export interface LinkPreview { title: string; description: string; image: string; url: string }

export const GENERAL_PREVIEW = { title: 'قُربى: صِل رحمك', description: 'شجرة عائلتك وأخبار أقاربك في مكان واحد، بخصوصية تختارها أنت.' };

/** «عائلة الوادي في قُربى»: a stored name already written as «عائلة …» is not prefixed twice. */
export function familyPreviewTitle(name: string): string {
  return `عائلة ${name.trim().replace(/^(عائلة|العائلة)\s+/, '')} في قُربى`;
}

const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function previewHtml(p: LinkPreview): string {
  const tags: [string, string][] = [['og:title', p.title], ['og:description', p.description], ['og:image', p.image], ['og:url', p.url], ['og:type', 'website'], ['og:site_name', 'قُربى'], ['og:locale', 'ar_SA']];
  return [
    '<!DOCTYPE html>',
    '<html lang="ar" dir="rtl"><head><meta charset="utf-8">',
    `<title>${escape(p.title)}</title>`,
    '<meta name="robots" content="noindex">',
    ...tags.map(([k, v]) => `<meta property="${k}" content="${escape(v)}">`),
    `<meta name="twitter:card" content="summary">`,
    `</head><body><a href="${escape(p.url)}">${escape(p.title)}</a></body></html>`,
  ].join('\n');
}
