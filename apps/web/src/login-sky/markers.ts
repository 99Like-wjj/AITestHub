import { clamp, names, type SkyFrame, type SkyLayout } from './ephemeris';
type Box = [number, number, number, number];
const directions: Array<[number, number]> = [
  [0, 1],
  [1, 0],
  [-1, 0],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
];
const overlap = ([x, y, w, h]: Box, [left, top, width, height]: Box) =>
  Math.max(0, Math.min(x + w, left + width) - Math.max(x, left)) *
  Math.max(0, Math.min(y + h, top + height) - Math.max(y, top));
function bestLocation(
  x: number,
  y: number,
  r: number,
  width: number,
  w: number,
  h: number,
  occupied: Box[],
) {
  let best = Infinity;
  let chosen: Box = [0, 0, width, 23];
  for (const [dx, dy] of directions) {
    const a = x + dx * (r + 7 + width / 2) - width / 2,
      b = y + dy * (r + 18.5) - 11.5;
    const xx = clamp(a, 6, w - width - 6),
      yy = clamp(b, 6, h - 29);
    let cost = Math.abs(xx - a) + Math.abs(yy - b);
    for (const obs of occupied)
      cost += overlap([xx - 2, yy - 2, width + 4, 27], obs) * 10;
    if (cost < best) {
      best = cost;
      chosen = [xx, yy, width, 23];
    }
  }
  return chosen;
}
export function createMarkers(container: HTMLElement, root: HTMLElement) {
  const labels = names.map((name) => {
    const node = document.createElement('span');
    node.textContent = name;
    container.append(node);
    return node;
  });
  const controls = root.querySelectorAll(
    '.auth-sky-options,.auth-brand,.auth-controls',
  );
  return (scene: SkyFrame, layout: SkyLayout) => {
    const { width, height, ratio } = layout;
    const w = width / ratio,
      h = height / ratio;
    const rect = root.getBoundingClientRect();
    const occupied: Box[] = Array.from(controls, (node) => {
      const q = node.getBoundingClientRect();
      return [q.left - rect.left, q.top - rect.top, q.width, q.height];
    });
    const visible: Array<{ id: number; x: number; y: number; r: number }> = [];
    const candidates = [
      {
        id: names.length - 2,
        x: scene.moon[0],
        y: scene.moon[1],
        radius: scene.moon[2],
      },
      {
        id: names.length - 1,
        x: scene.earth[0],
        y: scene.earth[1],
        radius: scene.earth[2],
      },
      ...scene.far.slice().reverse(),
    ];
    for (const b of candidates) {
      const x = b.x / ratio,
        y = (height - b.y) / ratio,
        r = b.radius / ratio;
      if (
        x < 0 ||
        x > w ||
        y < 0 ||
        y > h ||
        visible.some((o) => Math.hypot(x - o.x, y - o.y) + r < o.r)
      )
        continue;
      visible.push({ id: b.id, x, y, r });
      const extent = b.id === 5 ? r * 2.2 : r;
      occupied.push([x - extent, y - r, extent * 2, r * 2]);
    }
    labels.forEach((el, id) => {
      el.hidden = !visible.some((o) => o.id === id);
    });
    for (const { id, x, y, r } of visible) {
      const el = labels[id];
      if (!el) continue;
      const chosen = bestLocation(
        x,
        y,
        id === 5 ? r * 2.3 : r,
        (el.textContent?.length ?? 0) * 12 + 18,
        w,
        h,
        occupied,
      );
      occupied.push(chosen);
      el.style.transform =
        'translate3d(' +
        chosen[0].toFixed(1) +
        'px,' +
        chosen[1].toFixed(1) +
        'px,0)';
    }
  };
}
