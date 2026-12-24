import type { FeatureMapDto } from '@teevrakarya/shared';
import { describe, expect, it } from 'vitest';
import { NEUTRAL_COLOUR, canShow3d, layoutMap } from './map-layout';

const map: FeatureMapDto = {
  detail: 'code',
  truncated: false,
  nodes: [
    { id: 'p:web', kind: 'repo', label: 'Web' },
    { id: 'p:api', kind: 'repo', label: 'API' },
    { id: 'r:1', kind: 'request', label: 'Coupon', key: 'TK-1', status: 'client_accepted' },
    { id: 'r:2', kind: 'request', label: 'Chat', key: 'TK-2', status: 'requested' },
    { id: 'c:web:a', kind: 'commit', label: 'fix coupon', repoId: 'web' },
    { id: 'f:web:cart.ts', kind: 'file', label: 'cart.ts', repoId: 'web' },
  ],
  links: [
    { source: 'r:1', target: 'c:web:a' },
    { source: 'c:web:a', target: 'p:web' },
    { source: 'c:web:a', target: 'f:web:cart.ts' },
  ],
};

describe('feature map layout', () => {
  it('places every node, the same way each time', () => {
    const first = layoutMap(map);
    expect(first.positions.size).toBe(map.nodes.length);
    expect(layoutMap(map).positions.get('c:web:a')).toEqual(first.positions.get('c:web:a'));
  });

  it('shows progress as height and colours work by repository', () => {
    const layout = layoutMap(map);
    const accepted = layout.positions.get('r:1')?.[1] ?? 0;
    const waiting = layout.positions.get('r:2')?.[1] ?? 0;
    expect(accepted).toBeGreaterThan(waiting);
    expect(layout.primaryRepo.get('r:1')).toBe('p:web');
    expect(layout.colours.get('r:1')).toBe(layout.colours.get('p:web'));
    expect(layout.colours.get('f:web:cart.ts')).toBe(layout.colours.get('p:web'));
    expect(layout.colours.get('r:2')).toBe(NEUTRAL_COLOUR);
    expect([...(layout.neighbours.get('c:web:a') ?? [])].sort()).toEqual([
      'f:web:cart.ts',
      'p:web',
      'r:1',
    ]);
  });

  it('starts with the list on weak or small devices', () => {
    expect(canShow3d({ webgl: true, cores: 8, memoryGb: 8, width: 1280 }).ok).toBe(true);
    expect(canShow3d({ webgl: false, width: 1280 }).ok).toBe(false);
    expect(canShow3d({ webgl: true, cores: 2, width: 1280 }).ok).toBe(false);
    expect(canShow3d({ webgl: true, saveData: true, width: 1280 }).ok).toBe(false);
    expect(canShow3d({ webgl: true, width: 360 }).ok).toBe(false);
  });
});
