import * as THREE from 'three';
import type { ProceduralTextureSet } from './textures';
import type { WeaponId } from './types';

export interface WeaponViewRig {
  root: THREE.Group;
  setActiveWeapon: (id: WeaponId) => void;
  triggerShot: (id: WeaponId) => void;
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
  hipPos: THREE.Vector3;
  adsPos: THREE.Vector3;
  pumpPart?: THREE.Object3D;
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

  // Shared materials with varied roughness & metalness for realistic silhouette contrast
  const gunMetalMat = new THREE.MeshStandardMaterial({
    color: 0x242629,
    roughness: 0.34,
    metalness: 0.88,
  });
  const anodizedMat = new THREE.MeshStandardMaterial({
    color: 0x3b3832,
    roughness: 0.42,
    metalness: 0.72,
  });
  const polymerMat = new THREE.MeshStandardMaterial({
    color: 0x1e1f21,
    roughness: 0.84,
    metalness: 0.08,
  });
  const tanPolymerMat = new THREE.MeshStandardMaterial({
    color: 0x9b8361,
    roughness: 0.78,
    metalness: 0.06,
  });
  const walnutMat = new THREE.MeshStandardMaterial({
    color: 0x623b23,
    roughness: 0.72,
    metalness: 0.05,
  });
  const lensMat = new THREE.MeshStandardMaterial({
    color: 0x4cc4ff,
    emissive: 0x166b99,
    emissiveIntensity: 0.55,
    roughness: 0.12,
    metalness: 0.9,
    transparent: true,
    opacity: 0.65,
  });
  const redDotMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
  const flashMat = new THREE.SpriteMaterial({
    map: textures.muzzleFlash,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    opacity: 0,
  });
  disposables.push(
    gunMetalMat,
    anodizedMat,
    polymerMat,
    tanPolymerMat,
    walnutMat,
    lensMat,
    redDotMat,
    flashMat,
  );

  const flashSprite = new THREE.Sprite(flashMat);
  flashSprite.scale.set(0.28, 0.28, 1);
  swayPivot.add(flashSprite);

  const flashLight = new THREE.PointLight(0xffb454, 0, 4.5);
  swayPivot.add(flashLight);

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

  // 1. MK-18 Tactical Carbine
  const buildCarbine = (): WeaponModelEntry => {
    const g = new THREE.Group();
    const upper = makeBox(0.068, 0.075, 0.34, anodizedMat);
    g.add(upper);

    const rail = makeBox(0.044, 0.016, 0.42, gunMetalMat);
    rail.position.set(0, 0.044, -0.08);
    g.add(rail);

    const handguard = makeBox(0.062, 0.066, 0.28, tanPolymerMat);
    handguard.position.set(0, -0.002, -0.26);
    g.add(handguard);

    const barrel = makeCyl(0.013, 0.014, 0.28, 10, gunMetalMat);
    barrel.position.set(0, 0.004, -0.46);
    g.add(barrel);

    const suppressor = makeCyl(0.022, 0.022, 0.14, 12, gunMetalMat);
    suppressor.position.set(0, 0.004, -0.58);
    g.add(suppressor);

    const mag = makeBox(0.036, 0.15, 0.068, polymerMat);
    mag.position.set(0, -0.105, -0.08);
    mag.rotation.x = 0.22;
    g.add(mag);

    const grip = makeBox(0.036, 0.11, 0.052, tanPolymerMat);
    grip.position.set(0, -0.075, 0.09);
    grip.rotation.x = -0.32;
    g.add(grip);

    const stock = makeBox(0.054, 0.095, 0.19, polymerMat);
    stock.position.set(0, -0.018, 0.24);
    g.add(stock);

    // Holographic optic housing
    const opticBase = makeBox(0.048, 0.018, 0.085, gunMetalMat);
    opticBase.position.set(0, 0.058, 0.01);
    g.add(opticBase);

    const opticLeft = makeBox(0.006, 0.048, 0.065, gunMetalMat);
    opticLeft.position.set(-0.024, 0.085, 0.01);
    g.add(opticLeft);

    const opticRight = makeBox(0.006, 0.048, 0.065, gunMetalMat);
    opticRight.position.set(0.024, 0.085, 0.01);
    g.add(opticRight);

    const opticTop = makeBox(0.054, 0.006, 0.065, gunMetalMat);
    opticTop.position.set(0, 0.11, 0.01);
    g.add(opticTop);

    const dotGeo = new THREE.SphereGeometry(0.0028, 6, 6);
    disposables.push(dotGeo);
    const dot = new THREE.Mesh(dotGeo, redDotMat);
    dot.position.set(0, 0.086, 0.01);
    g.add(dot);

    const muzzlePoint = new THREE.Object3D();
    muzzlePoint.position.set(0, 0.004, -0.68);
    g.add(muzzlePoint);

    return {
      group: g,
      muzzlePoint,
      hipPos: new THREE.Vector3(0.24, -0.22, -0.34),
      adsPos: new THREE.Vector3(0, -0.086, -0.26),
    };
  };

  // 2. M870 Tactical Pump Shotgun
  const buildShotgun = (): WeaponModelEntry => {
    const g = new THREE.Group();
    const receiver = makeBox(0.066, 0.084, 0.28, gunMetalMat);
    g.add(receiver);

    const barrel = makeCyl(0.019, 0.021, 0.56, 12, gunMetalMat);
    barrel.position.set(0, 0.024, -0.36);
    g.add(barrel);

    const magTube = makeCyl(0.015, 0.015, 0.46, 10, anodizedMat);
    magTube.position.set(0, -0.018, -0.3);
    g.add(magTube);

    const pump = makeBox(0.058, 0.052, 0.22, walnutMat);
    pump.position.set(0, -0.022, -0.28);
    g.add(pump);

    const stock = makeBox(0.052, 0.105, 0.26, walnutMat);
    stock.position.set(0, -0.032, 0.24);
    stock.rotation.x = 0.08;
    g.add(stock);

    const sight = makeBox(0.01, 0.018, 0.014, redDotMat);
    sight.position.set(0, 0.05, -0.6);
    g.add(sight);

    const muzzlePoint = new THREE.Object3D();
    muzzlePoint.position.set(0, 0.024, -0.68);
    g.add(muzzlePoint);

    return {
      group: g,
      muzzlePoint,
      hipPos: new THREE.Vector3(0.25, -0.23, -0.32),
      adsPos: new THREE.Vector3(0, -0.072, -0.22),
      pumpPart: pump,
    };
  };

  // 3. SR-25 Marksman Rifle
  const buildMarksman = (): WeaponModelEntry => {
    const g = new THREE.Group();
    const receiver = makeBox(0.068, 0.078, 0.38, tanPolymerMat);
    g.add(receiver);

    const handguard = makeBox(0.058, 0.062, 0.36, gunMetalMat);
    handguard.position.set(0, 0.002, -0.32);
    g.add(handguard);

    const barrel = makeCyl(0.014, 0.016, 0.44, 12, gunMetalMat);
    barrel.position.set(0, 0.004, -0.62);
    g.add(barrel);

    const brake = makeBox(0.034, 0.032, 0.068, anodizedMat);
    brake.position.set(0, 0.004, -0.84);
    g.add(brake);

    const mag = makeBox(0.038, 0.125, 0.076, polymerMat);
    mag.position.set(0, -0.095, -0.1);
    g.add(mag);

    const stock = makeBox(0.054, 0.105, 0.24, tanPolymerMat);
    stock.position.set(0, -0.012, 0.27);
    g.add(stock);

    // High-power Scope
    const scopeMount = makeBox(0.036, 0.03, 0.16, gunMetalMat);
    scopeMount.position.set(0, 0.052, -0.02);
    g.add(scopeMount);

    const scopeTube = makeCyl(0.026, 0.026, 0.28, 14, gunMetalMat);
    scopeTube.position.set(0, 0.088, -0.02);
    g.add(scopeTube);

    const scopeBell = makeCyl(0.034, 0.028, 0.08, 14, gunMetalMat);
    scopeBell.position.set(0, 0.088, -0.18);
    g.add(scopeBell);

    const lens = makeCyl(0.031, 0.031, 0.01, 14, lensMat);
    lens.position.set(0, 0.088, -0.22);
    g.add(lens);

    const muzzlePoint = new THREE.Object3D();
    muzzlePoint.position.set(0, 0.004, -0.9);
    g.add(muzzlePoint);

    return {
      group: g,
      muzzlePoint,
      hipPos: new THREE.Vector3(0.24, -0.22, -0.34),
      adsPos: new THREE.Vector3(0, -0.088, -0.22),
    };
  };

  const models: Record<WeaponId, WeaponModelEntry> = {
    carbine: buildCarbine(),
    shotgun: buildShotgun(),
    marksman: buildMarksman(),
  };

  (Object.keys(models) as WeaponId[]).forEach((id) => {
    models[id].group.visible = id === 'carbine';
    swayPivot.add(models[id].group);
  });

  let activeId: WeaponId = 'carbine';
  let kickZ = 0;
  let kickPitch = 0;
  let flashTimer = 0;
  let pumpTimer = 0;
  const _targetPos = new THREE.Vector3();
  const _muzzleLocal = new THREE.Vector3();

  const setActiveWeapon = (id: WeaponId) => {
    if (id === activeId) return;
    activeId = id;
    (Object.keys(models) as WeaponId[]).forEach((k) => {
      models[k].group.visible = k === id;
    });
    kickZ = 0.06;
    kickPitch = -0.18;
  };

  const triggerShot = (id: WeaponId) => {
    kickZ = id === 'shotgun' ? 0.14 : id === 'marksman' ? 0.11 : 0.055;
    kickPitch = id === 'shotgun' ? 0.19 : id === 'marksman' ? 0.14 : 0.06;
    flashTimer = id === 'shotgun' ? 0.08 : 0.055;
    flashSprite.material.rotation = Math.random() * Math.PI * 2;
    const scale = id === 'shotgun' ? 0.42 : id === 'marksman' ? 0.34 : 0.25;
    flashSprite.scale.set(scale, scale, 1);
    if (id === 'shotgun') {
      pumpTimer = 0.52;
    }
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

    // Smooth hip vs ADS position
    _targetPos.copy(ads && !sprinting && !reloading ? entry.adsPos : entry.hipPos);
    if (sprinting && !reloading) {
      _targetPos.x -= 0.05;
      _targetPos.y -= 0.04;
    }

    // Walk / sprint bob
    const bobAmp = (ads ? 0.004 : 0.014) * moveSpeedRatio * (sprinting ? 1.55 : 1);
    const bobFreq = sprinting ? 12.5 : 8.2;
    _targetPos.x += Math.cos(elapsed * bobFreq * 0.5) * bobAmp * 0.7;
    _targetPos.y += Math.abs(Math.sin(elapsed * bobFreq * 0.5)) * bobAmp - Math.sin(elapsed * 1.8) * 0.002;

    // Reload dip & roll
    let reloadPitch = 0;
    let reloadRoll = 0;
    if (reloading) {
      const wave = Math.sin(reloadProgress * Math.PI);
      _targetPos.y -= wave * 0.14;
      reloadPitch = -wave * 0.52;
      reloadRoll = wave * 0.42;
    }

    // Recoil spring decay
    kickZ = THREE.MathUtils.damp(kickZ, 0, 16, dt);
    kickPitch = THREE.MathUtils.damp(kickPitch, 0, 14, dt);

    swayPivot.position.x = THREE.MathUtils.damp(swayPivot.position.x, _targetPos.x, 14, dt);
    swayPivot.position.y = THREE.MathUtils.damp(swayPivot.position.y, _targetPos.y, 14, dt);
    swayPivot.position.z = THREE.MathUtils.damp(swayPivot.position.z, _targetPos.z + kickZ, 16, dt);

    const targetRotX = kickPitch + reloadPitch + (sprinting && !reloading ? -0.18 : 0);
    const targetRotY = sprinting && !reloading ? 0.36 : 0;
    const targetRotZ = reloadRoll + (sprinting && !reloading ? 0.14 : 0);
    swayPivot.rotation.x = THREE.MathUtils.damp(swayPivot.rotation.x, targetRotX, 14, dt);
    swayPivot.rotation.y = THREE.MathUtils.damp(swayPivot.rotation.y, targetRotY, 12, dt);
    swayPivot.rotation.z = THREE.MathUtils.damp(swayPivot.rotation.z, targetRotZ, 12, dt);

    // Pump slide cycle for shotgun
    if (entry.pumpPart) {
      if (pumpTimer > 0) {
        pumpTimer = Math.max(0, pumpTimer - dt);
        const phase = 1 - pumpTimer / 0.52;
        const back = phase > 0.25 && phase < 0.8 ? Math.sin(((phase - 0.25) / 0.55) * Math.PI) : 0;
        entry.pumpPart.position.z = -0.28 + back * 0.11;
      } else {
        entry.pumpPart.position.z = -0.28;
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
      flashLight.intensity = Math.min(4.5, frac * 4.5);
    } else {
      flashMat.opacity = 0;
      flashLight.intensity = 0;
    }
  };

  return {
    root,
    setActiveWeapon,
    triggerShot,
    getMuzzleWorldPosition,
    update,
    dispose: () => {
      camera.remove(root);
      disposables.forEach((d) => d.dispose());
    },
  };
}
