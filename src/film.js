// The film: camera moves for the page's shoot mode (index.html?shoot=1) and for stills of single moments
// (index.html?film=<seconds>). A take is one unbroken camera move through a list of keys; the camera flows
// through them without stopping (a spline, not a chain of eased steps). The scene keeps running through the
// cuts. Angles in radians; zoom 1 is the whole figure; panY moves the view up the figure.
(function (root) {
  'use strict';
  const K = (t, yaw, pitch, zoom, panY, panX) => ({ t, yaw, pitch, zoom, panY, panX: panX || 0 });
  const TAKES = [
    // from below, on the diagonal: all of him towering, wings spread; the eye climbs in towards his face from the side
    { keys: [
      K(0.0, -0.62, -0.30, 1.22, 0.06), K(1.6, -0.74, -0.30, 1.45, 0.20), K(3.2, -0.90, -0.26, 2.2, 0.50), K(4.6, -1.02, -0.20, 2.7, 0.60)] },
    // his face from the other side, closer and from a little above: the visor, the plume in the wind.
    // light: the key light is carried round to that side
    { light: 1.3, keys: [
      K(0.0, 1.30, 0.10, 3.1, 0.66), K(1.2, 1.12, 0.08, 3.0, 0.64), K(2.4, 0.88, 0.05, 2.8, 0.62), K(3.4, 0.66, 0.02, 2.6, 0.60)] },
    // round him: a fast turn across his front at the height of his chest, the wings folding and thrown open on the way
    { flap: 0.9, keys: [
      K(0.0, 0.95, 0.02, 1.55, 0.22), K(1.5, 0.20, -0.04, 1.40, 0.16), K(3.0, -0.60, -0.02, 1.50, 0.20), K(4.5, -1.35, 0.04, 1.70, 0.26)] },
    // from behind, rising: from low at the hem of the cape up and back until all of him stands against the dark,
    // the wings thrown open on the way
    { light: 3.0, flap: 1.3, keys: [
      K(0.0, 2.70, -0.28, 1.90, -0.30), K(1.4, 2.90, -0.14, 1.55, 0.05), K(2.8, 3.12, 0.08, 1.15, 0.10),
      K(4.0, 3.30, 0.24, 1.14, 0.06), K(5.0, 3.42, 0.32, 1.10, 0.04)] },
    // and from the ground straight up his front: sword, hands, helmet, and out to all of him from below as the
    // wings burst open
    { flap: 0.5, keys: [
      K(0.0, -0.20, -0.30, 2.6, -0.85), K(0.9, -0.16, -0.30, 2.5, -0.20), K(1.8, -0.10, -0.30, 2.2, 0.45),
      K(2.8, 0.00, -0.28, 1.40, 0.18), K(4.2, 0.08, -0.24, 1.22, 0.10), K(5.5, 0.14, -0.20, 1.16, 0.08)] },
  ];
  for (const tk of TAKES) tk.len = tk.keys[tk.keys.length - 1].t;
  const TOTAL = TAKES.reduce((a, s) => a + s.len, 0);
  const NAMES = ['yaw', 'pitch', 'zoom', 'panY', 'panX'];

  /** One value of a take at local time t: a cubic through the keys whose speed is continuous at every key. */
  function spline(keys, name, t) {
    const v = (i) => (name === 'zoom' ? Math.log(keys[i][name]) : keys[i][name]);
    const n = keys.length;
    let i = 0;
    while (i < n - 2 && t > keys[i + 1].t) i++;
    const t0 = keys[i].t, t1 = keys[i + 1].t, h = t1 - t0, u = Math.min(Math.max((t - t0) / h, 0), 1);
    // the slope at a key: from the key before it to the key after it; at the ends, towards the neighbour
    const slope = (j) => (j === 0 ? (v(1) - v(0)) / (keys[1].t - keys[0].t)
      : j === n - 1 ? (v(n - 1) - v(n - 2)) / (keys[n - 1].t - keys[n - 2].t)
        : (v(j + 1) - v(j - 1)) / (keys[j + 1].t - keys[j - 1].t));
    const m0 = slope(i) * h, m1 = slope(i + 1) * h, u2 = u * u, u3 = u2 * u;
    const out = (2 * u3 - 3 * u2 + 1) * v(i) + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * v(i + 1) + (u3 - u2) * m1;
    return name === 'zoom' ? Math.exp(out) : out;
  }

  /** The camera at a moment of the film, and which take it is in. */
  function at(t) {
    let t0 = 0;
    for (let i = 0; i < TAKES.length; i++) {
      const s = TAKES[i];
      if (t < t0 + s.len || i === TAKES.length - 1) {
        const local = Math.min(Math.max(t - t0, 0), s.len), cam = {};
        for (const k of NAMES) cam[k] = spline(s.keys, k, local);
        return { shot: i, start: t0, local, cam, spec: s };
      }
      t0 += s.len;
    }
  }

  // FPS: frames per second of the film. SPEED: how fast the scene itself runs in it (1 = as on the page).
  root.FILM = { TAKES, TOTAL, FPS: 120, SPEED: 1.3, PREROLL: 6, at };
})(typeof self !== 'undefined' ? self : this);
