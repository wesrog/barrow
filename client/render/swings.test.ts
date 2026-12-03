import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { edgeAt, sampleSwing, strikeKey, styleSwings, type Swing, WEAPON_STYLES } from "./swings";

const v = (a: readonly number[]) => new THREE.Vector3(a[0], a[1], a[2]);

describe("sampleSwing", () => {
  const swing: Swing = [
    { t: 0, hand: [0, 0, 0], point: [0, 1, 0], twist: 0, lean: 0 },
    { t: 1, hand: [1, 0, 0], point: [0, 0, 1], twist: 20, lean: 10 },
  ];

  test("lands on each key at its time and holds the last one after", () => {
    expect(sampleSwing(swing, 0).hand.x).toBeCloseTo(0);
    expect(sampleSwing(swing, 1).point.z).toBeCloseTo(1);
    expect(sampleSwing(swing, 5).twist).toBeCloseTo(20);
  });

  test("eases in and out, and turns the weapon along the arc between directions", () => {
    const mid = sampleSwing(swing, 0.5);
    expect(mid.hand.x).toBeCloseTo(0.5);
    expect(mid.point.length()).toBeCloseTo(1);
    expect(mid.point.y).toBeCloseTo(Math.SQRT1_2);
    expect(mid.point.z).toBeCloseTo(Math.SQRT1_2);
    expect(sampleSwing(swing, 0.1).hand.x).toBeLessThan(0.1);
  });

  test("speeds into the strike key and slows only after it", () => {
    const blow: Swing = [
      { t: 0, hand: [0, 0, 0], point: [0, 1, 0] },
      { t: 0.3, hand: [1, 0, 0], point: [0, 1, 0] },
      { t: 0.6, hand: [2, 0, 0], point: [0, 1, 0] },
    ];
    expect(strikeKey(blow)).toBe(1);
    const speed = (t: number) => (sampleSwing(blow, t + 0.005).hand.x - sampleSwing(blow, t - 0.005).hand.x) / 0.01;
    expect(speed(0.29)).toBeGreaterThan(speed(0.1));
    expect(speed(0.31)).toBeGreaterThan(speed(0.5));
    expect(speed(0.31)).toBeGreaterThan(3);
  });
});

describe("edgeAt", () => {
  test("faces the way the tip travels at speed, square to the length", () => {
    // A blade pointing forward swung fast from the figure's right to its left.
    const sweep: Swing = [
      { t: 0, hand: [0, 0, 0], point: [-1, 0, 0.2] },
      { t: 0.2, hand: [0, 0, 0], point: [1, 0, 0.2] },
    ];
    const edge = edgeAt(sweep, 0.1);
    expect(edge.dot(sampleSwing(sweep, 0.1).point)).toBeCloseTo(0);
    expect(edge.x).toBeGreaterThan(0.9);
  });

  test("at rest shows the edge ahead and down, square to the length", () => {
    const still: Swing = [{ t: 0, hand: [0, 0, 0], point: [0, 1, 0] }];
    const edge = edgeAt(still, 0);
    expect(edge.z).toBeGreaterThan(0.99);
  });
});

describe("weapon styles", () => {
  test("every swing starts and ends at the kind's ready stance, with time running forward", () => {
    for (const style of Object.values(WEAPON_STYLES)) {
      for (const id of styleSwings(style)) {
        const swing = style.swings[id]!;
        for (let i = 1; i < swing.length; i++) expect(swing[i]!.t).toBeGreaterThan(swing[i - 1]!.t);
        if (style.hold) {
          expect(v(swing[0]!.hand).distanceTo(v(style.hold.hand))).toBeLessThan(1e-6);
          expect(v(swing[swing.length - 1]!.hand).distanceTo(v(style.hold.hand))).toBeLessThan(1e-6);
        }
      }
    }
  });

  test("one-handed swings place the off-hand all the way through; two-handers leave it on the haft", () => {
    for (const style of Object.values(WEAPON_STYLES)) {
      for (const id of styleSwings(style)) {
        for (const key of style.swings[id]!) expect(key.off === undefined).toBe(style.twoHanded !== undefined);
      }
    }
  });

  test("every swing steps into the blow with the hips dropped, and settles back to the clip's stance", () => {
    for (const style of Object.values(WEAPON_STYLES)) {
      for (const id of styleSwings(style)) {
        const swing = style.swings[id]!;
        const hit = sampleSwing(swing, swing[strikeKey(swing)]!.t);
        expect(Math.max(...hit.feet)).toBeGreaterThan(0.1);
        expect(hit.hips.y).toBeLessThan(-0.05);
        const end = sampleSwing(swing, swing[swing.length - 1]!.t);
        expect(end.hips.length()).toBe(0);
        expect(end.feet).toEqual([0, 0]);
      }
    }
  });

  test("the tip is moving fast as it strikes, faster than anywhere in the wind-up", () => {
    for (const style of Object.values(WEAPON_STYLES)) {
      for (const id of styleSwings(style)) {
        const swing = style.swings[id]!;
        const tip = (t: number) => {
          const s = sampleSwing(swing, t);
          return s.hand.add(s.point);
        };
        const speed = (t: number) => tip(t + 0.02).distanceTo(tip(t - 0.02)) / 0.04;
        const hit = swing[strikeKey(swing)]!.t;
        const windUp = Math.max(...[0.2, 0.4, 0.6, 0.8].map((f) => speed(swing[1]!.t * f)));
        expect(speed(hit - 0.01)).toBeGreaterThan(windUp);
        expect(speed(hit + 0.01)).toBeGreaterThan(windUp * 0.5);
      }
    }
  });
});
