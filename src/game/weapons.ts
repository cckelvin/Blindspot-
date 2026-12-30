import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { fetchCachedAssetBuffer } from './assetCache';
import type { ProceduralTextureSet } from './textures';
import type { WeaponId } from './types';

export interface WeaponViewRig {
  root: THREE.Group;
  setActiveWeapon: (id: WeaponId) => void;
  triggerShot: (id: WeaponId) => void;
  addLookSway: (dx: number, dy: number) => void;
  getMuzzleWorldPosition: (out: THREE.Vector3) => THREE.Vector3;
  update: (
    dt: number,
    elapsed: number,
    moveSpeedRatio: number,
    ads: boolean,
    sprinting: boolean,
    reloading: boolean,
    reloadProgress: number,
  ) => void;
  dispose: () => void;
}

export interface AlignedGunMeta {
  muzzleLocal: THREE.Vector3;
  ejectLocal: THREE.Vector3;
  gripLocal: THREE.Vector3;
  handguardLocal: THREE.Vector3;
  topY: number;
  length: number;
}

interface WeaponModelEntry {
  group: THREE.Group;
  gunBody: THREE.Group;
  muzzlePoint: THREE.Object3D;
  ejectPoint: THREE.Object3D;
  hipPos: THREE.Vector3;
  adsPos: THREE.Vector3;
  magPart?: THREE.Object3D;
  magBaseY?: number;
}

interface ShellCasing {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  life: number;
}

const WEAPON_URLS: Record<WeaponId, string> = {
  carbine: '/models/gun_m4a1.glb',
  shotgun: '/models/gun_m240b_machine.glb',
  marksman: '/models/gun_Scar.glb',
};

const TARGET_LENGTHS: Record<WeaponId, number> = {
  carbine: 0.86,
  shotgun: 1.08,
  marksman: 0.94,
};

const alignedPrototypeCache = new Map<WeaponId, Promise<THREE.Group | null>>();

/**
 * Loads, normalizes, and aligns each newly supplied weapon GLB so that:
 *  - Barrel always points strictly along -Z (for FPS viewmodel; rotate PI around Y for +Z third-person)
 *  - Top rail / optic always points strictly +Y
 *  - Receiver center sits at local (0, 0, 0)
 * Results are cached both in CacheStorage (fetchCachedAssetBuffer) and in memory.
 */
export function getAlignedGunPrototype(id: WeaponId): Promise<THREE.Group | null> {
  const existing = alignedPrototypeCache.get(id);
  if (existing) return existing;

  const p = (async () => {
    try {
      const buf = await fetchCachedAssetBuffer(WEAPON_URLS[id]);
      const loader = new GLTFLoader();
      const gltf = await loader.parseAsync(buf, '/models/');
      const inner = gltf.scene;

      // Exact measured model-axis alignment:
      //  - M4A1: +X barrel forward, +Y up -> rotate Y +PI/2 so barrel faces -Z
      //  - M240B: -X barrel forward, +Y up -> rotate Y -PI/2 so barrel faces -Z
      //  - SCAR-H: +Z barrel forward, rolled ~30.33deg around Z -> roll Z +0.5294 then rotate Y +PI
      if (id === 'carbine') {
        inner.rotation.order = 'YXZ';
        inner.rotation.set(0, Math.PI / 2, 0);
      } else if (id === 'shotgun') {
        inner.rotation.order = 'YXZ';
        inner.rotation.set(0, -Math.PI / 2, 0);
      } else {
        inner.rotation.order = 'YXZ';
        inner.rotation.set(0, Math.PI, 0.5294);
      }

      const wrapper = new THREE.Group();
      wrapper.add(inner);
      wrapper.updateMatrixWorld(true);

      const rawBox = new THREE.Box3().setFromObject(inner);
      const rawSize = rawBox.getSize(new THREE.Vector3());
      const maxDim = Math.max(rawSize.z, rawSize.x, 0.01);
      const scale = TARGET_LENGTHS[id] / maxDim;
      inner.scale.multiplyScalar(scale);
      wrapper.updateMatrixWorld(true);

      const scaledBox = new THREE.Box3().setFromObject(inner);
      const center = scaledBox.getCenter(new THREE.Vector3());
      inner.position.sub(center);
      wrapper.updateMatrixWorld(true);

      const finalBox = new THREE.Box3().setFromObject(inner);
      const finalSize = finalBox.getSize(new THREE.Vector3());

      inner.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.castShadow = false;
          m.receiveShadow = false;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const rawMat of mats) {
            const mat = rawMat as THREE.MeshStandardMaterial;
            if (mat && mat.isMeshStandardMaterial) {
              mat.envMapIntensity = 0.85;
              mat.roughness = Math.min(0.84, Math.max(0.28, mat.roughness || 0.48));
            }
          }
        }
      });

      const barrelY =
        id === 'shotgun'
          ? finalBox.min.y + finalSize.y * 0.64
          : id === 'marksman'
            ? finalBox.min.y + finalSize.y * 0.46
            : finalBox.min.y + finalSize.y * 0.56;

      const meta: AlignedGunMeta = {
        muzzleLocal: new THREE.Vector3(0, barrelY, finalBox.min.z - 0.015),
        ejectLocal: new THREE.Vector3(finalBox.max.x + 0.015, barrelY + 0.02, -0.02),
        gripLocal: new THREE.Vector3(0, finalBox.min.y * 0.45, finalSize.z * 0.14),
        handguardLocal: new THREE.Vector3(0, barrelY - 0.03, -finalSize.z * 0.18),
        topY: finalBox.max.y,
        length: finalSize.z,
      };
      wrapper.userData.gunMeta = meta;

      return wrapper;
    } catch (err) {
      alignedPrototypeCache.delete(id);
      console.warn(`Weapon GLB ${id} failed to load, keeping procedural fallback:`, err);
      return null;
    }
  })();

  alignedPrototypeCache.set(id, p);
  return p;
}

export function preloadWeaponPrototypes(): Promise<Array<THREE.Group | null>> {
  return Promise.all([
    getAlignedGunPrototype('carbine'),
    getAlignedGunPrototype('shotgun'),
    getAlignedGunPrototype('marksman'),
  ]);
}

export function createWeaponViewRig(
  camera: THREE.PerspectiveCamera,
  textures: ProceduralTextureSet,
): WeaponViewRig {
  const root = new THREE.Group();
  const swayPivot = new THREE.Group();
  root.add(swayPivot);
  camera.add(root);

  const disposables: Array<{ dispose: () => void }> = [];
  let disposed = false;

  const gunMetalMat = new THREE.MeshStandardMaterial({ color: 0x242629, roughness: 0.34, metalness: 0.88 });
  const anodizedMat = new THREE.MeshStandardMaterial({ color: 0x3b3832, roughness: 0.42, metalness: 0.72 });
  const polymerMat = new THREE.MeshStandardMaterial({ color: 0x1e1f21, roughness: 0.84, metalness: 0.08 });
  const tanPolymerMat = new THREE.MeshStandardMaterial({ color: 0x9b8361, roughness: 0.78, metalness: 0.06 });
  const brassMat = new THREE.MeshStandardMaterial({ color: 0xd9a94e, roughness: 0.28, metalness: 0.92 });
  const redDotMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
  const flashMat = new THREE.SpriteMaterial({
    map: textures.muzzleFlash,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    opacity: 0,
  });
  disposables.push(gunMetalMat, anodizedMat, polymerMat, tanPolymerMat, brassMat, redDotMat, flashMat);

  const flashSprite = new THREE.Sprite(flashMat);
  flashSprite.scale.set(0.28, 0.28, 1);
  swayPivot.add(flashSprite);

  const flashLight = new THREE.PointLight(0xffb454, 0, 5.2);
  swayPivot.add(flashLight);

  // Brass shell casing pool
  const shellGeo = new THREE.CylinderGeometry(0.0045, 0.0048, 0.024, 6);
  shellGeo.rotateZ(Math.PI / 2);
  disposables.push(shellGeo);
  const shells: ShellCasing[] = [];
  for (let i = 0; i < 18; i++) {
    const mesh = new THREE.Mesh(shellGeo, brassMat);
    mesh.visible = false;
    root.add(mesh);
    shells.push({
      mesh,
      vel: new THREE.Vector3(),
      angVel: new THREE.Vector3(),
      life: 0,
    });
  }

  const makeBox = (w: number, h: number, d: number, mat: THREE.Material) => {
    const g = new THREE.BoxGeometry(w, h, d);
    disposables.push(g);
    return new THREE.Mesh(g, mat);
  };
  const makeCyl = (rt: number, rb: number, h: number, segs: number, mat: THREE.Material) => {
    const g = new THREE.CylinderGeometry(rt, rb, h, segs);
    g.rotateX(Math.PI / 2);
    disposables.push(g);
    return new THREE.Mesh(g, mat);
  };

  // Instant procedural fallbacks shown only until GLBs resolve from cache
  const buildFallbackCarbine = (): WeaponModelEntry => {
    const g = new THREE.Group();
    const gunBody = new THREE.Group();
    g.add(gunBody);
    gunBody.add(makeBox(0.068, 0.075, 0.34, anodizedMat));
    const handguard = makeBox(0.062, 0.066, 0.28, polymerMat);
    handguard.position.set(0, -0.002, -0.26);
    gunBody.add(handguard);
    const barrel = makeCyl(0.013, 0.014, 0.28, 10, gunMetalMat);
    barrel.position.set(0, 0.004, -0.46);
    gunBody.add(barrel);
    const mag = makeBox(0.036, 0.15, 0.068, polymerMat);
    mag.position.set(0, -0.105, -0.08);
    mag.rotation.x = 0.22;
    gunBody.add(mag);
    const muzzlePoint = new THREE.Object3D();
    muzzlePoint.position.set(0, 0.004, -0.62);
    g.add(muzzlePoint);
    const ejectPoint = new THREE.Object3D();
    ejectPoint.position.set(0.045, 0.025, -0.02);
    g.add(ejectPoint);
    return {
      group: g,
      gunBody,
      muzzlePoint,
      ejectPoint,
      hipPos: new THREE.Vector3(0.24, -0.21, -0.35),
      adsPos: new THREE.Vector3(0, -0.088, -0.27),
      magPart: mag,
      magBaseY: -0.105,
    };
  };

  const buildFallbackM240B = (): WeaponModelEntry => {
    const g = new THREE.Group();
    const gunBody = new THREE.Group();
    g.add(gunBody);
    gunBody.add(makeBox(0.085, 0.095, 0.42, gunMetalMat));
    const barrel = makeCyl(0.018, 0.02, 0.46, 12, gunMetalMat);
    barrel.position.set(0, 0.018, -0.44);
    gunBody.add(barrel);
    const ammoBox = makeBox(0.09, 0.12, 0.13, polymerMat);
    ammoBox.position.set(0.065, -0.085, -0.06);
    gunBody.add(ammoBox);
    const muzzlePoint = new THREE.Object3D();
    muzzlePoint.position.set(0, 0.018, -0.68);
    g.add(muzzlePoint);
    const ejectPoint = new THREE.Object3D();
    ejectPoint.position.set(0.055, 0.025, -0.02);
    g.add(ejectPoint);
    return {
      group: g,
      gunBody,
      muzzlePoint,
      ejectPoint,
      hipPos: new THREE.Vector3(0.25, -0.23, -0.37),
      adsPos: new THREE.Vector3(0, -0.094, -0.26),
      magPart: ammoBox,
      magBaseY: -0.085,
    };
  };

  const buildFallbackScar = (): WeaponModelEntry => {
    const g = new THREE.Group();
    const gunBody = new THREE.Group();
    g.add(gunBody);
    gunBody.add(makeBox(0.068, 0.078, 0.38, tanPolymerMat));
    const barrel = makeCyl(0.014, 0.016, 0.42, 12, gunMetalMat);
    barrel.position.set(0, 0.004, -0.58);
    gunBody.add(barrel);
    const scope = makeCyl(0.024, 0.024, 0.24, 14, gunMetalMat);
    scope.position.set(0, 0.082, -0.02);
    gunBody.add(scope);
    const muzzlePoint = new THREE.Object3D();
    muzzlePoint.position.set(0, 0.004, -0.80);
    g.add(muzzlePoint);
    const ejectPoint = new THREE.Object3D();
    ejectPoint.position.set(0.045, 0.025, -0.02);
    g.add(ejectPoint);
    return {
      group: g,
      gunBody,
      muzzlePoint,
      ejectPoint,
      hipPos: new THREE.Vector3(0.24, -0.21, -0.36),
      adsPos: new THREE.Vector3(0, -0.09, -0.25),
    };
  };

  const models: Record<WeaponId, WeaponModelEntry> = {
    carbine: buildFallbackCarbine(),
    shotgun: buildFallbackM240B(),
    marksman: buildFallbackScar(),
  };

  (Object.keys(models) as WeaponId[]).forEach((id) => {
    models[id].group.visible = id === 'carbine';
    swayPivot.add(models[id].group);
  });

  const upgradeToGlb = async (id: WeaponId) => {
    const prototype = await getAlignedGunPrototype(id);
    if (!prototype || disposed) return;

    const gunClone = prototype.clone(true);
    const meta = prototype.userData.gunMeta as AlignedGunMeta;

    const wrapper = new THREE.Group();
    const gunBody = new THREE.Group();
    gunBody.add(gunClone);
    wrapper.add(gunBody);

    const muzzlePoint = new THREE.Object3D();
    muzzlePoint.position.copy(meta.muzzleLocal);
    gunBody.add(muzzlePoint);

    const ejectPoint = new THREE.Object3D();
    ejectPoint.position.copy(meta.ejectLocal);
    gunBody.add(ejectPoint);

    if (id === 'carbine') {
      const dotGeo = new THREE.SphereGeometry(0.0026, 6, 6);
      disposables.push(dotGeo);
      const dot = new THREE.Mesh(dotGeo, redDotMat);
      dot.position.set(0, meta.topY + 0.008, -0.02);
      gunBody.add(dot);
    }

    const old = models[id];
    const wasVisible = old.group.visible;
    swayPivot.remove(old.group);

    wrapper.visible = wasVisible;
    swayPivot.add(wrapper);

    models[id] = {
      group: wrapper,
      gunBody,
      muzzlePoint,
      ejectPoint,
      hipPos:
        id === 'shotgun'
          ? new THREE.Vector3(0.24, -0.22, -0.37)
          : id === 'marksman'
            ? new THREE.Vector3(0.23, -0.21, -0.38)
            : new THREE.Vector3(0.22, -0.20, -0.35),
      adsPos:
        id === 'shotgun'
          ? new THREE.Vector3(0, -meta.topY - 0.006, -0.30)
          : id === 'marksman'
            ? new THREE.Vector3(0, -meta.topY + 0.01, -0.26)
            : new THREE.Vector3(0, -meta.topY - 0.008, -0.28),
    };
  };

  upgradeToGlb('carbine');
  upgradeToGlb('shotgun');
  upgradeToGlb('marksman');

  let activeId: WeaponId = 'carbine';
  let kickZ = 0;
  let kickPitch = 0;
  let kickRoll = 0;
  let boltKickZ = 0;
  let flashTimer = 0;
  let swapTimer = 0;
  let swayX = 0;
  let swayY = 0;

  const _targetPos = new THREE.Vector3();
  const _muzzleLocal = new THREE.Vector3();

  const spawnShell = (entry: WeaponModelEntry, id: WeaponId) => {
    const slot = shells.find((s) => s.life <= 0);
    if (!slot) return;
    entry.ejectPoint.updateMatrixWorld(true);
    const localPos = _muzzleLocal.copy(entry.ejectPoint.position).add(swayPivot.position);
    slot.mesh.position.copy(localPos);
    slot.mesh.scale.setScalar(id === 'marksman' ? 1.28 : id === 'shotgun' ? 1.18 : 1.0);
    slot.vel.set(
      1.15 + Math.random() * 0.65,
      1.05 + Math.random() * 0.5,
      0.22 + Math.random() * 0.35,
    );
    slot.angVel.set(
      (Math.random() - 0.5) * 20,
      (Math.random() - 0.5) * 16,
      (Math.random() - 0.5) * 20,
    );
    slot.life = 0.65;
    slot.mesh.visible = true;
  };

  const setActiveWeapon = (id: WeaponId) => {
    if (id === activeId) return;
    activeId = id;
    (Object.keys(models) as WeaponId[]).forEach((k) => {
      models[k].group.visible = k === id;
    });
    // Smooth snappy swap without breaking sprint
    swapTimer = 0.24;
    kickZ = 0.045;
    kickPitch = -0.15;
  };

  const addLookSway = (dx: number, dy: number) => {
    swayX = THREE.MathUtils.clamp(swayX - dx * 0.00028, -0.028, 0.028);
    swayY = THREE.MathUtils.clamp(swayY + dy * 0.00024, -0.022, 0.022);
  };

  const triggerShot = (id: WeaponId) => {
    const isHeavy = id === 'marksman';
    const isLmg = id === 'shotgun';
    kickZ = isHeavy ? 0.115 : isLmg ? 0.068 : 0.056;
    kickPitch = isHeavy ? 0.165 : isLmg ? 0.088 : 0.072;
    kickRoll = (Math.random() - 0.5) * (isHeavy ? 0.042 : isLmg ? 0.046 : 0.032);
    boltKickZ = isHeavy ? 0.028 : 0.018;
    flashTimer = isHeavy ? 0.07 : 0.055;

    flashSprite.material.rotation = Math.random() * Math.PI * 2;
    const scale = isHeavy ? 0.36 : isLmg ? 0.32 : 0.25;
    flashSprite.scale.set(scale, scale, 1);

    spawnShell(models[id], id);
  };

  const getMuzzleWorldPosition = (out: THREE.Vector3): THREE.Vector3 => {
    const entry = models[activeId];
    entry.muzzlePoint.updateWorldMatrix(true, false);
    return entry.muzzlePoint.getWorldPosition(out);
  };

  const update = (
    dt: number,
    elapsed: number,
    moveSpeedRatio: number,
    ads: boolean,
    sprinting: boolean,
    reloading: boolean,
    reloadProgress: number,
  ) => {
    const entry = models[activeId];
    const isScopedAds = activeId === 'marksman' && ads && !reloading;
    entry.group.visible = !isScopedAds;

    swayX = THREE.MathUtils.damp(swayX, 0, 10, dt);
    swayY = THREE.MathUtils.damp(swayY, 0, 10, dt);

    _targetPos.copy(ads && !sprinting && !reloading ? entry.adsPos : entry.hipPos);
    if (sprinting && !reloading) {
      _targetPos.x -= 0.055;
      _targetPos.y -= 0.045;
    }

    const bobAmp = (ads ? 0.0038 : 0.015) * moveSpeedRatio * (sprinting ? 1.65 : 1);
    const bobFreq = sprinting ? 12.8 : 8.4;
    _targetPos.x += Math.cos(elapsed * bobFreq * 0.5) * bobAmp * 0.78 + swayX;
    _targetPos.y +=
      Math.abs(Math.sin(elapsed * bobFreq * 0.5)) * bobAmp -
      Math.sin(elapsed * 1.9) * 0.0022 +
      swayY;

    let swapPitch = 0;
    let swapRoll = 0;
    if (swapTimer > 0) {
      swapTimer = Math.max(0, swapTimer - dt);
      const t = swapTimer / 0.24;
      const dip = Math.sin(t * Math.PI * 0.5);
      _targetPos.y -= dip * 0.17;
      swapPitch = -dip * 0.48;
      swapRoll = dip * 0.28;
    }

    // Multi-stage tactical reload sequence: unlock/tilt -> mag-out dip -> mag-slap pulse -> rack bolt
    let reloadPitch = 0;
    let reloadRoll = 0;
    let reloadYaw = 0;
    let reloadZOffset = 0;
    if (reloading) {
      const p = THREE.MathUtils.clamp(reloadProgress, 0, 1);
      const envelope = Math.sin(p * Math.PI);
      // Distinct upward slap bump at p ≈ 0.64 and charging-handle rack pull at p ≈ 0.85
      const magSlap = p > 0.52 && p < 0.74 ? Math.sin(((p - 0.52) / 0.22) * Math.PI) : 0;
      const boltRack = p > 0.76 && p < 0.94 ? Math.sin(((p - 0.76) / 0.18) * Math.PI) : 0;

      _targetPos.x -= envelope * 0.045;
      _targetPos.y -= envelope * 0.13 - magSlap * 0.036;
      reloadZOffset = boltRack * 0.045;
      reloadPitch = -envelope * 0.44 + magSlap * 0.14 - boltRack * 0.1;
      reloadYaw = envelope * 0.22;
      reloadRoll = envelope * 0.52 - boltRack * 0.2;

      if (entry.magPart && entry.magBaseY !== undefined) {
        const drop = p > 0.12 && p < 0.72 ? Math.sin(((p - 0.12) / 0.6) * Math.PI) : 0;
        entry.magPart.position.y = entry.magBaseY - drop * 0.15;
      }
    } else if (entry.magPart && entry.magBaseY !== undefined) {
      entry.magPart.position.y = entry.magBaseY;
    }

    // Recoil spring decay
    kickZ = THREE.MathUtils.damp(kickZ, 0, 16, dt);
    kickPitch = THREE.MathUtils.damp(kickPitch, 0, 14, dt);
    kickRoll = THREE.MathUtils.damp(kickRoll, 0, 14, dt);
    boltKickZ = THREE.MathUtils.damp(boltKickZ, 0, 22, dt);

    swayPivot.position.x = THREE.MathUtils.damp(swayPivot.position.x, _targetPos.x, 15, dt);
    swayPivot.position.y = THREE.MathUtils.damp(swayPivot.position.y, _targetPos.y, 15, dt);
    swayPivot.position.z = THREE.MathUtils.damp(swayPivot.position.z, _targetPos.z + kickZ + reloadZOffset, 17, dt);

    const targetRotX = kickPitch + reloadPitch + swapPitch + (sprinting && !reloading ? -0.2 : 0);
    const targetRotY = (sprinting && !reloading ? 0.38 : 0) + reloadYaw + swayX * 1.4;
    const targetRotZ = kickRoll + reloadRoll + swapRoll + (sprinting && !reloading ? 0.15 : 0);
    swayPivot.rotation.x = THREE.MathUtils.damp(swayPivot.rotation.x, targetRotX, 14, dt);
    swayPivot.rotation.y = THREE.MathUtils.damp(swayPivot.rotation.y, targetRotY, 12, dt);
    swayPivot.rotation.z = THREE.MathUtils.damp(swayPivot.rotation.z, targetRotZ, 12, dt);

    // Subtle secondary receiver/barrel bounce inside weapon frame on each shot
    entry.gunBody.position.z = boltKickZ;

    for (let i = 0; i < shells.length; i++) {
      const s = shells[i];
      if (s.life <= 0) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.mesh.visible = false;
      } else {
        s.vel.y -= 9.8 * dt;
        s.mesh.position.addScaledVector(s.vel, dt);
        s.mesh.rotation.x += s.angVel.x * dt;
        s.mesh.rotation.y += s.angVel.y * dt;
        s.mesh.rotation.z += s.angVel.z * dt;
      }
    }

    if (flashTimer > 0) {
      flashTimer = Math.max(0, flashTimer - dt);
      entry.muzzlePoint.updateWorldMatrix(true, false);
      _muzzleLocal.copy(entry.muzzlePoint.position);
      flashSprite.position.copy(_muzzleLocal);
      flashLight.position.copy(_muzzleLocal);
      const frac = flashTimer / 0.06;
      flashMat.opacity = Math.min(1, frac);
      flashLight.intensity = Math.min(4.8, frac * 4.8);
    } else {
      flashMat.opacity = 0;
      flashLight.intensity = 0;
    }
  };

  return {
    root,
    setActiveWeapon,
    triggerShot,
    addLookSway,
    getMuzzleWorldPosition,
    update,
    dispose: () => {
      disposed = true;
      camera.remove(root);
      disposables.forEach((d) => d.dispose());
    },
  };
}
