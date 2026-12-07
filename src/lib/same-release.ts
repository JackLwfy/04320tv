import { normalizeTitle } from './cms-parser';

export function releaseYear(value?: string) {
  return value?.match(/(?:19|20)\d{2}/)?.[0] || '';
}

// Only ignore technical release labels. A sequel, recap or short drama is a different title.
export function sameReleaseTitle(a: string, b: string) {
  const strip = (value: string) => normalizeTitle(value).replace(/(?:蓝光|高清|4k|1080p|hd|bd|中字|国语版|原声版)+$/, '');
  const title = strip(a);
  return normalizeTitle(a) === normalizeTitle(b) || Boolean(title && title === strip(b));
}
