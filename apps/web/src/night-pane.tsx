import { useLayoutEffect, useRef, useState } from 'react';
import './night-pane.css';

type GripProps = {
  side: 'left' | 'right';
  label: string;
  min?: number;
  maxFraction?: number;
};

function usePaneSize({
  side,
  min = side === 'left' ? 180 : 270,
  maxFraction = side === 'left' ? 0.34 : 0.42,
}: GripProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState({ now: min, max: min });
  const property = '--pane-' + side;
  function measure() {
    const grip = ref.current;
    const parent = grip?.parentElement;
    const pane =
      side === 'left' ? grip?.previousElementSibling : grip?.nextElementSibling;
    if (!grip || !parent || !pane || !grip.offsetWidth) return;
    const width = pane.getBoundingClientRect().width;
    return {
      width,
      parent,
      max: Math.max(min, Math.floor(parent.clientWidth * maxFraction)),
    };
  }
  function resize(width?: number) {
    const box = measure();
    if (!box) return;
    if (width === undefined) box.parent.style.removeProperty(property);
    else
      box.parent.style.setProperty(
        property,
        `clamp(${min}px, ${Math.min(box.max, Math.max(min, Math.round(width)))}px, ${maxFraction * 100}%)`,
      );
  }
  useLayoutEffect(() => {
    const grip = ref.current;
    const pane =
      side === 'left' ? grip?.previousElementSibling : grip?.nextElementSibling;
    if (!grip?.parentElement || !pane) return;
    const update = () => {
      const box = measure();
      if (!box) return;
      const now = Math.round(box.width);
      setRange((previous) =>
        previous.now === now && previous.max === box.max
          ? previous
          : { now, max: box.max },
      );
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(grip.parentElement);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [side, min, maxFraction]);
  return { ref, range, resize, min, measure };
}

/** A separator is its own grid track. The adjacent pane owns the width fallback. */
export function NightPaneGrip(props: GripProps) {
  const { ref, range, resize, min, measure } = usePaneSize(props);
  const drag = useRef<{ pointer: number; start: number; width: number } | null>(
    null,
  );
  const factor = props.side === 'left' ? 1 : -1;
  return (
    <div
      ref={ref}
      className={'night-pane-grip night-pane-grip-' + props.side}
      role="separator"
      aria-orientation="vertical"
      aria-label={props.label}
      aria-valuenow={range.now}
      aria-valuetext={range.now + ' 像素'}
      aria-valuemin={Math.min(range.now, min)}
      aria-valuemax={Math.max(range.now, range.max)}
      tabIndex={0}
      title={props.label + ' · 拖动调整，双击恢复默认宽度'}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || drag.current) return;
        const box = measure();
        if (!box) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          pointer: event.pointerId,
          start: event.clientX,
          width: box.width,
        };
        event.currentTarget.dataset.dragging = 'true';
      }}
      onPointerMove={(event) => {
        const origin = drag.current;
        if (origin?.pointer !== event.pointerId) return;
        resize(origin.width + factor * (event.clientX - origin.start));
      }}
      onLostPointerCapture={(event) => {
        if (drag.current?.pointer === event.pointerId) {
          drag.current = null;
          delete event.currentTarget.dataset.dragging;
        }
      }}
      onDoubleClick={() => resize()}
      onKeyDown={(event) => {
        if (event.metaKey || event.altKey || event.ctrlKey) return;
        const step = event.shiftKey ? 32 : 10;
        switch (event.key) {
          case 'ArrowLeft':
            resize(range.now - factor * step);
            break;
          case 'ArrowRight':
            resize(range.now + factor * step);
            break;
          case 'Home':
            resize(min);
            break;
          case 'End':
            resize(range.max);
            break;
          case 'Enter':
            resize();
            break;
          default:
            return;
        }
        event.preventDefault();
        event.stopPropagation();
      }}
    />
  );
}
