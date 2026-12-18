// The optics: what one vertical ray does when it meets the rounded edge of a piece of glass.
// Pure maths, no DOM, so it can be tested in Node and reused anywhere.

/**
 * Edge profiles. `t` runs from 0 (outer rim) to 1 (where the flat top begins),
 * the result is the height of the glass there, 1 being the height of the flat top.
 */
export const profiles = {
  /** A quarter of a circle. Crisp, reads as a solid bead of glass. */
  round: (t) => Math.sqrt(1 - (1 - t) ** 2),
  /** A quarter of a squircle. Melts into the flat top with no visible seam. */
  soft: (t) => (1 - (1 - t) ** 4) ** 0.25,
  /** A drop of water: steep at the rim, then a long gentle dome. */
  drop: (t) => 0.55 * Math.sqrt(1 - (1 - t) ** 2) + 0.45 * Math.sin((t * Math.PI) / 2),
  /**
   * A saucer: the rim stands a little higher than the middle. It slopes the other way, so it
   * bends light the other way. At the edge you see a strip of what lies around, stretched out.
   * The slope starts from nothing, is steepest half way and dies away again: so there is no seam.
   */
  lip: (t) => 1 + 0.15 * (1 + Math.cos(Math.PI * t)),
};

/** Steepness of the surface (rise over run, both in px) at `d` px from the rim. */
export function slopeAt(d, { bezel, depth, profile }) {
  if (d >= bezel) return 0;
  const h = profiles[profile] || profiles.soft;
  const e = 1e-3;
  const t = Math.min(1 - e, Math.max(e, d / bezel));
  return ((h(t + e) - h(t - e)) / (2 * e)) * (depth / bezel);
}

/**
 * How far sideways (px, towards the inside; below zero means outside) the page is seen
 * through the glass at `d` px from the rim. Snell's law, nothing else:
 *
 *   sin(a) = ior * sin(b)
 *
 * `a` is the angle between the ray and the surface normal, `b` the angle after
 * the ray has entered the glass. It then travels down through the glass
 * (height at that point + `gap`) and lands `tan(a - b)` further in.
 */
export function bendAt(d, o) {
  if (d >= o.bezel) return 0;
  if (o.profile in answers) return o.depth * answers[o.profile](Math.max(0, d) / o.bezel);
  const h = profiles[o.profile] || profiles.soft;
  const a = Math.atan(slopeAt(d, o));
  const b = Math.asin(Math.sin(a) / o.ior);
  return (h(Math.max(0, d) / o.bezel) * o.depth + o.gap) * Math.tan(a - b);
}

/** These are not surfaces but the answer itself: how far in the glass looks from here, as a part of `depth`. */
const answers = {
  /** Furthest at the very rim, and from there on it dies away along a quarter of a circle. This is how Kyant's AndroidLiquidGlass bends, see NOTICE. */
  dome: (t) => 1 - Math.sqrt(1 - (1 - t) ** 2),
  /** Along a parabola: less steep at the rim, so it can look far in and still show a clear picture. */
  bowl: (t) => (1 - t) ** 2,
  /**
   * A ring. It looks out instead of in: not at all at the very rim, furthest a fifth of the way in, and then less and less.
   * So what lies beside the glass is seen once more along its edge, and the middle of it stays as it is.
   */
  ring: (t) => -(Math.sin((Math.PI / 2) * (t < 0.21 ? t / 0.21 : ((1 - t) / 0.79) ** 1.25)) ** 2),
};

/**
 * `bendAt` sampled every half pixel, plus the biggest value: the map needs both.
 * `out` is how far outside the rim the glass looks at most.
 * `most`, if given, is a limit. At the very rim round glass stands upright and bends without end. A map has only
 * 256 steps for all of it, so what nobody sees there would take them from everything else.
 */
export function bendTable(o) {
  const fine = o.profile === 'dome' ? 16 : 2;                  // a dome falls away steeply at the rim
  const n = Math.max(2, Math.ceil(o.bezel * fine) + 1);
  const table = new Float32Array(n), most = o.most || Infinity;
  let max = 0, out = 0;
  for (let i = 0; i < n; i++) {
    table[i] = Math.max(-most, Math.min(most, bendAt(i / fine, o)));
    max = Math.max(max, Math.abs(table[i])); out = Math.max(out, -table[i] - i / fine);
  }
  return { table, max, out, at: (d) => lerpTable(table, d * fine) };
}

function lerpTable(table, x) {
  if (x <= 0) return table[0];
  const i = Math.floor(x);
  if (i >= table.length - 1) return 0;
  return table[i] + (table[i + 1] - table[i]) * (x - i);
}
