import type { ArmPose } from "./armPose";

/**
 * What the scene asks a character rig to do, independent of which model set
 * the rig was built from. Each model family maps these to its own clip names,
 * bone names, and weapon grip so swapping a model set is a data change.
 */

/** Semantic animation ids. A family missing one plays nothing for it. */
export type ClipId =
  | "idle"
  | "idleCombat"
  /** Both hands on a two-handed weapon's haft, the blade across the body. */
  | "idle2h"
  | "walk"
  /** The slow undead shuffle; families without one fall back to walk. */
  | "shamble"
  | "run"
  | "attack1h"
  /** The one-handed chop: the hero's swing with a sword or knife in hand. */
  | "attackChop1h"
  /** A one-handed cut from high to low, alternated with the flat slice. */
  | "attackDiagonal1h"
  /** A one-handed thrust. */
  | "attackStab1h"
  /** A flat one-handed cut, the monsters' default swing. */
  | "slash"
  | "attack2h"
  /** A two-handed thrust, alternated with the two-handed slice. */
  | "attackStab2h"
  | "attackUnarmed"
  /** The other fist, and a kick: variety for bare-handed fighters. */
  | "attackUnarmedB"
  | "attackKick"
  | "attackSpin"
  | "attackChop"
  | "attackSlice"
  | "cast"
  | "castRaise"
  /** Loosing an arrow: the bow's basic attack and its shots. */
  | "shoot"
  /** Holding the crossbow up between shots. */
  | "aim"
  | "cheer"
  | "jump"
  | "taunt"
  | "death";

export type BoneRole =
  | "handR"
  | "handL"
  | "head"
  | "chest"
  | "hips"
  | "upperArmL"
  | "upperArmR"
  | "upperLegL"
  | "upperLegR"
  | "lowerLegL"
  | "lowerLegR";

/** How a held prop sits in a hand socket: local euler rotation and offset. */
export interface Grip {
  rotation: [number, number, number];
  position: [number, number, number];
}

export type RigFamily = "synty";

/**
 * Clip names for a semantic id, most wanted first. Synty rigs draw on more
 * than one clip kit (the KayKit suite retargeted onto them, and the Goblin
 * Locomotion pack), and a kit may be missing on a machine that has not
 * converted it, so a rig plays the first name it actually has.
 */
export type ClipChoice = string | string[];

export interface RigSpec {
  family: RigFamily;
  clips: Partial<Record<ClipId, ClipChoice>>;
  /** Authored bone names; looked up with the same punctuation-stripping the loader applies. */
  bones: Record<BoneRole, string>;
  grip: { r: Grip; l: Grip };
  /** Cells per second at which the walk clip plays at 1x. */
  walkSpeedRef: number;
  /** Per-gait overrides of walkSpeedRef, for gaits that cover ground at another rate. */
  gaitSpeedRefs?: Partial<Record<ClipId, number>>;
  /** How a gait leans on top of its clip (KayKit's chibi runs bolt upright). */
  gaitPose?: Partial<Record<ClipId, GaitPose>>;
  /** Arms posed by the body rather than taken from the clip (see armPose.ts): at rest, per gait,
   * and carrying a two-handed weapon on the move. */
  armPose?: ArmPoses;
}

export interface GaitPose {
  /** Degrees the chest pitches forward into the stride. */
  lean?: number;
  /** Share (0 to 1) of the lean the head takes back, so the eyes stay on what is ahead. */
  headUp?: number;
}

export interface ArmPoses {
  /** Standing in the plain idle. */
  idle?: ArmPose;
  /** Per gait clip (walk, run, shamble). */
  gait?: Partial<Record<ClipId, ArmPose>>;
  /** On the move with a two-handed weapon: each arm its own place on the haft. */
  carry2h?: { l: ArmPose; r: ArmPose };
  /** The left arm during a one-handed swing: drawn in as a guard (or holding the shield up)
   * instead of flung out wide for balance as the chibi clips throw it. */
  guard?: ArmPose;
}

/** Cells per second at which a gait clip plays at 1x on this rig. */
export function gaitSpeedRef(spec: RigSpec, gait: ClipId): number {
  return spec.gaitSpeedRefs?.[gait] ?? spec.walkSpeedRef;
}

/** The KayKit suite's clip names, as retargeted onto the Synty rigs (kaykit_clips kits). */
const KAYKIT_CLIPS = {
  idle: "Idle",
  idleCombat: "Idle_Combat",
  idle2h: "2H_Melee_Idle",
  walk: "Walking_A",
  shamble: "Walking_D_Skeletons",
  // Running_B pumps each arm against its leg; Running_A holds both fists out
  // in front, still, which reads as a figure carrying something unseen.
  run: "Running_B",
  attack1h: "1H_Melee_Attack_Slice_Horizontal",
  attackChop1h: "1H_Melee_Attack_Chop",
  attackDiagonal1h: "1H_Melee_Attack_Slice_Diagonal",
  attackStab1h: "1H_Melee_Attack_Stab",
  slash: "1H_Melee_Attack_Slice_Horizontal",
  attack2h: "2H_Melee_Attack_Chop",
  attackStab2h: "2H_Melee_Attack_Stab",
  attackUnarmed: "Unarmed_Melee_Attack_Punch_A",
  attackUnarmedB: "Unarmed_Melee_Attack_Punch_B",
  attackKick: "Unarmed_Melee_Attack_Kick",
  attackSpin: "2H_Melee_Attack_Spin",
  attackChop: "2H_Melee_Attack_Chop",
  attackSlice: "2H_Melee_Attack_Slice",
  cast: "Spellcast_Shoot",
  castRaise: "Spellcast_Raise",
  shoot: "2H_Ranged_Shoot",
  aim: "2H_Ranged_Aiming",
  cheer: "Cheer",
  jump: "Jump_Full_Short",
  taunt: "Taunt",
  death: "Death_A",
} as const satisfies Record<ClipId, string>;

/**
 * Synty's humanoid rig (Goblin War Camp, Viking Realm). Bones and grip were
 * measured on the rig: fingers run along the hand bone's X axis (+X left,
 * -X right), the knuckle line along Z with the index finger at +Z on the
 * left hand and -Z on the right, and Y is the palm normal. A gripped handle
 * lies along the knuckle line with the blade toward the index side, so a
 * quarter turn about X takes a weapon's +Y (every held piece is turned to
 * that by gear.ts) onto ±Z; the palm centre sits 0.1 along X from the wrist.
 * Checked in the viewer: the axe rides along the thigh, head forward, edge out.
 */
const SYNTY_BONES: Record<BoneRole, string> = {
  handR: "Hand_R",
  handL: "Hand_L",
  head: "Head",
  chest: "Spine_02",
  hips: "Hips",
  upperArmL: "Shoulder_L",
  upperArmR: "Shoulder_R",
  upperLegL: "UpperLeg_L",
  upperLegR: "UpperLeg_R",
  lowerLegL: "LowerLeg_L",
  lowerLegR: "LowerLeg_R",
};
const SYNTY_GRIP = {
  r: { rotation: [-Math.PI / 2, 0, 0], position: [-0.1, 0, 0] } as Grip,
  l: { rotation: [Math.PI / 2, 0, 0], position: [0.1, 0, 0] } as Grip,
};

/** The Goblin Locomotion pack's stand-ins, used when the KayKit copies are absent. */
const GOBLIN_FALLBACKS: Record<ClipId, string> = {
  idle: "Idle_Standing",
  idleCombat: "Idle_Fidget_Menacing",
  idle2h: "Idle_Standing",
  walk: "Walk_F",
  shamble: "Walk_F",
  run: "Run_F",
  attack1h: "Idle_Fidget_Swipe",
  attackChop1h: "Idle_Fidget_Swipe",
  attackDiagonal1h: "Idle_Fidget_Swipe",
  attackStab1h: "Idle_Fidget_Swipe",
  slash: "Idle_Fidget_Swipe",
  attack2h: "Idle_Fidget_Swipe",
  attackStab2h: "Idle_Fidget_Swipe",
  attackUnarmed: "Idle_Fidget_Swipe",
  attackUnarmedB: "Idle_Fidget_Swipe",
  attackKick: "Idle_Fidget_Swipe",
  attackSpin: "Idle_Fidget_Swipe",
  attackChop: "Idle_Fidget_Swipe",
  attackSlice: "Idle_Fidget_Swipe",
  cast: "Idle_Fidget_Swipe",
  castRaise: "Idle_Fidget_Swipe",
  shoot: "Idle_Fidget_Swipe",
  aim: "Idle_Fidget_Menacing",
  cheer: "Jump_Idle",
  jump: "Jump_Idle",
  taunt: "Idle_Fidget_Menacing",
  death: "Land_IdleHard",
};

function withFallbacks(preferred: Partial<Record<ClipId, string>>): Record<ClipId, string[]> {
  const out = {} as Record<ClipId, string[]>;
  for (const id of Object.keys(GOBLIN_FALLBACKS) as ClipId[]) {
    const first = preferred[id] ?? KAYKIT_CLIPS[id];
    out[id] = first === GOBLIN_FALLBACKS[id] ? [first] : [first, GOBLIN_FALLBACKS[id]];
  }
  return out;
}

/**
 * KayKit's Running_B strides as far per step as Running_A did at walkSpeedRef 3,
 * but over a 1.07 s cycle instead of 0.8 s, so it plays at 1x for 3 * 0.8 / 1.07
 * cells per second; the feet keep their grip on the ground at any speed.
 */
const KAYKIT_RUN_SPEED_REF = 2.25;
/** Running_B runs bolt upright: the chest leans into the stride and the head stays up. */
const KAYKIT_RUN_POSE: GaitPose = { lean: 10, headUp: 0.7 };

/**
 * The arms of an adult body, replacing the chibi clips' (see armPose.ts). At
 * rest they hang at the sides, just clear of the hips, the elbows soft. A
 * runner's upper arms swing from the shoulder against the opposite leg, more
 * behind than in front, the elbows held near a right angle and the fists
 * crossing in toward the midline in front; a walker's swing short and loose. The undead shamble keeps its reaching arms.
 * Carrying a two-hander on the move, the weapon rides across the body: the
 * right fist low by the hip, the left high in front (the two-hand grip then
 * puts it on the haft). Swinging one-handed, the free arm comes in as a guard.
 */
const HUMAN_ARMS: ArmPoses = {
  idle: { abduct: 9, forward: 3, elbow: 14, breathe: 1.2, wristHolding: -32 },
  gait: {
    run: { abduct: 11, forward: -6, swing: 32, elbow: 86, elbowSwing: 14, inward: 22, twist: 6 },
    walk: { abduct: 8, forward: 0, swing: 16, elbow: 18, elbowSwing: 10, inward: 6, twist: 3 },
  },
  guard: { abduct: 16, forward: 28, elbow: 100, inward: 48 },
  carry2h: {
    r: { abduct: 14, forward: 6, swing: 5, elbow: 70, elbowSwing: 4, inward: 30, twist: 2 },
    l: { abduct: 4, forward: 22, swing: 5, elbow: 105, elbowSwing: 4, inward: 40 },
  },
};

/** Humans on the Synty rig (Vikings): the KayKit suite retargeted, goblin clips as backup. */
export const SYNTY_HUMAN_RIG: RigSpec = {
  family: "synty",
  clips: withFallbacks({}),
  bones: SYNTY_BONES,
  grip: SYNTY_GRIP,
  walkSpeedRef: 3,
  gaitSpeedRefs: { run: KAYKIT_RUN_SPEED_REF },
  gaitPose: { run: KAYKIT_RUN_POSE },
  armPose: HUMAN_ARMS,
};

/** Goblins keep their own hunched idle and gait; swings, casts and deaths come from the KayKit copies. */
export const SYNTY_GOBLIN_RIG: RigSpec = {
  family: "synty",
  clips: withFallbacks({
    idle: "Idle_Standing",
    idleCombat: "Idle_Fidget_Menacing",
    walk: "Walk_F",
    shamble: "Walk_F",
    run: "Run_F",
  }),
  bones: SYNTY_BONES,
  grip: SYNTY_GRIP,
  walkSpeedRef: 1.6,
};

/**
 * The Dungeon Pack's Unreal-flavoured rig (skeletons, ghosts, the golem):
 * 43 bones with UE mannequin names. Its hand frames mirror the goblin rig's,
 * so the blade points along +Y of the right hand and -Y of the left.
 */
export const SYNTY_DUNGEON_RIG: RigSpec = {
  family: "synty",
  clips: KAYKIT_CLIPS,
  bones: {
    handR: "hand_r",
    handL: "hand_l",
    head: "head",
    chest: "spine_02",
    hips: "pelvis",
    upperArmL: "upperarm_l",
    upperArmR: "upperarm_r",
    upperLegL: "thigh_l",
    upperLegR: "thigh_r",
    lowerLegL: "calf_l",
    lowerLegR: "calf_r",
  },
  // The UE hand frames mirror Synty's in Y and Z (measured: right index
  // finger at +Z, palm toward -Y), so the quarter turns swap sign.
  grip: {
    r: { rotation: [Math.PI / 2, 0, 0], position: [-0.1, 0, 0] },
    l: { rotation: [-Math.PI / 2, 0, 0], position: [0.1, 0, 0] },
  },
  walkSpeedRef: 3,
  gaitSpeedRefs: { run: KAYKIT_RUN_SPEED_REF },
  gaitPose: { run: KAYKIT_RUN_POSE },
  // The undead keep their menacing combat stance at rest; on the move they swing like the living.
  armPose: { gait: HUMAN_ARMS.gait },
};
