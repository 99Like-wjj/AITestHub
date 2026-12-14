type OrbitOptions = { bright: boolean; running: boolean; focused: boolean };
function context(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');
  return ctx;
}
// The surface and the two halves of the rings are rasterised once per theme.
// Only position, orbital phase and light are animated.
export function mountOrbit(
  sky: HTMLCanvasElement,
  scene: HTMLCanvasElement,
  panel: HTMLElement,
  options: { current: OrbitOptions },
) {
  let anim = 0,
    clock = 0,
    last = 0,
    flash = 0,
    pointerX = 0,
    pointerY = 0,
    px = 0,
    py = 0,
    zoom = 0;
  const TAU = Math.PI * 2,
    cos = Math.cos,
    sin = Math.sin;
  let w: number,
    h: number,
    cx: number,
    cy: number,
    r: number,
    ratio: number,
    stars: [number, number, number, number][],
    sphere: HTMLCanvasElement,
    back: HTMLCanvasElement,
    front: HTMLCanvasElement,
    resizeToken = 0;
  function rand(seed: number) {
    return () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
  }
  const rng = rand(2209),
    noiseData = Float32Array.from({ length: 65536 }, rng);
  function noise(x: number, y: number) {
    const i = Math.floor(x),
      j = Math.floor(y);
    let a = x - i,
      b = y - j;
    a = a * a * (3 - 2 * a);
    b = b * b * (3 - 2 * b);
    const t = ((j & 255) << 8) + (i & 255);
    return (
      (noiseData[t]! * (1 - a) + noiseData[(t + 1) & 65535]! * a) * (1 - b) +
      (noiseData[(t + 256) & 65535]! * (1 - a) +
        noiseData[(t + 257) & 65535]! * a) *
        b
    );
  }
  function layer(n: number, m = n) {
    const c = document.createElement('canvas');
    c.width = n;
    c.height = m;
    return c;
  }
  function wash(
    c: CanvasRenderingContext2D,
    x: number,
    y: number,
    d: number,
    col: string[],
  ) {
    const g = c.createRadialGradient(x, y, 0, x, y, d);
    col.forEach((v, i) => g.addColorStop(i / (col.length - 1), v));
    c.fillStyle = g;
    c.fillRect(x - d, y - d, d * 2, d * 2);
  }
  function halo(
    c: CanvasRenderingContext2D,
    x: number,
    y: number,
    d: number,
    rgb: string,
    n: number,
  ) {
    const color = (a: number) => 'rgba(' + rgb + ',' + a + ')';
    wash(c, x, y, d, [
      color(n),
      color(n * 0.59),
      color(n * 0.22),
      color(n * 0.066),
      color(0),
    ]);
  }
  function planet(day: boolean) {
    const dim = 760,
      c = layer(dim),
      g = context(c),
      img = g.createImageData(dim, dim),
      data = img.data;
    const stops = day
      ? [
          [47, 46, 111],
          [92, 72, 183],
          [128, 104, 228],
          [159, 152, 255],
          [162, 210, 255],
          [224, 238, 255],
          [251, 251, 255],
        ]
      : [
          [9, 10, 24],
          [26, 22, 61],
          [54, 40, 125],
          [93, 69, 201],
          [147, 129, 255],
          [154, 195, 255],
          [240, 245, 255],
        ];
    for (let j = 0; j < dim; j++)
      for (let i = 0; i < dim; i++) {
        const x = ((i + 0.5) * 2) / dim - 1,
          y = ((j + 0.5) * 2) / dim - 1,
          r2 = x * x + y * y;
        if (r2 > 1) continue;
        const z = Math.sqrt(1 - r2),
          u = x * 0.944 - y * 0.33,
          v = 0.33 * x + 0.944 * y + 0.087 * z;
        const lens = 1 - z,
          a = noise(u * 2.3 + z * 1.7 + 21, v * 4 + 13),
          b = noise(u * 4 + 1 + 1.2 * a, v * 12 + 0.8 * a),
          c0 = noise(u * 7 + b, v * 21 + a * 1.7);
        const lat =
          v +
          0.054 * (b - 0.5) +
          0.026 * (c0 - 0.5) +
          0.11 * (a - 0.5) +
          0.013 * sin(8 * u + 7 * v + 4 * a);
        const flow =
          noise(u * 3.8 + 4 * a, lat * 30) +
          0.47 * noise(u * 7 + 2 * b, lat * 81) +
          0.21 * noise(u * 22 + 6, lat * 260);
        const rim = Math.exp(-z * 11),
          light = Math.max(0, -0.44 * x - 0.87 * y + 0.22 * z),
          lit2 = Math.max(0, -0.23 * x - 0.97 * y);
        const brightBand = Math.exp(-Math.pow((lat + 0.69) * 5, 2));
        let value =
          0.35 +
          light * (2.4 + 1.35 * lens) +
          0.25 * brightBand +
          0.54 * lens * lens +
          0.29 * a +
          (flow - 0.84) * (0.38 + light * 0.57) +
          0.65 * lit2 * z +
          0.92 * rim;
        value += 0.52 * Math.max(0, x + y * 0.75) * Math.pow(lens, 4);
        value = Math.min(5.999, Math.max(0.01, value));
        const k = Math.floor(value),
          t = value - k,
          l = (j * dim + i) * 4;
        const grain = (rng() - 0.5) * 4.6,
          shine = light * light * light;
        for (let f = 0; f < 3; f++) {
          let channel = stops[k]![f]! * (1 - t) + stops[k + 1]![f]! * t + grain;
          if (f === 0) channel += shine * 30 + Math.max(0, -x) * rim * 26;
          if (f === 1) channel += x * 15 * light;
          if (f === 2) channel += rim * 24;
          data[l + f] = channel;
        }
        data[l + 3] = Math.min(255, (1 - r2) * dim * 80);
      }
    g.putImageData(img, 0, 0);
    return c;
  }
  function makeRings(near: boolean, day: boolean) {
    const c = layer(2090, 660),
      g = context(c),
      random = rand(142);
    g.translate(c.width / 2, c.height / 2);
    const glow = g.createLinearGradient(-860, 0, 860, 0);
    const palette = day
      ? ['#755acc', '#654fe9', '#d5d5ff', '#6f63ff', '#858bff', '#3961ee']
      : ['#7053fc', '#b988ff', '#e4ceff', '#baa7ff', '#8196ff', '#7ecaff'];
    palette.forEach((v, j) => glow.addColorStop(j / 5, v));
    g.strokeStyle = glow;
    const arc = (
      rad: number,
      thick: number,
      opacity: number,
      angle: number,
      span: number,
    ) => {
      g.globalAlpha = opacity;
      g.lineWidth = thick;
      g.beginPath();
      g.ellipse(0, 0, rad, rad * 0.248, 0, angle, angle + span);
      g.stroke();
    };
    const start = near ? 0 : Math.PI;
    for (const [d, b, o] of [
      [608, 94, 0.033],
      [592, 54, 0.068],
      [578, 12, 0.22],
      [543, 27, 0.072],
      [626, 20, 0.082],
      [493, 5, 0.095],
      [686, 2, 0.22],
      [771, 1.6, 0.22],
      [962, 1, 0.15],
    ] as const)
      arc(d, b, o, start, Math.PI);
    for (let i = 0; i < 460; i++) {
      const rad = 420 + random() * 300,
        focus = Math.exp(-Math.pow((rad - 578) / 71, 2)),
        density = (0.08 + 0.91 * focus) * (0.15 + 0.85 * random()),
        len = random() * 0.68 + 0.02;
      arc(
        rad,
        random() * 2.5 + 0.32,
        density * (day ? 0.17 : 0.24),
        start + random() * (Math.PI - len),
        len,
      );
    }
    for (const [rad, thick, opacity] of [
      [493, 2.2, 0.48],
      [516, 1, 0.3],
      [542, 3, 0.55],
      [579, 3, 0.95],
      [583, 1, 0.68],
      [625, 1.3, 0.56],
      [632, 1.5, 0.8],
      [655, 1.2, 0.43],
      [704, 1.6, 0.3],
      [848, 1.6, 0.25],
    ] as const)
      arc(rad, thick, opacity, start, Math.PI);
    for (let n = 0; n < 7600; n++) {
      const rad = 400 + random() * 439,
        a = start + random() * Math.PI,
        x = rad * cos(a),
        y =
          rad * 0.248 * sin(a) + (random() - 0.5) * Math.pow(random(), 3) * 48;
      g.fillStyle = random() > 0.52 ? (day ? '#6d69f3' : '#eeeaff') : '#a598fc';
      g.globalAlpha = random() * (day ? 0.48 : 0.8);
      let sz = 0.55 + random() * 1.8;
      g.fillRect(x, y, sz, sz);
    }
    g.globalAlpha = 1;
    return c;
  }
  function star(
    g: CanvasRenderingContext2D,
    x: number,
    y: number,
    s: number,
    warm: boolean,
  ) {
    g.save();
    g.translate(x, y);
    g.scale(s, s);
    halo(g, 0, 0, 15, warm ? '172,144,255' : '170,211,255', 0.72);
    g.fillStyle = options.current.bright ? '#7567ca' : '#fafaff';
    g.beginPath();
    g.moveTo(0, -10);
    g.quadraticCurveTo(1, 0, 8, 0);
    g.quadraticCurveTo(0, 0.4, 0, 10);
    g.quadraticCurveTo(-1, 0, -8, 0);
    g.quadraticCurveTo(0, -1, 0, -10);
    g.fill();
    g.restore();
  }
  function resize() {
    w = innerWidth;
    h = innerHeight;
    ratio = Math.min(devicePixelRatio || 1, 1.85);
    [sky, scene].forEach((c) => {
      c.width = Math.round(w * ratio);
      c.height = Math.round(h * ratio);
      context(c).scale(ratio, ratio);
    });
    const side = panel.getBoundingClientRect().left;
    cx = w <= 820 ? w * 0.18 : side * 0.478;
    cy = h * (w <= 820 ? 0.14 : 0.492);
    r =
      w <= 820
        ? Math.min(w * 0.28, h * 0.26)
        : Math.min(h * 0.249, side * 0.242, 296);
    const g = context(sky),
      rnd = rand(1776);
    stars = [];
    halo(
      g,
      cx - r * 0.6,
      cy - r * 0.55,
      r * 2.6,
      options.current.bright ? '152,136,254' : '79,52,184',
      0.46,
    );
    halo(
      g,
      cx + r * 0.87,
      cy - r * 0.47,
      r * 2.6,
      options.current.bright ? '126,185,255' : '21,65,167',
      0.28,
    );
    halo(
      g,
      cx - r * 1.05,
      cy + r * 0.38,
      r * 1.9,
      options.current.bright ? '220,200,255' : '154,70,192',
      0.25,
    );
    g.save();
    g.translate(cx, cy);
    g.rotate(-0.352);
    g.scale(1, 0.2);
    halo(
      g,
      0,
      0,
      4.5 * r,
      options.current.bright ? '166,160,250' : '91,78,192',
      0.41,
    );
    g.restore();
    for (let i = 0; i < (w * h) / 550; i++) {
      const x = rnd() * w,
        y = rnd() * h,
        d = rnd() ** 3 * 0.94 + 0.27;
      g.fillStyle = options.current.bright
        ? '#645ac3'
        : rnd() > 0.5
          ? '#d7d5ff'
          : '#acc4ff';
      g.globalAlpha =
        (options.current.bright ? 0.11 : 0.06) +
        rnd() ** 2 * (options.current.bright ? 0.32 : 0.62);
      g.beginPath();
      g.arc(x, y, d * 0.76, 0, TAU);
      g.fill();
    }
    g.globalAlpha = 1;
    for (let i = 0; i < 56; i++)
      stars.push([rnd() * w, rnd() * h, rnd() * TAU, 0.27 + rnd() * 0.47]);
    const field = g.getImageData(0, 0, sky.width, sky.height);
    for (let i = 0; i < field.data.length; i += 4) {
      if (field.data[i + 3]! > 12) {
        const val = (rnd() - 0.5) * 9;
        for (let channel = i; channel < i + 3; channel++)
          field.data[channel] = field.data[channel]! + val;
      }
    }
    g.putImageData(field, 0, 0);
    draw();
  }
  function compose() {
    sphere = planet(options.current.bright);
    back = makeRings(false, options.current.bright);
    front = makeRings(true, options.current.bright);
    resize();
  }
  function bead(g: CanvasRenderingContext2D, size: number, col: string) {
    const v = g.createRadialGradient(
      -size * 0.54,
      -size * 0.76,
      size * 0.015,
      -size * 0.1,
      -size * 0.16,
      size * 1.12,
    );
    [col, '#aca4ff', '#6c61d1', '#292357', '#181535'].forEach((c, i) =>
      v.addColorStop([0, 0.15, 0.36, 0.83, 1][i]!, c),
    );
    g.fillStyle = v;
    g.beginPath();
    g.arc(0, 0, size, 0, TAU);
    g.fill();
  }
  function draw() {
    const g = context(scene);
    g.clearRect(0, 0, w, h);
    for (let [x, y, u, k] of stars) {
      g.globalAlpha =
        (0.52 + 0.42 * sin(clock * 0.76 + u)) *
        (options.current.bright ? 0.65 : 0.92);
      star(g, x + px * 7 * k, y + py * 5 * k, k, u > 3);
    }
    g.globalAlpha = 1;
    const scale = r * (1 + zoom * 0.024 + flash * 0.042),
      alpha = -0.358 + sin(clock * 0.135) * 0.017 + py * 0.024;
    g.save();
    g.translate(
      cx + px * r * 0.051,
      cy + py * r * 0.045 + sin(clock * 0.43) * r * 0.014,
    );
    g.scale(scale, scale);
    g.save();
    g.rotate(alpha);
    g.lineWidth = 0.004;
    g.strokeStyle = options.current.bright ? '#857ad966' : '#a496fe40';
    g.beginPath();
    g.ellipse(0, 0, 3.11, 1.72, -0.052, 0, TAU);
    g.stroke();
    g.setLineDash([0.009, 0.046]);
    g.beginPath();
    g.ellipse(0, 0, 2.95, 1.61, -0.052, 0, TAU);
    g.stroke();
    g.restore();
    function orbitLayer(bitmap: HTMLCanvasElement, near: boolean) {
      g.save();
      g.rotate(alpha);
      g.drawImage(bitmap, -3.27, -1.033, 6.54, 2.066);
      for (let n = 0; n < 6; n++) {
        const a = clock * (0.16 + 0.023 * n) + n * 2.51 + 0.49,
          depth = sin(a) > 0;
        if (depth !== near) continue;
        const size = [1.55, 1.818, 1.963, 2.41, 1.685, 2.67][n]!,
          x = size * cos(a),
          y = 0.248 * size * sin(a);
        const col = n % 2 ? '163,156,255' : '203,210,255';
        halo(g, x, y, 0.2, col, 0.35 + 0.14 * sin(clock + n));
        g.save();
        g.translate(x, y);
        g.rotate(-alpha);
        star(
          g,
          0,
          0,
          (0.004 + n * 0.00052) * (1 + 0.23 * cos(clock + n)),
          n % 2 === 1,
        );
        g.restore();
        g.beginPath();
        g.lineWidth = 0.009;
        g.strokeStyle = options.current.bright ? '#7059ef' : '#f6f0ff';
        g.ellipse(0, 0, size, size * 0.248, 0, a - 0.063, a);
        g.stroke();
      }
      g.restore();
    }
    orbitLayer(back, false);
    g.save();
    g.translate(
      1.19 + 0.065 * sin(clock * 0.2),
      -1.55 + 0.07 * cos(clock * 0.21),
    );
    bead(g, 0.091, '#ebeaff');
    g.restore();
    halo(
      g,
      -0.21,
      -0.48,
      1.45,
      options.current.bright ? '133,126,243' : '100,119,255',
      0.8,
    );
    for (let i = 1; i <= 15; i++) {
      g.globalAlpha = 0.013 + i * 0.0025;
      g.strokeStyle = options.current.bright ? '#717bff' : '#a8a5ff';
      g.lineWidth = 0.186 * (1 - i / 16);
      g.beginPath();
      g.arc(0, 0, 1, 3.2, 6.48);
      g.stroke();
    }
    g.globalAlpha = 1;
    g.save();
    g.rotate(0.015 * sin(clock * 0.11) + px * 0.007);
    g.drawImage(sphere, -1, -1, 2, 2);
    g.restore();
    g.save();
    g.rotate(alpha);
    g.beginPath();
    g.arc(0, 0, 1, 0, TAU);
    g.clip();
    g.scale(1, 0.248);
    g.fillStyle = options.current.bright ? '#24205b30' : '#05061c62';
    g.beginPath();
    g.arc(0, 0.33, 2.15, 0, Math.PI);
    g.arc(0, 0.33, 1.62, Math.PI, 0, true);
    g.fill();
    g.restore();
    const shineX = -0.52 + 0.046 * cos(clock * 0.35),
      shineY = -Math.sqrt(1 - shineX * shineX);
    g.save();
    g.globalCompositeOperation = 'screen';
    halo(g, shineX, shineY, 0.59, '186,174,255', 0.63 + flash * 0.22);
    halo(g, shineX, shineY, 0.14, '224,231,255', 0.95);
    g.translate(shineX, shineY);
    g.rotate(-0.5);
    g.scale(1, 0.029);
    halo(g, 0, 0, 0.88, '213,224,255', 0.9);
    g.restore();
    g.save();
    g.globalCompositeOperation = options.current.bright
      ? 'source-over'
      : 'screen';
    orbitLayer(front, true);
    g.rotate(alpha);
    g.scale(1, 0.245);
    halo(
      g,
      0,
      1.82,
      0.88,
      options.current.bright ? '200,194,255' : '168,133,255',
      0.35,
    );
    g.restore();
    g.save();
    g.translate(
      -1.35 + 0.09 * sin(clock * 0.185),
      1.22 + 0.066 * cos(clock * 0.32),
    );
    bead(g, 0.143, '#ffe9ff');
    g.restore();
    g.restore();
  }
  function loop(t: number) {
    if (!options.current.running || document.hidden || !sphere) {
      anim = 0;
      return;
    }
    if (t - last > 33) {
      clock += Math.min(0.085, (t - last) / 1000);
      last = t;
      px += (pointerX - px) * 0.074;
      py += (pointerY - py) * 0.074;
      zoom += ((options.current.focused ? 1 : 0) - zoom) * 0.085;
      flash *= 0.94;
      draw();
    }
    anim = requestAnimationFrame(loop);
  }

  let ready = false,
    light = options.current.bright;
  function sync() {
    if (!ready) return;
    if (light !== options.current.bright) {
      light = options.current.bright;
      compose();
    }
    if (options.current.running && !anim && !document.hidden)
      anim = requestAnimationFrame(loop);
  }
  function move(e: PointerEvent) {
    pointerX = Math.max(-1, Math.min(1, (e.clientX - cx) / (w * 0.4)));
    pointerY = (e.clientY / h - 0.5) * 2;
  }
  function leave() {
    pointerX = pointerY = 0;
  }
  function resized() {
    if (!ready) return;
    cancelAnimationFrame(resizeToken);
    resizeToken = requestAnimationFrame(resize);
  }
  const start = requestAnimationFrame(() => {
    if (!sky.getContext('2d') || !scene.getContext('2d')) return;
    compose();
    ready = true;
    sync();
  });
  document.addEventListener('pointermove', move, { passive: true });
  document.addEventListener('pointerleave', leave);
  window.addEventListener('resize', resized);
  document.addEventListener('visibilitychange', sync);
  return {
    sync,
    pulse() {
      flash = 1;
    },
    dispose() {
      cancelAnimationFrame(start);
      cancelAnimationFrame(anim);
      cancelAnimationFrame(resizeToken);
      window.removeEventListener('resize', resized);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerleave', leave);
      document.removeEventListener('visibilitychange', sync);
    },
  };
}
