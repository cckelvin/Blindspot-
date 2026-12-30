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
}

interface CodSkeletonRig {
  pelvis: THREE.Bone | null;
  pelvisBindPos: THREE.Vector3;
  pelvisBindQuat: THREE.Quaternion;
  spine1: THREE.Bone | null;
  spine1BindQuat: THREE.Quaternion;
  spine2: THREE.Bone | null;
  spine2BindQuat: THREE.Quaternion;
  head: THREE.Bone | null;
  headBindQuat: THREE.Quaternion;
  lThigh: THREE.Bone | null;
  lThighBindQuat: THREE.Quaternion;
  lCalf: THREE.Bone | null;
  lCalfBindQuat: THREE.Quaternion;
  lFoot: THREE.Bone | null;
  lFootBindQuat: THREE.Quaternion;
  rThigh: THREE.Bone | null;
  rThighBindQuat: THREE.Quaternion;
  rCalf: THREE.Bone | null;
  rCalfBindQuat: THREE.Quaternion;
  rFoot: THREE.Bone | null;
  rFootBindQuat: THREE.Quaternion;
  lUpperArm: THREE.Bone | null;
  lUpperReadyQuat: THREE.Quaternion;
  lUpperReloadQuat: THREE.Quaternion;
  lForearm: THREE.Bone | null;
  lForeReadyQuat: THREE.Quaternion;
  lForeReloadQuat: THREE.Quaternion;
  rUpperArm: THREE.Bone | null;
  rUpperReadyQuat: THREE.Quaternion;
  rForearm: THREE.Bone | null;
  rForeReadyQuat: THREE.Quaternion;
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

export function loadTroopTemplate(
  url = '/models/Troop.glb',
  variant: TroopModelVariant = url.includes('cod_troop') ? 'cod' : 'classic',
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

      model.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model);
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
      const [classic, cod] = await Promise.all([
        loadTroopTemplate('/models/Troop.glb', 'classic'),
        loadTroopTemplate('/models/cod_troop.glb', 'cod'),
      ]);
      return { classic, cod };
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

  // Solve clean two-handed combat weapon-holding pose in modelContainer space
  const rUpperReadyQuat = aimBoneLocalX(rUpperArm, rForearm, new THREE.Vector3(-0.26, 1.17, 0.08), modelRoot);
  const rForeReadyQuat = aimBoneLocalX(rForearm, rHand, new THREE.Vector3(-0.12, 1.24, 0.24), modelRoot);

  const lUpperReadyQuat = aimBoneLocalX(lUpperArm, lForearm, new THREE.Vector3(0.08, 1.16, 0.21), modelRoot);
  const lForeReadyQuat = aimBoneLocalX(lForearm, lHand, new THREE.Vector3(-0.09, 1.27, 0.42), modelRoot);

  // Solve left-arm tactical reload pose (reach down to vest/belt mag pouch)
  const lUpperReloadQuat = aimBoneLocalX(lUpperArm, lForearm, new THREE.Vector3(0.22, 1.09, 0.09), modelRoot);
  const lForeReloadQuat = aimBoneLocalX(lForearm, lHand, new THREE.Vector3(0.04, 1.01, 0.22), modelRoot);

  // Restore ready pose immediately
  if (lUpperArm) lUpperArm.quaternion.copy(lUpperReadyQuat);
  if (lForearm) lForearm.quaternion.copy(lForeReadyQuat);
  modelRoot.updateMatrixWorld(true);

  return {
    pelvis,
    pelvisBindPos: pelvis ? pelvis.position.clone() : new THREE.Vector3(),
    pelvisBindQuat: pelvis ? pelvis.quaternion.clone() : new THREE.Quaternion(),
    spine1,
    spine1BindQuat: spine1 ? spine1.quaternion.clone() : new THREE.Quaternion(),
    spine2,
    spine2BindQuat: spine2 ? spine2.quaternion.clone() : new THREE.Quaternion(),
    head,
    headBindQuat: head ? head.quaternion.clone() : new THREE.Quaternion(),
    lThigh,
    lThighBindQuat: lThigh ? lThigh.quaternion.clone() : new THREE.Quaternion(),
    lCalf,
    lCalfBindQuat: lCalf ? lCalf.quaternion.clone() : new THREE.Quaternion(),
    lFoot,
    lFootBindQuat: lFoot ? lFoot.quaternion.clone() : new THREE.Quaternion(),
    rThigh,
    rThighBindQuat: rThigh ? rThigh.quaternion.clone() : new THREE.Quaternion(),
    rCalf,
    rCalfBindQuat: rCalf ? rCalf.quaternion.clone() : new THREE.Quaternion(),
    rFoot,
    rFootBindQuat: rFoot ? rFoot.quaternion.clone() : new THREE.Quaternion(),
    lUpperArm,
    lUpperReadyQuat,
    lUpperReloadQuat,
    lForearm,
    lForeReadyQuat,
    lForeReloadQuat,
    rUpperArm,
    rUpperReadyQuat,
    rForearm,
    rForeReadyQuat,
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
      ? new THREE.Vector3(-0.095, 1.275, 0.34)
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
  const hpBg = new THREE.Mesh(
    new THREE.PlaneGeometry(0.68, 0.085),
    new THREE.MeshBasicMaterial({ color: 0x111214, transparent: true, opacity: 0.78, side: THREE.DoubleSide }),
  );
  hpBarGroup.add(hpBg);

  const hpFillGeo = new THREE.PlaneGeometry(0.62, 0.052);
  hpFillGeo.translate(0.31, 0, 0);
  const hpFillMesh = new THREE.Mesh(
    hpFillGeo,
    new THREE.MeshBasicMaterial({ color: ringColor, side: THREE.DoubleSide }),
  );
  hpFillMesh.position.set(-0.31, 0, 0.005);
  hpBarGroup.add(hpFillMesh);
  root.add(hpBarGroup);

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
  const _axisX = new THREE.Vector3(1, 0, 0);
  const _axisY = new THREE.Vector3(0, 1, 0);
  const _axisZ = new THREE.Vector3(0, 0, 1);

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
      const crouchDrop = visual.crouchWeight * 0.31;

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
        // Real skeletal animation for cod_troop.glb (ValveBiped.Bip01)
        const phL = visual.stridePhase;
        const phR = visual.stridePhase + Math.PI;
        const hipL = -(Math.sin(phL) * 0.52 + 0.08 * Math.sin(2 * phL)) * visual.walkWeight - visual.crouchWeight * 0.58;
        const hipR = -(Math.sin(phR) * 0.52 + 0.08 * Math.sin(2 * phR)) * visual.walkWeight - visual.crouchWeight * 0.58;
        const kneeL = Math.max(0, Math.sin(phL - 0.45)) * 0.82 * visual.walkWeight + visual.crouchWeight * 0.92;
        const kneeR = Math.max(0, Math.sin(phR - 0.45)) * 0.82 * visual.walkWeight + visual.crouchWeight * 0.92;
        const strideBob = (0.5 - 0.5 * Math.cos(2 * phL)) * 0.03 * visual.walkWeight;

        if (codRig.pelvis) {
          codRig.pelvis.position.y =
            codRig.pelvisBindPos.y + (strideBob - crouchDrop) / codRig.modelScale;
          _qTmp.setFromAxisAngle(_axisZ, Math.sin(phL) * 0.04 * visual.walkWeight + clampedTurn * 0.35);
          codRig.pelvis.quaternion.copy(codRig.pelvisBindQuat).multiply(_qTmp);
        }

        // ValveBiped thigh/calf local Z aligns with character Left-Right axis
        if (codRig.lThigh) {
          _qTmp.setFromAxisAngle(_axisZ, -hipL);
          codRig.lThigh.quaternion.copy(codRig.lThighBindQuat).multiply(_qTmp);
        }
        if (codRig.lCalf) {
          _qTmp.setFromAxisAngle(_axisZ, kneeL);
          codRig.lCalf.quaternion.copy(codRig.lCalfBindQuat).multiply(_qTmp);
        }
        if (codRig.lFoot) {
          _qTmp.setFromAxisAngle(_axisZ, -hipL * 0.35 - kneeL * 0.35);
          codRig.lFoot.quaternion.copy(codRig.lFootBindQuat).multiply(_qTmp);
        }

        if (codRig.rThigh) {
          _qTmp.setFromAxisAngle(_axisZ, -hipR);
          codRig.rThigh.quaternion.copy(codRig.rThighBindQuat).multiply(_qTmp);
        }
        if (codRig.rCalf) {
          _qTmp.setFromAxisAngle(_axisZ, kneeR);
          codRig.rCalf.quaternion.copy(codRig.rCalfBindQuat).multiply(_qTmp);
        }
        if (codRig.rFoot) {
          _qTmp.setFromAxisAngle(_axisZ, -hipR * 0.35 - kneeR * 0.35);
          codRig.rFoot.quaternion.copy(codRig.rFootBindQuat).multiply(_qTmp);
        }

        // Upper spine pitch (forward athletic run + crouch lean - recoil/flinch kickback) + slight yaw twist
        const torsoPitch =
          visual.walkWeight * 0.14 +
          visual.crouchWeight * 0.24 -
          visual.recoilOffset * 0.14 -
          hitFlinch * 0.24;
        const torsoTwist = -Math.sin(phL) * 0.08 * visual.walkWeight + reloadWave * 0.16;
        if (codRig.spine1) {
          _qTmp.setFromAxisAngle(_axisZ, torsoPitch * 0.5);
          _qTmp2.setFromAxisAngle(_axisY, torsoTwist * 0.5);
          codRig.spine1.quaternion.copy(codRig.spine1BindQuat).multiply(_qTmp).multiply(_qTmp2);
        }
        if (codRig.spine2) {
          _qTmp.setFromAxisAngle(_axisZ, torsoPitch * 0.5 + (clampedStrafe * 0.3));
          _qTmp2.setFromAxisAngle(_axisY, torsoTwist * 0.5 + reloadWave * 0.12);
          codRig.spine2.quaternion.copy(codRig.spine2BindQuat).multiply(_qTmp).multiply(_qTmp2);
        }
        if (codRig.head) {
          _qTmp.setFromAxisAngle(_axisZ, -torsoPitch * 0.55);
          codRig.head.quaternion.copy(codRig.headBindQuat).multiply(_qTmp);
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
            _qTmp.setFromAxisAngle(_axisZ, -visual.recoilOffset * 0.12);
            codRig.rUpperArm.quaternion.multiply(_qTmp);
          }
        }
        if (codRig.rForearm) {
          codRig.rForearm.quaternion.copy(codRig.rForeReadyQuat);
        }

        bodyPivot.position.y = 0;
        bodyPivot.rotation.x = 0;
        bodyPivot.rotation.z = -clampedTurn * 0.35 - clampedStrafe * 0.3;

        weaponPivot.position.set(
          baseWeaponPos.x + reloadWave * 0.035,
          baseWeaponPos.y + strideBob - crouchDrop - reloadWave * 0.04 + slapPulse * 0.035,
          baseWeaponPos.z - visual.recoilOffset * 0.055 + visual.walkWeight * 0.025,
        );
        weaponPivot.rotation.set(
          -visual.recoilOffset * 0.16 - reloadWave * 0.36 + slapPulse * 0.14,
          reloadWave * 0.24,
          reloadWave * 0.48,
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
          baseWeaponPos.y + strideBob - crouchDrop - reloadWave * 0.06 + slapPulse * 0.03,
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

      headHitbox.position.y = 1.62 - crouchDrop;
      chevron.position.y = TARGET_HEIGHT + 0.34 - crouchDrop + Math.sin(elapsed * 3 + visual.stridePhase * 0.15) * 0.03;
      coverIndicator.position.y = chevron.position.y;
    },
  };

  return visual;
}
