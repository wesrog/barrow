import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { aimArm, haftReach, orientBone, solveElbow, strideFromThighs } from "./armPose";

const close = (a: THREE.Vector3, b: THREE.Vector3, digits = 5) => {
  expect(a.x).toBeCloseTo(b.x, digits);
  expect(a.y).toBeCloseTo(b.y, digits);
  expect(a.z).toBeCloseTo(b.z, digits);
};

describe("aimArm", () => {
  test("a relaxed arm hangs down, a little out to its own side, the forearm a little forward", () => {
    for (const side of [1, -1]) {
      const { upper, fore } = aimArm({ abduct: 10, forward: 0, elbow: 15 }, side);
      expect(upper.y).toBeLessThan(-0.95);
      expect(Math.sign(upper.x)).toBe(side);
      expect(upper.z).toBeCloseTo(0);
      // The elbow folds the forearm forward, never sideways or back.
      expect(fore.z).toBeGreaterThan(0.2);
      expect(fore.angleTo(upper)).toBeCloseTo(THREE.MathUtils.degToRad(15));
    }
  });

  test("a running arm swings forward and back with the stride, the elbow near a right angle", () => {
    const pose = { abduct: 12, forward: -8, swing: 34, elbow: 88, elbowSwing: 10, inward: 20 };
    const front = aimArm(pose, 1, 1);
    const back = aimArm(pose, 1, -1);
    expect(front.upper.z).toBeGreaterThan(0.3);
    expect(back.upper.z).toBeLessThan(-0.5);
    // Forearms come up ahead of the elbow at both ends, and turn in toward the midline.
    for (const aim of [front, back]) {
      expect(aim.fore.z).toBeGreaterThan(0.5);
      expect(aim.fore.x).toBeLessThan(0);
    }
    expect(THREE.MathUtils.radToDeg(front.fore.angleTo(front.upper))).toBeCloseTo(98);
    expect(THREE.MathUtils.radToDeg(back.fore.angleTo(back.upper))).toBeCloseTo(78);
  });
});

describe("orientBone", () => {
  test("lays a T-posed arm's direction and elbow hinge onto the targets", () => {
    // A left upper arm in a T-pose: along +X, the elbow folding the forearm toward +Z (hinge -Y).
    const localDir = new THREE.Vector3(1, 0, 0);
    const localHinge = new THREE.Vector3(0, -1, 0);
    const { upper, hinge } = aimArm({ abduct: 10, forward: 20, elbow: 30 }, 1);
    const q = orientBone(localDir, localHinge, upper, hinge);
    close(localDir.clone().applyQuaternion(q), upper);
    close(localHinge.clone().applyQuaternion(q), hinge);
  });
});

describe("solveElbow", () => {
  test("puts the wrist on a reachable target, keeping both bone lengths, bending toward the pole", () => {
    const shoulder = new THREE.Vector3(0, 1.4, 0);
    const target = new THREE.Vector3(0.1, 1.1, 0.35);
    const pole = new THREE.Vector3(0.2, 1.1, -0.2);
    const { elbow, wrist } = solveElbow(shoulder, 0.3, 0.28, target, pole);
    close(wrist, target);
    expect(elbow.distanceTo(shoulder)).toBeCloseTo(0.3);
    expect(elbow.distanceTo(wrist)).toBeCloseTo(0.28);
    // The elbow sits on the pole's side of the shoulder-target line.
    const line = target.clone().sub(shoulder).normalize();
    const off = (p: THREE.Vector3) => p.clone().sub(shoulder).sub(line.clone().multiplyScalar(p.clone().sub(shoulder).dot(line)));
    expect(off(elbow).dot(off(pole))).toBeGreaterThan(0);
  });

  test("meets an out-of-reach target at full stretch along the line to it", () => {
    const shoulder = new THREE.Vector3();
    const { elbow, wrist } = solveElbow(shoulder, 0.3, 0.3, new THREE.Vector3(2, 0, 0), new THREE.Vector3(0.1, -0.1, 0));
    expect(wrist.x).toBeCloseTo(0.6, 2);
    expect(elbow.x).toBeCloseTo(0.3, 2);
  });
});

describe("strideFromThighs", () => {
  test("is +1 with the right thigh forward, -1 with the left, clamped", () => {
    expect(strideFromThighs(-0.4, 0.4, 0.8)).toBeCloseTo(1);
    expect(strideFromThighs(0.4, -0.4, 0.8)).toBeCloseTo(-1);
    expect(strideFromThighs(-1, 1, 0.8)).toBe(1);
    expect(strideFromThighs(0, 0, 0)).toBe(0);
  });
});

describe("haftReach", () => {
  /** A piece as rings of points: [from y, to y, radius] spans. */
  const piece = (spans: [number, number, number][]) => {
    const pts: THREE.Vector3[] = [];
    for (const [a, b, r] of spans) {
      for (let y = a; y <= b + 1e-9; y += 0.01) {
        for (let i = 0; i < 6; i++) pts.push(new THREE.Vector3(Math.cos(i) * r, y, Math.sin(i) * r));
      }
    }
    return pts;
  };

  test("an axe gripped near its butt has the haft up to the head free, little below", () => {
    const axe = piece([[-0.1, 0.7, 0.02], [0.7, 0.95, 0.2]]);
    const { up, down } = haftReach(axe);
    expect(up).toBeGreaterThan(0.62);
    expect(up).toBeLessThan(0.72);
    expect(down).toBeCloseTo(0.1, 1);
  });

  test("a sword gripped under its guard has no room above, the hilt below", () => {
    const sword = piece([[-0.22, -0.18, 0.04], [-0.18, 0.04, 0.02], [0.04, 0.08, 0.12], [0.08, 1.0, 0.05]]);
    const { up, down } = haftReach(sword);
    expect(up).toBeLessThan(0.05);
    expect(down).toBeGreaterThan(0.15);
  });
});
