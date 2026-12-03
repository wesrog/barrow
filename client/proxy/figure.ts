import * as THREE from "three";

/**
 * A stand-in for the Synty heroes where the licensed pack is not on disk (a
 * cloud checkout): a jointed mannequin with a Viking's proportions on bones
 * named like Synty's humanoid rig, with the rig's measured hand frames, and
 * the KayKit clips retargeted onto it the way the converter does it (each
 * mapped bone takes its source's world rotation through a rest-pose offset,
 * the rest directions aligned first, hip motion scaled by hip height, calm
 * clips' upper arms relaxed). The game's AnimRig drives it unchanged, so the
 * gait repose, arm poses and grips can be judged on adult proportions.
 */

/** Joint positions in the T-pose, metres, facing +Z with the figure's left at +X. Synty humans stand 1.8. */
const JOINTS: { name: string; parent: string | null; at: [number, number, number] }[] = [
  { name: "Root", parent: null, at: [0, 0, 0] },
  { name: "Hips", parent: "Root", at: [0, 0.98, 0] },
  { name: "Spine_01", parent: "Hips", at: [0, 1.1, 0] },
  { name: "Spine_02", parent: "Spine_01", at: [0, 1.24, 0] },
  { name: "Neck", parent: "Spine_02", at: [0, 1.5, 0] },
  { name: "Head", parent: "Neck", at: [0, 1.58, 0] },
  { name: "Clavicle_L", parent: "Spine_02", at: [0.04, 1.45, 0] },
  { name: "Shoulder_L", parent: "Clavicle_L", at: [0.2, 1.44, 0] },
  { name: "Elbow_L", parent: "Shoulder_L", at: [0.48, 1.44, 0] },
  { name: "Hand_L", parent: "Elbow_L", at: [0.74, 1.44, 0] },
  { name: "Clavicle_R", parent: "Spine_02", at: [-0.04, 1.45, 0] },
  { name: "Shoulder_R", parent: "Clavicle_R", at: [-0.2, 1.44, 0] },
  { name: "Elbow_R", parent: "Shoulder_R", at: [-0.48, 1.44, 0] },
  { name: "Hand_R", parent: "Elbow_R", at: [-0.74, 1.44, 0] },
  { name: "UpperLeg_L", parent: "Hips", at: [0.1, 0.94, 0] },
  { name: "LowerLeg_L", parent: "UpperLeg_L", at: [0.1, 0.52, 0] },
  { name: "Ankle_L", parent: "LowerLeg_L", at: [0.1, 0.09, 0] },
  { name: "Ball_L", parent: "Ankle_L", at: [0.1, 0.02, 0.13] },
  { name: "UpperLeg_R", parent: "Hips", at: [-0.1, 0.94, 0] },
  { name: "LowerLeg_R", parent: "UpperLeg_R", at: [-0.1, 0.52, 0] },
  { name: "Ankle_R", parent: "LowerLeg_R", at: [-0.1, 0.09, 0] },
  { name: "Ball_R", parent: "Ankle_R", at: [-0.1, 0.02, 0.13] },
];

/** World rotation of each bone in the T-pose. Synty's hands, as measured for the grips: fingers
 * along local X (+X left, -X right), index finger at +Z on the left and -Z on the right. */
const REST_FRAMES: Record<string, THREE.Quaternion> = {
  Hand_R: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI),
};

const KAYKIT_MAP: Record<string, string> = {
  Root: "root", Hips: "hips", Spine_01: "spine", Spine_02: "chest", Head: "head",
  Shoulder_L: "upperarml", Elbow_L: "lowerarml", Hand_L: "handl",
  Shoulder_R: "upperarmr", Elbow_R: "lowerarmr", Hand_R: "handr",
  UpperLeg_L: "upperlegl", LowerLeg_L: "lowerlegl", Ankle_L: "footl", Ball_L: "toesl",
  UpperLeg_R: "upperlegr", LowerLeg_R: "lowerlegr", Ankle_R: "footr", Ball_R: "toesr",
};
/** As the converter: calm clips get the upper arms turned down 32 degrees more. */
const RELAX_DEGREES = 32;
const CALM_CLIPS = new Set(["Idle", "Idle_B", "Unarmed_Idle", "Walking_A", "Walking_B", "Walking_D_Skeletons", "Running_A", "Running_B", "Interact", "PickUp"]);

const mat = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, flatShading: true });
const SKIN = mat(0xd9a77f);
const TUNIC = mat(0x6b4a2e);
const TROUSERS = mat(0x3d3a34);
const BOOTS = mat(0x2a211a);
const BELT = mat(0x1e1812);
const HAIR = mat(0xb8743a);
/** Bright gloves, so where the fists are reads at a glance. */
const GLOVES = mat(0xe8c040);

export interface Figure {
  group: THREE.Group;
  bones: Map<string, THREE.Bone>;
}

/** A limb segment from a bone to a point in its frame: a tapered eight-sided column. */
function segment(to: THREE.Vector3, r0: number, r1: number, material: THREE.Material): THREE.Mesh {
  const len = to.length();
  const geo = new THREE.CylinderGeometry(r1, r0, len, 8, 1);
  geo.translate(0, len / 2, 0);
  const mesh = new THREE.Mesh(geo, material);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().normalize());
  mesh.castShadow = true;
  return mesh;
}

function box(w: number, h: number, d: number, at: [number, number, number], material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(...at);
  mesh.castShadow = true;
  return mesh;
}

export function buildFigure(): Figure {
  const group = new THREE.Group();
  group.name = "ProxyFigure";
  const bones = new Map<string, THREE.Bone>();
  const worldAt = new Map<string, THREE.Vector3>();
  for (const j of JOINTS) {
    const bone = new THREE.Bone();
    bone.name = j.name;
    const at = new THREE.Vector3(...j.at);
    worldAt.set(j.name, at);
    const parent = j.parent ? bones.get(j.parent)! : null;
    const parentAt = j.parent ? worldAt.get(j.parent)! : new THREE.Vector3();
    const parentRest = (j.parent && REST_FRAMES[j.parent]) || new THREE.Quaternion();
    const rest = REST_FRAMES[j.name] ?? new THREE.Quaternion();
    // Local = parentRest^-1 * world.
    bone.position.copy(at.clone().sub(parentAt).applyQuaternion(parentRest.clone().invert()));
    bone.quaternion.copy(parentRest.clone().invert().multiply(rest));
    (parent ?? group).add(bone);
    bones.set(j.name, bone);
  }
  const b = (n: string) => bones.get(n)!;
  const local = (n: string, child: string) => {
    const v = worldAt.get(child)!.clone().sub(worldAt.get(n)!);
    return v.applyQuaternion((REST_FRAMES[n] ?? new THREE.Quaternion()).clone().invert());
  };
  // Body.
  b("Hips").add(box(0.34, 0.2, 0.22, [0, 0.02, 0], TROUSERS));
  b("Hips").add(box(0.36, 0.06, 0.24, [0, 0.1, 0], BELT));
  b("Spine_01").add(box(0.33, 0.16, 0.22, [0, 0.07, 0], TUNIC));
  b("Spine_02").add(box(0.36, 0.28, 0.25, [0, 0.12, 0], TUNIC));
  b("Spine_02").add(box(0.4, 0.08, 0.24, [0, 0.22, 0], TUNIC));
  b("Neck").add(segment(new THREE.Vector3(0, 0.1, 0), 0.055, 0.05, SKIN));
  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.115, 1), SKIN);
  head.scale.set(0.92, 1.08, 1);
  head.position.set(0, 0.11, 0.01);
  b("Head").add(head);
  b("Head").add(box(0.2, 0.08, 0.2, [0, 0.2, -0.02], HAIR));
  b("Head").add(box(0.16, 0.1, 0.06, [0, 0.03, 0.1], HAIR)); // beard, so the facing reads
  b("Head").add(box(0.03, 0.04, 0.04, [0, 0.11, 0.12], SKIN)); // nose
  for (const s of ["L", "R"]) {
    b(`Shoulder_${s}`).add(segment(local(`Shoulder_${s}`, `Elbow_${s}`), 0.065, 0.05, TUNIC));
    b(`Elbow_${s}`).add(segment(local(`Elbow_${s}`, `Hand_${s}`), 0.048, 0.038, SKIN));
    // A loose fist: fingers along the hand's X (out of the wrist), knuckles across Z.
    const x = s === "L" ? 1 : -1;
    b(`Hand_${s}`).add(box(0.1, 0.05, 0.09, [x * 0.06, 0, 0], GLOVES));
    b(`Hand_${s}`).add(box(0.04, 0.06, 0.03, [x * 0.05, 0, (s === "L" ? 1 : -1) * 0.055], GLOVES)); // thumb, index side
    b(`UpperLeg_${s}`).add(segment(local(`UpperLeg_${s}`, `LowerLeg_${s}`), 0.085, 0.06, TROUSERS));
    b(`LowerLeg_${s}`).add(segment(local(`LowerLeg_${s}`, `Ankle_${s}`), 0.06, 0.045, BOOTS));
    b(`Ankle_${s}`).add(box(0.1, 0.08, 0.22, [0, -0.04, 0.06], BOOTS));
  }
  return { group, bones };
}

/** Retarget a KayKit character's clips onto the figure, sampled at 30 fps. */
export function retargetKayKit(src: THREE.Object3D, clips: THREE.AnimationClip[], figure: Figure, names: string[]): THREE.AnimationClip[] {
  src.updateMatrixWorld(true);
  figure.group.updateMatrixWorld(true);
  const srcBone = (n: string) => src.getObjectByName(n)!;
  const order = [...figure.bones.keys()]; // JOINTS lists parents first
  const offsets = new Map<string, THREE.Quaternion>();
  const firstMappedDescendant = (name: string): string | null => {
    const queue = [...figure.bones.get(name)!.children].filter((c) => c instanceof THREE.Bone);
    while (queue.length) {
      const c = queue.shift()!;
      if (KAYKIT_MAP[c.name]) return c.name;
      queue.push(...c.children.filter((k) => k instanceof THREE.Bone));
    }
    return null;
  };
  const wq = (o: THREE.Object3D) => o.getWorldQuaternion(new THREE.Quaternion());
  const wp = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
  for (const name of order) {
    const sName = KAYKIT_MAP[name];
    if (!sName) continue;
    const s = srcBone(sName);
    const t = figure.bones.get(name)!;
    let restS = wq(s);
    const restT = wq(t);
    const child = firstMappedDescendant(name);
    if (child) {
      const dirT = wp(figure.bones.get(child)!).sub(wp(t)).normalize();
      const dirS = wp(srcBone(KAYKIT_MAP[child]!)).sub(wp(s)).normalize();
      restS = new THREE.Quaternion().setFromUnitVectors(dirS, dirT).multiply(restS);
    }
    offsets.set(name, restS.invert().multiply(restT));
  }
  const hipsT = wp(figure.bones.get("Hips")!).y;
  const hipsS = wp(srcBone("hips")).y;
  const hipScale = hipsT / hipsS;

  const mixer = new THREE.AnimationMixer(src);
  const out: THREE.AnimationClip[] = [];
  const restLocal = new Map([...figure.bones].map(([n, b]) => [n, b.quaternion.clone()]));
  const forward = new THREE.Vector3(0, 0, 1);
  for (const name of names) {
    const clip = clips.find((c) => c.name === name);
    if (!clip) continue;
    mixer.stopAllAction();
    const action = mixer.clipAction(clip);
    action.play();
    const frames = Math.max(2, Math.round(clip.duration * 30) + 1);
    const times: number[] = [];
    const quats = new Map<string, number[]>(order.map((n) => [n, []]));
    const hipPos: number[] = [];
    const relax = CALM_CLIPS.has(name);
    for (let f = 0; f < frames; f++) {
      const t = Math.min(clip.duration, f / 30);
      times.push(t);
      action.time = t;
      mixer.update(0);
      src.updateMatrixWorld(true);
      const posed = new Map<string, THREE.Quaternion>();
      for (const n of order) {
        const bone = figure.bones.get(n)!;
        const parentWorld = bone.parent instanceof THREE.Bone ? posed.get(bone.parent.name)! : new THREE.Quaternion();
        let world: THREE.Quaternion;
        const sName = KAYKIT_MAP[n];
        if (sName && offsets.has(n)) {
          world = wq(srcBone(sName)).multiply(offsets.get(n)!);
          if (relax && (n === "Shoulder_L" || n === "Shoulder_R")) {
            const sign = n === "Shoulder_L" ? -1 : 1;
            world.premultiply(new THREE.Quaternion().setFromAxisAngle(forward, THREE.MathUtils.degToRad(sign * RELAX_DEGREES)));
          }
        } else {
          world = parentWorld.clone().multiply(restLocal.get(n)!);
        }
        posed.set(n, world);
        const localQ = parentWorld.clone().invert().multiply(world);
        quats.get(n)!.push(localQ.x, localQ.y, localQ.z, localQ.w);
      }
      const hp = wp(srcBone("hips")).multiplyScalar(hipScale);
      hipPos.push(hp.x, hp.y, hp.z);
    }
    const tracks: THREE.KeyframeTrack[] = order.map((n) => new THREE.QuaternionKeyframeTrack(`${n}.quaternion`, times, quats.get(n)!));
    tracks.push(new THREE.VectorKeyframeTrack("Hips.position", times, hipPos));
    out.push(new THREE.AnimationClip(name, clip.duration, tracks));
  }
  mixer.stopAllAction();
  return out;
}
