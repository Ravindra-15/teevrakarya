import { OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import type { FeatureMapDto, MapNode, MapNodeKind } from '@teevrakarya/shared';
import { useReducedMotion } from 'framer-motion';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import * as THREE from 'three';
import { useTheme } from '@/components/theme/use-theme';
import { NEUTRAL_COLOUR, type MapLayout } from './map-layout';

const SHAPES: Record<MapNodeKind, () => ReactElement> = {
  request: () => <sphereGeometry args={[0.45, 24, 16]} />,
  repo: () => <icosahedronGeometry args={[1.1, 1]} />,
  commit: () => <sphereGeometry args={[0.17, 12, 8]} />,
  file: () => <octahedronGeometry args={[0.24, 0]} />,
};

/** One instanced mesh per kind of node: hundreds of nodes stay one draw call each. */
function NodeInstances({
  nodes,
  kind,
  layout,
  focus,
  selected,
  dim,
  onHover,
  onSelect,
}: {
  nodes: MapNode[];
  kind: MapNodeKind;
  layout: MapLayout;
  /** When set, nodes outside it are dimmed. */
  focus: Set<string> | null;
  selected: string | null;
  dim: string;
  onHover: (node: MapNode | null) => void;
  onSelect: (node: MapNode) => void;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const colour = new THREE.Color();
    const dimmed = new THREE.Color(dim);
    nodes.forEach((node, index) => {
      const [x, y, z] = layout.positions.get(node.id) ?? [0, 0, 0];
      const size = node.id === selected ? 1.7 : 1;
      matrix.compose(position.set(x, y, z), rotation, scale.set(size, size, size));
      mesh.setMatrixAt(index, matrix);
      colour.set(layout.colours.get(node.id) ?? NEUTRAL_COLOUR);
      if (focus && !focus.has(node.id)) colour.lerp(dimmed, 0.8);
      mesh.setColorAt(index, colour);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [nodes, layout, focus, selected, dim]);

  const nodeAt = (event: ThreeEvent<PointerEvent | MouseEvent>) =>
    event.instanceId === undefined ? null : (nodes[event.instanceId] ?? null);

  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, nodes.length]}
      onPointerMove={(event) => {
        event.stopPropagation();
        onHover(nodeAt(event));
      }}
      onPointerOut={() => onHover(null)}
      onClick={(event) => {
        event.stopPropagation();
        const node = nodeAt(event);
        if (node) onSelect(node);
      }}
    >
      {SHAPES[kind]()}
      <meshStandardMaterial roughness={0.45} metalness={0.1} />
    </instancedMesh>
  );
}

function Edges({
  map,
  layout,
  only,
  colour,
  opacity,
}: {
  map: FeatureMapDto;
  layout: MapLayout;
  /** Draw only links touching this node. */
  only: string | null;
  colour: string;
  opacity: number;
}) {
  const geometry = useMemo(() => {
    const links = only
      ? map.links.filter((link) => link.source === only || link.target === only)
      : map.links;
    const points = new Float32Array(links.length * 6);
    links.forEach((link, index) => {
      const from = layout.positions.get(link.source) ?? [0, 0, 0];
      const to = layout.positions.get(link.target) ?? [0, 0, 0];
      points.set([...from, ...to], index * 6);
    });
    const result = new THREE.BufferGeometry();
    result.setAttribute('position', new THREE.BufferAttribute(points, 3));
    return result;
  }, [map, layout, only]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <lineSegments geometry={geometry}>
      <lineBasicMaterial color={colour} transparent opacity={opacity} />
    </lineSegments>
  );
}

interface OverlayLabel {
  id: string;
  text: string;
  variant: 'repo' | 'key' | 'focus';
  /** The node's size in scene units, so the label sits just above it at any distance. */
  radius: number;
}

const RADIUS: Record<MapNodeKind, number> = { request: 0.45, repo: 1.1, commit: 0.17, file: 0.24 };

const LABEL_STYLES: Record<OverlayLabel['variant'], string> = {
  repo: 'max-w-40 truncate rounded bg-background/85 px-1.5 py-0.5 text-[11px] font-medium text-foreground shadow-xs',
  key: 'font-mono text-[10px] whitespace-nowrap text-muted-foreground',
  focus:
    'max-w-56 truncate rounded-md border bg-popover px-2 py-1 text-xs font-medium text-popover-foreground shadow-md',
};

/**
 * Moves the HTML labels (rendered outside the canvas) to their nodes' screen positions on every
 * frame. Plain DOM, no portals, no text in WebGL: light, accessible to zoom, and nothing downloaded.
 */
function LabelProjector({
  labels,
  layout,
  elements,
}: {
  labels: OverlayLabel[];
  layout: MapLayout;
  elements: React.RefObject<Map<string, HTMLElement>>;
}) {
  const vector = useMemo(() => new THREE.Vector3(), []);
  const invalidate = useThree((state) => state.invalidate);
  // New labels (a hover, a selection) need one frame to find their place, even when idle.
  useEffect(() => invalidate(), [labels, invalidate]);
  useFrame(({ camera, size }) => {
    const fov = camera instanceof THREE.PerspectiveCamera ? camera.fov : 50;
    const focal = size.height / (2 * Math.tan((fov * Math.PI) / 360));
    for (const label of labels) {
      const element = elements.current.get(label.id);
      const position = layout.positions.get(label.id);
      if (!element || !position) continue;
      vector.set(position[0], position[1], position[2]);
      const distance = Math.max(0.1, vector.distanceTo(camera.position));
      vector.project(camera);
      const visible = vector.z < 1 && Math.abs(vector.x) < 1.2 && Math.abs(vector.y) < 1.2;
      const x = (vector.x * 0.5 + 0.5) * size.width;
      const y = (-vector.y * 0.5 + 0.5) * size.height;
      const lift = (label.radius * focal) / distance + (label.variant === 'key' ? 8 : 14);
      element.style.transform = `translate(${x}px, ${y - lift}px) translate(-50%, -50%)`;
      element.style.opacity = visible ? '1' : '0';
    }
  });
  return null;
}

/**
 * The 3D feature map (React Three Fiber). Drag to turn, scroll to zoom, click a node for details.
 * Loaded only when needed; the list view shows the same data for keyboards and screen readers.
 */
export default function FeatureMap3D({
  map,
  layout,
  selected,
  onSelect,
}: {
  map: FeatureMapDto;
  layout: MapLayout;
  selected: string | null;
  onSelect: (id: string | null) => void;
}) {
  const { resolvedTheme } = useTheme();
  const reducedMotion = useReducedMotion();
  const [hovered, setHovered] = useState<MapNode | null>(null);
  const dark = resolvedTheme === 'dark';
  const byKind = useMemo(() => {
    const groups: Record<MapNodeKind, MapNode[]> = { request: [], repo: [], commit: [], file: [] };
    for (const node of map.nodes) groups[node.kind].push(node);
    return groups;
  }, [map]);
  const focus = useMemo(() => {
    if (!selected) return null;
    return new Set([selected, ...(layout.neighbours.get(selected) ?? [])]);
  }, [selected, layout]);
  const selectedNode = map.nodes.find((node) => node.id === selected) ?? null;
  const radius = Math.max(
    ...[...layout.positions.values()].map(([x, , z]) => Math.hypot(x, z)),
    10,
  );
  const rotating = !reducedMotion && !selected && !hovered;
  const labelElements = useRef(new Map<string, HTMLElement>());
  const labels: OverlayLabel[] = [
    ...byKind.repo.map((repo) => ({
      id: repo.id,
      text: repo.label,
      variant: 'repo' as const,
      radius: RADIUS.repo,
    })),
    // Small projects show every request's key; bigger ones only on hover, to stay readable.
    ...(byKind.request.length <= 40
      ? byKind.request
          .filter((request) => request.id !== selected && request.id !== hovered?.id)
          .map((request) => ({
            id: request.id,
            text: request.key ?? '',
            variant: 'key' as const,
            radius: RADIUS.request,
          }))
      : []),
    ...[hovered, selectedNode]
      .filter((node): node is MapNode => node !== null && node.kind !== 'repo')
      .filter((node, index, list) => list.findIndex((item) => item.id === node.id) === index)
      .map((node) => ({
        id: node.id,
        text: `${node.key ? `${node.key} · ` : ''}${node.label}`,
        variant: 'focus' as const,
        radius: RADIUS[node.kind] * (node.id === selected ? 1.7 : 1),
      })),
  ];

  return (
    <div className="relative h-full w-full">
      <Canvas
        dpr={[1, 2]}
        frameloop={rotating ? 'always' : 'demand'}
        camera={{ position: [0, radius * 0.7, radius * 1.5], fov: 50, near: 0.1, far: radius * 10 }}
        onPointerMissed={() => onSelect(null)}
        style={{ cursor: hovered ? 'pointer' : 'grab' }}
      >
        <ambientLight intensity={dark ? 0.7 : 0.9} />
        <directionalLight position={[10, 20, 10]} intensity={dark ? 1.1 : 1.4} />
        <Edges
          map={map}
          layout={layout}
          only={null}
          colour={dark ? '#64748b' : '#94a3b8'}
          opacity={selected ? 0.12 : 0.35}
        />
        {selected ? (
          <Edges
            map={map}
            layout={layout}
            only={selected}
            colour={dark ? '#e2e8f0' : '#334155'}
            opacity={0.9}
          />
        ) : null}
        {(Object.keys(byKind) as MapNodeKind[]).map((kind) =>
          byKind[kind].length ? (
            <NodeInstances
              key={`${kind}-${byKind[kind].length}`}
              nodes={byKind[kind]}
              kind={kind}
              layout={layout}
              focus={focus}
              selected={selected}
              dim={dark ? '#0f172a' : '#f1f5f9'}
              onHover={setHovered}
              onSelect={(node) => onSelect(node.id)}
            />
          ) : null,
        )}
        <LabelProjector labels={labels} layout={layout} elements={labelElements} />
        <OrbitControls
          makeDefault
          enableDamping
          autoRotate={rotating}
          autoRotateSpeed={0.5}
          minDistance={4}
          maxDistance={radius * 5}
        />
      </Canvas>
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        {labels.map((label) => (
          <div
            key={`${label.variant}-${label.id}`}
            ref={(element) => {
              if (element) labelElements.current.set(label.id, element);
              else labelElements.current.delete(label.id);
            }}
            className={`absolute top-0 left-0 opacity-0 ${LABEL_STYLES[label.variant]}`}
          >
            {label.text}
          </div>
        ))}
      </div>
    </div>
  );
}
