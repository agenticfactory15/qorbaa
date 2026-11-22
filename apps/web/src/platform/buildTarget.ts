export const isStoreBuild = import.meta.env.MODE === 'mobile';

/** Links shared from the packaged interface must open on the public website. */
export function publicOrigin(): string {
  if (isStoreBuild) return 'https://qorbaa.com';
  return typeof location === 'undefined' ? '' : location.origin;
}
