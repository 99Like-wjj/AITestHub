import {
  Body,
  CombineRotation,
  GeoVector,
  MakeTime,
  RotationAxis,
  Rotation_ECL_EQJ,
  Rotation_EQJ_ECL,
  Rotation_EQJ_EQD,
  Rotation_EQJ_GAL,
  RotateVector,
  SiderealTime,
  Vector,
  type RotationMatrix,
} from 'astronomy-engine';

// One model day takes 192 seconds. A repeatable opening separates the Moon and Saturn.
const epoch = Date.UTC(2026, 11, 21, 3);
const daySeconds = 192;
const radians = Math.PI / 180;
const tau = Math.PI * 2;
const eq2ec = Rotation_EQJ_ECL(),
  ec2eq = Rotation_ECL_EQJ();
const ec2gal = CombineRotation(ec2eq, Rotation_EQJ_GAL());
const start = MakeTime(new Date(epoch));
export const bodies = [
  { body: Body.Sun, label: '太阳', radius: 10.5 },
  { body: Body.Mercury, label: '水星', radius: 3.2 },
  { body: Body.Venus, label: '金星', radius: 6.9 },
  { body: Body.Mars, label: '火星', radius: 5.6 },
  { body: Body.Jupiter, label: '木星', radius: 15 },
  { body: Body.Saturn, label: '土星', radius: 12.4 },
  { body: Body.Uranus, label: '天王星', radius: 6.1 },
  { body: Body.Neptune, label: '海王星', radius: 5.4 },
];
export const names = [...bodies.map((b) => b.label), '月球', '地球'];
export type Vec = [number, number, number];
type Basis = [Vec, Vec, Vec];
type Position = { direction: Vec; north: Vec };
export interface SkyLayout {
  width: number;
  height: number;
  ratio: number;
  narrow: boolean;
  x: number;
  y: number;
  radius: number;
  glass: [number, number, number, number];
  rounding: number;
}
export interface Planet {
  id: number;
  x: number;
  y: number;
  radius: number;
  bound: number;
  distance: number;
  light: Vec;
  pole: Vec;
}
const dot = ([x, y, z]: Vec, p: Vec) => x * p[0] + y * p[1] + z * p[2];
const times = ([x, y, z]: Vec, k: number): Vec => [x * k, y * k, z * k];
const add = (p: Vec, q: Vec): Vec => [p[0] + q[0], p[1] + q[1], p[2] + q[2]];
const diff = (p: Vec, q: Vec): Vec => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const norm = (p: Vec) => Math.hypot(...p);
const unit = (p: Vec) => times(p, 1 / norm(p));
const cross = (p: Vec, q: Vec): Vec => [
  p[1] * q[2] - p[2] * q[1],
  p[2] * q[0] - p[0] * q[2],
  p[0] * q[1] - p[1] * q[0],
];
export const clamp = (v: number, l: number, h: number) =>
  Math.min(h, Math.max(l, v));
const vec = (p: Vector): Vec => [p.x, p.y, p.z];
const project = ([a, b, c]: Basis, d: Vec): Vec => [
  dot(a, d),
  dot(b, d),
  dot(c, d),
];
const rotate = (m: RotationMatrix, v: Vec) =>
  vec(RotateVector(m, new Vector(...v, start)));
const dateAt = (t: number) => new Date(epoch + (t * 86400000) / daySeconds);

function ephemeris(seconds: number) {
  const date = dateAt(seconds);
  const north = (id: Body) =>
    vec(RotateVector(eq2ec, RotationAxis(id, date).north));
  const position = (id: Body): Position => ({
    direction: vec(RotateVector(eq2ec, GeoVector(id, date, true))),
    north: north(id),
  });
  const planets = bodies.map(({ body }) => position(body));
  const sun = planets[0];
  if (!sun) throw new Error('Missing solar position');
  return { sun, moon: position(Body.Moon), pole: north(Body.Earth), planets };
}
function cameraBasis(longitude: number, latitude: number, roll: number): Basis {
  const sa = Math.sin(longitude),
    ca = Math.cos(longitude),
    sb = Math.sin(latitude),
    cb = Math.cos(latitude);
  const sr = Math.sin(roll),
    cr = Math.cos(roll);
  const east: Vec = [sa, -ca, 0],
    up: Vec = [-sb * ca, -sb * sa, cb];
  return [
    add(times(east, cr), times(up, -sr)),
    add(times(east, sr), times(up, cr)),
    [-cb * ca, -cb * sa, -sb],
  ];
}
function axisAngles(cam: Basis, north: Vec, rotation: number): Vec {
  const [x, y, z] = project(cam, north);
  return [rotation, Math.atan2(x, y), Math.asin(clamp(z, -1, 1))];
}
// Sample the J2000 ecliptic vectors once per second, not per frame.
export function createEphemeris() {
  let second = 0,
    first = ephemeris(0),
    next = ephemeris(1);
  return function sceneAt(
    layout: SkyLayout,
    t: number,
    dx: number,
    dy: number,
    offset: number,
  ) {
    const i = Math.floor(t);
    if (second !== i) {
      first = i === second + 1 ? next : ephemeris(i);
      next = ephemeris(i + 1);
      second = i;
    }
    const lerp = (a: Position, b: Position) =>
      add(times(a.direction, 1 - (t - i)), times(b.direction, t - i));
    const light = lerp(first.sun, next.sun),
      luna = lerp(first.moon, next.moon);
    const {
      width: w,
      height: h,
      ratio: px,
      narrow: mobile,
      radius: r,
    } = layout;
    const cam = cameraBasis(
      (355 + t * 0.74 + offset + dx * 0.62) * radians,
      (-54 + dy * 0.48) * radians,
      37 * radians,
    );
    const cx = layout.x + dx * 4 * px,
      cy = layout.y + dy * 4 * px;
    const focal = mobile
      ? Math.min(w * 0.46, r * 1.52)
      : Math.min(h * 0.31, r * 1.34);
    const zoom = mobile
      ? clamp(r / 173, 0.51 * px, 0.81 * px)
      : clamp(r / 202, 0.69 * px, 1.45 * px);
    const earth: Vec = [cx, cy, r],
      sun = unit(project(cam, light));
    // Compress the mean Earth–Moon separation (AU) for the enlarged foreground.
    const localMoon = times(project(cam, luna), (1.904 * r) / 0.00256956);
    const moon: Vec = [cx + localMoon[0], cy + localMoon[1], r * 0.246];
    const moonLight = unit(project(cam, diff(light, luna)));
    const date = dateAt(t);
    const eqd = rotate(CombineRotation(ec2eq, Rotation_EQJ_EQD(date)), cam[2]);
    const meridian = Math.atan2(eqd[1], eqd[0]) / tau - SiderealTime(date) / 24;
    const east = unit(cross(first.moon.north, times(luna, -1)));
    const moonAngle =
      Math.atan2(
        dot(cam[2], east),
        dot(cam[2], cross(east, first.moon.north)),
      ) / tau;
    const earthAxes = axisAngles(cam, first.pole, meridian);
    const moonAxes = axisAngles(cam, first.moon.north, moonAngle);
    const far: Planet[] = [];
    for (const [id, body] of bodies.entries()) {
      const a = first.planets[id],
        b = next.planets[id];
      if (!a || !b) continue;
      const pos = lerp(a, b);
      const [x, y, z] = project(cam, unit(pos));
      const d = 1 - z;
      if (d < 0.00001) continue;
      // Stereographic sky projection; apparent disc sizes are exaggerated for legibility.
      const k = (2 * focal) / d,
        X = cx + k * x,
        Y = cy + k * y;
      const radius = body.radius * zoom;
      const bound =
        radius *
        (body.body === Body.Saturn ? 2.4 : body.body === Body.Sun ? 14 : 1.45);
      if (X + bound < 0 || X - bound > w || Y + bound < 0 || Y - bound > h)
        continue;
      const local: Basis = [
        [1 - (x * x) / d, (-x * y) / d, x],
        [(-x * y) / d, 1 - (y * y) / d, y],
        [-x, -y, -z],
      ];
      const lit: Vec =
        body.body === Body.Sun
          ? [0, 0, 1]
          : project(local, project(cam, unit(diff(light, pos))));
      const pole = project(local, project(cam, a.north));
      far.push({
        id,
        x: X,
        y: Y,
        radius,
        bound,
        light: lit,
        pole,
        distance: norm(pos),
      });
    }
    far.sort((a, b) => b.distance - a.distance);
    return {
      cam,
      far,
      earth,
      moon,
      moonLight,
      earthAxes,
      moonAxes,
      sun,
      front: localMoon[2] > 0,
      focal,
      galCam: cam.map((a) => rotate(ec2gal, a)).flat(),
    };
  };
}
export type SkyFrame = ReturnType<ReturnType<typeof createEphemeris>>;
