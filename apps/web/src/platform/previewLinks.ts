// Keep these shapes aligned with Root and the native associated-link path list.
const invitation = /^\/(i|f|join|reset|verify-email)\/[A-Za-z0-9_-]+\/?$/;
const memberDestination = /^\/(post|tree)\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/?$/;

export function isMemberDestination(path: string): boolean {
  return memberDestination.test(path);
}

/** Accept invitations for the configured environment. Use only local application routes inside the WebView. */
export function previewLinkPath(input: string, origin: string): string | null {
  let url: URL;
  try { url = new URL(input); } catch { return null; }
  if (url.origin !== origin || url.username || url.password) return null;
  if (invitation.test(url.pathname) || isMemberDestination(url.pathname)) return url.pathname;
  if (!/^\/join\/?$/.test(url.pathname)) return null;
  const preset = new URLSearchParams();
  for (const name of ['family', 'tribe']) {
    const value = url.searchParams.get(name);
    if (value) preset.set(name, value);
  }
  return preset.toString() ? `/join?${preset}` : '/join';
}

export function afterPreviewSignIn(search: string): string {
  const next = new URLSearchParams(search).get('next') ?? '';
  return isMemberDestination(next) ? next : '/account';
}
