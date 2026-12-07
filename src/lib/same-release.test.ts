import { expect, it } from 'vitest';
import { releaseYear, sameReleaseTitle } from './same-release';

it('distinguishes remakes, sequels and commentary from technical editions', () => {
  expect(releaseYear('1972-03-24')).not.toBe(releaseYear('2023'));
  expect(sameReleaseTitle('教父 HD中字', '教父')).toBe(true);
  expect(sameReleaseTitle('教父2', '教父')).toBe(false);
  expect(sameReleaseTitle('教父[电影解说]', '教父')).toBe(false);
});
