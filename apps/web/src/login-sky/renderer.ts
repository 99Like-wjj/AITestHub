import { type SkyFrame, type SkyLayout } from './ephemeris';
import {
  vertex,
  backdrop,
  stellarVertex,
  starlight,
  planets,
  farFragment,
  glassFragment,
} from './shaders';
import surface from './earth.webp';
import lights from './night.webp';
import clouds from './clouds.webp';
import lunar from './moon.webp';
import galaxy from './galaxy.webp';

const maps = { surface, lights, clouds, lunar, galaxy };
const desktopStars = 7400;
const compactStars = 1900;
export async function loadTextures() {
  return Promise.all(
    Object.entries(maps).map(async ([key, url]) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      return { key, image };
    }),
  );
}

type GL = WebGL2RenderingContext;
type Tiles = Awaited<ReturnType<typeof loadTextures>>;
type Program = {
  p: WebGLProgram;
  u: (name: string) => WebGLUniformLocation | null;
};
export function createRenderer(gl: GL, tiles: Tiles) {
  const resources: Array<() => void> = [];
  const dispose = () => {
    for (const release of resources.splice(0).reverse()) release();
  };
  try {
    return { draw: setup(gl, tiles, resources), dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
function setup(gl: GL, tiles: Tiles, resources: Array<() => void>) {
  function keep<T>(resource: T | null, release: (item: T) => void): T {
    if (resource === null)
      throw new Error('Unable to allocate login sky resources');
    resources.push(() => release(resource));
    return resource;
  }
  function compile(type: number, source: string) {
    const shader = keep(gl.createShader(type), (s) => gl.deleteShader(s));
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw new Error(gl.getShaderInfoLog(shader) ?? 'Sky shader failed');
    return shader;
  }
  function program(vs: string, fs: string): Program {
    const p = keep(gl.createProgram(), (v) => gl.deleteProgram(v));
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error(gl.getProgramInfoLog(p) ?? 'Sky program failed');
    gl.useProgram(p);
    const locations = new Map<string, WebGLUniformLocation | null>();
    const u = (name: string) => {
      if (!locations.has(name))
        locations.set(name, gl.getUniformLocation(p, name));
      return locations.get(name) ?? null;
    };
    tiles.forEach(({ key }, index) => gl.uniform1i(u(key), index));
    return { p, u };
  }
  const texture = () => keep(gl.createTexture(), (v) => gl.deleteTexture(v));
  const bg = program(vertex, backdrop),
    stars = program(stellarVertex, starlight),
    bodies = program(vertex, planets),
    other = program(vertex, farFragment),
    glass = program(vertex, glassFragment);
  const mono = ['lights', 'clouds', 'lunar'];
  tiles.forEach(({ key, image }, i) => {
    if (image.width > gl.getParameter(gl.MAX_TEXTURE_SIZE))
      throw new Error('Sky map too large for device');
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, texture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      gl.LINEAR_MIPMAP_LINEAR,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const gray = mono.includes(key);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gray ? gl.R8 : gl.RGBA8,
      gray ? gl.RED : gl.RGBA,
      gl.UNSIGNED_BYTE,
      image,
    );
    gl.generateMipmap(gl.TEXTURE_2D);
  });
  let seed = 913;
  const rand = () =>
    (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const data = [];
  for (let i = 0; i < desktopStars; i++) {
    const t = rand(),
      k = Math.pow(t, 9);
    data.push(
      rand(),
      rand(),
      0.38 + 0.4 * rand() + 0.84 * k + 0.74 * Math.pow(t, 68),
      0.114 + 0.265 * rand() + 0.855 * k,
      0.04 + 0.92 * rand(),
      rand(),
    );
  }
  const vao = keep(gl.createVertexArray(), (v) => gl.deleteVertexArray(v));
  gl.bindVertexArray(vao);
  gl.bindBuffer(
    gl.ARRAY_BUFFER,
    keep(gl.createBuffer(), (v) => gl.deleteBuffer(v)),
  );
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16);
  gl.bindVertexArray(null);
  const skyTexture = texture(),
    target = keep(gl.createFramebuffer(), (v) => gl.deleteFramebuffer(v));
  gl.activeTexture(gl.TEXTURE5);
  gl.bindTexture(gl.TEXTURE_2D, skyTexture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.useProgram(glass.p);
  gl.uniform1i(glass.u('sceneTex'), 5);
  let allocatedW = 0,
    allocatedH = 0;
  return function draw(
    layout: SkyLayout,
    world: SkyFrame,
    t: number,
    dx: number,
    dy: number,
    labels: boolean,
  ) {
    const {
      width: w,
      height: h,
      ratio: px,
      narrow: mobile,
      glass: panelFrame,
      rounding: panelRadius,
    } = layout;
    const {
      cam,
      far,
      earth,
      moon,
      sun,
      moonLight,
      front,
      focal,
      galCam,
      earthAxes,
      moonAxes,
    } = world;
    gl.viewport(0, 0, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    if (w !== allocatedW || h !== allocatedH) {
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, skyTexture);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        w,
        h,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null,
      );
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        skyTexture,
        0,
      );
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw Error('Sky framebuffer unavailable');
      allocatedW = w;
      allocatedH = h;
    }
    function use({ p, u }: Program) {
      gl.useProgram(p);
      gl.uniform2f(u('res'), w, h);
      gl.uniform1f(u('time'), t);
      gl.uniform1f(u('dpi'), px);

      gl.uniform3fv(u('earth'), earth);
      gl.uniform1f(u('focal'), focal);
      gl.uniform3fv(u('moon'), moon);
      gl.uniform1i(u('front'), front ? 1 : 0);
    }
    const drawQuad = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
    use(bg);
    gl.uniformMatrix3fv(bg.u('galCam'), false, galCam);
    drawQuad();
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    use(stars);
    gl.uniformMatrix3fv(stars.u('cam'), false, cam.flat());
    gl.uniform1f(stars.u('dpi'), px * (mobile ? 0.77 : 1));
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.POINTS, 0, mobile ? compactStars : desktopStars);
    gl.bindVertexArray(null);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.SCISSOR_TEST);
    use(other);
    for (const b of far) {
      gl.uniform3f(other.u('body'), b.x, b.y, b.radius);
      gl.uniform1i(other.u('id'), b.id);
      gl.uniform3fv(other.u('lit'), b.light);
      gl.uniform3fv(other.u('pole'), b.pole);
      const span = Math.ceil(2 * b.bound) + 3;
      gl.scissor(
        Math.floor(b.x - b.bound) - 1,
        Math.floor(b.y - b.bound) - 1,
        span,
        span,
      );
      drawQuad();
    }
    gl.disable(gl.SCISSOR_TEST);
    use(bodies);
    for (const [key, v] of Object.entries({
      sun,
      moonLight,
      earthAxes,
      moonAxes,
    }))
      gl.uniform3fv(bodies.u(key), v);
    drawQuad();
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    use(glass);
    gl.uniform4fv(glass.u('panel'), panelFrame);
    gl.uniform1f(glass.u('rounding'), panelRadius);
    gl.uniform2f(glass.u('cursor'), dx, dy);
    gl.uniform1f(glass.u('strength'), labels ? 0 : 1);
    drawQuad();
  };
}
