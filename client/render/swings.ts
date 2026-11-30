import * as THREE from "three";
import type { ClipId } from "./rigSpec";

/**
 * Weapon-driven swings. The chibi clips swing short arms around a big head;
 * copied onto an adult with a real weapon the blade waves about off the
 * body's line. Here a swing is authored as the weapon's own path: where the
 * right fist holds it and which way the weapon points, key by key, with the
 * chest turning and leaning into the blow. The rig reaches the arms to the
 * fist (and the left fist to the haft of a two-hander), so body and weapon
 * move as one. The clip still plays underneath for the legs and hips.
 *
 * Every key is in the body's frame (x toward the figure's left, y up, z
 * forward). `hand` is the right fist (the grip) measured from the right
 * shoulder in arm lengths (shoulder to wrist), so one table fits any rig;
 * `point` is the way the weapon's length runs from the fist to its head.
 * Times are clip seconds (the action's own clock, so attack speed scales
 * them). The sim lands a strike 5 ticks (200 ms) after the swing starts and
 * the hero's swing plays at 1.6x, so contact sits at 0.32 s.
 */
export interface SwingKey {
  t: number;
  hand: [number, number, number];
  point: [number, number, number];
  /** Degrees the chest turns about the spine (positive: toward the figure's left). */
  twist?: number;
  /** Degrees the chest leans forward. */
  lean?: number;
  /** The left fist of a one-handed fighter (the shield or the free hand), from the left shoulder in arm lengths. */
  off?: [number, number, number];
  /** How far the hips shift from where the clip has them, in leg lengths (x left, y up, z forward). */
  hips?: [number, number, number];
  /** How far each foot (left, right) slides forward of where it stood, in leg lengths: a step. */
  feet?: [number, number];
}

export type Swing = readonly SwingKey[];

/** Clip time at which the weapon meets the target. */
export const CONTACT = 0.32;

/**
 * How a kind of weapon is held and swung. `hold` is the stance while
 * standing and on the move; `swings` replace the arms of those attack clips.
 * A two-hander names where the left fist closes on the haft (`leftAt`, in
 * hand-bone units along the weapon's length from the right fist: negative
 * toward the butt) and how far up from the butt the right fist holds it.
 */
export interface WeaponStyle {
  hold?: SwingKey;
  swings: Partial<Record<ClipId, Swing>>;
  twoHanded?: { leftAt: number; rightFromButt: number };
}

const k = (t: number, hand: [number, number, number], point: [number, number, number], twist = 0, lean = 0): SwingKey => ({ t, hand, point, twist, lean });

type Body = Pick<SwingKey, "off" | "hips" | "feet">;

/**
 * Lay the body's part over a swing's keys: for each key between the first and
 * last (the ready stance, where the hips and feet are the clip's own), where
 * the off-hand goes and how the hips and feet move. `ready` is the off-hand at
 * the stance.
 */
const withBody = (swing: Swing, ready: Body, ...inner: Body[]): Swing =>
  swing.map((key, i) => ({ ...key, ...(i === 0 || i === swing.length - 1 ? ready : inner[i - 1]) }));

/** The shield or free fist held up before the left side, between blows. */
const GUARD: [number, number, number] = [0.3, -0.6, 0.4];

// --- One-handed blades -------------------------------------------------------

/** The sword at the ready: fist forward of the hip, point up and ahead. */
const SWORD_READY = k(0, [0.12, -0.62, 0.5], [0.05, 0.55, 1]);

/** Forehand diagonal: raised back over the right shoulder, cut down across to the left hip. */
const SWORD_DIAGONAL_PATH: Swing = [
  SWORD_READY,
  k(0.18, [-0.2, 0.25, 0.05], [-0.35, 0.55, -0.75], -28, -4),
  k(CONTACT, [0.22, -0.1, 0.85], [0.65, -0.05, 0.75], 8, 8),
  k(0.45, [0.4, -0.55, 0.6], [0.5, -0.75, 0.45], 26, 12),
  k(0.75, [0.15, -0.6, 0.55], [0.1, 0.35, 1], 8, 4),
  { ...SWORD_READY, t: 0.95 },
];

/**
 * The shield comes across to cover while the sword is raised, then pulls out
 * wide and back as the cut comes down across the body, the weight going from
 * the back foot onto a step with the left.
 */
const FOREHAND_BODY: Body[] = [
  { off: [-0.05, -0.4, 0.75], hips: [-0.03, -0.01, -0.06], feet: [0, 0] },
  { off: [0.55, -0.35, 0.15], hips: [0.02, -0.08, 0.1], feet: [0.2, 0] },
  { off: [0.65, -0.25, -0.05], hips: [0.04, -0.09, 0.12], feet: [0.22, 0] },
  { off: [0.4, -0.5, 0.3], hips: [0.01, -0.04, 0.05], feet: [0.1, 0] },
];
const SWORD_DIAGONAL = withBody(SWORD_DIAGONAL_PATH, { off: GUARD }, ...FOREHAND_BODY);

/** Backhand: wound across to the left, swept flat out to the right. */
const SWORD_BACKHAND_PATH: Swing = [
  SWORD_READY,
  k(0.18, [0.45, 0.05, 0.35], [0.7, 0.5, -0.3], 32, 0),
  k(CONTACT, [0.0, -0.18, 0.95], [-0.35, 0.02, 1], 0, 6),
  k(0.45, [-0.45, -0.25, 0.6], [-0.95, -0.1, 0.05], -30, 6),
  k(0.75, [-0.05, -0.55, 0.55], [-0.2, 0.45, 1], -8, 2),
  { ...SWORD_READY, t: 0.95 },
];

/**
 * While the sword winds across to the left the shield drops low and out of
 * its way; it comes back up as the blade sweeps out right, the weight going
 * onto the right foot as it steps across.
 */
const BACKHAND_BODY: Body[] = [
  { off: [0.4, -0.8, -0.15], hips: [0.04, -0.02, -0.02], feet: [0, 0] },
  { off: [0.3, -0.6, 0.3], hips: [-0.04, -0.07, 0.08], feet: [0, 0.16] },
  { off: [0.3, -0.45, 0.4], hips: [-0.05, -0.08, 0.08], feet: [0, 0.18] },
  { off: [0.4, -0.5, 0.25], hips: [-0.02, -0.03, 0.03], feet: [0, 0.08] },
];
const SWORD_BACKHAND = withBody(SWORD_BACKHAND_PATH, { off: GUARD }, ...BACKHAND_BODY);

/** Thrust: drawn back by the hip, driven straight ahead with the shoulder behind it. */
const SWORD_THRUST_PATH: Swing = [
  SWORD_READY,
  k(0.18, [-0.12, -0.5, -0.12], [0.05, 0.15, 1], -22, -4),
  k(CONTACT, [0.15, -0.22, 1.0], [0.08, 0.02, 1], 18, 12),
  k(0.45, [0.15, -0.24, 0.98], [0.08, 0.0, 1], 18, 12),
  k(0.75, [0.1, -0.55, 0.55], [0.05, 0.45, 1], 4, 4),
  { ...SWORD_READY, t: 0.95 },
];

/** A lunge: the shield covers while the blade draws back, then pulls to the hip as the left foot drives forward. */
const LUNGE_BODY: Body[] = [
  { off: [0.25, -0.45, 0.6], hips: [0, -0.02, -0.07], feet: [0, 0] },
  { off: [0.35, -0.75, -0.05], hips: [0, -0.11, 0.17], feet: [0.32, 0] },
  { off: [0.35, -0.75, -0.05], hips: [0, -0.11, 0.17], feet: [0.32, 0] },
  { off: [0.2, -0.6, 0.4], hips: [0, -0.04, 0.06], feet: [0.12, 0] },
];
const SWORD_THRUST = withBody(SWORD_THRUST_PATH, { off: GUARD }, ...LUNGE_BODY);

// --- One-handed axes -----------------------------------------------------------

const AXE_READY = k(0, [0.08, -0.68, 0.38], [0.02, 0.75, 0.65]);

/** The chop: the head raised behind the head, brought down hard in front, the body folding over it. */
const AXE_CHOP_PATH: Swing = [
  AXE_READY,
  k(0.18, [-0.15, 0.55, -0.02], [-0.1, 0.35, -1], -14, -8),
  k(CONTACT, [0.08, -0.12, 0.92], [0.0, 0.25, 1], 4, 14),
  k(0.45, [0.12, -0.62, 0.6], [0.0, -0.85, 0.5], 6, 22),
  k(0.75, [0.08, -0.65, 0.45], [0.02, 0.6, 0.8], 2, 6),
  { ...AXE_READY, t: 0.95 },
];

/** The chop drops the hips hard onto a step, the shield pulled down and out of the way. */
const AXE_CHOP = withBody(
  AXE_CHOP_PATH,
  { off: GUARD },
  { off: [0.05, -0.4, 0.7], hips: [0, 0.01, -0.06], feet: [0, 0] },
  { off: [0.4, -0.7, 0.05], hips: [0, -0.11, 0.1], feet: [0.2, 0] },
  { off: [0.45, -0.75, -0.05], hips: [0, -0.13, 0.12], feet: [0.22, 0] },
  { off: [0.2, -0.6, 0.45], hips: [0, -0.05, 0.05], feet: [0.1, 0] },
);

/** A rising-to-falling cut from high right to low left, the axe's head leading. */
const AXE_DIAGONAL_PATH: Swing = [
  AXE_READY,
  k(0.18, [-0.25, 0.3, 0.0], [-0.45, 0.5, -0.75], -30, -4),
  k(CONTACT, [0.2, -0.1, 0.85], [0.6, 0.0, 0.8], 8, 10),
  k(0.45, [0.45, -0.55, 0.45], [0.7, -0.65, -0.1], 28, 14),
  k(0.75, [0.12, -0.65, 0.45], [0.05, 0.6, 0.8], 6, 4),
  { ...AXE_READY, t: 0.95 },
];

const AXE_DIAGONAL = withBody(AXE_DIAGONAL_PATH, { off: GUARD }, ...FOREHAND_BODY);

// --- Knives -------------------------------------------------------------------

const KNIFE_READY = k(0, [0.15, -0.55, 0.6], [0.05, 0.3, 1]);

/** A quick jab low and forward. */
const KNIFE_STAB_PATH: Swing = [
  KNIFE_READY,
  k(0.14, [-0.05, -0.5, 0.15], [0.05, 0.2, 1], -18, 0),
  k(0.28, [0.2, -0.3, 1.0], [0.1, 0.05, 1], 16, 12),
  k(0.42, [0.2, -0.32, 0.95], [0.1, 0.0, 1], 16, 12),
  k(0.7, [0.15, -0.5, 0.65], [0.05, 0.3, 1], 4, 4),
  { ...KNIFE_READY, t: 0.9 },
];

const KNIFE_STAB = withBody(
  KNIFE_STAB_PATH,
  { off: GUARD },
  { off: [0.1, -0.45, 0.65], hips: [0, -0.02, -0.05], feet: [0, 0] },
  { off: [0.35, -0.7, 0], hips: [0, -0.07, 0.12], feet: [0.2, 0] },
  { off: [0.35, -0.7, 0], hips: [0, -0.07, 0.12], feet: [0.2, 0] },
  { off: [0.2, -0.6, 0.4], hips: [0, -0.03, 0.04], feet: [0.08, 0] },
);

/** A short slash across the body. */
const KNIFE_SLASH_PATH: Swing = [
  KNIFE_READY,
  k(0.16, [-0.25, -0.1, 0.45], [-0.6, 0.3, 0.75], -24, 0),
  k(0.3, [0.25, -0.25, 0.85], [0.75, -0.05, 0.65], 14, 8),
  k(0.44, [0.5, -0.45, 0.5], [0.8, -0.3, -0.1], 26, 8),
  k(0.7, [0.15, -0.55, 0.6], [0.05, 0.3, 1], 6, 2),
  { ...KNIFE_READY, t: 0.9 },
];

const KNIFE_SLASH = withBody(KNIFE_SLASH_PATH, { off: GUARD }, ...FOREHAND_BODY);

// --- Two-handed axes, hammers and greatswords ----------------------------------

/** Two-handed ready: the haft slanted up and forward from before the right hip, the head ahead of the right shoulder and clear of the face, the left fist low at the butt. */
const HEAVY_READY = k(0, [0.3, -0.62, 0.5], [-0.3, 0.6, 0.75]);

/** The overhead chop: lifted high over the head, brought straight down through the target, the back bending into it. */
const HEAVY_CHOP_PATH: Swing = [
  HEAVY_READY,
  k(0.2, [0.12, 0.55, -0.05], [0.05, 0.3, -1], -8, -10),
  k(CONTACT, [0.25, -0.15, 0.88], [0.0, 0.3, 1], 4, 16),
  k(0.46, [0.3, -0.6, 0.62], [0.0, -0.8, 0.55], 6, 24),
  k(0.78, [0.28, -0.6, 0.5], [-0.2, 0.65, 0.75], 2, 8),
  { ...HEAVY_READY, t: 0.98 },
];

/** Up onto the balls of the feet as the axe rises, then a step and the hips dropped hard under the blow. */
const HEAVY_CHOP = withBody(
  HEAVY_CHOP_PATH,
  {},
  { hips: [0, 0.02, -0.07], feet: [0, 0] },
  { hips: [0, -0.14, 0.12], feet: [0.24, 0] },
  { hips: [0, -0.17, 0.14], feet: [0.25, 0] },
  { hips: [0, -0.06, 0.05], feet: [0.12, 0] },
);

/** The sweep: wound back over the right shoulder, swung flat across in front, carried round to the left. */
const HEAVY_SWEEP_PATH: Swing = [
  HEAVY_READY,
  k(0.2, [-0.3, 0.05, 0.1], [-0.85, 0.35, -0.4], -42, -2),
  k(CONTACT, [0.15, -0.22, 0.85], [-0.25, 0.02, 1], 0, 8),
  k(0.46, [0.55, -0.3, 0.4], [0.9, -0.15, -0.25], 40, 10),
  k(0.78, [0.3, -0.6, 0.5], [-0.25, 0.6, 0.75], 8, 4),
  { ...HEAVY_READY, t: 0.98 },
];

/** The weight loads onto the right foot on the wind-up and is carried across onto a step with the left. */
const SWEEP_BODY: Body[] = [
  { hips: [-0.06, -0.04, -0.04], feet: [0, 0] },
  { hips: [0, -0.1, 0.06], feet: [0.16, 0] },
  { hips: [0.07, -0.1, 0.05], feet: [0.18, 0] },
  { hips: [0.02, -0.04, 0.02], feet: [0.08, 0] },
];
const HEAVY_SWEEP = withBody(HEAVY_SWEEP_PATH, {}, ...SWEEP_BODY);

// --- Spears and glaives ------------------------------------------------------

/** The spear levelled at the waist, point forward, the left fist well up the shaft. */
const SPEAR_READY = k(0, [0.05, -0.6, 0.2], [0.08, 0.18, 1]);

const SPEAR_THRUST_PATH: Swing = [
  SPEAR_READY,
  k(0.18, [-0.08, -0.55, -0.18], [0.06, 0.15, 1], -20, -4),
  k(CONTACT, [0.2, -0.35, 0.75], [0.08, 0.05, 1], 22, 12),
  k(0.46, [0.2, -0.36, 0.72], [0.08, 0.04, 1], 22, 12),
  k(0.78, [0.06, -0.58, 0.25], [0.08, 0.16, 1], 4, 3),
  { ...SPEAR_READY, t: 0.98 },
];

const SPEAR_THRUST = withBody(
  SPEAR_THRUST_PATH,
  {},
  { hips: [0, -0.02, -0.08], feet: [0, 0] },
  { hips: [0, -0.12, 0.18], feet: [0.34, 0] },
  { hips: [0, -0.12, 0.18], feet: [0.34, 0] },
  { hips: [0, -0.04, 0.06], feet: [0.12, 0] },
);

/** A low sweeping cut with the blade end, right to left. */
const SPEAR_SWEEP_PATH: Swing = [
  SPEAR_READY,
  k(0.2, [-0.25, -0.35, 0.2], [-0.8, 0.1, 0.6], -35, 0),
  k(CONTACT, [0.1, -0.4, 0.6], [0.2, -0.05, 1], 0, 8),
  k(0.46, [0.4, -0.45, 0.35], [0.95, -0.1, 0.25], 35, 8),
  k(0.78, [0.06, -0.58, 0.22], [0.1, 0.16, 1], 6, 3),
  { ...SPEAR_READY, t: 0.98 },
];

const SPEAR_SWEEP = withBody(SPEAR_SWEEP_PATH, {}, ...SWEEP_BODY);

export type WeaponKind = "sword" | "axe" | "knife" | "heavy" | "spear";

export const WEAPON_STYLES: Record<WeaponKind, WeaponStyle> = {
  sword: { hold: SWORD_READY, swings: { attackDiagonal1h: SWORD_DIAGONAL, attack1h: SWORD_BACKHAND, attackStab1h: SWORD_THRUST } },
  axe: { hold: AXE_READY, swings: { attackChop1h: AXE_CHOP, attackDiagonal1h: AXE_DIAGONAL } },
  knife: { hold: KNIFE_READY, swings: { attackStab1h: KNIFE_STAB, attackDiagonal1h: KNIFE_SLASH } },
  heavy: { hold: HEAVY_READY, swings: { attackChop: HEAVY_CHOP, attackSlice: HEAVY_SWEEP }, twoHanded: { leftAt: -0.3, rightFromButt: 0.42 } },
  spear: { hold: SPEAR_READY, swings: { attackStab2h: SPEAR_THRUST, attackSlice: SPEAR_SWEEP }, twoHanded: { leftAt: 0.42, rightFromButt: 0.25 } },
};

/** The swings a style draws from, for the hero's attack pool. */
export function styleSwings(style: WeaponStyle): ClipId[] {
  return Object.keys(style.swings) as ClipId[];
}

const smooth = (x: number) => x * x * (3 - 2 * x);

/** The key where the weapon meets the target: the inner key nearest CONTACT. */
export function strikeKey(swing: Swing): number {
  let best = -1;
  for (let i = 1; i < swing.length - 1; i++) {
    if (best < 0 || Math.abs(swing[i]!.t - CONTACT) < Math.abs(swing[best]!.t - CONTACT)) best = i;
  }
  return best;
}

/**
 * A swing's pose at clip time t: fist place and weapon direction eased between
 * keys, the turns too. Each move settles into its key, except the blow: it
 * speeds up into the strike key and slows only after it, so the weapon is
 * moving fastest where it hits rather than stopping on the target.
 */
export interface SwingPose {
  hand: THREE.Vector3;
  point: THREE.Vector3;
  twist: number;
  lean: number;
  /** The off-hand's place, or null where the swing leaves it to the clip. */
  off: THREE.Vector3 | null;
  hips: THREE.Vector3;
  feet: [number, number];
}

export function sampleSwing(swing: Swing, t: number): SwingPose {
  const last = swing[swing.length - 1]!;
  const strike = strikeKey(swing);
  let i = 0;
  while (i < swing.length - 2 && t > swing[i + 1]!.t) i++;
  let a = swing[i]!;
  let b = swing[i + 1] ?? a;
  if (t >= last.t) a = b = last;
  const span = b.t - a.t;
  const x = span > 1e-6 ? THREE.MathUtils.clamp((t - a.t) / span, 0, 1) : 0;
  const f = i + 1 === strike ? x * x : i === strike ? 1 - (1 - x) * (1 - x) : smooth(x);
  const hand = new THREE.Vector3(...a.hand).lerp(new THREE.Vector3(...b.hand), f);
  // Directions turn along the arc between them rather than cutting through the middle.
  const pa = new THREE.Vector3(...a.point).normalize();
  const pb = new THREE.Vector3(...b.point).normalize();
  const turn = new THREE.Quaternion().setFromUnitVectors(pa, pb);
  const point = pa.clone().applyQuaternion(new THREE.Quaternion().slerp(turn, f)).normalize();
  const offA = a.off ?? b.off;
  const offB = b.off ?? a.off;
  const fa = a.feet ?? [0, 0];
  const fb = b.feet ?? [0, 0];
  return {
    hand,
    point,
    twist: THREE.MathUtils.lerp(a.twist ?? 0, b.twist ?? 0, f),
    lean: THREE.MathUtils.lerp(a.lean ?? 0, b.lean ?? 0, f),
    off: offA && offB ? new THREE.Vector3(...offA).lerp(new THREE.Vector3(...offB), f) : null,
    hips: new THREE.Vector3(...(a.hips ?? [0, 0, 0])).lerp(new THREE.Vector3(...(b.hips ?? [0, 0, 0])), f),
    feet: [THREE.MathUtils.lerp(fa[0], fb[0], f), THREE.MathUtils.lerp(fa[1], fb[1], f)],
  };
}

/**
 * Which way the weapon's head (an axe's edge, a blade's cutting edge) faces at
 * clip time t: the way its tip is travelling, square to its length, once it
 * moves fast; at rest or in a slow wind-up, ahead and down from the length
 * (an axe at the ready shows its edge forward, a raised one its edge up and
 * back, ready to fall).
 */
export function edgeAt(swing: Swing, t: number): THREE.Vector3 {
  const tipAt = (time: number) => {
    const s = sampleSwing(swing, time);
    return s.hand.add(s.point);
  };
  const { point } = sampleSwing(swing, t);
  const square = (v: THREE.Vector3) => v.sub(point.clone().multiplyScalar(v.dot(point)));
  const rest = square(new THREE.Vector3(0, -0.4, 1));
  if (rest.lengthSq() < 1e-6) rest.copy(square(new THREE.Vector3(0, -1, 0)));
  rest.normalize();
  const dt = 0.03;
  const travel = square(tipAt(t + dt).sub(tipAt(t - dt)).divideScalar(2 * dt));
  const speed = travel.length();
  if (speed < 1e-6) return rest;
  const moving = THREE.MathUtils.smoothstep(speed, 1.5, 4);
  return rest.multiplyScalar(1 - moving).add(travel.normalize().multiplyScalar(moving)).normalize();
}
