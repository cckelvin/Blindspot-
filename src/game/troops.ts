import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { fetchCachedAssetBuffer } from './assetCache';
import type { ProceduralTextureSet } from './textures';
import type { Team, WeaponId } from './types';
import { getAlignedGunPrototype, type AlignedGunMeta } from './weapons';

export type TroopModelVariant = 'classic' | 'cod';

export interface LoadedTroopTemplate {
  variant: TroopModelVariant;
  prototype: THREE.Group;
  height: number;
  hasSkinnedMesh: boolean;
  isFallback: boolean;
}

export interface TroopTemplateSet {
  classic: LoadedTroopTemplate;
  cod: LoadedTroopTemplate;
}

export type NpcTacticalState =
  | 'formation'
  | 'movingToCover'
  | 'inCover'
  | 'peekFire'
  | 'flank'
  | 'regroup';

export interface TroopUniforms {
  uStridePhase: { value: number };
  uWalkWeight: { value: number };
  uCrouchWeight: { value: number };
  uRecoil: { value: number };
  uBreathPhase: { value: number };
  uTurnLean: { value: number };
  uStrafeLean: { value: number };
  uHitFlinch: { value: number };
}

export interface TroopVisual {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  modelContainer: THREE.Group;
  weaponPivot: THREE.Group;
  headHitbox: THREE.Mesh;
  bodyHitbox: THREE.Mesh;
  muzzleOffset: THREE.Object3D;
  flashSprite: THREE.Sprite;
  flashMat: THREE.SpriteMaterial;
  hpBarGroup: THREE.Group;
  hpFillMesh: THREE.Mesh;
  coverIndicator: THREE.Mesh;
  teamRingMat: THREE.MeshBasicMaterial;
  materials: THREE.MeshStandardMaterial[];
  uniformsList: TroopUniforms[];
  flashHitTimer: number;
  flashMuzzleTimer: number;
  deathTilt: number;
  deathProgress: number;
  stridePhase: number;
  walkWeight: number;
  crouchWeight: number;
  recoilOffset: number;
  setWeaponModel: (weaponId: WeaponId) => void;
  setHpRatio: (ratio: number, visible: boolean) => void;
  triggerHitFlash: () => void;
  triggerMuzzleFlash: () => void;
  updateAnimation: (
    dt: number,
    elapsed: number,
    alive: boolean,
    speed: number,
    aimYaw: number,
    crouching: boolean,
    inCover: boolean,
    turnRate: number,
    strafeLean?: number,
    reloading?: boolean,
    reloadProgress?: number,
  ) => void;
  dispose?: () => void;
}

interface CodSkeletonRig {
  pelvis: THREE.Bone | null;
  pelvisBindPos: THREE.Vector3;
  pelvisBindQuat: THREE.Quaternion;
  pelvisPitchAxis: THREE.Vector3;
  pelvisYawAxis: THREE.Vector3;
  pelvisRollAxis: THREE.Vector3;
  spine1: THREE.Bone | null;
  spine1BindQuat: THREE.Quaternion;
  spine1PitchAxis: THREE.Vector3;
  spine1YawAxis: THREE.Vector3;
  spine2: THREE.Bone | null;
  spine2BindQuat: THREE.Quaternion;
  spine2PitchAxis: THREE.Vector3;
  spine2YawAxis: THREE.Vector3;
  spine2RollAxis: THREE.Vector3;
  head: THREE.Bone | null;
  headBindQuat: THREE.Quaternion;
  headPitchAxis: THREE.Vector3;
  headYawAxis: THREE.Vector3;
  lThigh: THREE.Bone | null;
  lThighBindQuat: THREE.Quaternion;
  lThighPitchAxis: THREE.Vector3;
  lCalf: THREE.Bone | null;
  lCalfBindQuat: THREE.Quaternion;
  lCalfPitchAxis: THREE.Vector3;
  lFoot: THREE.Bone | null;
  lFootBindQuat: THREE.Quaternion;
  lFootPitchAxis: THREE.Vector3;
  rThigh: THREE.Bone | null;
  rThighBindQuat: THREE.Quaternion;
  rThighPitchAxis: THREE.Vector3;
  rCalf: THREE.Bone | null;
  rCalfBindQuat: THREE.Quaternion;
  rCalfPitchAxis: THREE.Vector3;
  rFoot: THREE.Bone | null;
  rFootBindQuat: THREE.Quaternion;
  rFootPitchAxis: THREE.Vector3;
  lUpperArm: THREE.Bone | null;
  lUpperReadyQuat: THREE.Quaternion;
  lUpperReloadQuat: THREE.Quaternion;
  lForearm: THREE.Bone | null;
  lForeReadyQuat: THREE.Quaternion;
  lForeReloadQuat: THREE.Quaternion;
  rUpperArm: THREE.Bone | null;
  rUpperReadyQuat: THREE.Quaternion;
  rUpperPitchAxis: THREE.Vector3;
  rForearm: THREE.Bone | null;
  rForeReadyQuat: THREE.Quaternion;
  thighLen: number;
  shinLen: number;
  modelScale: number;
}

const TARGET_HEIGHT = 1.84;

function buildFallbackTroop(): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x5c5b52, roughness: 0.8, metalness: 0.12 });
  const gearMat = new THREE.MeshStandardMaterial({ color: 0x2f312e, roughness: 0.6, metalness: 0.4 });
  const helmetMat = new THREE.MeshStandardMaterial({ color: 0x474942, roughness: 0.65, metalness: 0.25 });

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.68, 0.28), bodyMat);
  torso.position.y = 1.12;
  g.add(torso);

  const vest = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.48, 0.34), gearMat);
  vest.position.y = 1.16;
  g.add(vest);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 10), helmetMat);
  head.position.y = 1.66;
  g.add(head);

  const legGeo = new THREE.CylinderGeometry(0.09, 0.08, 0.78, 8);
  const legL = new THREE.Mesh(legGeo, bodyMat);
  legL.position.set(-0.13, 0.39, 0);
  g.add(legL);
  const legR = new THREE.Mesh(legGeo, bodyMat);
  legR.position.set(0.13, 0.39, 0);
  g.add(legR);

  g.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
  return g;
}

function attachArticulatedWalkShader(mat: THREE.MeshStandardMaterial): TroopUniforms {
  const uniforms: TroopUniforms = {
    uStridePhase: { value: 0 },
    uWalkWeight: { value: 0 },
    uCrouchWeight: { value: 0 },
    uRecoil: { value: 0 },
    uBreathPhase: { value: Math.random() * Math.PI * 2 },
    uTurnLean: { value: 0 },
    uStrafeLean: { value: 0 },
    uHitFlinch: { value: 0 },
  };

  mat.customProgramCacheKey = () => 'troop-walk-articulated-v3';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uStridePhase = uniforms.uStridePhase;
    shader.uniforms.uWalkWeight = uniforms.uWalkWeight;
    shader.uniforms.uCrouchWeight = uniforms.uCrouchWeight;
    shader.uniforms.uRecoil = uniforms.uRecoil;
    shader.uniforms.uBreathPhase = uniforms.uBreathPhase;
    shader.uniforms.uTurnLean = uniforms.uTurnLean;
    shader.uniforms.uStrafeLean = uniforms.uStrafeLean;
    shader.uniforms.uHitFlinch = uniforms.uHitFlinch;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      uniform float uStridePhase;
      uniform float uWalkWeight;
      uniform float uCrouchWeight;
      uniform float uRecoil;
      uniform float uBreathPhase;
      uniform float uTurnLean;
      uniform float uStrafeLean;
      uniform float uHitFlinch;
      `,
    );

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      {
        vec3 p = transformed;

        float weaponMask = smoothstep(0.105, 0.155, p.z) * smoothstep(-0.12, -0.025, p.y);
        float legRegion = (1.0 - smoothstep(-0.07, 0.045, p.y)) * (1.0 - weaponMask);
        float torsoRegion = smoothstep(-0.02, 0.13, p.y);
        float headRegion = smoothstep(0.28, 0.42, p.y);
        float ankleRegion = (1.0 - smoothstep(-0.46, -0.35, transformed.y)) * (1.0 - weaponMask);

        float leftW = smoothstep(0.032, -0.032, p.x);
        float rightW = smoothstep(-0.032, 0.032, p.x);
        float leftLegW = leftW * legRegion;
        float rightLegW = rightW * legRegion;

        float phL = uStridePhase;
        float phR = uStridePhase + 3.14159265;
        float sL = sin(phL) + 0.18 * sin(2.0 * phL);
        float sR = sin(phR) + 0.18 * sin(2.0 * phR);

        float hipAmp = 0.42 * (0.65 + 0.35 * uWalkWeight);
        float hipAngleL = (sL * hipAmp - 0.10) * uWalkWeight;
        float hipAngleR = (sR * hipAmp + 0.10) * uWalkWeight;

        float hipY = -0.04;
        float dyHip = p.y - hipY;
        float cL = cos(hipAngleL), snL = sin(hipAngleL);
        vec2 rotL = vec2(p.z * cL - dyHip * snL, p.z * snL + dyHip * cL + hipY);
        float cR = cos(hipAngleR), snR = sin(hipAngleR);
        vec2 rotR = vec2(p.z * cR - dyHip * snR, p.z * snR + dyHip * cR + hipY);

        p.z = mix(p.z, rotL.x, leftLegW);
        p.y = mix(p.y, rotL.y, leftLegW);
        p.z = mix(p.z, rotR.x, rightLegW);
        p.y = mix(p.y, rotR.y, rightLegW);

        float kneeW = (1.0 - smoothstep(-0.27, -0.16, transformed.y)) * (1.0 - weaponMask);
        float swingL = max(0.0, sin(phL - 0.35)) * 0.62 * uWalkWeight * leftW * kneeW;
        float swingR = max(0.0, sin(phR - 0.35)) * 0.62 * uWalkWeight * rightW * kneeW;
        float kneeBend = swingL + swingR;

        if (kneeBend > 0.0001) {
          float kneeY = -0.23;
          float dyK = p.y - kneeY;
          float cK = cos(-kneeBend), sK = sin(-kneeBend);
          float newZ = p.z * cK - dyK * sK;
          float newY = p.z * sK + dyK * cK + kneeY;
          p.z = newZ;
          p.y = newY;
          p.y += kneeBend * 0.052;
        }

        float toeL = cos(phL) * 0.16 * uWalkWeight * leftW * ankleRegion;
        float toeR = cos(phR) * 0.16 * uWalkWeight * rightW * ankleRegion;
        p.y += (toeL + toeR) * (transformed.z - 0.02);

        if (uCrouchWeight > 0.001) {
          float kneePush = max(0.0, 1.0 - abs(transformed.y + 0.235) * 4.3);
          p.z += kneePush * 0.125 * uCrouchWeight * (1.0 - weaponMask);
          p.y -= smoothstep(-0.46, 0.09, transformed.y) * 0.175 * uCrouchWeight;
        }

        float hipShiftX = sin(phL) * 0.018 * uWalkWeight * smoothstep(-0.35, 0.06, transformed.y);
        p.x += hipShiftX;

        float twist = -sin(phL) * 0.115 * uWalkWeight * torsoRegion;
        float cT = cos(twist), sT = sin(twist);
        float tx = p.x * cT - p.z * sT;
        float tz = p.x * sT + p.z * cT;
        p.x = tx;
        p.z = tz;

        float headFix = sin(phL) * 0.04 * uWalkWeight * headRegion;
        p.x += headFix * 0.18;

        float leanFwd = (0.115 * uWalkWeight + 0.055 * uCrouchWeight - uRecoil * 0.15 - uHitFlinch * 0.28) * torsoRegion;
        float leanSide = (uTurnLean + uStrafeLean) * torsoRegion + sin(phL) * 0.026 * uWalkWeight * torsoRegion;
        p.z += (p.y + 0.02) * leanFwd;
        p.x += (p.y + 0.02) * leanSide;

        float strideBob = (0.5 - 0.5 * cos(2.0 * phL)) * 0.028 * uWalkWeight;
        float breath = sin(uBreathPhase) * 0.0055 * (1.0 - uWalkWeight * 0.45) * torsoRegion;
        p.y += strideBob + breath - uWalkWeight * 0.012 * torsoRegion;

        p.z -= (uRecoil * 0.06 + uHitFlinch * 0.08) * (torsoRegion + weaponMask);

        transformed = p;
      }
      `,
    );
  };

  mat.needsUpdate = true;
  return uniforms;
}

const cachedTemplatePromises = new Map<string, Promise<LoadedTroopTemplate>>();
let cachedSetPromise: Promise<TroopTemplateSet> | null = null;

THREE.Cache.enabled = true;

function measureSkinnedBounds(model: THREE.Object3D): THREE.Box3 {
  model.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  let foundSkinned = false;

  model.traverse((obj) => {
    const skinned = obj as THREE.SkinnedMesh;
    if (skinned.isSkinnedMesh && skinned.geometry?.attributes?.position) {
      foundSkinned = true;
      skinned.updateMatrixWorld(true);
      const pos = skinned.geometry.attributes.position;
      const step = pos.count > 6000 ? 2 : 1;
      for (let i = 0; i < pos.count; i += step) {
        v.fromBufferAttribute(pos, i);
        skinned.applyBoneTransform(i, v);
        v.applyMatrix4(skinned.matrixWorld);
        box.expandByPoint(v);
      }
    }
  });

  if (!foundSkinned || box.isEmpty()) {
    box.setFromObject(model);
  }
  return box;
}

export function loadTroopTemplate(
  url = '/models/cod_troop.glb',
  variant: TroopModelVariant = 'cod',
): Promise<LoadedTroopTemplate> {
  const existing = cachedTemplatePromises.get(url);
  if (existing) {
    return existing;
  }

  const promise = (async (): Promise<LoadedTroopTemplate> => {
    const loader = new GLTFLoader();
    try {
      const arrayBuffer = await fetchCachedAssetBuffer(url);
      const gltf = await loader.parseAsync(arrayBuffer, '/models/');
      const root = new THREE.Group();
      const model = gltf.scene;

      let hasSkinnedMesh = false;
      model.traverse((child) => {
        if ((child as THREE.SkinnedMesh).isSkinnedMesh) {
          hasSkinnedMesh = true;
        }
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
      });

      const box = measureSkinnedBounds(model);
      const size = box.getSize(new THREE.Vector3());
      const minY = box.min.y;
      const scale = size.y > 0.001 ? TARGET_HEIGHT / size.y : 1;

      model.scale.setScalar(scale);
      model.position.y = -minY * scale;

      root.add(model);
      root.userData.modelScale = scale;
      return {
        variant,
        prototype: root,
        height: TARGET_HEIGHT,
        hasSkinnedMesh,
        isFallback: false,
      };
    } catch (err) {
      cachedTemplatePromises.delete(url);
      console.warn(`${url} failed to load, using procedural fallback:`, err);
      return {
        variant: 'classic',
        prototype: buildFallbackTroop(),
        height: TARGET_HEIGHT,
        hasSkinnedMesh: false,
        isFallback: true,
      };
    }
  })();

  cachedTemplatePromises.set(url, promise);
  return promise;
}

export function loadMixedTroopTemplates(): Promise<TroopTemplateSet> {
  if (!cachedSetPromise) {
    cachedSetPromise = (async () => {
      const cod = await loadTroopTemplate('/models/cod_troop.glb', 'cod');
      return { classic: cod, cod };
    })();
  }
  return cachedSetPromise;
}

function findBone(root: THREE.Object3D, substring: string): THREE.Bone | null {
  let found: THREE.Bone | null = null;
  root.traverse((obj) => {
    if (!found && (obj as THREE.Bone).isBone && obj.name.includes(substring)) {
      found = obj as THREE.Bone;
    }
  });
  return found;
}

function worldAxisToBoneLocal(
  bone: THREE.Bone | null,
  worldAxis: THREE.Vector3,
  fallback: THREE.Vector3,
): THREE.Vector3 {
  if (!bone) return fallback.clone();
  const qWorld = new THREE.Quaternion();
  bone.getWorldQuaternion(qWorld);
  return worldAxis.clone().applyQuaternion(qWorld.invert()).normalize();
}

function aimBoneLocalX(
  bone: THREE.Bone | null,
  childBone: THREE.Bone | null,
  targetInRootSpace: THREE.Vector3,
  rootObj: THREE.Object3D,
): THREE.Quaternion {
  if (!bone || !childBone || !bone.parent) return new THREE.Quaternion();
  rootObj.updateMatrixWorld(true);
  const bPos = new THREE.Vector3();
  const cPos = new THREE.Vector3();
  bone.getWorldPosition(bPos);
  childBone.getWorldPosition(cPos);
  const targetWorld = targetInRootSpace.clone();
  rootObj.localToWorld(targetWorld);

  const curDir = cPos.sub(bPos).normalize();
  const tgtDir = targetWorld.sub(bPos).normalize();
  const qDelta = new THREE.Quaternion().setFromUnitVectors(curDir, tgtDir);
  const parentQuat = new THREE.Quaternion();
  bone.parent.getWorldQuaternion(parentQuat);
  const boneQuat = new THREE.Quaternion();
  bone.getWorldQuaternion(boneQuat);
  const newWorldQuat = qDelta.multiply(boneQuat);
  bone.quaternion.copy(parentQuat.invert().multiply(newWorldQuat));
  rootObj.updateMatrixWorld(true);
  return bone.quaternion.clone();
}

function setupCodSkeletonRig(modelRoot: THREE.Object3D, modelScale: number): CodSkeletonRig {
  // Ensure rest bind pose world matrices are fresh before computing exact local axes
  modelRoot.updateMatrixWorld(true);

  const pelvis = findBone(modelRoot, 'Bip01_Pelvis');
  const spine1 = findBone(modelRoot, 'Bip01_Spine1');
  const spine2 = findBone(modelRoot, 'Bip01_Spine2');
  const head = findBone(modelRoot, 'Bip01_Head1');

  const lThigh = findBone(modelRoot, 'Bip01_L_Thigh');
  const lCalf = findBone(modelRoot, 'Bip01_L_Calf');
  const lFoot = findBone(modelRoot, 'Bip01_L_Foot');
  const rThigh = findBone(modelRoot, 'Bip01_R_Thigh');
  const rCalf = findBone(modelRoot, 'Bip01_R_Calf');
  const rFoot = findBone(modelRoot, 'Bip01_R_Foot');

  const lUpperArm = findBone(modelRoot, 'Bip01_L_UpperArm');
  const lForearm = findBone(modelRoot, 'Bip01_L_Forearm');
  const lHand = findBone(modelRoot, 'Bip01_L_Hand');
  const rUpperArm = findBone(modelRoot, 'Bip01_R_UpperArm');
  const rForearm = findBone(modelRoot, 'Bip01_R_Forearm');
  const rHand = findBone(modelRoot, 'Bip01_R_Hand');

  // Character space world axes (in identity modelRoot pose: +X Left, +Y Up, +Z Front)
  const wPitch = new THREE.Vector3(1, 0, 0);
  const wYaw = new THREE.Vector3(0, 1, 0);
  const wRoll = new THREE.Vector3(0, 0, 1);

  const pelvisPitchAxis = worldAxisToBoneLocal(pelvis, wPitch, wPitch);
  const pelvisYawAxis = worldAxisToBoneLocal(pelvis, wYaw, wYaw);
  const pelvisRollAxis = worldAxisToBoneLocal(pelvis, wRoll, wRoll);

  const spine1PitchAxis = worldAxisToBoneLocal(spine1, wPitch, wRoll);
  const spine1YawAxis = worldAxisToBoneLocal(spine1, wYaw, wPitch);
  const spine2PitchAxis = worldAxisToBoneLocal(spine2, wPitch, wRoll);
  const spine2YawAxis = worldAxisToBoneLocal(spine2, wYaw, wPitch);
  const spine2RollAxis = worldAxisToBoneLocal(spine2, wRoll, wYaw);
  const headPitchAxis = worldAxisToBoneLocal(head, wPitch, wRoll);
  const headYawAxis = worldAxisToBoneLocal(head, wYaw, wPitch);

  const lThighPitchAxis = worldAxisToBoneLocal(lThigh, wPitch, wRoll);
  const lCalfPitchAxis = worldAxisToBoneLocal(lCalf, wPitch, wRoll);
  const lFootPitchAxis = worldAxisToBoneLocal(lFoot, wPitch, wRoll);
  const rThighPitchAxis = worldAxisToBoneLocal(rThigh, wPitch, wRoll);
  const rCalfPitchAxis = worldAxisToBoneLocal(rCalf, wPitch, wRoll);
  const rFootPitchAxis = worldAxisToBoneLocal(rFoot, wPitch, wRoll);

  // Measure actual thigh and shin vertical lengths in modelRoot meters for zero-float grounding
  let thighLen = 0.43;
  let shinLen = 0.44;
  if (lThigh && lCalf && lFoot) {
    const pHip = new THREE.Vector3();
    const pKnee = new THREE.Vector3();
    const pAnkle = new THREE.Vector3();
    lThigh.getWorldPosition(pHip);
    lCalf.getWorldPosition(pKnee);
    lFoot.getWorldPosition(pAnkle);
    thighLen = Math.max(0.25, Math.abs(pHip.y - pKnee.y));
    shinLen = Math.max(0.25, Math.abs(pKnee.y - pAnkle.y));
  }

  // Solve clean right-handed tactical rifle grip in +Z forward modelContainer space
  const rUpperReadyQuat = aimBoneLocalX(rUpperArm, rForearm, new THREE.Vector3(-0.24, 1.18, 0.08), modelRoot);
  const rForeReadyQuat = aimBoneLocalX(rForearm, rHand, new THREE.Vector3(-0.085, 1.24, 0.22), modelRoot);
  const rUpperPitchAxis = worldAxisToBoneLocal(rUpperArm, wPitch, wRoll);

  const lUpperReadyQuat = aimBoneLocalX(lUpperArm, lForearm, new THREE.Vector3(0.08, 1.18, 0.22), modelRoot);
  const lForeReadyQuat = aimBoneLocalX(lForearm, lHand, new THREE.Vector3(-0.055, 1.26, 0.42), modelRoot);

  // Solve left-arm tactical reload pose (reach down to vest mag pouch cleanly)
  const lUpperReloadQuat = aimBoneLocalX(lUpperArm, lForearm, new THREE.Vector3(0.18, 1.1, 0.11), modelRoot);
  const lForeReloadQuat = aimBoneLocalX(lForearm, lHand, new THREE.Vector3(0.04, 1.02, 0.24), modelRoot);

  // Restore ready pose immediately
  if (lUpperArm) lUpperArm.quaternion.copy(lUpperReadyQuat);
  if (lForearm) lForearm.quaternion.copy(lForeReadyQuat);
  modelRoot.updateMatrixWorld(true);

  return {
    pelvis,
    pelvisBindPos: pelvis ? pelvis.position.clone() : new THREE.Vector3(),
    pelvisBindQuat: pelvis ? pelvis.quaternion.clone() : new THREE.Quaternion(),
    pelvisPitchAxis,
    pelvisYawAxis,
    pelvisRollAxis,
    spine1,
    spine1BindQuat: spine1 ? spine1.quaternion.clone() : new THREE.Quaternion(),
    spine1PitchAxis,
    spine1YawAxis,
    spine2,
    spine2BindQuat: spine2 ? spine2.quaternion.clone() : new THREE.Quaternion(),
    spine2PitchAxis,
    spine2YawAxis,
    spine2RollAxis,
    head,
    headBindQuat: head ? head.quaternion.clone() : new THREE.Quaternion(),
    headPitchAxis,
    headYawAxis,
    lThigh,
    lThighBindQuat: lThigh ? lThigh.quaternion.clone() : new THREE.Quaternion(),
    lThighPitchAxis,
    lCalf,
    lCalfBindQuat: lCalf ? lCalf.quaternion.clone() : new THREE.Quaternion(),
    lCalfPitchAxis,
    lFoot,
    lFootBindQuat: lFoot ? lFoot.quaternion.clone() : new THREE.Quaternion(),
    lFootPitchAxis,
    rThigh,
    rThighBindQuat: rThigh ? rThigh.quaternion.clone() : new THREE.Quaternion(),
    rThighPitchAxis,
    rCalf,
    rCalfBindQuat: rCalf ? rCalf.quaternion.clone() : new THREE.Quaternion(),
    rCalfPitchAxis,
    rFoot,
    rFootBindQuat: rFoot ? rFoot.quaternion.clone() : new THREE.Quaternion(),
    rFootPitchAxis,
    lUpperArm,
    lUpperReadyQuat,
    lUpperReloadQuat,
    lForearm,
    lForeReadyQuat,
    lForeReloadQuat,
    rUpperArm,
    rUpperReadyQuat,
    rUpperPitchAxis,
    rForearm,
    rForeReadyQuat,
    thighLen,
    shinLen,
    modelScale: modelScale || 0.024,
  };
}

export function createTroopVisual(
  template: LoadedTroopTemplate,
  team: Team,
  npcId: string,
  textures: ProceduralTextureSet,
  isSoftwareGl: boolean,
  colorHexOverride?: number,
  weaponId: WeaponId = 'carbine',
  nameplateText?: string,
): TroopVisual {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const modelContainer = new THREE.Group();
  bodyPivot.add(modelContainer);

  const clonedModel = template.hasSkinnedMesh
    ? (cloneSkinned(template.prototype) as THREE.Group)
    : template.prototype.clone(true);

  const materials: THREE.MeshStandardMaterial[] = [];
  const uniformsList: TroopUniforms[] = [];

  const resolvedHex = colorHexOverride ?? (team === 'alpha' ? 0x38bdf8 : 0xef4444);
  const teamTint = new THREE.Color(resolvedHex).lerp(
    new THREE.Color(0xffffff),
    template.variant === 'cod' ? 0.8 : 0.7,
  );
  const teamEmissive = new THREE.Color(resolvedHex).multiplyScalar(
    template.variant === 'cod' ? 0.18 : 0.28,
  );

  clonedModel.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;

      const srcMats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const nextMats: THREE.MeshStandardMaterial[] = [];
      for (const rawMat of srcMats) {
        if (!rawMat) continue;
        const mat = rawMat.clone() as THREE.MeshStandardMaterial;
        mat.color.multiply(teamTint);
        mat.emissive.copy(teamEmissive);
        mat.emissiveIntensity = template.variant === 'cod' ? 0.16 : 0.24;
        mat.roughness = Math.max(0.5, mat.roughness || 0.82);
        mat.envMapIntensity = 0.65;
        if (!template.isFallback && template.variant === 'classic' && !template.hasSkinnedMesh) {
          uniformsList.push(attachArticulatedWalkShader(mat));
        }
        materials.push(mat);
        nextMats.push(mat);
      }
      if (nextMats.length > 0) {
        mesh.material = Array.isArray(mesh.material) ? nextMats : nextMats[0];
      }
    }
  });
  modelContainer.add(clonedModel);

  const codRig =
    template.variant === 'cod' && template.hasSkinnedMesh
      ? setupCodSkeletonRig(modelContainer, (template.prototype.userData.modelScale as number) || 0.024)
      : null;

  // Third-person weapon mount (positioned inside hands, facing +Z forward)
  const weaponPivot = new THREE.Group();
  const baseWeaponPos =
    template.variant === 'cod'
      ? new THREE.Vector3(-0.072, 1.275, 0.31)
      : new THREE.Vector3(0.14, 1.22, 0.34);
  weaponPivot.position.copy(baseWeaponPos);
  bodyPivot.add(weaponPivot);

  const gunHolder = new THREE.Group();
  weaponPivot.add(gunHolder);

  // Rifle muzzle & additive muzzle flash attached directly to weaponPivot
  const muzzleOffset = new THREE.Object3D();
  muzzleOffset.position.set(0, 0.02, 0.45);
  weaponPivot.add(muzzleOffset);

  const flashMat = new THREE.SpriteMaterial({
    map: textures.muzzleFlash,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    opacity: 0,
  });
  const flashSprite = new THREE.Sprite(flashMat);
  flashSprite.position.copy(muzzleOffset.position);
  flashSprite.scale.set(0.55, 0.55, 1);
  weaponPivot.add(flashSprite);

  let weaponLoadSeq = 0;
  const setWeaponModel = (wId: WeaponId) => {
    const seq = ++weaponLoadSeq;
    void getAlignedGunPrototype(wId).then((proto) => {
      if (!proto || seq !== weaponLoadSeq) return;
      while (gunHolder.children.length > 0) {
        gunHolder.remove(gunHolder.children[0]);
      }
      const clone = proto.clone(true);
      // Aligned weapon points -Z; flip PI around Y so barrel points +Z forward along character sightline
      clone.rotation.y = Math.PI;
      const thirdPersonScale = wId === 'shotgun' ? 0.88 : 0.92;
      clone.scale.setScalar(thirdPersonScale);
      clone.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = !isSoftwareGl;
          o.receiveShadow = true;
        }
      });
      gunHolder.add(clone);

      const meta = proto.userData.gunMeta as AlignedGunMeta | undefined;
      if (meta) {
        muzzleOffset.position.set(
          -meta.muzzleLocal.x * thirdPersonScale,
          meta.muzzleLocal.y * thirdPersonScale,
          -meta.muzzleLocal.z * thirdPersonScale + 0.02,
        );
        flashSprite.position.copy(muzzleOffset.position);
      }
    });
  };
  setWeaponModel(weaponId);

  // Subtle grounded contact shadow disc
  const shadowGeo = new THREE.PlaneGeometry(1.18, 1.18);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadow,
    transparent: true,
    depthWrite: false,
    opacity: 0.54,
  });
  const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.036;
  root.add(shadowPlane);

  // Grounded tactical team ring
  const ringColor = resolvedHex;
  const ringGeo = new THREE.RingGeometry(0.46, 0.54, 24);
  const teamRingMat = new THREE.MeshBasicMaterial({
    color: ringColor,
    transparent: true,
    opacity: team === 'alpha' ? 0.62 : 0.52,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const teamRing = new THREE.Mesh(ringGeo, teamRingMat);
  teamRing.rotation.x = -Math.PI / 2;
  teamRing.position.y = 0.042;
  root.add(teamRing);

  // Overhead team marker diamond
  const chevronGeo = new THREE.OctahedronGeometry(0.082, 0);
  const chevronMat = new THREE.MeshBasicMaterial({ color: ringColor });
  const chevron = new THREE.Mesh(chevronGeo, chevronMat);
  chevron.position.y = TARGET_HEIGHT + 0.34;
  bodyPivot.add(chevron);

  // Shield indicator ring visible when NPC holds cover
  const coverIndGeo = new THREE.RingGeometry(0.11, 0.145, 6);
  const coverIndMat = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.85,
  });
  const coverIndicator = new THREE.Mesh(coverIndGeo, coverIndMat);
  coverIndicator.position.y = TARGET_HEIGHT + 0.34;
  coverIndicator.visible = false;
  root.add(coverIndicator);

  // Compact world-space HP bar
  const hpBarGroup = new THREE.Group();
  hpBarGroup.position.set(0, TARGET_HEIGHT + 0.19, 0);
  hpBarGroup.visible = false;
  const hpBgGeo = new THREE.PlaneGeometry(0.68, 0.085);
  const hpBgMat = new THREE.MeshBasicMaterial({ color: 0x111214, transparent: true, opacity: 0.78, side: THREE.DoubleSide });
  const hpBg = new THREE.Mesh(hpBgGeo, hpBgMat);
  hpBarGroup.add(hpBg);

  const hpFillGeo = new THREE.PlaneGeometry(0.62, 0.052);
  hpFillGeo.translate(0.31, 0, 0);
  const hpFillMat = new THREE.MeshBasicMaterial({ color: ringColor, side: THREE.DoubleSide });
  const hpFillMesh = new THREE.Mesh(hpFillGeo, hpFillMat);
  hpFillMesh.position.set(-0.31, 0, 0.005);
  hpBarGroup.add(hpFillMesh);
  root.add(hpBarGroup);

  // Overhead camera-facing nameplate for real online human players
  let nameSprite: THREE.Sprite | null = null;
  let nameTex: THREE.CanvasTexture | null = null;
  let nameMat: THREE.SpriteMaterial | null = null;
  const cleanName = nameplateText?.trim();
  if (cleanName) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const teamCss = `#${new THREE.Color(ringColor).getHexString()}`;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.font = '700 40px "Rajdhani", "Inter", system-ui, sans-serif';
      const label = cleanName.slice(0, 18);
      const metrics = ctx.measureText(label);
      const boxW = Math.min(488, Math.max(170, metrics.width + 58));
      const boxX = (canvas.width - boxW) * 0.5;
      const boxY = 16;
      const boxH = 62;
      ctx.fillStyle = 'rgba(14, 15, 19, 0.76)';
      ctx.beginPath();
      ctx.roundRect(boxX, boxY, boxW, boxH, 8);
      ctx.fill();
      ctx.strokeStyle = teamCss;
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.fillStyle = teamCss;
      ctx.fillRect(boxX + 12, boxY + boxH - 6, boxW - 24, 3);

      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, canvas.width * 0.5, boxY + boxH * 0.47);
    }
    nameTex = new THREE.CanvasTexture(canvas);
    nameTex.colorSpace = THREE.SRGBColorSpace;
    nameTex.needsUpdate = true;
    nameMat = new THREE.SpriteMaterial({
      map: nameTex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    nameSprite = new THREE.Sprite(nameMat);
    nameSprite.renderOrder = 10;
    nameSprite.position.set(0, TARGET_HEIGHT + 0.56, 0);
    nameSprite.scale.set(1.62, 0.30, 1);
    root.add(nameSprite);
  }

  // Fast invisible raycast hitboxes (Headshot + Body)
  const hitboxMat = new THREE.MeshBasicMaterial({ visible: false });
  const headHitbox = new THREE.Mesh(new THREE.SphereGeometry(0.23, 8, 8), hitboxMat);
  headHitbox.position.set(0, 1.62, 0.03);
  headHitbox.userData = { npcId, team, zone: 'head' };
  bodyPivot.add(headHitbox);

  const bodyHitbox = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 1.38, 8), hitboxMat);
  bodyHitbox.position.set(0, 0.72, 0);
  bodyHitbox.userData = { npcId, team, zone: 'body' };
  bodyPivot.add(bodyHitbox);

  // Reusable scratch quaternions/eulers for skeletal animation (zero per-frame allocations)
  const _qTmp = new THREE.Quaternion();
  const _qTmp2 = new THREE.Quaternion();
  const _qTmp3 = new THREE.Quaternion();

  let reloadWeight = 0;

  const visual: TroopVisual = {
    root,
    bodyPivot,
    modelContainer,
    weaponPivot,
    headHitbox,
    bodyHitbox,
    muzzleOffset,
    flashSprite,
    flashMat,
    hpBarGroup,
    hpFillMesh,
    coverIndicator,
    teamRingMat,
    materials,
    uniformsList,
    flashHitTimer: 0,
    flashMuzzleTimer: 0,
    deathTilt: Math.random() > 0.5 ? 1 : -1,
    deathProgress: 0,
    stridePhase: Math.random() * Math.PI * 2,
    walkWeight: 0,
    crouchWeight: 0,
    recoilOffset: 0,
    setWeaponModel,
    setHpRatio(ratio: number, visible: boolean) {
      const clamped = THREE.MathUtils.clamp(ratio, 0, 1);
      hpBarGroup.visible = visible && clamped > 0;
      hpFillMesh.scale.x = Math.max(0.01, clamped);
    },
    triggerHitFlash() {
      visual.flashHitTimer = 0.12;
      for (const m of materials) {
        m.emissive.setHex(0xffffff);
        m.emissiveIntensity = 0.9;
      }
    },
    triggerMuzzleFlash() {
      visual.flashMuzzleTimer = 0.08;
      visual.recoilOffset = 1.0;
      flashMat.rotation = Math.random() * Math.PI * 2;
    },
    updateAnimation(
      dt,
      elapsed,
      alive,
      speed,
      aimYaw,
      crouching,
      inCover,
      turnRate,
      strafeLean = 0,
      reloading = false,
      reloadProgress = 0,
    ) {
      if (visual.flashHitTimer > 0) {
        visual.flashHitTimer = Math.max(0, visual.flashHitTimer - dt);
        if (visual.flashHitTimer === 0) {
          for (const m of materials) {
            m.emissive.copy(teamEmissive);
            m.emissiveIntensity = template.variant === 'cod' ? 0.16 : 0.24;
          }
        }
      }

      if (visual.flashMuzzleTimer > 0) {
        visual.flashMuzzleTimer = Math.max(0, visual.flashMuzzleTimer - dt);
        flashMat.opacity = Math.min(1, visual.flashMuzzleTimer / 0.06);
      } else {
        flashMat.opacity = 0;
      }

      if (!alive) {
        visual.deathProgress = Math.min(1, visual.deathProgress + dt * 2.8);
        const eased = 1 - Math.pow(1 - visual.deathProgress, 3);
        bodyPivot.rotation.x = eased * (Math.PI * 0.48);
        bodyPivot.rotation.z = eased * visual.deathTilt * 0.22;
        bodyPivot.position.y = eased * 0.14;
        teamRingMat.opacity = Math.max(0, (1 - eased) * 0.35);
        chevron.visible = false;
        coverIndicator.visible = false;
        hpBarGroup.visible = false;
        if (nameSprite) nameSprite.visible = false;
        headHitbox.visible = false;
        bodyHitbox.visible = false;
        for (const u of uniformsList) {
          u.uWalkWeight.value = 0;
          u.uCrouchWeight.value = 0;
          u.uRecoil.value = 0;
          u.uHitFlinch.value = 0;
          u.uStrafeLean.value = 0;
        }
        return;
      }

      chevron.visible = true;
      if (nameSprite) nameSprite.visible = true;
      coverIndicator.visible = inCover;
      headHitbox.visible = true;
      bodyHitbox.visible = true;
      teamRingMat.opacity = team === 'alpha' ? 0.58 : 0.46;
      bodyPivot.rotation.y = aimYaw;

      const targetWalk = THREE.MathUtils.clamp((speed - 0.12) / 4.2, 0, 1);
      visual.walkWeight = THREE.MathUtils.damp(visual.walkWeight, targetWalk, 11, dt);
      visual.crouchWeight = THREE.MathUtils.damp(visual.crouchWeight, crouching ? 1 : 0, 9, dt);
      visual.recoilOffset = THREE.MathUtils.damp(visual.recoilOffset, 0, 13, dt);
      reloadWeight = THREE.MathUtils.damp(reloadWeight, reloading ? 1 : 0, 12, dt);

      if (visual.walkWeight > 0.02) {
        visual.stridePhase += dt * (2.2 + speed * 1.56);
      }

      const clampedTurn = THREE.MathUtils.clamp(turnRate * 0.065, -0.16, 0.16);
      const clampedStrafe = THREE.MathUtils.clamp(strafeLean * 0.12, -0.14, 0.14);
      const hitFlinch = visual.flashHitTimer > 0 ? Math.min(1, visual.flashHitTimer / 0.12) : 0;
      let verticalDrop = visual.crouchWeight * 0.28;

      const reloadWave = reloading ? Math.sin(THREE.MathUtils.clamp(reloadProgress, 0, 1) * Math.PI) : 0;
      const reloadArmBlend = reloading
        ? reloadProgress > 0.1 && reloadProgress < 0.78
          ? Math.sin(((reloadProgress - 0.1) / 0.68) * Math.PI)
          : 0
        : 0;
      const slapPulse = reloading && reloadProgress > 0.62 && reloadProgress < 0.8
        ? Math.sin(((reloadProgress - 0.62) / 0.18) * Math.PI)
        : 0;

      if (codRig) {
        // Biomechanically aligned skeletal animation in exact character axes (+Z front, +Y up, +X left)
        const phL = visual.stridePhase;
        const phR = visual.stridePhase + Math.PI;
        const swingWalkL = (Math.sin(phL) * 0.44 + 0.07 * Math.sin(2 * phL)) * visual.walkWeight;
        const swingWalkR = (Math.sin(phR) * 0.44 + 0.07 * Math.sin(2 * phR)) * visual.walkWeight;

        // Positive hipAngle swings thigh forward (+Z); crouching pitches both thighs forward + bends knees
        const hipL = swingWalkL * (1 - 0.35 * visual.crouchWeight) + visual.crouchWeight * 0.76;
        const hipR = swingWalkR * (1 - 0.35 * visual.crouchWeight) + visual.crouchWeight * 0.46;
        const kneeL = Math.max(0.04 * visual.walkWeight, Math.sin(phL - 0.48) * 0.68 * visual.walkWeight) + visual.crouchWeight * 1.38;
        const kneeR = Math.max(0.04 * visual.walkWeight, Math.sin(phR - 0.48) * 0.68 * visual.walkWeight) + visual.crouchWeight * 1.32;

        // Keep lowest boot planted at y = 0.00 across idle, walk, sprint, and crouch
        const fullLegLen = codRig.thighLen + codRig.shinLen;
        const dropL = codRig.thighLen * Math.cos(hipL) + codRig.shinLen * Math.cos(hipL - kneeL);
        const dropR = codRig.thighLen * Math.cos(hipR) + codRig.shinLen * Math.cos(hipR - kneeR);
        const stanceShortening = Math.max(0, fullLegLen - Math.max(dropL, dropR));
        verticalDrop = stanceShortening;
        modelContainer.position.y = -stanceShortening;

        // Pelvis stays at bind position (no horizontal _rootJoint shift!), with subtle hip yaw + weight shift roll
        if (codRig.pelvis) {
          codRig.pelvis.position.copy(codRig.pelvisBindPos);
          const hipYaw = Math.sin(phL) * 0.055 * visual.walkWeight - clampedTurn * 0.25;
          const hipRoll = Math.sin(phL) * 0.025 * visual.walkWeight;
          _qTmp.setFromAxisAngle(codRig.pelvisYawAxis, hipYaw);
          _qTmp2.setFromAxisAngle(codRig.pelvisRollAxis, hipRoll);
          codRig.pelvis.quaternion.copy(codRig.pelvisBindQuat).multiply(_qTmp).multiply(_qTmp2);
        }

        // Legs: around exact world +X pitch axis (-hip swings thigh +Z forward, +knee bends shin -Z back, +(hip-knee) keeps sole flat)
        if (codRig.lThigh) {
          _qTmp.setFromAxisAngle(codRig.lThighPitchAxis, -hipL);
          codRig.lThigh.quaternion.copy(codRig.lThighBindQuat).multiply(_qTmp);
        }
        if (codRig.lCalf) {
          _qTmp.setFromAxisAngle(codRig.lCalfPitchAxis, kneeL);
          codRig.lCalf.quaternion.copy(codRig.lCalfBindQuat).multiply(_qTmp);
        }
        if (codRig.lFoot) {
          const footCompL = THREE.MathUtils.clamp(hipL - kneeL * 0.92, -0.5, 0.5);
          _qTmp.setFromAxisAngle(codRig.lFootPitchAxis, footCompL);
          codRig.lFoot.quaternion.copy(codRig.lFootBindQuat).multiply(_qTmp);
        }

        if (codRig.rThigh) {
          _qTmp.setFromAxisAngle(codRig.rThighPitchAxis, -hipR);
          codRig.rThigh.quaternion.copy(codRig.rThighBindQuat).multiply(_qTmp);
        }
        if (codRig.rCalf) {
          _qTmp.setFromAxisAngle(codRig.rCalfPitchAxis, kneeR);
          codRig.rCalf.quaternion.copy(codRig.rCalfBindQuat).multiply(_qTmp);
        }
        if (codRig.rFoot) {
          const footCompR = THREE.MathUtils.clamp(hipR - kneeR * 0.92, -0.5, 0.5);
          _qTmp.setFromAxisAngle(codRig.rFootPitchAxis, footCompR);
          codRig.rFoot.quaternion.copy(codRig.rFootBindQuat).multiply(_qTmp);
        }

        // Upper spine: forward combat lean (+pitch) + counter-twist around vertical axis (+yaw)
        const breath = Math.sin(elapsed * 2.1 + visual.deathTilt) * 0.012 * (1 - visual.walkWeight * 0.5);
        const torsoPitch =
          breath +
          visual.walkWeight * 0.1 +
          visual.crouchWeight * 0.16 -
          visual.recoilOffset * 0.12 -
          hitFlinch * 0.22;
        const torsoTwist = -Math.sin(phL) * 0.065 * visual.walkWeight - reloadWave * 0.14;
        if (codRig.spine1) {
          _qTmp.setFromAxisAngle(codRig.spine1PitchAxis, torsoPitch * 0.48);
          _qTmp2.setFromAxisAngle(codRig.spine1YawAxis, torsoTwist * 0.48);
          codRig.spine1.quaternion.copy(codRig.spine1BindQuat).multiply(_qTmp).multiply(_qTmp2);
        }
        if (codRig.spine2) {
          _qTmp.setFromAxisAngle(codRig.spine2PitchAxis, torsoPitch * 0.52);
          _qTmp2.setFromAxisAngle(codRig.spine2YawAxis, torsoTwist * 0.52 - reloadWave * 0.1);
          _qTmp3.setFromAxisAngle(codRig.spine2RollAxis, clampedStrafe * 0.25);
          codRig.spine2.quaternion.copy(codRig.spine2BindQuat).multiply(_qTmp).multiply(_qTmp2).multiply(_qTmp3);
        }
        if (codRig.head) {
          // Head compensates torso lean & twist so eyes stay locked straight ahead downrange
          _qTmp.setFromAxisAngle(codRig.headPitchAxis, -torsoPitch * 0.65);
          _qTmp2.setFromAxisAngle(codRig.headYawAxis, -torsoTwist * 0.55);
          codRig.head.quaternion.copy(codRig.headBindQuat).multiply(_qTmp).multiply(_qTmp2);
        }

        // Left arm transitions cleanly from supporting rifle handguard -> vest mag pouch -> slap back on reload
        if (codRig.lUpperArm) {
          codRig.lUpperArm.quaternion.copy(codRig.lUpperReadyQuat).slerp(codRig.lUpperReloadQuat, reloadArmBlend);
        }
        if (codRig.lForearm) {
          codRig.lForearm.quaternion.copy(codRig.lForeReadyQuat).slerp(codRig.lForeReloadQuat, reloadArmBlend);
        }
        if (codRig.rUpperArm) {
          codRig.rUpperArm.quaternion.copy(codRig.rUpperReadyQuat);
          if (visual.recoilOffset > 0.01) {
            _qTmp.setFromAxisAngle(codRig.rUpperPitchAxis, -visual.recoilOffset * 0.14);
            codRig.rUpperArm.quaternion.multiply(_qTmp);
          }
        }
        if (codRig.rForearm) {
          codRig.rForearm.quaternion.copy(codRig.rForeReadyQuat);
        }

        bodyPivot.position.y = 0;
        bodyPivot.rotation.x = 0;
        bodyPivot.rotation.z = -clampedTurn * 0.24 - clampedStrafe * 0.22;

        const torsoFwdShift = Math.sin(torsoPitch) * 0.34;
        weaponPivot.position.set(
          baseWeaponPos.x + reloadWave * 0.03,
          baseWeaponPos.y - verticalDrop - reloadWave * 0.045 + slapPulse * 0.03,
          baseWeaponPos.z + torsoFwdShift - visual.recoilOffset * 0.06,
        );
        weaponPivot.rotation.set(
          -visual.recoilOffset * 0.16 - reloadWave * 0.34 + slapPulse * 0.14,
          reloadWave * 0.22,
          reloadWave * 0.44,
        );
      } else if (uniformsList.length > 0) {
        bodyPivot.position.y = 0;
        bodyPivot.rotation.x = 0;
        bodyPivot.rotation.z = 0;
        modelContainer.position.z = 0;
        for (const u of uniformsList) {
          u.uStridePhase.value = visual.stridePhase;
          u.uWalkWeight.value = visual.walkWeight;
          u.uCrouchWeight.value = visual.crouchWeight;
          u.uRecoil.value = visual.recoilOffset;
          u.uBreathPhase.value = elapsed * 2.1 + visual.deathTilt * 1.4;
          u.uTurnLean.value = clampedTurn;
          u.uStrafeLean.value = clampedStrafe;
          u.uHitFlinch.value = hitFlinch;
        }
        const strideBob = (0.5 - 0.5 * Math.cos(2 * visual.stridePhase)) * 0.026 * visual.walkWeight;
        weaponPivot.position.set(
          baseWeaponPos.x + clampedStrafe * 0.08,
          baseWeaponPos.y + strideBob - verticalDrop - reloadWave * 0.06 + slapPulse * 0.03,
          baseWeaponPos.z - visual.recoilOffset * 0.06 + visual.walkWeight * 0.04,
        );
        weaponPivot.rotation.set(
          -visual.recoilOffset * 0.15 - reloadWave * 0.42 + slapPulse * 0.15,
          reloadWave * 0.22,
          reloadWave * 0.45,
        );
      } else {
        const bob = Math.abs(Math.sin(visual.stridePhase)) * 0.09 * visual.walkWeight;
        bodyPivot.position.y = bob - visual.crouchWeight * 0.25;
        bodyPivot.rotation.x = visual.walkWeight * 0.1 - visual.recoilOffset * 0.08;
        bodyPivot.rotation.z = Math.sin(visual.stridePhase) * 0.045 * visual.walkWeight;
        weaponPivot.position.set(
          baseWeaponPos.x,
          baseWeaponPos.y - reloadWave * 0.06,
          baseWeaponPos.z - visual.recoilOffset * 0.055,
        );
        weaponPivot.rotation.set(
          -visual.recoilOffset * 0.14 - reloadWave * 0.35,
          0,
          reloadWave * 0.42,
        );
      }

      headHitbox.position.y = 1.62 - verticalDrop;
      chevron.position.y = TARGET_HEIGHT + 0.34 - verticalDrop + Math.sin(elapsed * 3 + visual.stridePhase * 0.15) * 0.03;
      coverIndicator.position.y = chevron.position.y;
      if (nameSprite) {
        nameSprite.position.y = TARGET_HEIGHT + 0.56 - verticalDrop;
      }
    },
    dispose() {
      nameTex?.dispose();
      nameMat?.dispose();
      flashMat.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      ringGeo.dispose();
      teamRingMat.dispose();
      chevronGeo.dispose();
      chevronMat.dispose();
      coverIndGeo.dispose();
      coverIndMat.dispose();
      hpBgGeo.dispose();
      hpBgMat.dispose();
      hpFillGeo.dispose();
      hpFillMat.dispose();
      hitboxMat.dispose();
      headHitbox.geometry.dispose();
      bodyHitbox.geometry.dispose();
      for (const m of materials) m.dispose();
    },
  };

  return visual;
}
