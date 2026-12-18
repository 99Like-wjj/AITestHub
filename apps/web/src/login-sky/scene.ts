import { createEphemeris, type SkyLayout } from './ephemeris';
import { createMarkers } from './markers';
import { createRenderer, loadTextures } from './renderer';

export type SceneSettings = {
  running: boolean;
  labels: boolean;
  azimuth: number;
};
function measure(root: HTMLElement, card: HTMLElement): SkyLayout {
  const box = root.getBoundingClientRect(),
    panel = card.getBoundingClientRect();
  const ratio = Math.min(
    window.devicePixelRatio || 1,
    2,
    Math.sqrt(3000000 / Math.max(1, box.width * box.height)),
  );
  const width = Math.max(1, Math.round(box.width * ratio)),
    height = Math.max(1, Math.round(box.height * ratio));
  const narrow = panel.left + panel.width / 2 - box.left < box.width * 0.57;
  const left = (panel.left - box.left) * ratio,
    top = (panel.top - box.top) * ratio;
  const radius = narrow
    ? Math.min(0.214 * width, Math.max(40 * ratio, (top - 62 * ratio) * 0.274))
    : Math.min(height * 0.23, left * 0.221);
  return {
    width,
    height,
    ratio,
    narrow,
    radius,
    x: narrow ? 0.5 * width : left * 0.489,
    y: narrow ? height - (top + 64 * ratio) / 2 : height * 0.472,
    glass: [
      left + (panel.width * ratio) / 2,
      height - top - (panel.height * ratio) / 2,
      (panel.width * ratio) / 2,
      (panel.height * ratio) / 2,
    ],
    rounding: parseFloat(getComputedStyle(card).borderTopLeftRadius) * ratio,
  };
}

// The static backdrop stays in place until the first successful draw.
export function mountSky(
  root: HTMLElement,
  canvas: HTMLCanvasElement,
  card: HTMLElement,
  markers: HTMLElement,
  initial: SceneSettings,
  onReady: (ready: boolean) => void,
) {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    depth: false,
    stencil: false,
    antialias: false,
    powerPreference: 'low-power',
  });
  if (!gl) return null;
  const events = new AbortController();
  const { signal } = events;
  const sceneAt = createEphemeris();
  const label = createMarkers(markers, root);
  let settings = initial,
    layout = measure(root, card);
  let engine: ReturnType<typeof createRenderer> | undefined;
  let active = true,
    frame = 0,
    stamp = 0,
    t = 0,
    easing = 1;
  let goalX = 0,
    goalY = 0,
    x = 0,
    y = 0;
  let generation = 0;
  function release() {
    generation++;
    cancelAnimationFrame(frame);
    frame = 0;
    stamp = 0;
    engine?.dispose();
    engine = undefined;
  }
  function fallback() {
    release();
    if (!signal.aborted) onReady(false);
  }
  function paint() {
    if (!engine) return;
    try {
      const scene = sceneAt(layout, t, x, y, settings.azimuth);
      engine.draw(layout, scene, t, x, y, settings.labels);
      if (settings.labels) label(scene, layout);
    } catch {
      fallback();
    }
  }
  function resize() {
    layout = measure(root, card);
    if (canvas.width !== layout.width) canvas.width = layout.width;
    if (canvas.height !== layout.height) canvas.height = layout.height;
    paint();
  }
  function animate() {
    if (engine && active && settings.running && !document.hidden && !frame)
      frame = requestAnimationFrame(tick);
  }
  function tick(now: number) {
    frame = 0;
    if (!engine || !active || !settings.running || document.hidden) return;
    if (!stamp || now - stamp >= 31.8) {
      const dt = stamp ? Math.min(0.12, (now - stamp) / 1000) : 0;
      stamp = now;
      const focus = !settings.labels && card.matches(':focus-within');
      easing += ((focus ? 0.24 : 1) - easing) * (1 - Math.exp(-3.9 * dt));
      t += dt * easing;
      x += ((focus ? 0 : goalX) - x) * (1 - Math.exp(-3 * dt));
      y += ((focus ? 0 : goalY) - y) * (1 - Math.exp(-3 * dt));
      paint();
    }
    animate();
  }
  function restart() {
    cancelAnimationFrame(frame);
    frame = 0;
    stamp = 0;
    animate();
  }
  async function init(context: WebGL2RenderingContext) {
    const current = ++generation;
    try {
      const images = await loadTextures();
      if (signal.aborted || generation !== current || context.isContextLost())
        return;
      engine = createRenderer(context, images);
      resize();
      if (engine && !context.isContextLost()) {
        onReady(true);
        restart();
      }
    } catch {
      if (current === generation) fallback();
    }
  }
  canvas.addEventListener(
    'webglcontextlost',
    (event) => {
      event.preventDefault();
      fallback();
    },
    { signal },
  );
  canvas.addEventListener(
    'webglcontextrestored',
    () => {
      void init(gl);
    },
    { signal },
  );
  root.addEventListener(
    'pointermove',
    (event) => {
      if (!settings.running || event.pointerType === 'touch') return;
      const b = root.getBoundingClientRect();
      goalX = (2 * (event.clientX - b.left)) / b.width - 1;
      goalY = 1 - (2 * (event.clientY - b.top)) / b.height;
    },
    { passive: true, signal },
  );
  root.addEventListener(
    'pointerleave',
    () => {
      goalX = 0;
      goalY = 0;
    },
    { signal },
  );
  document.addEventListener('visibilitychange', restart, { signal });
  window.addEventListener('resize', resize, { signal });
  const size = new ResizeObserver(resize);
  size.observe(root);
  size.observe(card);
  const visibility = new IntersectionObserver((entries) => {
    active = entries.some((e) => e.isIntersecting);
    restart();
  });
  visibility.observe(root);
  void init(gl);
  return {
    sync(next: SceneSettings) {
      const changed = next.running !== settings.running;
      settings = next;
      resize();
      if (changed) restart();
    },
    dispose() {
      events.abort();
      size.disconnect();
      visibility.disconnect();
      release();
      markers.replaceChildren();
    },
  };
}
