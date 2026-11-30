import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { gripInto } from "../render/gear";
import { makeAnimRig, slideGripToButt } from "../render/modelRigs";
import { WEAPON_STYLES, type WeaponKind } from "../render/swings";
import { SYNTY_HUMAN_RIG, type ClipId } from "../render/rigSpec";
import { buildFigure, retargetKayKit } from "./figure";

/**
 * Dev page (/proxy.html): the hero's AnimRig on a Viking-proportioned
 * mannequin playing the retargeted KayKit clips, for checking arm poses and
 * grips without the Synty pack. Renders strips of one motion over time:
 * `window.__proxy.strip({ gait, clip, weapon, view, frames, span })`.
 */

/** A synthetic clock: AnimRig times one-shots with performance.now(). */
let clock = 0;
performance.now = () => clock;

const CLIPS = [
  "Idle", "Idle_Combat", "2H_Melee_Idle", "Walking_A", "Running_B",
  "1H_Melee_Attack_Chop", "1H_Melee_Attack_Slice_Diagonal", "1H_Melee_Attack_Slice_Horizontal", "1H_Melee_Attack_Stab",
  "2H_Melee_Attack_Chop", "2H_Melee_Attack_Slice", "2H_Melee_Attack_Stab", "2H_Melee_Attack_Spin",
  "Unarmed_Melee_Attack_Punch_A", "Unarmed_Melee_Attack_Punch_B", "Unarmed_Melee_Attack_Kick",
  "Spellcast_Shoot", "Spellcast_Raise", "2H_Ranged_Shoot", "2H_Ranged_Aiming", "Cheer", "Death_A",
];

const loader = new GLTFLoader();
const load = (url: string) => loader.loadAsync(url);

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2b2a33);
scene.add(new THREE.HemisphereLight(0xdfe6f0, 0x3a3228, 1.6));
const sun = new THREE.DirectionalLight(0xfff1d8, 2.2);
sun.position.set(6, 12, 8);
sun.castShadow = true;
sun.shadow.camera.left = -20;
sun.shadow.camera.right = 20;
sun.shadow.camera.top = 10;
sun.shadow.camera.bottom = -10;
sun.shadow.mapSize.set(2048, 2048);
scene.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: 0x45413a, roughness: 1 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const [kaykit, sword, axe, greatsword, hatchet] = await Promise.all([
  load("/assets-src/kaykit/characters/Skeleton_Warrior.glb"),
  load("/assets-src/kaykit/weapons/sword_1handed.gltf"),
  load("/assets-src/kaykit/weapons/axe_2handed.gltf"),
  load("/assets-src/kaykit/weapons/sword_2handed.gltf"),
  load("/assets-src/kaykit/weapons/axe_1handed.gltf"),
]);
const template = buildFigure();
const clips = retargetKayKit(kaykit.scene, kaykit.animations, template, CLIPS);

/** A spear: a long ash shaft with an iron head, pivoted at its middle like the Viking kit's. */
function spearScene(): THREE.Object3D {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x7a5a3a, roughness: 0.8, flatShading: true });
  const iron = new THREE.MeshStandardMaterial({ color: 0xb0b8c0, roughness: 0.4, flatShading: true });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.2, 6), wood);
  g.add(shaft);
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.4, 4), iron);
  head.position.y = 1.3;
  head.scale.z = 0.3;
  g.add(head);
  return g;
}

/**
 * Held pieces the way gear.ts hands one over: a wrapper with the length up +Y.
 * `mid` re-pivots a piece at the middle of its length, as the Viking two-handers
 * are (KayKit's sit on their butts), so the grip slide has its real work to do.
 */
type Weapon = "sword" | "axe1h" | "axe2h" | "sword2h" | "spear";
const WEAPONS: Record<Weapon, { scene: () => THREE.Object3D; scale: number; kind: WeaponKind; mid?: boolean }> = {
  sword: { scene: () => sword.scene, scale: 0.55, kind: "sword" },
  axe1h: { scene: () => hatchet.scene, scale: 0.5, kind: "axe" },
  axe2h: { scene: () => axe.scene, scale: 0.6, kind: "heavy", mid: true },
  sword2h: { scene: () => greatsword.scene, scale: 0.62, kind: "heavy" },
  spear: { scene: spearScene, scale: 0.8, kind: "spear" },
};
function weaponModel(kind: Weapon): THREE.Object3D {
  const model = WEAPONS[kind].scene().clone(true);
  model.scale.setScalar(WEAPONS[kind].scale);
  const wrapper = new THREE.Group();
  wrapper.add(model);
  if (WEAPONS[kind].mid) {
    const box = new THREE.Box3().setFromObject(wrapper);
    model.position.y -= (box.min.y + box.max.y) / 2;
  }
  return wrapper;
}

type View = "game" | "side" | "front" | "back";
interface StripOpts {
  gait?: "idle" | "run" | "walk";
  clip?: ClipId;
  weapon?: "none" | Weapon;
  view?: View;
  frames?: number;
  /** Seconds the strip covers. */
  span?: number;
  /** Seconds into the motion the strip starts. */
  from?: number;
  width?: number;
  height?: number;
  /** Half the view's height in metres (1.25 shows the whole figure). */
  zoom?: number;
  /** Height the view centres on. */
  centre?: number;
  /** Hold and swing by the weapon's kind (false: as the clips had it, before the styles). */
  styled?: boolean;
  /** A round shield on the left fist. */
  shield?: boolean;
}

/** A round wooden shield, its face across the back of the hand (the hand's -Y, away from the palm). */
function shieldModel(): THREE.Object3D {
  const wood = new THREE.MeshStandardMaterial({ color: 0x8a4a2a, roughness: 0.8, flatShading: true });
  const iron = new THREE.MeshStandardMaterial({ color: 0xb0b8c0, roughness: 0.4, flatShading: true });
  const g = new THREE.Group();
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.03, 12), wood);
  disc.position.y = -0.06;
  const boss = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), iron);
  boss.rotation.x = Math.PI;
  boss.position.y = -0.075;
  g.add(disc, boss);
  g.position.x = 0.06;
  return g;
}

const placed: THREE.Object3D[] = [];

function strip(opts: StripOpts): void {
  const { gait = "idle", clip, weapon = "none", view = "game", frames = 8, span = 1, from = 0.5, width = 1760, height = 420, zoom = 1.25, centre = 0.8, styled = true, shield = false } = opts;
  for (const o of placed) o.removeFromParent();
  placed.length = 0;
  const camDir = {
    game: new THREE.Vector3(14, 18, 14),
    side: new THREE.Vector3(10, 1.5, 0),
    front: new THREE.Vector3(1.5, 1.5, 10),
    back: new THREE.Vector3(-1.5, 2, -10),
  }[view].normalize();
  // The camera looks back along camDir, so its right hand is up x camDir: time runs left to right.
  const right = new THREE.Vector3(0, 1, 0).cross(camDir).normalize();
  const gap = 1.25 * Math.min(1, zoom / 1.25) + 0.2;
  for (let i = 0; i < frames; i++) {
    const fig = buildFigure();
    const mixer = new THREE.AnimationMixer(fig.group);
    const actions = new Map(clips.map((c) => [c.name, mixer.clipAction(c)]));
    const rig = makeAnimRig({ group: fig.group, mixer, actions, handSlotR: fig.bones.get("Hand_R")!, handSlotL: fig.bones.get("Hand_L")! }, SYNTY_HUMAN_RIG, "idle", gait === "walk" ? "walk" : "run");
    if (weapon !== "none") {
      const w = weaponModel(weapon);
      const style = styled ? WEAPON_STYLES[WEAPONS[weapon].kind] : null;
      if (style?.twoHanded) slideGripToButt(w, style.twoHanded.rightFromButt, 1);
      rig.attach("r", w);
      const two = WEAPONS[weapon].kind === "heavy" || WEAPONS[weapon].kind === "spear";
      if (two) {
        rig.setIdle("idle2h");
        rig.setTwoHandGrip(w);
      }
      rig.setWeaponStyle(style);
    }
    if (shield) fig.bones.get("Hand_L")!.add(shieldModel());
    const holder = new THREE.Group();
    holder.add(fig.group);
    // Hero scale as in the game.
    fig.group.scale.setScalar((2.17 * 0.72) / 1.8);
    holder.position.copy(right.clone().multiplyScalar((i - (frames - 1) / 2) * gap));
    scene.add(holder);
    placed.push(holder);
    const speed = gait === "idle" ? 0 : gait === "walk" ? 2 : 4.5;
    const t = from + (frames > 1 ? (i / (frames - 1)) * span : 0);
    clock = 0;
    const dt = 1000 / 60;
    if (clip) {
      // Settle into the stance, then swing.
      for (; clock < 1000; clock += dt) rig.animate(clock, 0, speed);
      rig.oneShot(clip);
      const end = clock + t * 1000;
      for (; clock < end; clock += dt) rig.animate(clock, 0, speed);
      rig.animate(end, 0, speed);
    } else {
      const end = t * 1000 + 1000;
      for (; clock < end; clock += dt) rig.animate(clock, 0, speed);
    }
  }
  const aspect = width / height;
  const halfH = zoom;
  const cam = new THREE.OrthographicCamera(-halfH * aspect, halfH * aspect, halfH, -halfH, 0.1, 100);
  cam.position.copy(camDir.clone().multiplyScalar(30)).add(new THREE.Vector3(0, centre, 0));
  cam.lookAt(0, centre, 0);
  renderer.setSize(width, height);
  renderer.render(scene, cam);
}

/**
 * How close a one-handed swing's blade comes to the shield, through the swing:
 * per sixtieth of a second, the nearest blade vertex to the shield's face disc
 * (0 where they cross), so a swing that cuts through its own shield shows up.
 */
function clearance(opts: { clip: ClipId; weapon?: Weapon; seconds?: number }): { t: number; gap: number }[] {
  const { clip, weapon = "sword", seconds = 1 } = opts;
  const fig = buildFigure();
  const mixer = new THREE.AnimationMixer(fig.group);
  const actions = new Map(clips.map((c) => [c.name, mixer.clipAction(c)]));
  const rig = makeAnimRig({ group: fig.group, mixer, actions, handSlotR: fig.bones.get("Hand_R")!, handSlotL: fig.bones.get("Hand_L")! }, SYNTY_HUMAN_RIG, "idle", "run");
  const w = weaponModel(weapon);
  rig.attach("r", w);
  rig.setWeaponStyle(WEAPON_STYLES[WEAPONS[weapon].kind]);
  const shield = shieldModel();
  fig.bones.get("Hand_L")!.add(shield);
  fig.group.scale.setScalar((2.17 * 0.72) / 1.8);
  const disc = shield.children[0]!;
  const out: { t: number; gap: number }[] = [];
  const dt = 1000 / 60;
  clock = 0;
  for (; clock < 1000; clock += dt) rig.animate(clock, 0, 0);
  rig.oneShot(clip);
  const start = clock;
  for (; clock < start + seconds * 1000; clock += dt) {
    rig.animate(clock, 0, 0);
    fig.group.updateMatrixWorld(true);
    const toDisc = disc.matrixWorld.clone().invert();
    const scale = disc.getWorldScale(new THREE.Vector3()).x;
    let gap = Infinity;
    w.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const pos = o.geometry.getAttribute("position");
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).applyMatrix4(toDisc);
        const radial = Math.max(0, Math.hypot(v.x, v.z) - 0.3);
        gap = Math.min(gap, Math.hypot(radial, Math.max(0, Math.abs(v.y) - 0.015)) * scale);
      }
    });
    out.push({ t: +((clock - start) / 1000).toFixed(3), gap: +gap.toFixed(3) });
  }
  return out;
}

(window as unknown as { __proxy: unknown }).__proxy = { strip, clearance, clips: clips.map((c) => c.name) };
document.title = "proxy ready";
