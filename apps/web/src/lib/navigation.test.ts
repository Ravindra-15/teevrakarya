import { PROJECT_PERMISSION_LIST } from '@teevrakarya/shared';
import { describe, expect, it } from 'vitest';
import { safeNextPath } from './navigation';
import { PERMISSION_LABELS } from './permission-labels';

describe('safeNextPath (open-redirect protection)', () => {
  it.each([
    ['/app/projects', '/app/projects'],
    ['/invite/abc?x=1', '/invite/abc?x=1'],
    [null, '/app'],
    ['', '/app'],
    ['https://evil.example', '/app'],
    ['//evil.example/path', '/app'],
    ['/\\evil.example', '/app'],
    ['javascript:alert(1)', '/app'],
  ])('%s → %s', (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });
});

describe('permission labels', () => {
  it('has a readable label for every permission in the shared map', () => {
    for (const permission of PROJECT_PERMISSION_LIST) {
      expect(PERMISSION_LABELS[permission], permission).toMatch(/\w+/);
    }
  });
});
