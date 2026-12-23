import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';

const FADE = 56;

/**
 * Whether a horizontal scroller has more content to the left or right, with a mask that fades
 * the edge that hides content, so people can tell the board scrolls sideways.
 */
export function useScrollEdges<T extends HTMLElement>(contentKey: unknown) {
  const ref = useRef<T>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const element = ref.current;
    if (!element) return;
    const left = element.scrollLeft > 1;
    const right = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
    setEdges((current) =>
      current.left === left && current.right === right ? current : { left, right },
    );
  }, []);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    element.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', measure);
    };
  }, [measure, contentKey]);

  const stops = [
    edges.left ? `transparent, black ${FADE}px` : 'black',
    edges.right ? `black calc(100% - ${FADE}px), transparent` : 'black',
  ].join(', ');
  const style: CSSProperties =
    edges.left || edges.right
      ? {
          maskImage: `linear-gradient(to right, ${stops})`,
          WebkitMaskImage: `linear-gradient(to right, ${stops})`,
        }
      : {};
  return { ref, style };
}
