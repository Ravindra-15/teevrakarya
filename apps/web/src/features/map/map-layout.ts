import type { FeatureMapDto, MapNode, RequestStatus } from '@teevrakarya/shared';

export type Vec3 = [number, number, number];

/** Repository colours: distinct, readable on light and dark backgrounds. */
export const REPO_COLOURS = [
  '#6366f1',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#0ea5e9',
  '#8b5cf6',
  '#ef4444',
  '#14b8a6',
];
export const NEUTRAL_COLOUR = '#94a3b8';

/** Higher means further along: the map's height shows progress. */
const STATUS_HEIGHT: Record<RequestStatus, number> = {
  requested: -3,
  approved: -1.5,
  in_progress: 0,
  in_review: 1.5,
  done: 3,
  client_accepted: 4.5,
};

export interface MapLayout {
  positions: Map<string, Vec3>;
  colours: Map<string, string>;
  /** Each node's neighbours, for highlighting and the details panel. */
  neighbours: Map<string, Set<string>>;
  /** The repository each request mostly belongs to (if any). */
  primaryRepo: Map<string, string>;
}

function hash(text: string): number {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 16777619) >>> 0;
  }
  return value / 4294967295;
}

/**
 * A deterministic layout (the same data always gives the same picture): repositories on an inner
 * circle, requests on an outer ring near the repositories they touch, commits between the two,
 * files around their repository.
 */
export function layoutMap(map: FeatureMapDto): MapLayout {
  const byId = new Map(map.nodes.map((node) => [node.id, node]));
  const neighbours = new Map<string, Set<string>>(map.nodes.map((node) => [node.id, new Set()]));
  for (const link of map.links) {
    neighbours.get(link.source)?.add(link.target);
    neighbours.get(link.target)?.add(link.source);
  }
  const repos = map.nodes.filter((node) => node.kind === 'repo');
  const requests = map.nodes.filter((node) => node.kind === 'request');
  const positions = new Map<string, Vec3>();
  const colours = new Map<string, string>();
  const primaryRepo = new Map<string, string>();

  const repoRadius = Math.max(4, repos.length * 1.6);
  const repoAngle = new Map<string, number>();
  repos.forEach((repo, index) => {
    const angle = (index / Math.max(1, repos.length)) * Math.PI * 2;
    repoAngle.set(repo.id, angle);
    positions.set(repo.id, [Math.cos(angle) * repoRadius, 0, Math.sin(angle) * repoRadius]);
    colours.set(repo.id, REPO_COLOURS[index % REPO_COLOURS.length] ?? NEUTRAL_COLOUR);
  });

  /** Repositories a request reaches directly or through its commits, with a weight. */
  const reposOf = (node: MapNode) => {
    const weights = new Map<string, number>();
    for (const next of neighbours.get(node.id) ?? []) {
      const neighbour = byId.get(next);
      if (neighbour?.kind === 'repo')
        weights.set(neighbour.id, (weights.get(neighbour.id) ?? 0) + 1);
      if (neighbour?.kind === 'commit' && neighbour.repoId) {
        const repo = `p:${neighbour.repoId}`;
        if (repoAngle.has(repo)) weights.set(repo, (weights.get(repo) ?? 0) + 1);
      }
    }
    return weights;
  };

  const placed = requests.map((request) => {
    const weights = reposOf(request);
    let x = 0;
    let y = 0;
    let best: [string, number] | null = null;
    for (const [repo, weight] of weights) {
      const angle = repoAngle.get(repo) ?? 0;
      x += Math.cos(angle) * weight;
      y += Math.sin(angle) * weight;
      if (!best || weight > best[1]) best = [repo, weight];
    }
    if (best) primaryRepo.set(request.id, best[0]);
    // Unconnected requests go after the connected ones, in key order.
    const angle = weights.size ? Math.atan2(y, x) : Number.POSITIVE_INFINITY;
    return { request, angle: angle < 0 ? angle + Math.PI * 2 : angle };
  });
  placed.sort(
    (a, b) =>
      a.angle - b.angle ||
      (a.request.key ?? '').localeCompare(b.request.key ?? '', 'en', { numeric: true }),
  );
  const ringRadius = repoRadius + Math.max(8, requests.length * 0.12);
  placed.forEach(({ request }, index) => {
    const angle = (index / Math.max(1, placed.length)) * Math.PI * 2;
    const height = request.status ? STATUS_HEIGHT[request.status] : 0;
    positions.set(request.id, [Math.cos(angle) * ringRadius, height, Math.sin(angle) * ringRadius]);
    const repo = primaryRepo.get(request.id);
    colours.set(request.id, (repo && colours.get(repo)) || NEUTRAL_COLOUR);
  });

  for (const node of map.nodes) {
    if (node.kind !== 'commit' && node.kind !== 'file') continue;
    const repoId = node.repoId ? `p:${node.repoId}` : '';
    const repoPosition = positions.get(repoId) ?? [0, 0, 0];
    colours.set(node.id, colours.get(repoId) ?? NEUTRAL_COLOUR);
    const jitter = hash(node.id);
    if (node.kind === 'commit') {
      const request = [...(neighbours.get(node.id) ?? [])].find(
        (id) => byId.get(id)?.kind === 'request',
      );
      const target = (request ? positions.get(request) : undefined) ?? repoPosition;
      const t = 0.55 + jitter * 0.15;
      positions.set(node.id, [
        repoPosition[0] + (target[0] - repoPosition[0]) * t + (jitter - 0.5),
        repoPosition[1] + (target[1] - repoPosition[1]) * t + (hash(`${node.id}y`) - 0.5),
        repoPosition[2] + (target[2] - repoPosition[2]) * t + (hash(`${node.id}z`) - 0.5),
      ]);
    } else {
      // Files: a small cloud under their repository (golden-angle spiral, so they spread evenly).
      const angle = jitter * Math.PI * 2 * 137.508;
      const radius = 1.5 + hash(`${node.id}r`) * 2;
      positions.set(node.id, [
        repoPosition[0] + Math.cos(angle) * radius,
        -4 - hash(`${node.id}y`) * 2,
        repoPosition[2] + Math.sin(angle) * radius,
      ]);
    }
  }
  return { positions, colours, neighbours, primaryRepo };
}

/** Whether this device should start with the 3D map (the list is always available). */
export function canShow3d(env: {
  webgl: boolean;
  cores?: number;
  memoryGb?: number;
  saveData?: boolean;
  width: number;
}): { ok: boolean; reason: string | null } {
  if (!env.webgl) return { ok: false, reason: 'This browser cannot draw 3D graphics.' };
  if (env.saveData) return { ok: false, reason: 'Data saver is on, so the light list is shown.' };
  if ((env.cores ?? 8) < 4 || (env.memoryGb ?? 8) < 4) {
    return { ok: false, reason: 'This device may struggle with 3D, so the list is shown first.' };
  }
  if (env.width < 640) return { ok: false, reason: 'Small screens start with the list.' };
  return { ok: true, reason: null };
}
