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

interface WeaponModelEntry {
  group: THREE.Group;
  muzzlePoint: THREE.Object3D;
  ejectPoint: THREE.Object3D;
  hipPos: THREE.Vector3;
  adsPos: THREE.Vector3;
  pumpPart?: THREE.Object3D;
  pumpBaseZ?: number;
  boltPart?: THREE.Object3D;
  boltBaseZ?: number;
  chargingPart?: THREE.Object3D;
  chargingBaseZ?: number;
  magPart?: THREE.Object3D;
  magBaseY?: number;
  triggerPart?: THREE.Object3D;
  triggerBaseRotX?: number;
}

interface ShellCasing {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  life: number;
}

const WEAPON_URLS: Record<WeaponId, string> = {
  carbine: '/models/carbine.glb',
  shotgun: '/models/shotgun.glb',
  marksman: '/models/marksman.glb',
};

const TARGET_LENGTHS: Record<WeaponId, number> = {
  carbine: 0.88,
  shotgun: 0.9,
  marksman: 1.06,
};

const glbTemplateCache = new Map<WeaponId, Promise<THREE.Group | null>>();

function loadWeaponGlbTemplate(id: WeaponId): Promise<THREE.Group | null> {
  const existing = glbTemplateCache.get(id);
  if (existing) return existing;

  const p = (async () => {
    try {
      const buf = await fetchCachedAssetBuffer(WEAPON_URLS[id]);
      const loader = new GLTFLoader();
      const gltf = await loader.parseAsync(buf, '');
      return gltf.scene;
    } catch (err) {
      console.warn(`Weapon GLB ${id} failed to load, keeping procedural fallback:`, err);
      return null;
    }
  })();

  glbTemplateCache.set(id, p);
  return p;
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

  // Shared materials
  const gunMetalMat = new THREE.MeshStandardMaterial({ color: 0x242629, roughness: 0.34, metalness: 0.88 });
  const anodizedMat = new THREE.MeshStandardMaterial({ color: 0x3b3832, roughness: 0.42, metalness: 0.72 });
  const polymerMat = new THREE.MeshStandardMaterial({ color: 0x1e1f21, roughness: 0.84, metalness: 0.08 });
  const tanPolymerMat = new THREE.MeshStandardMaterial({ color: 0x9b8361, roughness: 0.78, metalness: 0.06 });
  const walnutMat = new THREE.MeshStandardMaterial({ color: 0x623b23, roughness: 0.72, metalness: 0.05 });
  const brassMat = new THREE.MeshStandardMaterial({ color: 0xd9a94e, roughness: 0.28, metalness: 0.92 });
  const redDotMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
  const flashMat = new THREE.SpriteMaterial({
    map: textures.muzzleFlash,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    opacity: 0,
  });
  disposables.push(gunMetalMat, anodizedMat, polymerMat, tanPolymerMat, walnutMat, brassMat, redDotMat, flashMat);

  const flashSprite = new THREE.Sprite(flashMat);
  flashSprite.scale.set(0.28, 0.28, 1);
  swayPivot.add(flashSprite);

  const flashLight = new THREE.PointLight(0xffb454, 0, 4.5);
  swayPivot.add(flashLight);

  // Brass shell casing ejection pool (attached in camera-local root so shells arc realistically)
  const shellGeo = new THREE.CylinderGeometry(0.0045, 0.0048, 0.022, 6);
  shellGeo.rotateZ(Math.PI / 2);
  disposables.push(shellGeo);
  const shells: ShellCasing[] = [];
  for (let i = 0; i < 14; i++) {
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

  // Instant procedural fallback rigs (replaced smoothly once GLBs parse from cache)
  const buildFallbackCarbine = (): WeaponModelEntry => {
    const g = new THREE.Group();
    g.add(makeBox(0.068, 0.075, 0.34, anodizedMat));
    const handguard = makeBox(0.062, 0.066, 0.28, tanPolymerMat);
    handguard.position.set(0, -0.002, -0.26);
    g.add(handguard);
    const barrel = makeCyl(0.013, 0.014, 0.28, 10, gunMetalMat);
    barrel.position.set(0, 0.004, -0.46);
    g.add(barrel);
    const mag = makeBox(0.036, 0.15, 0.068, polymerMat);
    mag.position.set(0, -0.105, -0.08);
    mag.rotation.x = 0.22;
    g.add(mag);
    const stock = makeBox(0.054, 0.095, 0.19, polymerMat);
    stock.position.set(0, -0.018, 0.24);
    g.add(stock);
    const muzzlePoint = new THREE.Object3D();
    muzzlePoint.position.set(0, 0.004, -0.62);
    g.add(muzzlePoint);
    const ejectPoint = new THREE.Object3D();
    ejectPoint.position.set(0.045, 0.025, -0.02);
    g.add(ejectPoint);
    return {
      group: g,
      muzzlePoint,
      ejectPoint,
      hipPos: new THREE.Vector3(0.24, -0.21, -0.34),
      adsPos: new THREE.Vector3(0, -0.086, -0.26),
      magPart: mag,
      magBaseY: -0.105,
    };
  };

  const buildFallbackShotgun = (): WeaponModelEntry => {
    const g = new THREE.Group();
    g.add(makeBox(0.066, 0.084, 0.28, gunMetalMat));
    const barrel = makeCyl(0.019, 0.021, 0.56, 12, gunMetalMat);
    barrel.position.set(0, 0.024, -0.36);
    g.add(barrel);
    const pump = makeBox(0.058, 0.052, 0.22, walnutMat);
    pump.position.set(0, -0.022, -0.28);
    g.add(pump);
    const stock = makeBox(0.052, 0.105, 0.26, walnutMat);
    stock.position.set(0, -0.032, 0.24);
    g.add(stock);
    const muzzlePoint = new THREE.Object3D();
    muzzlePoint.position.set(0, 0.024, -0.66);
    g.add(muzzlePoint);
    const ejectPoint = new THREE.Object3D();
    ejectPoint.position.set(0.042, 0.02, -0.02);
    g.add(ejectPoint);
    return {
      group: g,
      muzzlePoint,
      ejectPoint,
      hipPos: new THREE.Vector3(0.25, -0.22, -0.32),
      adsPos: new THREE.Vector3(0, -0.072, -0.22),
      pumpPart: pump,
      pumpBaseZ: -0.28,
    };
  };

  const buildFallbackMarksman = (): WeaponModelEntry => {
    const g = new THREE.Group();
    g.add(makeBox(0.068, 0.078, 0.38, tanPolymerMat));
    const barrel = makeCyl(0.014, 0.016, 0.44, 12, gunMetalMat);
    barrel.position.set(0, 0.004, -0.62);
    g.add(barrel);
    const scope = makeCyl(0.026, 0.026, 0.28, 14, gunMetalMat);
    scope.position.set(0, 0.088, -0.02);
    g.add(scope);
    const muzzlePoint = new THREE.Object3D();
    muzzlePoint.position.set(0, 0.004, -0.86);
    g.add(muzzlePoint);
    const ejectPoint = new THREE.Object3D();
    ejectPoint.position.set(0.045, 0.025, -0.02);
    g.add(ejectPoint);
    return {
      group: g,
      muzzlePoint,
      ejectPoint,
      hipPos: new THREE.Vector3(0.24, -0.21, -0.34),
      adsPos: new THREE.Vector3(0, -0.088, -0.22),
    };
  };

  const models: Record<WeaponId, WeaponModelEntry> = {
    carbine: buildFallbackCarbine(),
    shotgun: buildFallbackShotgun(),
    marksman: buildFallbackMarksman(),
  };

  (Object.keys(models) as WeaponId[]).forEach((id) => {
    models[id].group.visible = id === 'carbine';
    swayPivot.add(models[id].group);
  });

  // Replace procedural fallbacks with high-detail CC0 GLB weapon rigs from persistent cache
  const upgradeToGlb = async (id: WeaponId) => {
    const template = await loadWeaponGlbTemplate(id);
    if (!template || disposed) return;

    const cloned = template.clone(true);
    cloned.updateMatrixWorld(true);

    // Determine exact forward axis via named Front/Rear Sights or Attach_Muzzle vs Stock
    const frontRef = cloned.getObjectByName('Front Sights') || cloned.getObjectByName('Attach_Muzzle') || cloned.getObjectByName('Pump');
    const rearRef = cloned.getObjectByName('Rear Sights') || cloned.getObjectByName('Stock') || cloned.getObjectByName('Safety');
    const fPos = new THREE.Vector3();
    const rPos = new THREE.Vector3();
    if (frontRef && rearRef) {
      frontRef.getWorldPosition(fPos);
      rearRef.getWorldPosition(rPos);
      // Camera looks down -Z, so rotate 180° around Y if front sits at higher Z than rear
      if (fPos.z > rPos.z) {
        cloned.rotation.y = Math.PI;
      }
    }

    // Normalize scale & center pivot cleanly
    const wrapper = new THREE.Group();
    wrapper.add(cloned);
    wrapper.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(cloned);
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.z, size.x, 0.01);
    const scale = TARGET_LENGTHS[id] / maxDim;
    cloned.scale.multiplyScalar(scale);
    wrapper.updateMatrixWorld(true);

    const scaledBox = new THREE.Box3().setFromObject(cloned);
    const center = scaledBox.getCenter(new THREE.Vector3());
    cloned.position.sub(center);

    // Enhance metallic sheen cleanly for PBR realism under outdoor lighting
    cloned.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.castShadow = false;
        m.receiveShadow = false;
        if (m.material && !Array.isArray(m.material)) {
          const mat = m.material as THREE.MeshStandardMaterial;
          if (mat.isMeshStandardMaterial) {
            mat.envMapIntensity = 0.85;
            mat.roughness = Math.min(0.82, Math.max(0.28, mat.roughness || 0.5));
          }
        }
      }
    });

    // Attach muzzle point strictly at -Z barrel tip
    const finalBox = new THREE.Box3().setFromObject(cloned);
    const muzzlePoint = new THREE.Object3D();
    muzzlePoint.position.set(0, finalBox.max.y * 0.25, finalBox.min.z - 0.02);
    wrapper.add(muzzlePoint);

    const ejectPoint = new THREE.Object3D();
    ejectPoint.position.set(finalBox.max.x + 0.015, finalBox.max.y * 0.35, -0.02);
    wrapper.add(ejectPoint);

    // Subtle crisp red-dot sight on top of Carbine for authentic ADS alignment
    if (id === 'carbine') {
      const dotGeo = new THREE.SphereGeometry(0.0028, 6, 6);
      disposables.push(dotGeo);
      const dot = new THREE.Mesh(dotGeo, redDotMat);
      dot.position.set(0, finalBox.max.y + 0.01, -0.01);
      wrapper.add(dot);
    }

    // Bind real mechanical sub-parts inside GLB rig for authentic firing & reload animation
    const pumpPart = cloned.getObjectByName('Pump') || undefined;
    const boltPart = cloned.getObjectByName('Bolt') || undefined;
    const chargingPart = cloned.getObjectByName('Charging Handle') || undefined;
    const magPart = cloned.getObjectByName('Magazine') || undefined;
    const triggerPart = cloned.getObjectByName('Trigger') || undefined;

    const old = models[id];
    const wasVisible = old.group.visible;
    swayPivot.remove(old.group);

    wrapper.visible = wasVisible;
    swayPivot.add(wrapper);

    models[id] = {
      group: wrapper,
      muzzlePoint,
      ejectPoint,
      hipPos:
        id === 'shotgun'
          ? new THREE.Vector3(0.23, -0.2, -0.35)
          : id === 'marksman'
            ? new THREE.Vector3(0.23, -0.21, -0.38)
            : new THREE.Vector3(0.22, -0.19, -0.36),
      adsPos:
        id === 'shotgun'
          ? new THREE.Vector3(0, -0.078, -0.28)
          : id === 'marksman'
            ? new THREE.Vector3(0, -0.095, -0.28)
            : new THREE.Vector3(0, -finalBox.max.y - 0.01, -0.28),
      pumpPart,
      pumpBaseZ: pumpPart ? pumpPart.position.z : undefined,
      boltPart,
      boltBaseZ: boltPart ? boltPart.position.z : undefined,
      chargingPart,
      chargingBaseZ: chargingPart ? chargingPart.position.z : undefined,
      magPart,
      magBaseY: magPart ? magPart.position.y : undefined,
      triggerPart,
      triggerBaseRotX: triggerPart ? triggerPart.rotation.x : undefined,
    };
  };

  upgradeToGlb('carbine');
  upgradeToGlb('shotgun');
  upgradeToGlb('marksman');

  let activeId: WeaponId = 'carbine';
  let kickZ = 0;
  let kickPitch = 0;
  let kickRoll = 0;
  let flashTimer = 0;
  let pumpTimer = 0;
  let boltTimer = 0;
  let triggerTimer = 0;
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
    slot.mesh.scale.setScalar(id === 'shotgun' ? 1.5 : id === 'marksman' ? 1.2 : 1.0);
    slot.vel.set(
      1.1 + Math.random() * 0.55,
      1.0 + Math.random() * 0.45,
      0.2 + Math.random() * 0.35,
    );
    slot.angVel.set(
      (Math.random() - 0.5) * 18,
      (Math.random() - 0.5) * 14,
      (Math.random() - 0.5) * 18,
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
    // Snappy draw/swap dip animation (does NOT interrupt running or movement)
    swapTimer = 0.24;
    kickZ = 0.04;
    kickPitch = -0.14;
  };

  const addLookSway = (dx: number, dy: number) => {
    swayX = THREE.MathUtils.clamp(swayX - dx * 0.00028, -0.028, 0.028);
    swayY = THREE.MathUtils.clamp(swayY + dy * 0.00024, -0.022, 0.022);
  };

  const triggerShot = (id: WeaponId) => {
    kickZ = id === 'shotgun' ? 0.14 : id === 'marksman' ? 0.12 : 0.055;
    kickPitch = id === 'shotgun' ? 0.21 : id === 'marksman' ? 0.16 : 0.068;
    kickRoll = (Math.random() - 0.5) * (id === 'shotgun' ? 0.06 : 0.032);
    flashTimer = id === 'shotgun' ? 0.08 : 0.055;
    triggerTimer = 0.12;
    boltTimer = id === 'marksman' ? 0.38 : 0.1;

    flashSprite.material.rotation = Math.random() * Math.PI * 2;
    const scale = id === 'shotgun' ? 0.44 : id === 'marksman' ? 0.36 : 0.26;
    flashSprite.scale.set(scale, scale, 1);

    if (id === 'shotgun') {
      pumpTimer = 0.54;
    }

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

    // Smooth sway return
    swayX = THREE.MathUtils.damp(swayX, 0, 10, dt);
    swayY = THREE.MathUtils.damp(swayY, 0, 10, dt);

    // Hip vs ADS target
    _targetPos.copy(ads && !sprinting && !reloading ? entry.adsPos : entry.hipPos);
    if (sprinting && !reloading) {
      _targetPos.x -= 0.055;
      _targetPos.y -= 0.045;
    }

    // Figure-8 realistic walking/sprinting weapon bob
    const bobAmp = (ads ? 0.0038 : 0.015) * moveSpeedRatio * (sprinting ? 1.65 : 1);
    const bobFreq = sprinting ? 12.8 : 8.4;
    _targetPos.x += Math.cos(elapsed * bobFreq * 0.5) * bobAmp * 0.78 + swayX;
    _targetPos.y +=
      Math.abs(Math.sin(elapsed * bobFreq * 0.5)) * bobAmp -
      Math.sin(elapsed * 1.9) * 0.0022 +
      swayY;

    // Weapon swap drop & draw curve
    let swapPitch = 0;
    let swapRoll = 0;
    if (swapTimer > 0) {
      swapTimer = Math.max(0, swapTimer - dt);
      const t = swapTimer / 0.24; // 1 -> 0
      const dip = Math.sin(t * Math.PI * 0.5);
      _targetPos.y -= dip * 0.17;
      swapPitch = -dip * 0.48;
      swapRoll = dip * 0.28;
    }

    // Reload dip, roll & real GLB magazine drop/insert animation!
    let reloadPitch = 0;
    let reloadRoll = 0;
    if (reloading) {
      const wave = Math.sin(reloadProgress * Math.PI);
      _targetPos.y -= wave * 0.125;
      reloadPitch = -wave * 0.48;
      reloadRoll = wave * 0.38;
      if (entry.magPart && entry.magBaseY !== undefined) {
        const drop = reloadProgress > 0.12 && reloadProgress < 0.88
          ? Math.sin(((reloadProgress - 0.12) / 0.76) * Math.PI)
          : 0;
        entry.magPart.position.y = entry.magBaseY - drop * 0.16;
      }
    } else if (entry.magPart && entry.magBaseY !== undefined) {
      entry.magPart.position.y = entry.magBaseY;
    }

    // Recoil spring decay
    kickZ = THREE.MathUtils.damp(kickZ, 0, 16, dt);
    kickPitch = THREE.MathUtils.damp(kickPitch, 0, 14, dt);
    kickRoll = THREE.MathUtils.damp(kickRoll, 0, 14, dt);

    swayPivot.position.x = THREE.MathUtils.damp(swayPivot.position.x, _targetPos.x, 15, dt);
    swayPivot.position.y = THREE.MathUtils.damp(swayPivot.position.y, _targetPos.y, 15, dt);
    swayPivot.position.z = THREE.MathUtils.damp(swayPivot.position.z, _targetPos.z + kickZ, 17, dt);

    const targetRotX = kickPitch + reloadPitch + swapPitch + (sprinting && !reloading ? -0.2 : 0);
    const targetRotY = (sprinting && !reloading ? 0.38 : 0) + swayX * 1.4;
    const targetRotZ = kickRoll + reloadRoll + swapRoll + (sprinting && !reloading ? 0.15 : 0);
    swayPivot.rotation.x = THREE.MathUtils.damp(swayPivot.rotation.x, targetRotX, 14, dt);
    swayPivot.rotation.y = THREE.MathUtils.damp(swayPivot.rotation.y, targetRotY, 12, dt);
    swayPivot.rotation.z = THREE.MathUtils.damp(swayPivot.rotation.z, targetRotZ, 12, dt);

    // Mechanical Pump-Action Slide (Shotgun)
    if (entry.pumpPart && entry.pumpBaseZ !== undefined) {
      if (pumpTimer > 0) {
        pumpTimer = Math.max(0, pumpTimer - dt);
        const phase = 1 - pumpTimer / 0.54;
        const back = phase > 0.22 && phase < 0.82 ? Math.sin(((phase - 0.22) / 0.6) * Math.PI) : 0;
        entry.pumpPart.position.z = entry.pumpBaseZ + back * 0.085;
      } else {
        entry.pumpPart.position.z = entry.pumpBaseZ;
      }
    }

    // Mechanical Bolt & Charging Handle Blowback (Carbine / Marksman)
    if (boltTimer > 0) {
      const dur = activeId === 'marksman' ? 0.38 : 0.1;
      boltTimer = Math.max(0, boltTimer - dt);
      const back = Math.sin((1 - boltTimer / dur) * Math.PI);
      if (entry.boltPart && entry.boltBaseZ !== undefined) {
        entry.boltPart.position.z = entry.boltBaseZ + back * 0.05;
      }
      if (entry.chargingPart && entry.chargingBaseZ !== undefined) {
        entry.chargingPart.position.z = entry.chargingBaseZ + back * 0.045;
      }
    } else {
      if (entry.boltPart && entry.boltBaseZ !== undefined) entry.boltPart.position.z = entry.boltBaseZ;
      if (entry.chargingPart && entry.chargingBaseZ !== undefined) entry.chargingPart.position.z = entry.chargingBaseZ;
    }

    // Mechanical Trigger Pull
    if (entry.triggerPart && entry.triggerBaseRotX !== undefined) {
      if (triggerTimer > 0) {
        triggerTimer = Math.max(0, triggerTimer - dt);
        entry.triggerPart.rotation.x = entry.triggerBaseRotX - 0.22 * (triggerTimer / 0.12);
      } else {
        entry.triggerPart.rotation.x = entry.triggerBaseRotX;
      }
    }

    // Update tumbling brass shell casings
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

    // Muzzle flash placement & fade
    if (flashTimer > 0) {
      flashTimer = Math.max(0, flashTimer - dt);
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
