import * as THREE from "three";

/**
 * Arms posed by the body instead of by the clip.
 *
 * Every Synty human animates from KayKit's chibi clips, whose short arms are
 * held out from a wide body: copied onto adult proportions the arms float
 * clear of the sides at rest and flail when running. The arm pose replaces
 * the clip's shoulders and elbows while the idle or the gait plays: it aims
 * each upper arm and forearm at a direction worked out in the torso's own
 * frame (x toward the figure's left, y up, z forward), and turns the bone
 * about that direction so the elbow bends the way an elbow bends.
 *
 * Nothing here knows a rig's bone frames. Each arm's rest direction and
 * elbow hinge are read off the bind pose (a T-pose with the palms down, where
 * an elbow folds the forearm forward), so the same numbers drive the Viking
 * rig and the dungeon rig alike. The wrists straighten to the bind pose's.
 */

/** How an arm hangs or swings, in degrees; `swing` and `elbowSwing` scale with the stride. */
export interface ArmPose {
  /** Out from the side, about the body's forward axis. */
  abduct: number;
  /** Forward of hanging straight down, about the body's side axis (negative: behind). */
  forward: number;
  /** How far the upper arm swings forward and back with the stride, either way of `forward`. */
  swing?: number;
  /** Elbow bend: 0 straight, 90 a right angle. */
  elbow: number;
  /** Extra bend at the front of the swing (less at the back). */
  elbowSwing?: number;
  /** The forearm angled in toward the body's midline as it comes up. */
  inward?: number;
  /** Degrees the chest turns about the spine per unit of swing (counter to the hips). */
  twist?: number;
  /** A slow breath's sway of the arms, degrees either way, over `BREATH_PERIOD`. */
  breathe?: number;
  /** Degrees a fist holding something bends at the wrist about the elbow's hinge (negative: its point dips). */
  wristHolding?: number;
}

export const BREATH_PERIOD = 4.2;

const rad = THREE.MathUtils.degToRad;

/** Upper arm and forearm directions and the elbow's hinge axis, in the torso frame. */
export interface ArmAim {
  upper: THREE.Vector3;
  fore: THREE.Vector3;
  hinge: THREE.Vector3;
}

/**
 * Where an arm points for a pose. `side` is +1 for the left arm (+x), -1 for
 * the right; `stride` runs -1 (arm at the back of its swing) to 1 (front);
 * `breath` -1 to 1.
 */
export function aimArm(pose: ArmPose, side: number, stride = 0, breath = 0): ArmAim {
  const abduct = rad(pose.abduct);
  const pitch = rad(pose.forward + (pose.swing ?? 0) * stride + (pose.breathe ?? 0) * breath);
  const bend = rad(Math.max(0, pose.elbow + (pose.elbowSwing ?? 0) * stride + (pose.breathe ?? 0) * 0.5 * breath));
  const upper = new THREE.Vector3(side * Math.sin(abduct), -Math.cos(abduct) * Math.cos(pitch), Math.cos(abduct) * Math.sin(pitch)).normalize();
  const inward = rad(pose.inward ?? 0);
  const ahead = new THREE.Vector3(-side * Math.sin(inward), 0, Math.cos(inward));
  const hinge = new THREE.Vector3().crossVectors(upper, ahead).normalize();
  const fore = upper.clone().applyAxisAngle(hinge, bend);
  return { upper, fore, hinge };
}

/**
 * The rotation that takes a bone's own direction and hinge (both in its local
 * frame) onto a world direction and hinge. The hinge is squared against the
 * direction first, so the two need not be exactly perpendicular.
 */
export function orientBone(localDir: THREE.Vector3, localHinge: THREE.Vector3, dir: THREE.Vector3, hinge: THREE.Vector3): THREE.Quaternion {
  const basis = (d: THREE.Vector3, h: THREE.Vector3) => {
    const x = d.clone().normalize();
    const z = h.clone().sub(x.clone().multiplyScalar(h.dot(x))).normalize();
    const y = new THREE.Vector3().crossVectors(z, x);
    return new THREE.Matrix4().makeBasis(x, y, z);
  };
  const from = basis(localDir, localHinge);
  const to = basis(dir, hinge);
  return new THREE.Quaternion().setFromRotationMatrix(to.multiply(from.transpose()));
}

/**
 * Two-bone reach: where the elbow goes so a hand at `b` past it lands on
 * `target`, from a shoulder at `shoulder` with an upper arm `a` long, bending
 * toward `pole` (the elbow's current place). A target out of reach is met at
 * full stretch along the line to it.
 */
export function solveElbow(
  shoulder: THREE.Vector3,
  a: number,
  b: number,
  target: THREE.Vector3,
  pole: THREE.Vector3,
): { elbow: THREE.Vector3; wrist: THREE.Vector3 } {
  const toTarget = target.clone().sub(shoulder);
  const reach = toTarget.length();
  const u = reach > 1e-6 ? toTarget.divideScalar(reach) : new THREE.Vector3(0, -1, 0);
  const d = THREE.MathUtils.clamp(reach, Math.abs(a - b) + 1e-4, (a + b) * 0.9995);
  const toPole = pole.clone().sub(shoulder);
  const side = toPole.sub(u.clone().multiplyScalar(toPole.dot(u)));
  if (side.lengthSq() < 1e-10) side.set(0, 0, -1).sub(u.clone().multiplyScalar(-u.z));
  side.normalize();
  const cosA = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  const elbow = shoulder.clone().add(u.clone().multiplyScalar(a * cosA)).add(side.multiplyScalar(a * sinA));
  return { elbow, wrist: shoulder.clone().add(u.multiplyScalar(d)) };
}

/** Running arm phase from the thighs: +1 when the right thigh is furthest forward (the left arm's front). */
export function strideFromThighs(pitchL: number, pitchR: number, amplitude: number): number {
  if (amplitude <= 1e-6) return 0;
  return THREE.MathUtils.clamp((pitchR - pitchL) / amplitude, -1, 1);
}

/**
 * How much of a held piece's haft is free for the other hand, each way along
 * its length (+Y) from the grip at the origin: up to where the head (a blade's
 * guard, an axe's head) or down to where the butt (a pommel, the haft's end)
 * starts. The haft is the thin part: the head starts at the first slice of the
 * length that is markedly wider than the piece is at the grip.
 */
export function haftReach(points: readonly THREE.Vector3[], slice = 0.02): { up: number; down: number } {
  if (points.length === 0) return { up: 0, down: 0 };
  const bins = new Map<number, number>();
  let top = -Infinity;
  let bottom = Infinity;
  for (const p of points) {
    const k = Math.round(p.y / slice);
    bins.set(k, Math.max(bins.get(k) ?? 0, Math.hypot(p.x, p.z)));
    top = Math.max(top, p.y);
    bottom = Math.min(bottom, p.y);
  }
  // The haft's thickness: the slimmest slice near the grip.
  let grip = Infinity;
  for (let k = -3; k <= 3; k++) {
    const r = bins.get(k);
    if (r !== undefined) grip = Math.min(grip, r);
  }
  if (!Number.isFinite(grip)) return { up: Math.max(0, top), down: Math.max(0, -bottom) };
  const wide = Math.max(grip * 2.2, grip + 0.03);
  const free = (dir: 1 | -1, end: number) => {
    for (let k = dir * 3; Math.abs(k * slice) <= Math.abs(end) + slice; k += dir) {
      const r = bins.get(k);
      if (r !== undefined && r > wide) return Math.max(0, Math.abs(k * slice) - slice);
    }
    return Math.abs(end);
  };
  return { up: top > 0 ? free(1, top) : 0, down: bottom < 0 ? free(-1, bottom) : 0 };
}
