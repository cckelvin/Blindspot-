import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { ProceduralTextureSet } from './textures';
import type { Team } from './types';

export interface LoadedTroopTemplate {
  prototype: THREE.Group;
  height: number;
  isFallback: boolean;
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
}

export interface TroopVisual {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  modelContainer: THREE.Group;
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
  ) => void;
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

  const rifle = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.1, 0.72), gearMat);
  rifle.position.set(0.22, 1.2, 0.34);
  g.add(rifle);

  g.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
  return g;
}

/**
 * Injects GPU-accelerated articulated walking, knee-bend, crouch, breathing,
 * forward lean, shoulder counter-twist, and weapon recoil directly into the
 * static Troop.glb MeshStandardMaterial vertex shader.
 *
 * Troop.glb measured local bounds:
 *   Y: [-0.495 boots, -0.25 knees, -0.04 hips, 0.04 waist, 0.28 shoulders, 0.492 top]
 *   X: [-0.216 left, +0.214 right]
 *   Z: [-0.268 back, +0.259 front (weapon/arms protrude at Z > +0.12, Y > -0.09)]
 *   Baked static pose: Left leg slightly forward (+Z), Right leg slightly back (-Z).
 */
function attachArticulatedWalkShader(mat: THREE.MeshStandardMaterial): TroopUniforms {
  const uniforms: TroopUniforms = {
    uStridePhase: { value: 0 },
    uWalkWeight: { value: 0 },
    uCrouchWeight: { value: 0 },
    uRecoil: { value: 0 },
    uBreathPhase: { value: Math.random() * Math.PI * 2 },
    uTurnLean: { value: 0 },
  };

  mat.customProgramCacheKey = () => 'troop-walk-articulated-v2';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uStridePhase = uniforms.uStridePhase;
    shader.uniforms.uWalkWeight = uniforms.uWalkWeight;
    shader.uniforms.uCrouchWeight = uniforms.uCrouchWeight;
    shader.uniforms.uRecoil = uniforms.uRecoil;
    shader.uniforms.uBreathPhase = uniforms.uBreathPhase;
    shader.uniforms.uTurnLean = uniforms.uTurnLean;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      uniform float uStridePhase;
      uniform float uWalkWeight;
      uniform float uCrouchWeight;
      uniform float uRecoil;
      uniform float uBreathPhase;
      uniform float uTurnLean;
      `,
    );

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      {
        vec3 p = transformed;

        // Exclude front rifle/hand protrusion from leg deformation
        float weaponMask = smoothstep(0.11, 0.16, p.z) * smoothstep(-0.12, -0.03, p.y);
        float legRegion = (1.0 - smoothstep(-0.08, 0.04, p.y)) * (1.0 - weaponMask);
        float torsoRegion = smoothstep(-0.02, 0.14, p.y);

        // Smooth left / right leg separation around center line
        float leftLegW = smoothstep(0.035, -0.035, p.x) * legRegion;
        float rightLegW = smoothstep(-0.035, 0.035, p.x) * legRegion;

        // Neutralize part of the static baked mid-stride when standing/crouching,
        // and drive full dynamic opposing hip + knee swings while walking!
        float sL = sin(uStridePhase);
        float sR = sin(uStridePhase + 3.14159265);
        float hipAngleL = (sL * 0.44 - 0.12) * uWalkWeight;
        float hipAngleR = (sR * 0.44 + 0.12) * uWalkWeight;

        // Hip swing around (y = -0.04)
        float hipY = -0.04;
        float dyHip = p.y - hipY;
        float cL = cos(hipAngleL), snL = sin(hipAngleL);
        vec2 rotL = vec2(p.z * cL - dyHip * snL, p.z * snL + dyHip * cL + hipY);

        float cR = cos(hipAngleR), snR = sin(hipAngleR);
        vec2 rotR = vec2(p.z * cR - dyHip * snR, p.z * snR + dyHip * cR + hipY);

        // Blend leg hip swing smoothly
        p.z = mix(p.z, rotL.x, leftLegW);
        p.y = mix(p.y, rotL.y, leftLegW);
        p.z = mix(p.z, rotR.x, rightLegW);
        p.y = mix(p.y, rotR.y, rightLegW);

        // Knee articulation (below y = -0.24) lifts swinging boot naturally
        float kneeW = (1.0 - smoothstep(-0.27, -0.17, transformed.y)) * (1.0 - weaponMask);
        float kneeBendL = max(0.0, sL) * 0.56 * uWalkWeight * smoothstep(0.035, -0.035, transformed.x) * kneeW;
        float kneeBendR = max(0.0, sR) * 0.56 * uWalkWeight * smoothstep(-0.035, 0.035, transformed.x) * kneeW;
        float kneeBend = kneeBendL + kneeBendR;

        if (kneeBend > 0.0001) {
          float kneeY = -0.23;
          float dyK = p.y - kneeY;
          float cK = cos(-kneeBend), sK = sin(-kneeBend);
          float newZ = p.z * cK - dyK * sK;
          float newY = p.z * sK + dyK * cK + kneeY;
          p.z = newZ;
          p.y = newY;
          // Lift foot slightly during forward swing so boots never clip floor
          p.y += kneeBend * 0.045;
        }

        // Subtle knee-bend crouch posture (lowers torso & pushes knees forward, feet stay grounded)
        if (uCrouchWeight > 0.001) {
          float kneePush = (1.0 - abs(transformed.y + 0.24) * 4.2);
          p.z += max(0.0, kneePush) * 0.11 * uCrouchWeight * (1.0 - weaponMask);
          p.y -= smoothstep(-0.46, 0.08, transformed.y) * 0.165 * uCrouchWeight;
        }

        // Upper-body counter-twist synced to stride + breathing + recoil kickback
        float twist = -sL * 0.095 * uWalkWeight * torsoRegion;
        float cT = cos(twist), sT = sin(twist);
        float tx = p.x * cT - p.z * sT;
        float tz = p.x * sT + p.z * cT;
        p.x = tx;
        p.z = tz;

        // Forward athletic sprint lean + subtle banking on turns
        float leanFwd = (0.09 * uWalkWeight + 0.05 * uCrouchWeight - uRecoil * 0.14) * torsoRegion;
        p.z += (p.y + 0.02) * leanFwd;
        p.x += (p.y + 0.02) * uTurnLean * torsoRegion;

        // Subtle breathing rise & double-frequency stride bob
        float strideBob = abs(cos(uStridePhase)) * 0.024 * uWalkWeight;
        float breath = sin(uBreathPhase) * 0.005 * (1.0 - uWalkWeight * 0.5) * torsoRegion;
        p.y += strideBob + breath;

        // Weapon/torso recoil kickback along -Z
        p.z -= uRecoil * 0.055 * (torsoRegion + weaponMask);

        transformed = p;
      }
      `,
    );
  };

  mat.needsUpdate = true;
  return uniforms;
}

export async function loadTroopTemplate(url = '/models/Troop.glb'): Promise<LoadedTroopTemplate> {
  const loader = new GLTFLoader();
  try {
    const gltf = await loader.loadAsync(url);
    const root = new THREE.Group();
    const model = gltf.scene;

    // Normalize scale & ground boots flush at y = 0
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const minY = box.min.y;
    const scale = size.y > 0.001 ? TARGET_HEIGHT / size.y : 1;

    model.scale.setScalar(scale);
    model.position.y = -minY * scale;

    model.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });

    root.add(model);
    return { prototype: root, height: TARGET_HEIGHT, isFallback: false };
  } catch (err) {
    console.warn('Troop.glb failed to load, using procedural fallback:', err);
    return { prototype: buildFallbackTroop(), height: TARGET_HEIGHT, isFallback: true };
  }
}

export function createTroopVisual(
  template: LoadedTroopTemplate,
  team: Team,
  npcId: string,
  textures: ProceduralTextureSet,
  isSoftwareGl: boolean,
): TroopVisual {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const modelContainer = new THREE.Group();
  bodyPivot.add(modelContainer);

  const clonedModel = template.prototype.clone(true);
  const materials: THREE.MeshStandardMaterial[] = [];
  const uniformsList: TroopUniforms[] = [];

  // Crisp team gear tint while preserving original Troop.glb PBR textures
  const teamTint = team === 'alpha' ? new THREE.Color(0xc6e2fb) : new THREE.Color(0xf6ccc4);
  const teamEmissive = team === 'alpha' ? new THREE.Color(0x0c2b44) : new THREE.Color(0x3a0f0c);

  clonedModel.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = true;
      // Slightly relax frustum culling so deformed animated bounds never clip
      mesh.frustumCulled = false;
      if (mesh.material && !Array.isArray(mesh.material)) {
        const mat = mesh.material.clone() as THREE.MeshStandardMaterial;
        mat.color.multiply(teamTint);
        mat.emissive.copy(teamEmissive);
        mat.emissiveIntensity = 0.24;
        mat.roughness = Math.max(0.55, mat.roughness || 0.85);
        mat.envMapIntensity = 0.65;
        if (!template.isFallback) {
          uniformsList.push(attachArticulatedWalkShader(mat));
        }
        mesh.material = mat;
        materials.push(mat);
      }
    }
  });
  modelContainer.add(clonedModel);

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
  const ringColor = team === 'alpha' ? 0x38bdf8 : 0xef4444;
  const ringGeo = new THREE.RingGeometry(0.46, 0.54, 24);
  const teamRingMat = new THREE.MeshBasicMaterial({
    color: ringColor,
    transparent: true,
    opacity: team === 'alpha' ? 0.58 : 0.46,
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

  // Small tactical shield indicator ring visible when NPC is holding cover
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

  // Compact world-space HP bar (only visible when damaged)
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

  // Rifle muzzle position (in +Z forward, slightly right of torso)
  const muzzleOffset = new THREE.Object3D();
  muzzleOffset.position.set(0.22, 1.24, 0.56);
  bodyPivot.add(muzzleOffset);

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
  bodyPivot.add(flashSprite);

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

  const visual: TroopVisual = {
    root,
    bodyPivot,
    modelContainer,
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
      visual.flashMuzzleTimer = 0.075;
      visual.recoilOffset = 1.0;
      flashMat.rotation = Math.random() * Math.PI * 2;
    },
    updateAnimation(dt, elapsed, alive, speed, aimYaw, crouching, inCover, turnRate) {
      if (visual.flashHitTimer > 0) {
        visual.flashHitTimer = Math.max(0, visual.flashHitTimer - dt);
        if (visual.flashHitTimer === 0) {
          for (const m of materials) {
            m.emissive.copy(teamEmissive);
            m.emissiveIntensity = 0.24;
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
        }
        return;
      }

      chevron.visible = true;
      coverIndicator.visible = inCover;
      headHitbox.visible = true;
      bodyHitbox.visible = true;
      teamRingMat.opacity = team === 'alpha' ? 0.58 : 0.46;
      bodyPivot.rotation.y = aimYaw;

      // Smoothly ramp stride & crouch weights for natural transitions
      const targetWalk = THREE.MathUtils.clamp((speed - 0.15) / 3.8, 0, 1);
      visual.walkWeight = THREE.MathUtils.damp(visual.walkWeight, targetWalk, 10, dt);
      visual.crouchWeight = THREE.MathUtils.damp(visual.crouchWeight, crouching ? 1 : 0, 9, dt);
      visual.recoilOffset = THREE.MathUtils.damp(visual.recoilOffset, 0, 13, dt);

      // Speed-synchronized gait frequency so foot movement matches travel distance!
      if (visual.walkWeight > 0.02) {
        visual.stridePhase += dt * (2.6 + speed * 1.48);
      }

      const clampedTurn = THREE.MathUtils.clamp(turnRate * 0.06, -0.14, 0.14);

      if (uniformsList.length > 0) {
        // Articulated GPU vertex animation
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
        }
      } else {
        // Fallback procedural body motion
        const bob = Math.abs(Math.sin(visual.stridePhase)) * 0.09 * visual.walkWeight;
        bodyPivot.position.y = bob - visual.crouchWeight * 0.25;
        bodyPivot.rotation.x = visual.walkWeight * 0.1 - visual.recoilOffset * 0.08;
        bodyPivot.rotation.z = Math.sin(visual.stridePhase) * 0.045 * visual.walkWeight;
      }

      // Sync head hitbox & muzzle vertically during crouch
      const crouchDrop = visual.crouchWeight * 0.31;
      headHitbox.position.y = 1.62 - crouchDrop;
      muzzleOffset.position.y = 1.24 - crouchDrop;
      flashSprite.position.y = 1.24 - crouchDrop;
      chevron.position.y = TARGET_HEIGHT + 0.34 - crouchDrop + Math.sin(elapsed * 3 + visual.stridePhase * 0.15) * 0.03;
      coverIndicator.position.y = chevron.position.y;
    },
  };

  return visual;
}
