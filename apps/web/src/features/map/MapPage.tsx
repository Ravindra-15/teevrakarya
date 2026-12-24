import { REQUEST_STATUS_LABELS, type FeatureMapDto, type MapNode } from '@teevrakarya/shared';
import { Box, FileCode2, GitCommitHorizontal, List, Network, X } from 'lucide-react';
import { Component, Suspense, lazy, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { EmptyState, ErrorState } from '@/components/common/States';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useProjectContext } from '@/features/projects/project-context';
import { usePageTitle } from '@/hooks/use-page-title';
import { cn } from '@/lib/utils';
import { StatusBadge } from '../requests/RequestBadges';
import { useFeatureMap } from '../portal/queries';
import { NEUTRAL_COLOUR, canShow3d, layoutMap, type MapLayout } from './map-layout';

const FeatureMap3D = lazy(() => import('./FeatureMap3D'));

/** Checks WebGL once and frees the test context at once (browsers limit live contexts). */
function hasWebgl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    context?.getExtension('WEBGL_lose_context')?.loseContext();
    return context !== null;
  } catch {
    return false;
  }
}

function detectDevice() {
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
  };
  const webgl = hasWebgl();
  return {
    webgl,
    ...canShow3d({
      webgl,
      cores: nav.hardwareConcurrency,
      ...(nav.deviceMemory !== undefined ? { memoryGb: nav.deviceMemory } : {}),
      ...(nav.connection?.saveData !== undefined ? { saveData: nav.connection.saveData } : {}),
      width: window.innerWidth,
    }),
  };
}

/** If WebGL fails mid-way (lost context, driver trouble), fall back to the list. */
class Map3DBoundary extends Component<
  { onFail: () => void; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onFail();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

const KIND_ICON = {
  request: Network,
  repo: Box,
  commit: GitCommitHorizontal,
  file: FileCode2,
} as const;

function related(map: FeatureMapDto, layout: MapLayout, id: string) {
  const byId = new Map(map.nodes.map((node) => [node.id, node]));
  const direct = [...(layout.neighbours.get(id) ?? [])].flatMap((next) => {
    const node = byId.get(next);
    return node ? [node] : [];
  });
  const node = byId.get(id);
  // A request's files sit behind its commits.
  const files =
    node?.kind === 'request'
      ? direct
          .filter((item) => item.kind === 'commit')
          .flatMap((commit) => [...(layout.neighbours.get(commit.id) ?? [])])
          .flatMap((next) => {
            const item = byId.get(next);
            return item?.kind === 'file' ? [item] : [];
          })
      : [];
  const repos =
    node?.kind === 'request'
      ? [
          ...new Set([
            ...direct.filter((item) => item.kind === 'repo').map((item) => item.id),
            ...direct.flatMap((item) =>
              item.kind === 'commit' && item.repoId ? [`p:${item.repoId}`] : [],
            ),
          ]),
        ].flatMap((repoId) => {
          const repo = byId.get(repoId);
          return repo ? [repo] : [];
        })
      : direct.filter((item) => item.kind === 'repo');
  return {
    node,
    repos,
    requests: direct.filter((item) => item.kind === 'request'),
    commits: direct.filter((item) => item.kind === 'commit'),
    files: [
      ...new Map(
        [...direct.filter((item) => item.kind === 'file'), ...files].map((f) => [f.id, f]),
      ).values(),
    ],
  };
}

function NodeList({
  title,
  nodes,
  onSelect,
}: {
  title: string;
  nodes: MapNode[];
  onSelect: (id: string) => void;
}) {
  if (nodes.length === 0) return null;
  return (
    <div className="grid gap-1">
      <p className="text-xs font-medium text-muted-foreground">
        {title} ({nodes.length})
      </p>
      <ul className="grid gap-0.5">
        {nodes.slice(0, 12).map((node) => (
          <li key={node.id}>
            <button
              type="button"
              className="w-full truncate rounded px-1.5 py-1 text-left text-sm hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
              onClick={() => onSelect(node.id)}
              title={node.label}
            >
              {node.key ? (
                <span className="mr-1.5 font-mono text-xs text-muted-foreground">{node.key}</span>
              ) : null}
              {node.label}
            </button>
          </li>
        ))}
        {nodes.length > 12 ? (
          <li className="px-1.5 text-xs text-muted-foreground">and {nodes.length - 12} more</li>
        ) : null}
      </ul>
    </div>
  );
}

function DetailsPanel({
  map,
  layout,
  id,
  onSelect,
}: {
  map: FeatureMapDto;
  layout: MapLayout;
  id: string;
  onSelect: (id: string | null) => void;
}) {
  const info = related(map, layout, id);
  const node = info.node;
  if (!node) return null;
  const Icon = KIND_ICON[node.kind];
  return (
    <aside
      aria-label="Selected item"
      className="grid content-start gap-3 rounded-xl border bg-card p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="flex min-w-0 items-start gap-2 font-medium">
          <Icon
            className="mt-0.5 size-4 shrink-0"
            style={{ color: layout.colours.get(node.id) ?? NEUTRAL_COLOUR }}
            aria-hidden="true"
          />
          <span className="wrap-break-word">
            {node.key ? (
              <span className="mr-1.5 font-mono text-sm text-muted-foreground">{node.key}</span>
            ) : null}
            {node.label}
          </span>
        </p>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Close details"
          onClick={() => onSelect(null)}
        >
          <X />
        </Button>
      </div>
      {node.kind === 'request' && node.status && node.key ? (
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={node.status} />
          <Button asChild size="sm" variant="outline">
            <Link to={`../board?request=${encodeURIComponent(node.key)}`} relative="path">
              Open request
            </Link>
          </Button>
        </div>
      ) : null}
      <NodeList title="Repositories" nodes={info.repos} onSelect={onSelect} />
      <NodeList title="Requests" nodes={info.requests} onSelect={onSelect} />
      <NodeList title="Commits" nodes={info.commits} onSelect={onSelect} />
      <NodeList title="Files" nodes={info.files} onSelect={onSelect} />
      {node.kind === 'request' && info.repos.length === 0 ? (
        <p className="text-sm text-muted-foreground">No code is linked to this request yet.</p>
      ) : null}
    </aside>
  );
}

/** The same graph as a list: keyboard and screen-reader friendly, and light on weak devices. */
function MapList({
  map,
  layout,
  selected,
  onSelect,
}: {
  map: FeatureMapDto;
  layout: MapLayout;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const repos = map.nodes.filter((node) => node.kind === 'repo');
  const requests = map.nodes.filter((node) => node.kind === 'request');
  const groups = [
    ...repos.map((repo) => ({
      id: repo.id,
      title: repo.label,
      colour: layout.colours.get(repo.id) ?? NEUTRAL_COLOUR,
      requests: requests.filter((request) => layout.primaryRepo.get(request.id) === repo.id),
    })),
    {
      id: 'none',
      title: 'No code linked yet',
      colour: NEUTRAL_COLOUR,
      requests: requests.filter((request) => !layout.primaryRepo.has(request.id)),
    },
  ].filter((group) => group.requests.length);
  return (
    <div className="grid gap-4">
      {groups.map((group) => (
        <section
          key={group.id}
          aria-label={group.title}
          className="grid gap-2 rounded-xl border bg-card p-4"
        >
          <h3 className="flex items-center gap-2 font-medium">
            <span
              className="size-2.5 rounded-full"
              style={{ backgroundColor: group.colour }}
              aria-hidden="true"
            />
            {group.title}
            <span className="text-sm font-normal text-muted-foreground">
              ({group.requests.length})
            </span>
          </h3>
          <ul className="grid gap-1">
            {group.requests.map((request) => {
              const links = layout.neighbours.get(request.id)?.size ?? 0;
              return (
                <li key={request.id}>
                  <button
                    type="button"
                    aria-pressed={selected === request.id}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
                      selected === request.id && 'bg-accent',
                    )}
                    onClick={() => onSelect(request.id)}
                  >
                    <span className="font-mono text-xs text-muted-foreground">{request.key}</span>
                    <span className="min-w-0 flex-1 truncate">{request.label}</span>
                    <span className="hidden text-xs text-muted-foreground sm:inline">
                      {request.status ? REQUEST_STATUS_LABELS[request.status] : ''}
                      {links ? ` · ${links} link${links === 1 ? '' : 's'}` : ''}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function MapPage() {
  const { project } = useProjectContext();
  usePageTitle(`Map · ${project.name}`);
  const map = useFeatureMap(project.id);
  const [device] = useState(detectDevice);
  const [view, setView] = useState<'3d' | 'list'>(device.ok ? '3d' : 'list');
  const [selected, setSelected] = useState<string | null>(null);
  const layout = useMemo(() => (map.data ? layoutMap(map.data) : null), [map.data]);

  if (map.isPending) {
    return (
      <div className="grid gap-4" role="status" aria-label="Loading the map">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-[28rem] w-full rounded-xl" />
      </div>
    );
  }
  if (map.isError) return <ErrorState error={map.error} onRetry={() => void map.refetch()} />;
  if (!layout || map.data.nodes.every((node) => node.kind !== 'request')) {
    return (
      <EmptyState
        icon={Network}
        title="Nothing to map yet"
        description="Requests appear here once they exist; linked code connects them to repositories."
      />
    );
  }

  const data = map.data;
  const repos = data.nodes.filter((node) => node.kind === 'repo');
  const show3d = view === '3d' && device.webgl;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid gap-1">
          <p className="text-sm text-muted-foreground">
            {data.detail === 'code'
              ? 'Requests, repositories, commits and files. Height shows progress: higher is further along.'
              : 'Requests and the repositories that hold their work. Code details stay with the team.'}
          </p>
          {!device.ok && device.reason ? (
            <p className="text-xs text-muted-foreground">{device.reason}</p>
          ) : null}
          {data.truncated ? (
            <p className="text-xs text-muted-foreground">
              Some older items are left out to keep the map readable.
            </p>
          ) : null}
        </div>
        <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Map view">
          <Button
            size="sm"
            variant={show3d ? 'secondary' : 'ghost'}
            aria-pressed={show3d}
            disabled={!device.webgl}
            onClick={() => setView('3d')}
          >
            <Box /> 3D map
          </Button>
          <Button
            size="sm"
            variant={show3d ? 'ghost' : 'secondary'}
            aria-pressed={!show3d}
            onClick={() => setView('list')}
          >
            <List /> List
          </Button>
        </div>
      </div>

      <div className={cn('grid gap-4', selected && 'lg:grid-cols-[minmax(0,1fr)_20rem]')}>
        {show3d ? (
          <div className="grid gap-2">
            <div
              className="relative h-[28rem] overflow-hidden rounded-xl border bg-card sm:h-[34rem]"
              role="img"
              aria-label={`3D map of ${data.nodes.length} items. Use the list view for a keyboard-friendly version.`}
            >
              <Map3DBoundary onFail={() => setView('list')}>
                <Suspense
                  fallback={
                    <div className="grid h-full place-items-center text-sm text-muted-foreground">
                      Loading the 3D map…
                    </div>
                  }
                >
                  <FeatureMap3D
                    map={data}
                    layout={layout}
                    selected={selected}
                    onSelect={setSelected}
                  />
                </Suspense>
              </Map3DBoundary>
            </div>
            <ul
              className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
              aria-label="Legend"
            >
              {repos.map((repo) => (
                <li key={repo.id} className="flex items-center gap-1.5">
                  <span
                    className="size-2.5 rounded-full"
                    style={{ backgroundColor: layout.colours.get(repo.id) ?? NEUTRAL_COLOUR }}
                    aria-hidden="true"
                  />
                  {repo.label}
                </li>
              ))}
              <li>Large spheres: requests</li>
              {data.detail === 'code' ? <li>Small dots: commits · diamonds: files</li> : null}
              <li>Drag to turn, scroll to zoom, click for details</li>
            </ul>
          </div>
        ) : (
          <MapList map={data} layout={layout} selected={selected} onSelect={setSelected} />
        )}
        {selected ? (
          <DetailsPanel map={data} layout={layout} id={selected} onSelect={setSelected} />
        ) : null}
      </div>
    </div>
  );
}
