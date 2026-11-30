import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { instantiateKit, type Kits } from "./models";
import { SYNTY_GOBLIN_RIG } from "./rigSpec";

/** A kit the way GLTFLoader hands it over: bone names made unique with _N suffixes. */
function fakeKits(): Kits {
  const character = new THREE.Object3D();
  character.name = "Warrior_Male_01";
  const root = new THREE.Bone();
  root.name = "Root_15";
  const hips = new THREE.Bone();
  hips.name = "Hips_15";
  const spine = new THREE.Bone();
  spine.name = "Spine_01_15";
  const handR = new THREE.Bone();
  handR.name = "Hand_R_15";
  root.add(hips);
  hips.add(spine);
  spine.add(handR);
  const mesh = new THREE.SkinnedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  mesh.name = "SM_Chr_Warrior_Male_01";
  mesh.add(root);
  mesh.bind(new THREE.Skeleton([root, hips, spine, handR]));
  character.add(mesh);
  const characters = new THREE.Group();
  characters.add(character);

  const clip = new THREE.AnimationClip("Walk_F", 1, [
    new THREE.QuaternionKeyframeTrack("Root.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
    new THREE.VectorKeyframeTrack("Hips.position", [0, 1], [0, 0.8, 0, 0, 0.9, 0]),
    new THREE.QuaternionKeyframeTrack("Spine_01.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
    new THREE.QuaternionKeyframeTrack("Hand_R.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
  ]);
  const clipRig = new THREE.Group();
  clipRig.name = "Rig";
  return {
    goblin_characters: { scene: characters, animations: [] } as unknown as Kits["goblin_characters"],
    goblin_clips: { scene: clipRig, animations: [clip] } as unknown as Kits["goblin_clips"],
  };
}

describe("instantiateKit", () => {
  test("restores the bone names the clips address and finds the hand socket", () => {
    const inst = instantiateKit(fakeKits(), "goblin_characters", "Warrior_Male_01", ["goblin_clips"], SYNTY_GOBLIN_RIG)!;
    expect(inst).toBeTruthy();
    expect(inst.group.getObjectByName("Hips")).toBeTruthy();
    expect(inst.group.getObjectByName("Spine_01")).toBeTruthy();
    expect(inst.group.getObjectByName("Root")).toBeTruthy();
    expect(inst.handSlotR?.name).toBe("Hand_R");
    expect(inst.actions.has("Walk_F")).toBe(true);
  });

  test("drops clip tracks for bones the character lacks", () => {
    const kits = fakeKits();
    const clip = kits.goblin_clips!.animations[0]!;
    clip.tracks.push(new THREE.QuaternionKeyframeTrack("Toes_L.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]));
    const inst = instantiateKit(kits, "goblin_characters", "Warrior_Male_01", ["goblin_clips"], SYNTY_GOBLIN_RIG)!;
    const fitted = inst.actions.get("Walk_F")!.getClip();
    expect(fitted.tracks.length).toBe(clip.tracks.length - 1);
    expect(fitted.tracks.some((t) => t.name.startsWith("Toes_L"))).toBe(false);
    expect(fitted.duration).toBe(clip.duration);
  });

  test("leaves the shared kit source untouched and returns null for a missing kit", () => {
    const kits = fakeKits();
    instantiateKit(kits, "goblin_characters", "Warrior_Male_01", ["goblin_clips"], SYNTY_GOBLIN_RIG);
    expect(kits.goblin_characters!.scene.getObjectByName("Hips_15")).toBeTruthy();
    expect(instantiateKit(kits, "viking_characters", "Peasant_Male_01", ["goblin_clips"], SYNTY_GOBLIN_RIG)).toBeNull();
    expect(instantiateKit(kits, "goblin_characters", "Nobody", ["goblin_clips"], SYNTY_GOBLIN_RIG)).toBeNull();
    expect(instantiateKit(kits, "goblin_characters", "Warrior_Male_01", ["goblin_kaykit_clips"], SYNTY_GOBLIN_RIG)).toBeNull();
  });
});

import { makeHeroModelRig, monsterAttackClips, UNARMED_SWINGS } from "./modelRigs";
import { styleSwings, WEAPON_STYLES } from "./swings";
import type { ClipId } from "./rigSpec";

/** Over many swings: every pick is from the pool, all of it shows up, and none repeats the one before. */
function expectVaried(next: () => ClipId, pool: readonly ClipId[]): void {
  const seen = new Set<ClipId>();
  let last: ClipId | null = null;
  for (let i = 0; i < 60; i++) {
    const clip = next();
    expect(pool).toContain(clip);
    expect(clip).not.toBe(last);
    seen.add(clip);
    last = clip;
  }
  expect(seen.size).toBe(pool.length);
}

describe("monster swings", () => {
  test("armed monsters have several swings to vary between", () => {
    expect(monsterAttackClips("shambler").length).toBeGreaterThan(1);
    expect(monsterAttackClips("cairn_wight").length).toBeGreaterThan(1);
    expect(monsterAttackClips("gravespit")).toEqual(["cast"]);
  });
});
import type { GameAssets } from "./models";
import type { Item } from "../../sim/items/generate";

/** A Viking character kit plus weapon and attachment kits, shaped like the loader output. */
function fakeHeroAssets(): GameAssets {
  const character = new THREE.Object3D();
  character.name = "Warrior_Male_01";
  const bones: Record<string, THREE.Bone> = {};
  const names = ["Root", "Hips", "Spine_02", "Head", "Shoulder_L", "Shoulder_R", "Elbow_L", "Elbow_R", "Hand_L", "Hand_R", "UpperLeg_L", "UpperLeg_R", "LowerLeg_L", "LowerLeg_R", "Ankle_L", "Ankle_R"];
  for (const name of names) {
    bones[name] = new THREE.Bone();
    bones[name]!.name = `${name}_3`;
  }
  bones.Root!.add(bones.Hips!);
  // A T-pose with height, so the chest frame is not the identity: arms out along X, legs down.
  bones.Hips!.position.y = 0.9;
  bones.Spine_02!.position.y = 0.3;
  bones.Hips!.add(bones.Spine_02!, bones.UpperLeg_L!, bones.UpperLeg_R!);
  bones.UpperLeg_L!.position.set(0.1, -0.05, 0);
  bones.UpperLeg_R!.position.set(-0.1, -0.05, 0);
  bones.UpperLeg_L!.add(bones.LowerLeg_L!);
  bones.UpperLeg_R!.add(bones.LowerLeg_R!);
  bones.LowerLeg_L!.position.y = -0.42;
  bones.LowerLeg_R!.position.y = -0.42;
  bones.LowerLeg_L!.add(bones.Ankle_L!);
  bones.LowerLeg_R!.add(bones.Ankle_R!);
  bones.Ankle_L!.position.y = -0.4;
  bones.Ankle_R!.position.y = -0.4;
  bones.Spine_02!.add(bones.Head!, bones.Shoulder_L!, bones.Shoulder_R!);
  bones.Head!.position.y = 0.3;
  bones.Shoulder_L!.position.set(0.2, 0.2, 0);
  bones.Shoulder_R!.position.set(-0.2, 0.2, 0);
  bones.Shoulder_L!.add(bones.Elbow_L!);
  bones.Shoulder_R!.add(bones.Elbow_R!);
  bones.Elbow_L!.position.x = 0.28;
  bones.Elbow_R!.position.x = -0.28;
  bones.Elbow_L!.add(bones.Hand_L!);
  bones.Elbow_R!.add(bones.Hand_R!);
  bones.Hand_L!.position.x = 0.26;
  bones.Hand_R!.position.x = -0.26;
  // Synty's right hand frame: fingers along -X, index finger at -Z (a half turn about X).
  bones.Hand_R!.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
  const mesh = new THREE.SkinnedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  mesh.add(bones.Root!);
  mesh.bind(new THREE.Skeleton(Object.values(bones)));
  character.add(mesh);
  const characters = new THREE.Group();
  characters.add(character);

  // Clips that hold every bone at rest (keeping each bone's own rest rotation).
  const clips = Object.entries(bones).map(([name, bone]) => {
    const q = bone.quaternion.toArray();
    return new THREE.QuaternionKeyframeTrack(`${name}.quaternion`, [0, 1], [...q, ...q]);
  });
  const named = (name: string) => {
    const o = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1, 0.1), new THREE.MeshStandardMaterial());
    o.name = name;
    return o;
  };
  const weapons = new THREE.Group();
  weapons.add(named("Wep_Sword_02"), named("Wep_Shield_Set_02"), named("Wep_Hammer_01"));
  const attachments = new THREE.Group();
  attachments.add(named("Attach_Helmet_01"));
  // A fur mantle the way the kit ships it: the mesh authored in place over the
  // T-posed shoulders, beside a copy of the rig.
  const fur = new THREE.Object3D();
  fur.name = "Attach_Fur_03";
  const furMesh = named("SM_Chr_Attach_Fur_03");
  furMesh.position.y = 1.4;
  const furRoot = new THREE.Bone();
  furRoot.name = "Root";
  fur.add(furMesh, furRoot);
  attachments.add(fur);
  const gltf = (scene: THREE.Object3D, animations: THREE.AnimationClip[] = []) =>
    ({ scene, animations }) as unknown as GameAssets["kits"]["viking_characters"];
  return {
    dungeon: {} as GameAssets["dungeon"],
    kits: {
      viking_characters: gltf(characters),
      viking_weapons: gltf(weapons),
      viking_attachments: gltf(attachments),
      goblin_clips: gltf(new THREE.Group(), [new THREE.AnimationClip("Idle_Standing", 1, clips), new THREE.AnimationClip("Run_F", 1, clips)]),
    },
  };
}

function gearItem(baseId: string, rarity: Item["rarity"] = "normal"): Item {
  return { baseId, rarity, name: baseId, affixIds: [], mods: [], ilvl: 1 };
}

const BARE = { weapon: null, shield: null, helm: null, chest: null, boots: null, amulet: null, ring1: null, ring2: null };

describe("Synty hero", () => {
  test("dresses a Viking from the kits and undresses cleanly", () => {
    const hero = makeHeroModelRig(fakeHeroAssets(), "warrior");
    expect(hero.family).toBe("synty");
    // Only the goblin pack's clips exist in this fake, so idle falls back to its standing idle.
    expect(hero.currentClip()).toBe("Idle_Standing");
    hero.setEquipment({ ...BARE, weapon: gearItem("rusted_blade", "rare"), shield: gearItem("plank_buckler"), helm: gearItem("iron_barbute"), chest: gearItem("grave_plate"), boots: gearItem("worn_boots") });
    expect(hero.group.getObjectByName("Hand_R")!.getObjectByName("Wep_Sword_02")).toBeTruthy();
    expect(hero.group.getObjectByName("Hand_L")!.getObjectByName("Wep_Shield_Set_02")).toBeTruthy();
    expect(hero.group.getObjectByName("Head")!.getObjectByName("Attach_Helmet_01")).toBeTruthy();
    // The grave plate wears a fur mantle from the attachments kit, hung on the
    // chest bone in its rest frame (chest rests at 1.2, the fur at 1.4), and
    // nothing else: no box plate or pauldrons.
    const chest = hero.group.getObjectByName("Spine_02")!;
    const mantle = chest.getObjectByName("SM_Chr_Attach_Fur_03") as THREE.Mesh;
    expect(mantle).toBeTruthy();
    expect(mantle.position.y).toBeCloseTo(0.2);
    expect(chest.children.filter((c) => c instanceof THREE.Mesh).length).toBe(1);
    expect(hero.group.getObjectByName("Shoulder_L")!.children.filter((c) => c instanceof THREE.Mesh).length).toBe(0);
    // A sword cuts and thrusts from its own pool of swings, never the same one back to back.
    expectVaried(() => hero.attackClip(), styleSwings(WEAPON_STYLES.sword));

    hero.setEquipment({ ...BARE, weapon: gearItem("war_maul"), shield: gearItem("plank_buckler") });
    // A maul chops overhead and sweeps with both hands on the haft.
    expectVaried(() => hero.attackClip(), styleSwings(WEAPON_STYLES.heavy));
    // A two-hander hides the shield even though the slot still holds one.
    expect(hero.group.getObjectByName("Hand_L")!.getObjectByName("Wep_Shield_Set_02")).toBeFalsy();
    expect(hero.group.getObjectByName("Head")!.getObjectByName("Attach_Helmet_01")).toBeFalsy();

    hero.setEquipment(BARE);
    // Bare hands punch with either fist or kick.
    expectVaried(() => hero.attackClip(), UNARMED_SWINGS);
    expect(hero.group.getObjectByName("Hand_R")!.children.length).toBe(0);
  });

  test("hangs a mantle in the rest frame even while the chest bone is posed", () => {
    const hero = makeHeroModelRig(fakeHeroAssets(), "warrior");
    const chest = hero.group.getObjectByName("Spine_02")!;
    chest.rotation.z = Math.PI / 2;
    chest.position.y = 0.6;
    hero.group.updateMatrixWorld(true);
    hero.setEquipment({ ...BARE, chest: gearItem("grave_plate") });
    const mantle = chest.getObjectByName("SM_Chr_Attach_Fur_03")!;
    expect(mantle.position.y).toBeCloseTo(0.2);
    expect(mantle.quaternion.w).toBeCloseTo(1);
  });

  test("never hangs box plates or pauldrons on a chest, mantle or not", () => {
    const hero = makeHeroModelRig(fakeHeroAssets(), "warrior");
    for (const chest of ["lamellar_coat", "rag_tunic"]) {
      hero.setEquipment({ ...BARE, chest: gearItem(chest, "magic") });
      expect(hero.group.getObjectByName("Shoulder_L")!.children.filter((c) => c instanceof THREE.Mesh).length).toBe(0);
      expect(hero.group.getObjectByName("Spine_02")!.children.filter((c) => c instanceof THREE.Mesh).length).toBe(0);
    }
  });

  test("prefers the retargeted KayKit idle when that kit is present", () => {
    const assets = fakeHeroAssets();
    const tracks = ["Root", "Hips", "Head"].map((n) => new THREE.QuaternionKeyframeTrack(`${n}.quaternion`, [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]));
    assets.kits.goblin_kaykit_clips = { scene: new THREE.Group(), animations: [new THREE.AnimationClip("Idle", 1, tracks)] } as unknown as GameAssets["kits"]["goblin_kaykit_clips"];
    const hero = makeHeroModelRig(assets, "warrior");
    expect(hero.currentClip()).toBe("Idle");
    expect(hero.clipNames()).toContain("Run_F");
  });

  test("stands in a two-handed guard while holding a two-handed melee weapon", () => {
    const assets = fakeHeroAssets();
    const tracks = ["Root", "Hips", "Head"].map((n) => new THREE.QuaternionKeyframeTrack(`${n}.quaternion`, [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]));
    assets.kits.goblin_kaykit_clips = {
      scene: new THREE.Group(),
      animations: ["Idle", "2H_Melee_Idle", "Running_B"].map((name) => new THREE.AnimationClip(name, 1, tracks)),
    } as unknown as GameAssets["kits"]["goblin_kaykit_clips"];
    const hero = makeHeroModelRig(assets, "warrior");
    const settle = (speed = 0) => {
      for (let t = 0; t < 10; t++) hero.animate(1000 + t * 50, 0, speed);
    };
    hero.setEquipment({ ...BARE, weapon: gearItem("war_maul") });
    settle();
    expect(hero.currentClip()).toBe("2H_Melee_Idle");
    // Running swings the arms with the legs whatever is held.
    settle(4.5);
    expect(hero.currentClip()).toBe("Running_B");
    hero.setEquipment({ ...BARE, weapon: gearItem("rusted_blade") });
    settle();
    expect(hero.currentClip()).toBe("Idle");
  });

  /** The fake hero with KayKit-named clips that hold the T-pose, the run striding with its right thigh forward. */
  function poseHero(extra: string[] = [], guard: THREE.KeyframeTrack[] = []) {
    const assets = fakeHeroAssets();
    const rest = assets.kits.goblin_clips!.animations[0]!.tracks;
    const guarded = [...rest.filter((t) => !guard.some((g) => g.name === t.name)), ...guard];
    const stride = (name: string, angle: number) => {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), angle).toArray();
      return new THREE.QuaternionKeyframeTrack(`${name}.quaternion`, [0, 1], [...q, ...q]);
    };
    // A thigh turned -X swings forward (its foot toward +Z).
    const run = [...rest.filter((t) => !t.name.startsWith("UpperLeg")), stride("UpperLeg_R", -0.5), stride("UpperLeg_L", 0.5)];
    assets.kits.goblin_kaykit_clips = {
      scene: new THREE.Group(),
      animations: [
        new THREE.AnimationClip("Idle", 1, rest),
        ...extra.map((name) => new THREE.AnimationClip(name, 1, guarded)),
        new THREE.AnimationClip("Running_B", 1, run),
      ],
    } as unknown as GameAssets["kits"]["goblin_kaykit_clips"];
    const hero = makeHeroModelRig(assets, "warrior");
    let now = 1000;
    const settle = (speed: number) => {
      for (let t = 0; t < 20; t++) hero.animate((now += 50), 0, speed);
      hero.group.updateMatrixWorld(true);
    };
    const at = (name: string) => hero.group.getObjectByName(name)!.getWorldPosition(new THREE.Vector3());
    return { hero, settle, at };
  }

  test("stands with the arms hanging at the sides, not held out like the chibi clip's", () => {
    const { settle, at } = poseHero();
    settle(0);
    for (const side of ["L", "R"]) {
      const shoulder = at(`Shoulder_${side}`);
      const hand = at(`Hand_${side}`);
      const arm = 0.54 * at("Root").distanceTo(at("Hips")) / 0.9; // the arm's length at the hero's scale
      // Well below the shoulder, barely out from it, the elbow soft so the hand is a touch forward.
      expect(shoulder.y - hand.y).toBeGreaterThan(0.9 * arm);
      expect(Math.abs(hand.x - shoulder.x)).toBeLessThan(0.2 * arm);
      expect(hand.z).toBeGreaterThan(shoulder.z);
    }
    // Many frames in, nothing has piled up.
    const before = at("Hand_L");
    settle(0);
    expect(at("Hand_L").distanceTo(before)).toBeLessThan(0.02);
  });

  test("runs pumping each arm against the opposite leg, elbows bent, leaning in", () => {
    const { hero, settle, at } = poseHero();
    settle(4.5);
    expect(hero.currentClip()).toBe("Running_B");
    // The right thigh is forward, so the left arm swings forward and the right back.
    expect(at("Elbow_L").z).toBeGreaterThan(at("Shoulder_L").z);
    expect(at("Elbow_R").z).toBeLessThan(at("Shoulder_R").z - 0.05);
    // Both elbows bent near a right angle: the fists come up ahead of the elbows.
    for (const side of ["L", "R"]) {
      const upper = at(`Elbow_${side}`).sub(at(`Shoulder_${side}`)).normalize();
      const fore = at(`Hand_${side}`).sub(at(`Elbow_${side}`)).normalize();
      expect(THREE.MathUtils.radToDeg(upper.angleTo(fore))).toBeGreaterThan(65);
      expect(at(`Hand_${side}`).z).toBeGreaterThan(at(`Elbow_${side}`).z);
    }
    // The chest leans into the stride, carrying the head out ahead of the hips.
    expect(at("Head").z).toBeGreaterThan(at("Hips").z + 0.01);
    // Standing again, the arms hang back down.
    settle(0);
    expect(at("Shoulder_L").y - at("Hand_L").y).toBeGreaterThan(0.35);
  });

  test("holds a two-hander at the ready, the left fist low on the haft below the right", () => {
    const { hero, settle, at } = poseHero(["2H_Melee_Idle"]);
    hero.setEquipment({ ...BARE, weapon: gearItem("war_maul") });
    settle(0);
    expect(hero.currentClip()).toBe("2H_Melee_Idle");
    // The maul's haft runs along its wrapper's +Y from the right palm, slanted up and forward.
    const weapon = hero.group.getObjectByName("Hand_R")!.children.find((c) => c.name.startsWith("held:"))!;
    const origin = weapon.getWorldPosition(new THREE.Vector3());
    const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(weapon.getWorldQuaternion(new THREE.Quaternion()));
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(hero.group.getWorldQuaternion(new THREE.Quaternion()));
    expect(axis.y).toBeGreaterThan(0.4);
    expect(axis.dot(forward)).toBeGreaterThan(0.4);
    // The right fist sits before the hips, below the chest.
    expect(at("Hand_R").y).toBeLessThan(at("Spine_02").y);
    expect(at("Hand_R").sub(at("Hips")).dot(forward)).toBeGreaterThan(0.1);
    // The left palm closes on that line toward the butt. This fake's shoulders sit wider than a
    // Viking's, so its left arm meets the haft at full stretch a few centimetres short.
    const palmL = hero.group.getObjectByName("Hand_L")!.localToWorld(new THREE.Vector3(0.1, 0, 0));
    const along = palmL.clone().sub(origin).dot(axis);
    const off = palmL.clone().sub(origin).sub(axis.clone().multiplyScalar(along)).length();
    expect(off).toBeLessThan(0.05);
    expect(along).toBeLessThan(-0.1);
  });

  test("steps into a sword cut, the hips dropping, the left foot out ahead, the shield out of the blade's way", () => {
    const { hero, settle, at } = poseHero(["1H_Melee_Attack_Slice_Diagonal"]);
    hero.setEquipment({ ...BARE, weapon: gearItem("rusted_blade"), shield: gearItem("plank_buckler") });
    settle(0);
    const before = { hips: at("Hips"), left: at("Ankle_L"), right: at("Ankle_R") };
    hero.oneShot("attackDiagonal1h", { hold: true });
    // Into the follow-through: the blow has landed and the cut is carried across.
    let now = 0;
    for (let t = 0; t < 9; t++) hero.animate((now += 50) + 10_000, 0, 0);
    hero.group.updateMatrixWorld(true);
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(hero.group.getWorldQuaternion(new THREE.Quaternion()));
    expect(at("Hips").y).toBeLessThan(before.hips.y - 0.03);
    // A long stance: the left foot stepped well out ahead of the right, both still on the ground.
    expect(at("Ankle_L").sub(at("Ankle_R")).dot(forward)).toBeGreaterThan(0.25);
    expect(at("Ankle_L").sub(before.left).dot(forward)).toBeGreaterThan(0.1);
    expect(Math.abs(at("Ankle_R").y - before.right.y)).toBeLessThan(0.01);
    // The left fist has gone out to the side, away from the right.
    expect(at("Hand_L").distanceTo(at("Hand_R"))).toBeGreaterThan(0.4);
  });

  test("an attack that starts while still easing out of a step plays through its blow", () => {
    const { hero, settle } = poseHero(["1H_Melee_Attack_Slice_Diagonal", "1H_Melee_Attack_Slice_Horizontal", "1H_Melee_Attack_Stab"]);
    hero.setEquipment({ ...BARE, weapon: gearItem("rusted_blade") });
    settle(0);
    const clip = hero.attackClip();
    hero.oneShot(clip, { timeScale: 1.6 });
    const t0 = performance.now();
    hero.animate(t0 + 16, 0, 3);
    expect(hero.currentClip()).toContain("1H_Melee_Attack");
  });

  test("says which kit is missing instead of drawing nothing", () => {
    const assets = fakeHeroAssets();
    assets.kits = {};
    expect(() => makeHeroModelRig(assets, "witch")).toThrow(/viking_characters/);
  });
});
