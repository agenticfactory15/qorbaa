export const isStoreBuild = import.meta.env.MODE === 'mobile';
let previewOrigin = '';

export function setPreviewOrigin(origin: string): void {
  previewOrigin = origin;
}

/** Links shared from the packaged interface must open on the public website. */
export function publicOrigin(): string {
  if (isStoreBuild) return previewOrigin || 'https://qorbaa.com';
  return typeof location === 'undefined' ? '' : location.origin;
}
