import * as THREE from "three";
import { isTwoHanded, type Equipment } from "../../sim/character";
import { BASES } from "../../sim/items/bases";
import type { Item } from "../../sim/items/generate";
import type { Klass } from "../../sim/skills";
import {
  findNode,
  instantiateKit,
  cloneProp, kitMeshes, kitNode,
  type CharacterInstance,
  type GameAssets,
  type KitName,
  type Kits,
} from "./models";
import { applyGripAdjust, captureRestInverses, gripInto, heldModel, wearPiece, wornPlacement, type GripAdjust } from "./gear";
import {
  gaitSpeedRef,
  SYNTY_DUNGEON_RIG,
  SYNTY_GOBLIN_RIG,
  SYNTY_HUMAN_RIG,
  type BoneRole,
  type ClipId,
  type RigFamily,
  type RigSpec,
} from "./rigSpec";
import { makeMonsterRig as makeProceduralRig, type Rig } from "./rigs";
import { CONTACT, edgeAt, sampleSwing, styleSwings, WEAPON_STYLES, type Swing, type SwingKey, type SwingPose, type WeaponKind, type WeaponStyle } from "./swings";
import { aimArm, BREATH_PERIOD, haftReach, orientBone, solveElbow, strideFromThighs, type ArmAim, type ArmPose } from "./armPose";

/**
 * Animated-model rigs. Same Rig contract as the procedural ones:
 * animate(now, phase, speed) each frame; the fx system still owns group-level
 * transforms. The scene speaks in semantic ClipIds and bone roles; each model
 * family's RigSpec translates them, so a KayKit skeleton and a Synty goblin
 * are driven by the same calls.
 */

export interface ModelRig extends Rig {
  readonly family: RigFamily;
  /** Play a one-shot clip (attack, death, taunt), then return to locomotion. */
  oneShot(clip: ClipId, opts?: { hold?: boolean; timeScale?: number; cancelOnMove?: boolean; startAt?: number; endAt?: number }): void;
  /** Cancel a held one-shot (revive after a held death pose). */
  release(): void;
  /** The named bone for a role, if this rig has it. */
  bone(role: BoneRole): THREE.Object3D | null;
  /** Name of the clip playing now (the asset viewer and tests read it). */
  currentClip(): string | null;
  /** Every clip name this rig can play. */
  clipNames(): string[];
  /** One swing from a pool, never the one this rig picked last, so strings of attacks vary. */
  pick(pool: readonly ClipId[]): ClipId;
  /** Called once per footfall while the walk cycle plays, when set (the local hero's steps). */
  footfall?: () => void;
  /** Hold a stance clip (the crossbow raised) instead of the idle until `until` (performance.now ms),
   * playing it from `from` seconds on and never looping back before that; moving drops it at once. */
  holdStance(clip: ClipId, until: number, from?: number): void;
}

export interface HeroModelRig extends ModelRig {
  setEquipment(eq: Equipment): void;
  /** World position of the held weapon's far end (a crossbow's prod), or null empty-handed. */
  muzzle(): THREE.Vector3 | null;
  /** While a ranged clip plays: how far (radians, about the vertical) the held weapon's length
   * points off the body's facing, so the scene can turn the body until the barrel lines up
   * with the shot. Null otherwise. */
  aimOffset(): number | null;
  /** Clip for a basic attack with the current weapon: a different swing from the last where it has several. */
  attackClip(): ClipId;
}

/** Rarity shows as a faint wash of its colour over the piece's own texture, not a glow. */
const RARITY_GLOW: Record<string, number> = {
  magic: 0x5a78ff,
  rare: 0xe0c040,
  unique: 0xe08a30,
};

function applyRarityGlow(obj: THREE.Object3D, item: Item, intensity = 0.07): void {
  const glow = RARITY_GLOW[item.rarity];
  if (glow === undefined) return;
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshStandardMaterial) {
      child.material.emissive.setHex(glow);
      child.material.emissiveIntensity = intensity;
    }
  });
}

/** An arm the arm pose moves: its upper bone, elbow (the bone between it and the hand) and hand,
 * side +1 for the left, and each bone's direction and elbow hinge in its own frame at rest. */
interface PosedArm {
  upper: THREE.Object3D;
  elbow: THREE.Object3D;
  hand: THREE.Object3D;
  side: number;
  upperDir: THREE.Vector3;
  upperHinge: THREE.Vector3;
  foreDir: THREE.Vector3;
  foreHinge: THREE.Vector3;
  /** The wrist straight, as bound: the hand's rest rotation under the forearm. */
  handRest: THREE.Quaternion;
}

/** The bones the body pose moves, measured once in the bind pose. */
interface PosedBody {
  chest: THREE.Object3D | null;
  head: THREE.Object3D | null;
  /** The chest's rest rotation in the character group's frame: the torso frame is its turn from there. */
  chestRest: THREE.Quaternion;
  arms: PosedArm[];
  /** Each leg's thigh and shin bones (left, right), for reading the stride. */
  legs: [THREE.Object3D, THREE.Object3D][] | null;
  /** The hips, and each leg's thigh, shin and ankle (left, right), for stepping into a swing. */
  hips: THREE.Object3D | null;
  stance: { upper: THREE.Object3D; elbow: THREE.Object3D; hand: THREE.Object3D }[] | null;
  /** The bind pose's hips and feet in the character group's frame (places local to it, turns
   * relative to it), and a leg's length there: the stance a swing stands its own legs on. */
  bind: { hipsAt: THREE.Vector3; hipsQ: THREE.Quaternion; feet: { at: THREE.Vector3; q: THREE.Quaternion }[]; leg: number } | null;
}

/** What drives the held weapon and the body around it for a frame: a swing's pose, or the stance. */
type WeaponDrive = SwingPose & { edge: THREE.Vector3; w: number; swing: boolean };

/** How much of a swing's chest twist the hips take (the chest turns the rest on top of them). */
const HIP_TWIST_SHARE = 0.4;
/** How high a stepping foot lifts, in leg lengths, per leg length a second it slides. */
const STEP_LIFT = 0.06;
/**
 * The fighting stance a swing stands on, from the bind pose (feet under the
 * hips), in leg lengths in the body's frame: the left foot a little ahead and
 * the right behind, both a touch wider, and the hips let down so the knees are
 * soft rather than locked.
 */
const SWING_STANCE = { feet: [new THREE.Vector3(0.05, 0, 0.13), new THREE.Vector3(-0.05, 0, -0.11)], hipsDown: 0.05 };

/** Most the haft turns off the right fist's grip to lie toward the left palm (radians). */
const HAFT_TURN = THREE.MathUtils.degToRad(40);
/** Milliseconds a swing's hold on the weapon takes to let go once the clip after it takes over. */
const SWING_FADE = 180;
/** The least gap between the fists on a two-handed haft, in hand-bone units (about metres). */
const TWO_HAND_GAP = 0.13;

class AnimRig implements ModelRig {
  group: THREE.Group;
  readonly family: RigFamily;
  private inst: CharacterInstance;
  private spec: RigSpec;
  private lastNow: number | null = null;
  private current: THREE.AnimationAction | null = null;
  private oneShotUntil = 0;
  private stance: { name: string; until: number; from: number } | null = null;
  private idleName: string | undefined;
  private walkName: string | undefined;
  /** Cells per second at which the gait clip plays at 1x. */
  private walkRef: number;
  /** How the gait leans (radians), or null for upright as authored. */
  private walkLean: { lean: number; headUp: number } | null;
  /** Arm poses from the spec: at rest in the plain idle, on the move, and carrying a two-hander. */
  private arms: { idle: ArmPose | null; gait: ArmPose | null; carry: { l: ArmPose; r: ArmPose } | null; guard: ArmPose | null };
  /** The clip the arm pose's rest stance belongs to (the plain idle; a guard or combat stance keeps its own arms). */
  private plainIdle: string | undefined;
  private body: PosedBody | null = null;
  /** Bones moved after the mixer, with the clip's local rotations: put back before the next update,
   * since the mixer skips rewriting a bone whose keyed value has not changed. */
  private saved = new Map<THREE.Object3D, THREE.Quaternion>();
  private savedPos = new Map<THREE.Object3D, THREE.Vector3>();
  /** The stride's reach, tracked from the thighs, so the arm swing spans -1 to 1 at any clip. */
  private strideAmp = 0.5;
  /** A two-handed weapon in the right fist: the left hand closes on its haft, which runs free this
   * far up and down from the right fist (wrapper units) before the head or the butt. */
  private twoHand: { weapon: THREE.Object3D; up: number; down: number } | null = null;
  /** How the held weapon is carried and swung by its kind, and its swings by clip name. */
  private style: WeaponStyle | null = null;
  private styleSwings = new Map<string, Swing>();
  private static readonly bodyQ = new THREE.Quaternion();
  footfall?: () => void;
  /** Footfall detection: each shin's last world height and direction of travel. */
  private feet: { bone: THREE.Object3D; y: number; dy: number }[] | null = null;
  private static readonly footTmp = new THREE.Vector3();

  constructor(inst: CharacterInstance, spec: RigSpec, idle: ClipId, walk: ClipId) {
    this.inst = inst;
    this.spec = spec;
    this.family = spec.family;
    this.group = inst.group;
    this.idleName = this.clipName(idle) ?? this.clipName("idle");
    // A family without the requested gait walks normally rather than freezing.
    this.walkName = this.clipName(walk) ?? this.clipName("walk");
    const gait = this.clipName(walk) ? walk : "walk";
    this.walkRef = gaitSpeedRef(spec, gait);
    const lean = spec.gaitPose?.[gait];
    const rad = THREE.MathUtils.degToRad;
    this.walkLean = lean ? { lean: rad(lean.lean ?? 0), headUp: lean.headUp ?? 0 } : null;
    this.arms = {
      idle: spec.armPose?.idle ?? null,
      gait: spec.armPose?.gait?.[gait] ?? null,
      carry: spec.armPose?.carry2h ?? null,
      guard: spec.armPose?.guard ?? null,
    };
    this.plainIdle = this.clipName("idle");
    // Measured now, before the first mixer update, while the skeleton stands in its bind pose.
    if (spec.armPose || this.walkLean) this.body = this.measureBody();
    if (this.idleName) this.play(this.idleName);
  }

  private lastPick: ClipId | null = null;

  pick(pool: readonly ClipId[]): ClipId {
    // Only swings this rig can actually play (a missing one would stand still), then a fresh one if any.
    const playable = pool.filter((c) => this.clipName(c));
    const can = playable.length > 0 ? playable : pool;
    const fresh = can.length > 1 ? can.filter((c) => c !== this.lastPick) : can;
    const from = fresh.length > 0 ? fresh : can;
    const clip = from[Math.floor(Math.random() * from.length)]!;
    this.lastPick = clip;
    return clip;
  }

  /** Stand in another idle from now on (a two-handed guard); the next still frame fades to it. */
  setIdle(idle: ClipId): void {
    this.idleName = this.clipName(idle) ?? this.clipName("idle");
  }

  /** The first name for a semantic clip that this instance actually has. */
  private clipName(clip: ClipId): string | undefined {
    const choice = this.spec.clips[clip];
    if (!choice) return undefined;
    const names = Array.isArray(choice) ? choice : [choice];
    return names.find((n) => this.inst.actions.has(n));
  }

  currentClip(): string | null {
    return this.current?.getClip().name ?? null;
  }

  clipNames(): string[] {
    return [...this.inst.actions.keys()];
  }

  private play(name: string, fade = 0.18, loop = true, force = false): THREE.AnimationAction | null {
    const action = this.inst.actions.get(name);
    if (!action) return null;
    const restarting = this.current === action;
    if (restarting && !force) return action;
    action.reset();
    action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    action.clampWhenFinished = !loop;
    if (this.current && !restarting) {
      action.crossFadeFrom(this.current, fade, false);
    }
    action.play();
    this.current = action;
    return action;
  }

  private moveCancels = true;
  /** When moving may first cancel the one-shot (performance.now ms): not before an attack's blow lands. */
  private cancelFrom = 0;

  oneShot(clip: ClipId, opts: { hold?: boolean; timeScale?: number; cancelOnMove?: boolean; startAt?: number; endAt?: number } = {}): void {
    const name = this.clipName(clip);
    if (!name) return;
    // Force a restart so back-to-back identical attacks replay from the top.
    const action = this.play(name, 0.08, false, true);
    if (!action) return;
    action.timeScale = opts.timeScale ?? 1;
    this.moveCancels = !opts.hold && (opts.cancelOnMove ?? true);
    // `startAt` and `endAt` (seconds into the clip) trim a one-shot: KayKit's ranged
    // clips open by raising the weapon from a neutral pose and close by lowering it,
    // which a held stance would only undo again.
    const start = Math.min(opts.startAt ?? 0, action.getClip().duration);
    action.time = start;
    const end = opts.endAt !== undefined ? Math.min(opts.endAt, action.getClip().duration) : action.getClip().duration * 0.85;
    this.oneShotUntil = opts.hold ? Number.POSITIVE_INFINITY : performance.now() + (Math.max(0, end - start) / action.timeScale) * 1000;
    // The hero is often still easing out of a step when the swing arrives; a cancel then would
    // drop the swing in its first frames, leaving only its sound.
    this.cancelFrom = performance.now() + ((CONTACT + 0.12) / action.timeScale) * 1000;
  }

  release(): void {
    this.oneShotUntil = 0;
  }

  holdStance(clip: ClipId, until: number, from = 0): void {
    const name = this.clipName(clip);
    if (name) this.stance = { name, until, from };
  }

  bone(role: BoneRole): THREE.Object3D | null {
    return findNode(this.group, this.spec.bones[role]);
  }

  animate(now: number, _phase: number, speed: number): void {
    const dt = this.lastNow === null ? 1 / 60 : Math.min(0.1, (now - this.lastNow) / 1000);
    this.lastNow = now;
    // Running cancels an attack pose — feet beat frozen swings.
    if (this.oneShotUntil > 0 && this.oneShotUntil !== Number.POSITIVE_INFINITY && this.moveCancels && speed > 1.0 && now >= this.cancelFrom) {
      this.oneShotUntil = 0;
    }
    // Walking or running lowers a held stance; so does waiting it out.
    if (this.stance && (speed > 0.4 || now >= this.stance.until)) this.stance = null;
    if (now >= this.oneShotUntil) {
      this.oneShotUntil = 0;
      if (this.stance) {
        // Played once and held on its last frame: looping would wrap back through the
        // clip's opening raise (a lowered pose) and flick the weapon down mid-hold.
        const action = this.play(this.stance.name, 0.12, false);
        // Skip the opening raise.
        if (action && action.time < this.stance.from) action.time = this.stance.from;
      } else if (speed > 0.4 && this.walkName) {
        const action = this.play(this.walkName);
        if (action) action.timeScale = Math.max(0.6, Math.min(3, speed / this.walkRef));
      } else if (this.idleName) {
        this.play(this.idleName);
      }
    }
    this.restorePose();
    this.inst.mixer.update(dt);
    this.poseBody(now, dt);
    if (this.footfall) this.trackFootfalls(speed);
  }

  /** Turn a bone by a world-space rotation: world' = turn * world, so local' = parentWorld^-1 * turn * parentWorld * local. */
  private static turnInWorld(bone: THREE.Object3D, turn: THREE.Quaternion): void {
    const parentQ = bone.parent ? bone.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
    bone.quaternion.premultiply(parentQ.clone().invert().multiply(turn).multiply(parentQ));
    bone.updateWorldMatrix(false, true);
  }

  /** Give a bone a world rotation. */
  private static setWorld(bone: THREE.Object3D, q: THREE.Quaternion): void {
    const parentQ = bone.parent ? bone.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
    bone.quaternion.copy(parentQ.invert().multiply(q));
    bone.updateWorldMatrix(false, true);
  }

  /** A rotation about one of the body's own axes (the character group's), as a world-space turn. */
  private static bodyTurn(x: number, y: number, z: number, angle: number): THREE.Quaternion {
    return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(x, y, z).applyQuaternion(AnimRig.bodyQ), angle);
  }

  private static worldPos(o: THREE.Object3D): THREE.Vector3 {
    return o.getWorldPosition(new THREE.Vector3());
  }

  private static worldQ(o: THREE.Object3D): THREE.Quaternion {
    return o.getWorldQuaternion(new THREE.Quaternion());
  }

  /**
   * The bones the body pose moves, with each arm's rest direction and elbow
   * hinge in the bone's own frame. In the bind pose (a T-pose, palms down) an
   * elbow folds the forearm toward the body's front, so the hinge is the
   * arm's direction crossed with forward. Arms without an elbow bone between
   * shoulder and hand are left to the clip.
   */
  private measureBody(): PosedBody {
    this.group.updateWorldMatrix(true, true);
    const groupQ = AnimRig.worldQ(this.group);
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(groupQ);
    const local = (bone: THREE.Object3D, v: THREE.Vector3) => v.clone().applyQuaternion(AnimRig.worldQ(bone).invert()).normalize();
    const arms: PosedArm[] = [];
    for (const [upperRole, handRole, side] of [["upperArmL", "handL", 1], ["upperArmR", "handR", -1]] as const) {
      const upper = this.bone(upperRole);
      const hand = this.bone(handRole);
      if (!upper || !hand) continue;
      let elbow: THREE.Object3D = hand;
      while (elbow.parent && elbow.parent !== upper) elbow = elbow.parent;
      if (elbow.parent !== upper || elbow === hand) continue;
      const upperDir = AnimRig.worldPos(elbow).sub(AnimRig.worldPos(upper)).normalize();
      const foreDir = AnimRig.worldPos(hand).sub(AnimRig.worldPos(elbow)).normalize();
      const hinge = new THREE.Vector3().crossVectors(upperDir, forward);
      if (hinge.lengthSq() < 1e-6) continue;
      hinge.normalize();
      arms.push({
        upper,
        elbow,
        hand,
        side,
        upperDir: local(upper, upperDir),
        upperHinge: local(upper, hinge),
        foreDir: local(elbow, foreDir),
        foreHinge: local(elbow, hinge),
        handRest: hand.quaternion.clone(),
      });
    }
    const chest = this.bone("chest");
    const legs = ([["upperLegL", "lowerLegL"], ["upperLegR", "lowerLegR"]] as const).map(([t, s]) => [this.bone(t), this.bone(s)]);
    // The ankle: the shin's child bone that runs on to the foot.
    const stance = legs.map(([thigh, shin]) => {
      const ankle = shin?.children.find((c) => (c as THREE.Bone).isBone);
      return thigh && shin && ankle ? { upper: thigh, elbow: shin, hand: ankle } : null;
    });
    return {
      chest,
      head: this.bone("head"),
      chestRest: chest ? groupQ.clone().invert().multiply(AnimRig.worldQ(chest)) : new THREE.Quaternion(),
      arms,
      legs: legs.every(([t, s]) => t && s) ? (legs as [THREE.Object3D, THREE.Object3D][]) : null,
      hips: this.bone("hips"),
      stance: stance.every((l) => l) ? (stance as { upper: THREE.Object3D; elbow: THREE.Object3D; hand: THREE.Object3D }[]) : null,
      bind: this.measureStance(stance, groupQ),
    };
  }

  private measureStance(legs: ({ upper: THREE.Object3D; elbow: THREE.Object3D; hand: THREE.Object3D } | null)[], groupQ: THREE.Quaternion): PosedBody["bind"] {
    const hips = this.bone("hips");
    if (!hips || !legs.every((l) => l)) return null;
    const toGroupQ = (o: THREE.Object3D) => groupQ.clone().invert().multiply(AnimRig.worldQ(o));
    const local = (o: THREE.Object3D) => this.group.worldToLocal(AnimRig.worldPos(o));
    const leg = legs[0]!;
    return {
      hipsAt: local(hips),
      hipsQ: toGroupQ(hips),
      feet: legs.map((l) => ({ at: local(l!.hand), q: toGroupQ(l!.hand) })),
      leg: local(leg.upper).distanceTo(local(leg.elbow)) + local(leg.elbow).distanceTo(local(leg.hand)),
    };
  }

  /** Weight of a running action by clip name (a faded-out action keeps its last weight once dropped). */
  private weightOf(name: string | undefined): number {
    const action = name ? this.inst.actions.get(name) : undefined;
    return action?.isRunning() ? action.getEffectiveWeight() : 0;
  }

  /** Summed weight of the running clips whose names start with a prefix (a kind of swing). */
  private swingWeight(prefix: string): number {
    let w = 0;
    for (const [name, action] of this.inst.actions) {
      if (name.startsWith(prefix) && action.isRunning()) w += action.getEffectiveWeight();
    }
    return Math.min(1, w);
  }

  /** How much of the pose comes from clips that hold a two-hander in both hands. */
  private twoHandWeight(walkWeight: number): number {
    if (!this.twoHand) return 0;
    let w = walkWeight;
    const guard = this.clipName("idle2h");
    for (const [name, action] of this.inst.actions) {
      if ((name === guard || name.startsWith("2H_Melee")) && action.isRunning()) w += action.getEffectiveWeight();
    }
    return Math.min(1, w);
  }

  /** A thigh's swing forward of hanging straight down, in the body's frame (radians). */
  private static thighPitch([thigh, shin]: [THREE.Object3D, THREE.Object3D]): number {
    const dir = AnimRig.worldPos(shin).sub(AnimRig.worldPos(thigh)).applyQuaternion(AnimRig.bodyQ.clone().invert());
    return Math.atan2(dir.z, -dir.y);
  }

  private save(bone: THREE.Object3D): void {
    if (!this.saved.has(bone)) this.saved.set(bone, bone.quaternion.clone());
  }

  /**
   * Pose the body on top of the clip, as much as the clips it belongs to are
   * weighted in (so it fades with them into a swing). On the move the chest
   * leans into the stride with the head kept up, and turns a little against
   * the hips with each stride. The arms take the rig's arm pose: hanging at
   * rest in the plain idle, swinging with the opposite leg on the move (the
   * stride read off the thighs, so the arms keep time with any gait clip at
   * any speed), and carrying a two-hander across the body. Last, a two-handed
   * weapon is laid through both fists (see gripTwoHanded).
   */
  private poseBody(now: number, dt: number): void {
    const body = this.body;
    if (!body) return;
    const wGait = this.weightOf(this.walkName);
    const wIdle = this.idleName === this.plainIdle && this.arms.idle ? this.weightOf(this.plainIdle) : 0;
    // A styled one-hander's swings place the off-hand themselves.
    const wGuard = this.arms.guard && !this.twoHand && !this.style ? this.swingWeight("1H_Melee") : 0;
    const drive = this.weaponDrive(now, wGait);
    const wDrive = Math.min(1, drive.reduce((sum, d) => sum + d.w, 0));
    // A styled two-hander is held in both fists whenever its stance or a swing drives it.
    const w2h = this.style?.twoHanded ? wDrive : this.twoHandWeight(wGait);
    if (wGait <= 0 && wIdle <= 0 && w2h <= 0 && wGuard <= 0 && wDrive <= 0) return;
    this.group.updateWorldMatrix(true, true);
    this.group.getWorldQuaternion(AnimRig.bodyQ);

    // A swing steps and braces the legs under it before anything above the hips is posed.
    const swings = drive.filter((d) => d.swing);
    const wSwing = Math.min(1, swings.reduce((sum, d) => sum + d.w, 0));
    if (wSwing > 0) this.footwork(swings[0]!, wSwing);

    // The stride: +1 with the right thigh forward (the left arm's front), -1 the other way.
    let stride = 0;
    if (body.legs && wGait > 0) {
      const pl = AnimRig.thighPitch(body.legs[0]!);
      const pr = AnimRig.thighPitch(body.legs[1]!);
      this.strideAmp = Math.max(Math.abs(pr - pl), this.strideAmp * Math.exp(-dt * 0.8), 0.15);
      stride = strideFromThighs(pl, pr, this.strideAmp);
    }
    const carrying = this.twoHand !== null && this.arms.carry !== null;
    const gaitArm = (side: number) => (carrying ? (side > 0 ? this.arms.carry!.l : this.arms.carry!.r) : this.arms.gait);

    // About the side (+X) axis a positive turn tips an upright bone forward.
    const { chest, head } = body;
    const rad = THREE.MathUtils.degToRad;
    if (chest && (wGait > 0 || wDrive > 0)) {
      // A swing turns and bends the chest into the blow.
      const lean = (this.walkLean?.lean ?? 0) * wGait + rad(drive.reduce((sum, d) => sum + d.lean * d.w, 0));
      // The left arm coming forward brings the left shoulder with it: a turn to the right.
      // The hips took part of a swing's twist already (footwork).
      const swingTwist = drive.reduce((sum, d) => sum + d.twist * d.w * (d.swing && body.hips && body.stance ? 1 - HIP_TWIST_SHARE : 1), 0);
      const twist = -rad(gaitArm(-1)?.twist ?? 0) * stride * wGait + rad(swingTwist);
      if (lean !== 0 || twist !== 0) {
        this.save(chest);
        AnimRig.turnInWorld(chest, AnimRig.bodyTurn(1, 0, 0, lean).multiply(AnimRig.bodyTurn(0, 1, 0, twist)));
        if (head) {
          this.save(head);
          const headUp = this.walkLean?.headUp ?? 0;
          AnimRig.turnInWorld(head, AnimRig.bodyTurn(0, 1, 0, -twist).multiply(AnimRig.bodyTurn(1, 0, 0, -lean * headUp)));
        }
      }
    }

    // The torso's frame: the group's, turned as far as the chest has turned from rest.
    const torso = chest ? AnimRig.worldQ(chest).multiply(body.chestRest.clone().invert()) : AnimRig.bodyQ.clone();
    const breath = Math.sin(((now / 1000) * Math.PI * 2) / BREATH_PERIOD);
    if (wIdle + wGait + wGuard > 0) {
      const toWorld = (v: THREE.Vector3) => v.clone().applyQuaternion(torso);
      for (const arm of body.arms) {
        const poses: { aim: ArmAim; w: number; wrist: number }[] = [];
        const holding = this.attached[arm.side > 0 ? "l" : "r"] !== null;
        if (wIdle > 0 && this.arms.idle) poses.push({ aim: aimArm(this.arms.idle, arm.side, 0, breath), w: wIdle, wrist: holding ? this.arms.idle.wristHolding ?? 0 : 0 });
        const gp = gaitArm(arm.side);
        if (wGait > 0 && gp) poses.push({ aim: aimArm(gp, arm.side, arm.side > 0 ? stride : -stride), w: wGait, wrist: 0 });
        if (wGuard > 0 && arm.side > 0) poses.push({ aim: aimArm(this.arms.guard!, arm.side), w: wGuard, wrist: 0 });
        if (poses.length === 0) continue;
        // Blend the poses by weight, then over the clip by their total.
        const total = Math.min(1, poses.reduce((sum, p) => sum + p.w, 0));
        const blend = (pick: (aim: ArmAim) => THREE.Quaternion) => {
          const q = pick(poses[0]!.aim);
          let sum = poses[0]!.w;
          for (const p of poses.slice(1)) {
            sum += p.w;
            q.slerp(pick(p.aim), p.w / sum);
          }
          return q;
        };
        this.save(arm.upper);
        this.save(arm.elbow);
        this.save(arm.hand);
        const upperQ = blend((aim) => orientBone(arm.upperDir, arm.upperHinge, toWorld(aim.upper), toWorld(aim.hinge)));
        AnimRig.setWorld(arm.upper, AnimRig.worldQ(arm.upper).slerp(upperQ, total));
        const foreQ = blend((aim) => orientBone(arm.foreDir, arm.foreHinge, toWorld(aim.fore), toWorld(aim.hinge)));
        AnimRig.setWorld(arm.elbow, AnimRig.worldQ(arm.elbow).slerp(foreQ, total));
        // The wrist straightens (KayKit's cocks the fist out from a chibi's short forearm), and a
        // fist with something in it at rest tips its point down toward the ground.
        arm.hand.quaternion.slerp(arm.handRest, total);
        arm.hand.updateWorldMatrix(false, true);
        const wrist = poses.reduce((sum, p) => sum + p.wrist * p.w, 0);
        if (wrist !== 0) AnimRig.turnInWorld(arm.hand, new THREE.Quaternion().setFromAxisAngle(toWorld(poses[0]!.aim.hinge), THREE.MathUtils.degToRad(wrist)));
      }
    }
    if (wDrive > 0) {
      // Blend what drives the weapon (the stance fading into a swing and back).
      const sum = drive.reduce((acc, d) => acc + d.w, 0);
      const mix = { hand: new THREE.Vector3(), point: new THREE.Vector3(), edge: new THREE.Vector3() };
      for (const d of drive) {
        mix.hand.addScaledVector(d.hand, d.w / sum);
        mix.point.addScaledVector(d.point, d.w / sum);
        mix.edge.addScaledVector(d.edge, d.w / sum);
      }
      this.driveWeapon(mix, wDrive);
      // The off-hand (a shield, a free fist) keeps out of the blade's way and balances the blow.
      const off = swings.find((d) => d.off);
      const armL = body.arms.find((a) => a.side > 0);
      if (off?.off && armL && !this.style?.twoHanded) {
        const shoulder = AnimRig.worldPos(armL.upper);
        const elbowAt = AnimRig.worldPos(armL.elbow);
        const length = elbowAt.distanceTo(shoulder) + AnimRig.worldPos(armL.hand).distanceTo(elbowAt);
        const target = shoulder.clone().add(off.off.clone().applyQuaternion(AnimRig.bodyQ).multiplyScalar(length));
        const handQ = AnimRig.worldQ(armL.hand);
        target.lerp(AnimRig.worldPos(armL.hand), 1 - wSwing);
        const pole = shoulder.clone().add(new THREE.Vector3(1, -0.6, -0.25).applyQuaternion(AnimRig.bodyQ).multiplyScalar(length));
        this.reach(armL, target, pole);
        // The shield keeps facing the way it faced in the guard.
        AnimRig.setWorld(armL.hand, handQ);
      }
    }
    const two = this.style?.twoHanded;
    if (two && w2h > 0) {
      const pole = body.arms.find((a) => a.side > 0);
      const at = pole ? AnimRig.worldPos(pole.upper).add(new THREE.Vector3(1, -0.6, -0.25).applyQuaternion(AnimRig.bodyQ)) : undefined;
      this.gripTwoHanded(w2h, two.leftAt, at);
    } else if (w2h > 0) this.gripTwoHanded(w2h);
  }

  /** Each foot's slide speed in the swing now (leg lengths a second), for lifting it as it steps. */
  private stepSpeed: [number, number] = [0, 0];

  /**
   * Stand the legs under a swing. The attack clips' legs were made for a chibi
   * and for their own arm motion, so under a styled swing they are replaced:
   * the hips stand where the bind pose has them, let down into SWING_STANCE,
   * then shift and drop where the swing's keys put them and turn with part of
   * its twist; each foot stands in the stance, steps forward by the key's step
   * and lifts as it moves. The legs reach for their feet with a two-bone solve,
   * the knees bending forward. Blended over the clip by `w`, so the stance
   * comes in and goes out with the swing.
   */
  private footwork(pose: { hips: THREE.Vector3; feet: [number, number]; twist: number }, w: number): void {
    const body = this.body;
    const hips = body?.hips;
    const legs = body?.stance;
    const bind = body?.bind;
    if (!hips || !legs || !bind || w <= 0) return;
    const group = this.group;
    const groupQ = AnimRig.worldQ(group);
    const unit = bind.leg;
    const inGroup = (v: THREE.Vector3) => group.localToWorld(v.clone());
    // Where the clip has the feet now, to blend from.
    const clipFeet = legs.map((leg) => ({ at: AnimRig.worldPos(leg.hand), q: AnimRig.worldQ(leg.hand) }));

    if (!this.savedPos.has(hips)) this.savedPos.set(hips, hips.position.clone());
    this.save(hips);
    const hipsAt = bind.hipsAt.clone().add(new THREE.Vector3(0, -SWING_STANCE.hipsDown, 0).add(pose.hips).multiplyScalar(unit));
    const hipsWorld = AnimRig.worldPos(hips).lerp(inGroup(hipsAt), w);
    if (hips.parent) hips.position.copy(hips.parent.worldToLocal(hipsWorld));
    const turn = THREE.MathUtils.degToRad(pose.twist * HIP_TWIST_SHARE);
    const hipsQ = groupQ.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn)).multiply(bind.hipsQ);
    AnimRig.setWorld(hips, AnimRig.worldQ(hips).slerp(hipsQ, w));

    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(groupQ);
    legs.forEach((leg, i) => {
      const lift = Math.min(0.08, this.stepSpeed[i]! * STEP_LIFT);
      const foot = bind.feet[i]!.at.clone().add(SWING_STANCE.feet[i]!.clone().add(new THREE.Vector3(0, lift, pose.feet[i]!)).multiplyScalar(unit));
      const target = clipFeet[i]!.at.lerp(inGroup(foot), w);
      const footQ = clipFeet[i]!.q.slerp(groupQ.clone().multiply(bind.feet[i]!.q), w);
      // The knee bends forward, out over the toes.
      const pole = AnimRig.worldPos(leg.elbow).addScaledVector(forward, unit);
      this.save(leg.upper);
      this.save(leg.elbow);
      this.save(leg.hand);
      this.reach(leg, target, pole);
      AnimRig.setWorld(leg.hand, footQ);
    });
  }

  /** The swing in progress, and the attack it faded out of. */
  private swingNow: { action: THREE.AnimationAction; swing: Swing; lostAt: number | null } | null = null;

  /**
   * What drives the held weapon this frame, each with its weight: the style's
   * swing for the attack clip playing (fading out over SWING_FADE once another
   * clip takes over), and a two-hander's stance while standing or on the move.
   */
  private weaponDrive(now: number, wGait: number): WeaponDrive[] {
    const out: WeaponDrive[] = [];
    const style = this.style;
    if (!style || !this.attached.r) return out;
    const cur = this.current;
    const swing = cur ? this.styleSwings.get(cur.getClip().name) : undefined;
    if (cur && swing && this.swingNow?.action !== cur) this.swingNow = { action: cur, swing, lostAt: null };
    const playing = this.swingNow;
    if (playing) {
      if (playing.action !== cur && playing.lostAt === null) playing.lostAt = now;
      const w = playing.lostAt === null ? playing.action.getEffectiveWeight() : 1 - (now - playing.lostAt) / SWING_FADE;
      if (w <= 0) this.swingNow = null;
      else {
        const s = sampleSwing(playing.swing, playing.action.time);
        out.push({ ...s, edge: edgeAt(playing.swing, playing.action.time), w: Math.min(1, w), swing: true });
        this.stepSpeed = [0, 1].map((i) => {
          const ahead = sampleSwing(playing.swing, playing.action.time + 0.03).feet[i]!;
          const behind = sampleSwing(playing.swing, playing.action.time - 0.03).feet[i]!;
          return Math.abs(ahead - behind) / 0.06;
        }) as [number, number];
      }
    }
    if (style.twoHanded && style.hold) {
      const w = Math.min(1, this.weightOf(this.idleName) + wGait) * (1 - Math.min(1, out[0]?.w ?? 0));
      if (w > 0) {
        const hold: Swing = [style.hold];
        out.push({ ...sampleSwing(hold, 0), edge: edgeAt(hold, 0), w, swing: false });
      }
    }
    return out;
  }

  /**
   * Both fists on a two-hander. KayKit's two-handed clips hold the left fist
   * further up the haft than the right, but on an adult's longer arms the
   * copied rotations leave it hanging off to one side. The haft keeps the
   * right fist's grip, turned part way toward the left palm when that fist is
   * already up the haft; then the left hand closes on the free part of the
   * haft (haftReach) as far from the right as the clip has it, at least
   * TWO_HAND_GAP, above the right fist where there is room (a long haft) and
   * below it where there is not (a sword's hilt under its guard),
   * its arm reaching there with a two-bone solve that keeps the elbow bent
   * the way the clip bent it, the fingers wrapping from the side they were on.
   */
  private gripTwoHanded(w: number, fixedAt?: number, pole?: THREE.Vector3): void {
    const two = this.twoHand;
    const body = this.body;
    const armL = body?.arms.find((a) => a.side > 0);
    const armR = body?.arms.find((a) => a.side < 0);
    if (!two || !armL || !armR || !two.weapon.parent) return;
    const grip = this.spec.grip;
    const palm = (hand: THREE.Object3D, slot: "l" | "r") => hand.localToWorld(new THREE.Vector3(...grip[slot].position));
    const unit = armR.hand.getWorldScale(new THREE.Vector3()).x;
    const weaponAxis = () => new THREE.Vector3(0, 1, 0).applyQuaternion(AnimRig.worldQ(two.weapon)).normalize();

    // Turn the haft toward the left palm when the clip already has that fist further along it
    // (a turn of at most HAFT_TURN), so the weapon rides in both hands rather than one.
    const a0 = weaponAxis();
    const between = palm(armL.hand, "l").sub(palm(armR.hand, "r"));
    const apart = between.length() / unit;
    const longHaft = two.up * two.weapon.getWorldScale(new THREE.Vector3()).y >= (TWO_HAND_GAP + 0.05) * unit;
    if (fixedAt === undefined && longHaft && between.dot(a0) > 0 && apart > 0.08) {
      const toward = between.normalize();
      const angle = Math.min(a0.angleTo(toward), HAFT_TURN);
      const turnAxis = new THREE.Vector3().crossVectors(a0, toward);
      if (turnAxis.lengthSq() > 1e-8) {
        const lay = THREE.MathUtils.smoothstep(apart, 0.08, 0.2) * w;
        this.save(armR.hand);
        AnimRig.setWorld(armR.hand, new THREE.Quaternion().setFromAxisAngle(turnAxis.normalize(), angle * lay).multiply(AnimRig.worldQ(armR.hand)));
      }
    }

    // Where the left palm closes on it.
    const axis = weaponAxis();
    const scale = two.weapon.getWorldScale(new THREE.Vector3()).y;
    const palmR = palm(armR.hand, "r");
    const proj = palm(armL.hand, "l").sub(palmR).dot(axis);
    const minGap = TWO_HAND_GAP * unit;
    const half = 0.05 * unit;
    const room = { up: two.up * scale - half, down: two.down * scale - half };
    // The left fist goes on the free haft a hand or more from the right: on the side the clip has
    // it if there is room there (KayKit's hold it above), otherwise on the other (below a sword's guard).
    const fits = (side: "up" | "down") => room[side] >= minGap;
    const side = fits(proj >= 0 ? "up" : "down") ? (proj >= 0 ? "up" : "down") : fits("up") ? "up" : fits("down") ? "down" : "up";
    const at =
      fixedAt !== undefined
        ? fixedAt * unit
        : side === "up"
          ? THREE.MathUtils.clamp(proj, minGap, Math.max(minGap, room.up))
          : -THREE.MathUtils.clamp(-proj, minGap, Math.max(minGap, room.down));
    const target = palmR.add(axis.clone().multiplyScalar(at));

    // The left hand's turn: the haft along the grip's length axis, the fingers where they were.
    const lengthL = new THREE.Vector3(0, 1, 0).applyEuler(new THREE.Euler(...grip.l.rotation));
    const fingersL = new THREE.Vector3(...grip.l.position).normalize();
    const fingersNow = fingersL.clone().applyQuaternion(AnimRig.worldQ(armL.hand));
    const handQ = orientBone(lengthL, fingersL, axis, fingersNow);
    const wristTarget = target.sub(new THREE.Vector3(...grip.l.position).multiplyScalar(unit).applyQuaternion(handQ));
    const wrist = AnimRig.worldPos(armL.hand);
    wristTarget.lerp(wrist, 1 - w);

    // Reach for it.
    this.reach(armL, wristTarget, pole ?? AnimRig.worldPos(armL.elbow));
    AnimRig.setWorld(armL.hand, AnimRig.worldQ(armL.hand).slerp(handQ, w));
  }

  /**
   * Bend an arm so its wrist lands on a target (or as near as it reaches), the
   * elbow toward `pole`: the upper arm and forearm each swing the shortest way
   * onto the solved line, keeping the twist they had.
   */
  private reach(arm: { upper: THREE.Object3D; elbow: THREE.Object3D; hand: THREE.Object3D }, wristTarget: THREE.Vector3, pole: THREE.Vector3): void {
    const shoulder = AnimRig.worldPos(arm.upper);
    const elbowAt = AnimRig.worldPos(arm.elbow);
    const wrist = AnimRig.worldPos(arm.hand);
    const solved = solveElbow(shoulder, elbowAt.distanceTo(shoulder), wrist.distanceTo(elbowAt), wristTarget, pole);
    this.save(arm.upper);
    this.save(arm.elbow);
    this.save(arm.hand);
    AnimRig.turnInWorld(arm.upper, new THREE.Quaternion().setFromUnitVectors(elbowAt.clone().sub(shoulder).normalize(), solved.elbow.clone().sub(shoulder).normalize()));
    const elbowNow = AnimRig.worldPos(arm.elbow);
    AnimRig.turnInWorld(arm.elbow, new THREE.Quaternion().setFromUnitVectors(AnimRig.worldPos(arm.hand).sub(elbowNow).normalize(), solved.wrist.clone().sub(elbowNow).normalize()));
  }

  /**
   * Carry the weapon in the right fist along a style's path (see swings.ts):
   * the fist goes where the key puts it, measured from the right shoulder in
   * arm lengths in the body's frame, the weapon's length points the key's way
   * with its head (edge) facing where the tip is travelling, and the arm
   * reaches there with the elbow out and down. Weighted over the clip's arm.
   */
  private driveWeapon(pose: { hand: THREE.Vector3; point: THREE.Vector3; edge: THREE.Vector3 }, w: number): void {
    const armR = this.body?.arms.find((a) => a.side < 0);
    const weapon = this.attached.r;
    if (!armR || !weapon || w <= 0) return;
    const toWorld = (v: THREE.Vector3) => v.clone().applyQuaternion(AnimRig.bodyQ);
    const shoulder = AnimRig.worldPos(armR.upper);
    const elbowAt = AnimRig.worldPos(armR.elbow);
    const length = elbowAt.distanceTo(shoulder) + AnimRig.worldPos(armR.hand).distanceTo(elbowAt);
    const grip = shoulder.clone().add(toWorld(pose.hand).multiplyScalar(length));
    // The weapon's frame: its length up +Y, its head (rolled to the fingers, -X) along the edge.
    const y = toWorld(pose.point).normalize();
    const edge = toWorld(pose.edge);
    const x = edge.sub(y.clone().multiplyScalar(edge.dot(y))).negate();
    if (x.lengthSq() < 1e-8) x.set(1, 0, 0).applyQuaternion(AnimRig.bodyQ);
    x.normalize();
    const z = new THREE.Vector3().crossVectors(x, y).normalize();
    x.crossVectors(y, z);
    const weaponQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    const handQ = weaponQ.multiply(weapon.quaternion.clone().invert());
    const handScale = armR.hand.getWorldScale(new THREE.Vector3());
    const wristTarget = grip.sub(weapon.position.clone().multiply(handScale).applyQuaternion(handQ));
    wristTarget.lerp(AnimRig.worldPos(armR.hand), 1 - w);
    // The elbow out to the side and down, a little back: where it rides through a swing.
    const pole = shoulder.clone().add(toWorld(new THREE.Vector3(-1, -0.6, -0.25)).multiplyScalar(length));
    this.reach(armR, wristTarget, pole);
    AnimRig.setWorld(armR.hand, AnimRig.worldQ(armR.hand).slerp(handQ, w));
  }

  /** Hold and swing a held weapon by its kind (swings.ts), or by the clips (null). */
  setWeaponStyle(style: WeaponStyle | null): void {
    this.style = style;
    this.styleSwings = new Map();
    if (!style) return;
    for (const [id, swing] of Object.entries(style.swings) as [ClipId, Swing][]) {
      const name = this.clipName(id);
      if (name) this.styleSwings.set(name, swing);
    }
  }

  /** Put a two-handed weapon (held in the right fist) in both hands, or let go with the left (null). */
  setTwoHandGrip(weapon: THREE.Object3D | null): void {
    if (!weapon) {
      this.twoHand = null;
      return;
    }
    this.twoHand = { weapon, ...haftReach(heldPoints(weapon)) };
    if (!this.body) this.body = this.measureBody();
  }

  private restorePose(): void {
    for (const [bone, q] of this.saved) bone.quaternion.copy(q);
    this.saved.clear();
    for (const [bone, p] of this.savedPos) bone.position.copy(p);
    this.savedPos.clear();
  }

  /**
   * A footfall is the bottom of a shin's arc: its world height stops falling
   * and starts rising. Read straight off the posed bones after the mixer
   * update, so any walk clip at any time scale keeps the sound on the feet.
   * Only while the walk plays; standing still, nothing fires.
   */
  private trackFootfalls(speed: number): void {
    const walking = this.current !== null && this.current.getClip().name === this.walkName && speed > 0.4;
    if (!walking) {
      this.feet = null;
      return;
    }
    if (!this.feet) {
      const bones = [this.bone("lowerLegL"), this.bone("lowerLegR")].filter((b): b is THREE.Object3D => b !== null);
      this.feet = bones.map((bone) => ({ bone, y: Number.NaN, dy: 0 }));
    }
    this.group.updateWorldMatrix(true, true);
    for (const foot of this.feet) {
      const y = foot.bone.getWorldPosition(AnimRig.footTmp).y;
      if (!Number.isNaN(foot.y)) {
        const dy = y - foot.y;
        if (foot.dy < 0 && dy >= 0) this.footfall?.();
        if (dy !== 0) foot.dy = dy;
      }
      foot.y = y;
    }
  }

  private attached: { r: THREE.Object3D | null; l: THREE.Object3D | null } = { r: null, l: null };

  attach(slot: "r" | "l", obj: THREE.Object3D | null): void {
    const socket = slot === "r" ? this.inst.handSlotR : this.inst.handSlotL;
    if (!socket) return;
    // Remove only what we added: the sockets also hold the model's own skinned
    // props (round shield, bundled axes) that equipment toggles by visibility.
    this.attached[slot]?.removeFromParent();
    this.attached[slot] = obj;
    if (!obj) return;
    gripInto(socket, this.spec.grip[slot], obj);
  }
}

/** An animated rig over any character instance (the dev proxy figure builds one without the kits). */
export function makeAnimRig(inst: CharacterInstance, spec: RigSpec, idle: ClipId, walk: ClipId) {
  return new AnimRig(inst, spec, idle, walk);
}

/** Held caster orb: a flat-shaded sphere floating just above the fist. */
function makeOrbModel(): THREE.Group {
  const g = new THREE.Group();
  const orb = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.11, 1),
    flatMat(0x9db8d9, 0.4),
  );
  orb.castShadow = true;
  orb.position.y = -0.12;
  g.add(orb);
  return g;
}

function flatMat(color: number, roughness = 0.8): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, flatShading: true });
}

/** Swing pools: attacks draw from these so a fight doesn't loop one motion. */
export const ONE_HANDED_SWINGS: readonly ClipId[] = ["attack1h", "attackDiagonal1h", "attackChop1h"];
export const TWO_HANDED_SWINGS: readonly ClipId[] = ["attackSlice", "attackStab2h"];
export const UNARMED_SWINGS: readonly ClipId[] = ["attackUnarmed", "attackUnarmedB", "attackKick"];

/** Shared by both hero families: rarity glow on held weapons is a touch stronger than on armor. */
const WEAPON_GLOW = 0.08;

// ---------------------------------------------------------------------------
/** Whether an off-hand item is a caster orb (a shield-slot item that deals damage). */
function isOrb(item: Item): boolean {
  return BASES[item.baseId]!.dmgMin !== undefined;
}

/** The off-hand item that shows: a two-hander fills both hands, so the sim keeps
 * the shield slot empty beside one and anything stale in it (an old save) is inert. */
function visibleOffhand(eq: Equipment): Item | null {
  return eq.weapon && isTwoHanded(eq.weapon) ? null : eq.shield;
}

// ---------------------------------------------------------------------------
// Synty hero: a Viking Realm human on the goblin locomotion clips, dressed in
// Viking weapons, shields, and helmets from the kits.

/** Which Viking wears each class. */
const SYNTY_HERO_NODES: Record<Klass, string> = {
  warrior: "Warrior_Male_01",
  witch: "Leader_Female_01",
  ranger: "Warrior_Female_01",
};

/** Heroes stand 1.56 units in the scene (2.17 x 0.72, the height everything was
 * tuned against); Synty humans are authored 1.8 tall. */
const SYNTY_HERO_SCALE = (2.17 * 0.72) / 1.8;

/** Clip kits each Synty rig draws on, most wanted first (see rigSpec). */
export const CLIP_KITS = {
  human: ["goblin_kaykit_clips", "goblin_clips"],
  goblin: ["goblin_clips", "goblin_kaykit_clips"],
  dungeon: ["dungeon_kaykit_clips"],
} as const satisfies Record<string, readonly KitName[]>;
type SyntyRigName = keyof typeof CLIP_KITS;
export const RIG_SPECS: Record<SyntyRigName, RigSpec> = { human: SYNTY_HUMAN_RIG, goblin: SYNTY_GOBLIN_RIG, dungeon: SYNTY_DUNGEON_RIG };
/** Where each rig's held props come from; weapons are authored in the same conventions per pack. */
export const WEAPON_KITS: Record<SyntyRigName, KitName> = { human: "viking_weapons", goblin: "goblin_weapons", dungeon: "dungeon_weapons" };

/**
 * Weapon base id -> Synty weapon node. gear.ts measures each piece's authored
 * axis (Viking swords lie along +Z, most else along +Y) and turns it upright
 * before the grip applies, so the table only says which piece and how big.
 */
interface SyntyWeaponLook {
  kit: KitName;
  node: string;
  twoHanded: boolean;
  /** The basic swing: the flat one-handed slice unless a row asks for the chop; bows shoot. */
  swing?: "chop" | "slice" | "shoot";
  /** How it is held and swung (swings.ts): its own swings in place of the clips' arms. */
  kind?: WeaponKind;
  /** The hand that holds it: the right unless the row says left (a bow rides the left fist). */
  hand?: "l";
  /** Hand-tuned corrections on top of the grip (the viewer's grip tuner prints these):
   * `rest` for every clip but the ranged ones, `ranged` while a `*Ranged*` clip plays
   * (those hold the fist palm down, so a crossbow needs its own seat there). */
  adjust?: { rest?: GripAdjust; ranged?: GripAdjust };
  /** Where shots leave the piece, in the held wrapper's own frame (the viewer's grip tuner places it);
   * without one the far end of its length stands in. */
  muzzle?: [number, number, number];
  scale?: number;
  /** Shift along the upright axis, in hand units, so a piece pivoted mid-shaft
   * is held by its handle end (the wands are cut-down staves). */
  lift?: number;
}

/** The crossbow's seat and muzzle, tuned in the viewer's grip tuner. */
const CROSSBOW_MUZZLE: [number, number, number] = [0, -0.04, -0.015];
const CROSSBOW_ADJUST: SyntyWeaponLook["adjust"] = {
  rest: { rot: [0, -180, 0], pos: [-0.01, 0.055, -0.5], scale: 1.58 },
  ranged: { rot: [90, -109, -180], pos: [-0.825, 0.37, 0.07], scale: 1.58 },
};

const SYNTY_WEAPONS: Record<string, SyntyWeaponLook> = {
  rusted_blade: { kit: "viking_weapons", node: "Wep_Sword_02", twoHanded: false, kind: "sword" },
  kingsbane: { kit: "viking_weapons", node: "Wep_Sword_04", twoHanded: false, kind: "sword" },
  hatchet: { kit: "viking_weapons", node: "Wep_Axe_01", twoHanded: false, kind: "axe" },
  twin_fang: { kit: "viking_weapons", node: "Wep_Knife_01", twoHanded: false, kind: "knife" },
  war_maul: { kit: "viking_weapons", node: "Wep_Hammer_01", twoHanded: true, kind: "heavy" },
  grave_scythe: { kit: "viking_weapons", node: "Wep_Axe_04", twoHanded: true, kind: "heavy" },
  dire_flail: { kit: "viking_weapons", node: "Wep_Axe_02", twoHanded: true, kind: "heavy" },
  moon_glaive: { kit: "viking_weapons", node: "Wep_Spear_02", twoHanded: true, kind: "spear" },
  // crossbows: the POLYGON Bow and Crossbow pack's, in the right fist; a quarter turn
  // about the forearm levels it at the chest while the ranged clips play
  short_bow: { kit: "crossbow_weapons", node: "Wep_Crossbow_01", twoHanded: true, swing: "shoot", adjust: CROSSBOW_ADJUST, muzzle: CROSSBOW_MUZZLE, scale: 0.8 },
  hunting_bow: { kit: "crossbow_weapons", node: "Wep_Crossbow_01", twoHanded: true, swing: "shoot", adjust: CROSSBOW_ADJUST, muzzle: CROSSBOW_MUZZLE, scale: 0.85 },
  yew_longbow: { kit: "crossbow_weapons", node: "Wep_Crossbow_01", twoHanded: true, swing: "shoot", adjust: CROSSBOW_ADJUST, muzzle: CROSSBOW_MUZZLE, scale: 0.9 },
  horn_bow: { kit: "crossbow_weapons", node: "Wep_Crossbow_01", twoHanded: true, swing: "shoot", adjust: CROSSBOW_ADJUST, muzzle: CROSSBOW_MUZZLE, scale: 0.95 },
  gnarled_staff: { kit: "goblin_weapons", node: "Wep_Staff_02", twoHanded: true },
  ember_staff: { kit: "goblin_weapons", node: "Wep_Staff_02", twoHanded: true },
  wyrmwood_staff: { kit: "goblin_weapons", node: "Wep_Staff_02", twoHanded: true },
  // The wands: the Dungeon Pack's gem staff at two fifths, lifted so the hand
  // closes on its butt end and the gem rides above the fist.
  bone_wand: { kit: "dungeon_weapons", node: "Wep_Staff_Gem_01", twoHanded: false, scale: 0.4, lift: 0.2 },
  willow_wand: { kit: "dungeon_weapons", node: "Wep_Staff_Gem_01", twoHanded: false, scale: 0.4, lift: 0.2 },
  hexwood_wand: { kit: "dungeon_weapons", node: "Wep_Staff_Gem_01", twoHanded: false, scale: 0.4, lift: 0.2 },
};

/**
 * The far end of a held wrapper's piece in the wrapper's own frame. gear.ts
 * stands every piece along +Y with its authored pivot (the grip) at the
 * origin, so the tip is whichever Y end of its bounds lies farther out.
 */
function farEnd(wrapper: THREE.Object3D): THREE.Vector3 {
  const box = measureDetached(wrapper);
  const y = Math.abs(box.max.y) >= Math.abs(box.min.y) ? box.max.y : box.min.y;
  return new THREE.Vector3((box.min.x + box.max.x) / 2, y, (box.min.z + box.max.z) / 2);
}

/**
 * Slide a held piece along its length so the fist closes `fromButt` (hand-bone
 * units) above its butt end: a two-hander pivoted mid-haft is otherwise held
 * at its middle with both fists bunched there.
 */
export function slideGripToButt(wrapper: THREE.Object3D, fromButt: number, scale: number): void {
  const model = wrapper.children[0];
  if (!model) return;
  const butt = -measureDetached(wrapper).min.y;
  model.position.y += butt - fromButt / scale;
}

/** Every vertex of a held wrapper's piece, in the wrapper's own frame. */
function heldPoints(wrapper: THREE.Object3D): THREE.Vector3[] {
  wrapper.updateMatrixWorld(true);
  const toWrapper = wrapper.matrixWorld.clone().invert();
  const points: THREE.Vector3[] = [];
  wrapper.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const pos = obj.geometry.getAttribute("position");
    if (!pos) return;
    const m = toWrapper.clone().multiply(obj.matrixWorld);
    for (let i = 0; i < pos.count; i++) points.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m));
  });
  return points;
}

/** A held wrapper's bounds in its own frame. Measured detached: the bounds come out in world
 * space, so the hand it hangs from must not count. */
function measureDetached(wrapper: THREE.Object3D): THREE.Box3 {
  const saved = { p: wrapper.position.clone(), q: wrapper.quaternion.clone(), s: wrapper.scale.clone(), parent: wrapper.parent };
  saved.parent?.remove(wrapper);
  wrapper.position.set(0, 0, 0);
  wrapper.quaternion.identity();
  wrapper.scale.set(1, 1, 1);
  wrapper.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(wrapper);
  wrapper.position.copy(saved.p);
  wrapper.quaternion.copy(saved.q);
  wrapper.scale.copy(saved.s);
  saved.parent?.add(wrapper);
  wrapper.updateMatrixWorld(true);
  return box;
}

/** The tuned seat and scale the game gives a kit piece, if a weapon look uses it (the viewer's tuner starts from these). */
export function weaponSeatFor(
  kit: KitName,
  node: string,
): { adjust: SyntyWeaponLook["adjust"]; scale: number; muzzle?: [number, number, number] } | null {
  const look = Object.values(SYNTY_WEAPONS).find((w) => w.kit === kit && w.node === node);
  return look ? { adjust: look.adjust, scale: look.scale ?? 1, muzzle: look.muzzle } : null;
}

/** The far end of a held wrapper's piece in its own frame: where the tuner's muzzle marker starts. */
export { farEnd as heldFarEnd };

/** Helm base id -> Viking attachment nodes stacked on the head. */
const SYNTY_HELMS: Record<string, string[]> = {
  cracked_helm: ["Attach_Helmet_02"],
  bone_visage: ["Attach_Helmet_03", "Attach_Helmet_Horns_01"],
  iron_barbute: ["Attach_Helmet_01"],
  wyrm_skull: ["Attach_Helmet_04", "Attach_Helmet_Wings_01"],
};
const SYNTY_HELM_DEFAULT = ["Attach_Helmet_01"];
/**
 * Chest base id -> Viking fur mantle over the shoulders. Unlike helmets, furs
 * are authored in place over the T-posed character rather than in a bone's
 * frame, so makeSyntyHero re-expresses them in the chest bone's rest frame.
 * The rag tunic wears none; anything unlisted keeps the box pauldrons.
 */
const SYNTY_MANTLES: Record<string, string | null> = {
  rag_tunic: null,
  studded_jerkin: "Attach_Fur_01",
  grave_plate: "Attach_Fur_03",
  lamellar_coat: "Attach_Fur_02",
  bogsteel_plate: "Attach_Fur_04",
};

/** Shield base id -> Viking shield node (round shields share one pivot at the centre back). */
const SYNTY_SHIELDS: Record<string, string> = {
  plank_buckler: "Wep_Shield_Set_02",
  bone_targe: "Wep_Shield_Set_05",
  rimed_kite: "Wep_Shield_01",
  barrow_bulwark: "Wep_Shield_Set_07",
};
const SYNTY_SHIELD_DEFAULT = "Wep_Shield_Set_01";

function makeSyntyHero(inst: CharacterInstance, kits: Kits): HeroModelRig {
  const rig = new AnimRig(inst, SYNTY_HUMAN_RIG, "idle", "run");
  rig.group.scale.setScalar(SYNTY_HERO_SCALE);
  let twoHanded = false;
  let armed = false;
  let swing: "chop" | "slice" | "shoot" = "slice";
  /** How the held weapon is swung by its kind, if it has one. */
  let style: WeaponStyle | null = null;
  /** The held weapon and its seat: the grip, its tuned adjustments, and which pose it sits in now. */
  let held: {
    model: THREE.Object3D;
    slot: "r" | "l";
    scale: number;
    adjust: SyntyWeaponLook["adjust"];
    pose: "rest" | "ranged" | null;
    /** The far end of the piece in the wrapper's own frame: the length end farthest from the grip. */
    tip: THREE.Vector3;
  } | null = null;

  // Bone rest frames in the character's own space, captured before the first
  // mixer update: pieces authored in place over the bind pose (fur mantles)
  // are re-expressed through them, so equipping one mid-animation lands it
  // where it was authored, not where the bone happens to be.
  const restInverses = captureRestInverses(rig.group);

  const gear: THREE.Object3D[] = [];
  /** Wear a Viking attachment on the bone its kind rides; false when the kit or bone is missing. */
  const wear = (name: string, item: Item): boolean => {
    const placement = wornPlacement(kits, "viking_attachments", name);
    const bone = placement && rig.bone(placement.role);
    if (!placement || !bone) return false;
    const added = wearPiece(kits, "viking_attachments", name, placement, bone, restInverses.get(bone));
    if (!added) return false;
    for (const piece of added) {
      applyRarityGlow(piece, item);
      gear.push(piece);
    }
    return true;
  };

  const hero = rig as unknown as HeroModelRig;
  hero.setEquipment = (eq: Equipment) => {
    for (const g of gear) g.parent?.remove(g);
    gear.length = 0;

    if (eq.helm) {
      for (const name of SYNTY_HELMS[eq.helm.baseId] ?? SYNTY_HELM_DEFAULT) wear(name, eq.helm);
    }

    // Chest armour shows as its fur mantle (the rag tunic wears none). The flat box
    // plate and pauldrons it used to add read as coloured boxes once rarity tinted them.
    if (eq.chest) {
      const mantle = SYNTY_MANTLES[eq.chest.baseId];
      if (mantle) wear(mantle, eq.chest);
    }

    // Boots draw nothing on the model for now: the box greaves hung off the
    // shins, and no pack has boot attachments. The paperdoll's icon carries them.

    const offhand = visibleOffhand(eq);
    if (offhand && isOrb(offhand)) {
      const model = makeOrbModel();
      applyRarityGlow(model, offhand);
      rig.attach("l", model);
    } else if (offhand) {
      const shield = heldModel(kits, "viking_weapons", SYNTY_SHIELDS[offhand.baseId] ?? SYNTY_SHIELD_DEFAULT);
      if (shield) applyRarityGlow(shield, offhand);
      rig.attach("l", shield);
    } else {
      rig.attach("l", null);
    }

    armed = eq.weapon !== null;
    if (eq.weapon) {
      const look = SYNTY_WEAPONS[eq.weapon.baseId] ?? SYNTY_WEAPONS.rusted_blade!;
      twoHanded = look.twoHanded;
      swing = look.swing ?? "slice";
      // A two-handed melee weapon rests across the body with both hands on the haft;
      // the crossbow keeps the plain idle its resting seat was tuned in.
      rig.setIdle(twoHanded && swing !== "shoot" ? "idle2h" : "idle");
      const slot = look.hand === "l" ? "l" : "r";
      // Rolled so the edge leads the swing; the crossbow keeps the roll its tuned seat was set on.
      const model = heldModel(kits, look.kit, look.node, look.adjust ? undefined : slot);
      if (model) {
        // The wrapper holds one upright model; lifting it moves the grip down the shaft.
        if (look.lift) model.children[0]!.position.y += look.lift / (look.scale ?? 1);
        applyRarityGlow(model, eq.weapon, WEAPON_GLOW);
      }
      rig.attach(slot, model);
      if (slot === "l") rig.attach("r", null);
      // A two-handed melee weapon is held in both fists; the crossbow keeps its tuned seat.
      style = look.kind && model && slot === "r" ? WEAPON_STYLES[look.kind] : null;
      // A styled two-hander slides in the fist toward its butt, leaving the haft above for the
      // right hand's reach and below it for the left.
      if (model && style?.twoHanded) slideGripToButt(model, style.twoHanded.rightFromButt, look.scale ?? 1);
      rig.setTwoHandGrip(model && twoHanded && swing !== "shoot" && slot === "r" ? model : null);
      rig.setWeaponStyle(style);
      held = model
        ? { model, slot, scale: look.scale ?? 1, adjust: look.adjust, pose: null, tip: look.muzzle ? new THREE.Vector3(...look.muzzle) : farEnd(model) }
        : null;
    } else {
      twoHanded = false;
      held = null;
      rig.attach("r", null);
      rig.setTwoHandGrip(null);
      style = null;
      rig.setWeaponStyle(null);
      rig.setIdle("idle");
    }
  };
  // Each weapon kind has a pool of swings and never repeats one back to back:
  // one-handers slice flat, cut diagonally and chop; two-handers sweep and
  // thrust from their guard (the two-handed chop read as a windmill on the
  // Viking, so it stays out); bare hands punch with either fist or kick.
  // Skills pick their own clips.
  hero.attackClip = () => {
    if (!armed) return rig.pick(UNARMED_SWINGS);
    if (swing === "shoot") return "shoot";
    if (style) return rig.pick(styleSwings(style));
    return rig.pick(twoHanded ? TWO_HANDED_SWINGS : ONE_HANDED_SWINGS);
  };
  const axis = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  hero.aimOffset = () => {
    if (!held || !rig.currentClip()?.includes("Ranged")) return null;
    // gear.ts stands every piece along its wrapper's +Y: that axis, in the world, flattened.
    held.model.updateWorldMatrix(true, false);
    held.model.getWorldQuaternion(quat);
    axis.set(0, 1, 0).applyQuaternion(quat);
    axis.y = 0;
    if (axis.lengthSq() < 1e-6) return null;
    const body = rig.group.rotation.y;
    // The length runs both ways: take the end that points forward of the body.
    if (axis.x * Math.sin(body) + axis.z * Math.cos(body) < 0) axis.negate();
    let off = Math.atan2(axis.x, axis.z) - body;
    while (off > Math.PI) off -= Math.PI * 2;
    while (off < -Math.PI) off += Math.PI * 2;
    return off;
  };
  hero.muzzle = () => {
    // Only while the crossbow is raised: a bolt loosed from the resting seat (a frame
    // hitch, a remote hero) would flash wherever the lowered weapon happens to point.
    if (!held || held.pose !== "ranged") return null;
    held.model.updateWorldMatrix(true, false);
    return held.model.localToWorld(held.tip.clone());
  };
  const animate = rig.animate.bind(rig);
  hero.animate = (now, phase, speed) => {
    animate(now, phase, speed);
    if (held) {
      // Re-seat only when the pose changes: the ranged clips get their own adjustment.
      const pose = rig.currentClip()?.includes("Ranged") ? "ranged" : "rest";
      if (pose !== held.pose) {
        held.pose = pose;
        applyGripAdjust(held.model, SYNTY_HUMAN_RIG.grip[held.slot], held.adjust?.[pose], held.scale);
      }
    }
  };
  return hero;
}

/** The player's rig: a Viking from the kits, dressed by equipment. */
export function makeHeroModelRig(assets: GameAssets, klass: Klass): HeroModelRig {
  const inst = instantiateKit(assets.kits, "viking_characters", SYNTY_HERO_NODES[klass], CLIP_KITS.human, SYNTY_HUMAN_RIG);
  if (!inst) throw new Error("The hero needs the viking_characters kit and a clip kit; run bun run assets:synty.");
  return makeSyntyHero(inst, assets.kits);
}

// ---------------------------------------------------------------------------
// Monsters and NPCs

/** How a monster type is drawn: which kit character on which rig, its gaits, size, and prop. */
interface MonsterLook {
  rig: SyntyRigName;
  kit: KitName;
  node: string;
  idle: ClipId;
  walk: ClipId;
  /** Uniform scale bringing the model to the type's in-game height (Synty humanoids are 1.8 tall). */
  scale: number;
  /** Prop held in the right hand, if any. */
  weapon?: string;
  tint?: number;
}

/**
 * Monster type -> look: Dungeon Pack undead and Goblin War Camp raiders.
 * Scales keep the heights the game was tuned at (the hero stands 1.56).
 */
export const MONSTER_LOOKS: Record<string, MonsterLook> = {
  shambler: { rig: "dungeon", kit: "dungeon_characters", node: "Skeleton_Slave_01", idle: "idle", walk: "shamble", scale: 0.89, weapon: "Wep_BrokenSword_01" },
  skitter: { rig: "goblin", kit: "goblin_characters", node: "Prisoner_02", idle: "idle", walk: "run", scale: 0.54, tint: 0x8a5a5a },
  gravespit: { rig: "goblin", kit: "goblin_characters", node: "Shaman_01", idle: "idle", walk: "walk", scale: 0.87, weapon: "Wep_Staff_01", tint: 0x9a8ab8 },
  fen_howler: { rig: "goblin", kit: "goblin_characters", node: "Ranger_01", idle: "idle", walk: "run", scale: 0.7, tint: 0x6a8a4a },
  bog_maw: { rig: "goblin", kit: "goblin_characters", node: "Cook_01", idle: "idle", walk: "walk", scale: 1.13, weapon: "Wep_Cleaver_01", tint: 0x5a7a52 },
  cairn_wight: { rig: "dungeon", kit: "dungeon_characters", node: "Skeleton_Knight", idle: "idleCombat", walk: "walk", scale: 1.18, weapon: "Wep_Straightsword_01", tint: 0xd8d2c0 },
  barrow_lord: { rig: "dungeon", kit: "dungeon_characters", node: "Skeleton_Knight", idle: "idleCombat", walk: "walk", scale: 1.38, weapon: "Wep_Ornate_GreatAxe_01", tint: 0xc9b880 },
  cinder_shade: { rig: "dungeon", kit: "dungeon_characters", node: "Ghost_01", idle: "idle", walk: "run", scale: 0.57, tint: 0xc45a30 },
  ash_revenant: { rig: "dungeon", kit: "dungeon_characters", node: "Skeleton_Soldier_02", idle: "idleCombat", walk: "walk", scale: 1.15, weapon: "Wep_HandAxe_01", tint: 0x8a4a3a },
  ember_hulk: { rig: "dungeon", kit: "dungeon_characters", node: "Rock_Golem", idle: "idle", walk: "shamble", scale: 1.41, tint: 0xd06428 },
  veil_screamer: { rig: "dungeon", kit: "dungeon_characters", node: "Ghost_02", idle: "idle", walk: "walk", scale: 0.98, tint: 0x8a6ab8 },
  crown_sentinel: { rig: "dungeon", kit: "dungeon_characters", node: "Skeleton_Knight", idle: "idleCombat", walk: "walk", scale: 1.32, weapon: "Wep_Ornate_Sword_01", tint: 0x6a7ab0 },
  // The camp vendor: an old knight minding the stall, or a Viking villager.
  __vendor__: { rig: "human", kit: "viking_characters", node: "Peasant_Male_01", idle: "idle", walk: "walk", scale: 0.98 },
  // The camp healer: a pale-robed knight keeping a quiet shrine.
  __healer__: { rig: "human", kit: "viking_characters", node: "Peasant_Female_01", idle: "idle", walk: "walk", scale: 0.93, tint: 0xf0e6c8 },
};

function tintRig(group: THREE.Object3D, tint: number): void {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
      obj.material.color.lerp(new THREE.Color(tint), 0.35);
    }
  });
}

export function makeMonsterModelRig(assets: GameAssets, typeId: string): Rig & Partial<ModelRig> {
  const look = MONSTER_LOOKS[typeId];
  if (!look) return makeProceduralRig(typeId); // tomb_bloat keeps its custom blob
  const inst = instantiateKit(assets.kits, look.kit, look.node, CLIP_KITS[look.rig], RIG_SPECS[look.rig]);
  if (!inst) throw new Error(`Monster "${typeId}" needs the ${look.kit} kit and a clip kit; run bun run assets:synty.`);
  const rig = new AnimRig(inst, RIG_SPECS[look.rig], look.idle, look.walk);
  rig.group.scale.setScalar(look.scale);
  if (look.weapon) rig.attach("r", heldModel(assets.kits, WEAPON_KITS[look.rig], look.weapon, "r"));
  if (look.tint !== undefined) tintRig(rig.group, look.tint);
  return rig;
}

/** The swings a monster type draws from; its rig picks one, never the last. */
export function monsterAttackClips(typeId: string): readonly ClipId[] {
  if (typeId === "gravespit" || typeId === "bog_maw" || typeId === "veil_screamer") return ["cast"];
  if (typeId === "barrow_lord" || typeId === "cairn_wight" || typeId === "crown_sentinel") return TWO_HANDED_SWINGS;
  // Beasts and brutes claw and pound with both fists; no kicks.
  if (typeId === "skitter" || typeId === "fen_howler" || typeId === "cinder_shade" || typeId === "ember_hulk")
    return ["attackUnarmed", "attackUnarmedB"];
  return ["slash", "attackDiagonal1h", "attackChop1h"];
}
