import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { ProceduralTextureSet } from './textures';
import { ARENA_HALF_L, ARENA_HALF_W, type CoverNode, type ObstacleBox, type Team } from './types';

export interface ArenaData {
  group: THREE.Group;
  obstacles: ObstacleBox[];
  coverNodes: CoverNode[];
  spawnPoints: Record<Team, Array<{ x: number; z: number; role: 'scout' | 'flank' | 'support' }>>;
  playerSpawn: { x: number; z: number; yaw: number };
  raycastMeshes: THREE.Object3D[];
  radarDish: THREE.Object3D | null;
  update: (dt: number, elapsed: number) => void;
  dispose: () => void;
}

export function buildArena(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  textures: ProceduralTextureSet,
  isSoftwareGl: boolean,
): ArenaData {
  const group = new THREE.Group();
  const obstacles: ObstacleBox[] = [];
  const raycastMeshes: THREE.Object3D[] = [];
  const disposables: Array<{ dispose: () => void }> = [];

  // Environment map for metallic/glass PBR realism
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envTarget.texture;
  pmrem.dispose();

  // Atmosphere: warm sunlit desert horizon fog
  scene.background = new THREE.Color(0xd9c7ad);
  scene.fog = new THREE.FogExp2(0xd8c6aa, 0.0082);

  // Sky Dome
  const skyGeo = new THREE.SphereGeometry(260, 32, 18);
  const skyMat = new THREE.MeshBasicMaterial({
    map: textures.skyDome,
    side: THREE.BackSide,
    fog: false,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.rotation.y = Math.PI * 0.25;
  group.add(skyMesh);
  disposables.push(skyGeo, skyMat);

  // 3-Point Warm/Cool Sunlit Lighting Rig
  const hemiLight = new THREE.HemisphereLight(0x8db9e6, 0x9e825e, 0.92);
  group.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff1d2, 2.35);
  sunLight.position.set(52, 68, 38);
  if (!isSoftwareGl) {
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = 190;
    const d = 58;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.025;
  }
  group.add(sunLight);

  const rimLight = new THREE.DirectionalLight(0x9fc4ec, 0.55);
  rimLight.position.set(-45, 28, -50);
  group.add(rimLight);

  // Expansive Desert Terrain beyond playable perimeter
  const groundGeo = new THREE.PlaneGeometry(460, 460, 1, 1);
  const groundMat = new THREE.MeshStandardMaterial({
    map: textures.groundAlbedo,
    roughnessMap: textures.groundRoughness,
    roughness: 0.92,
    metalness: 0.02,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);
  raycastMeshes.push(ground);
  disposables.push(groundGeo, groundMat);

  // Subtle compacted gravel courtyard pad (central tactical zone, offset +0.025 on Y to prevent Z-fighting)
  const padGeo = new THREE.PlaneGeometry(58, 74);
  const padMat = new THREE.MeshStandardMaterial({
    color: 0xbda788,
    roughness: 0.96,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const pad = new THREE.Mesh(padGeo, padMat);
  pad.rotation.x = -Math.PI / 2;
  pad.position.y = 0.025;
  pad.receiveShadow = true;
  group.add(pad);
  disposables.push(padGeo, padMat);

  // Faint painted tactical midline stripe
  const lineGeo = new THREE.PlaneGeometry(52, 0.35);
  const lineMat = new THREE.MeshStandardMaterial({
    color: 0xd9c282,
    roughness: 0.88,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const midLine = new THREE.Mesh(lineGeo, lineMat);
  midLine.rotation.x = -Math.PI / 2;
  midLine.position.y = 0.032;
  group.add(midLine);
  disposables.push(lineGeo, lineMat);

  // Shared PBR Materials
  const steelFrameMat = new THREE.MeshStandardMaterial({
    color: 0x3a3d40,
    roughness: 0.42,
    metalness: 0.82,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    map: textures.concreteAlbedo,
    roughness: 0.88,
    metalness: 0.04,
  });
  const concreteHazardMat = new THREE.MeshStandardMaterial({
    map: textures.concreteHazardAlbedo,
    roughness: 0.86,
    metalness: 0.04,
  });
  const sandbagMat = new THREE.MeshStandardMaterial({
    map: textures.sandbagAlbedo,
    roughness: 0.94,
    metalness: 0.0,
  });
  const woodCrateMat = new THREE.MeshStandardMaterial({
    map: textures.woodCrateAlbedo,
    roughness: 0.82,
    metalness: 0.05,
  });
  const drumRedMat = new THREE.MeshStandardMaterial({
    color: 0x99342b,
    roughness: 0.46,
    metalness: 0.52,
  });
  const drumOliveMat = new THREE.MeshStandardMaterial({
    color: 0x4d5c40,
    roughness: 0.52,
    metalness: 0.42,
  });
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0xa6835c,
    roughness: 0.95,
    metalness: 0.03,
  });
  const alphaTrimMat = new THREE.MeshStandardMaterial({
    color: 0x3182bd,
    roughness: 0.55,
    metalness: 0.25,
  });
  const bravoTrimMat = new THREE.MeshStandardMaterial({
    color: 0xc93b32,
    roughness: 0.55,
    metalness: 0.25,
  });
  const containerMats = {
    red: new THREE.MeshStandardMaterial({ map: textures.containerRedAlbedo, roughness: 0.62, metalness: 0.36 }),
    olive: new THREE.MeshStandardMaterial({ map: textures.containerOliveAlbedo, roughness: 0.66, metalness: 0.32 }),
    blue: new THREE.MeshStandardMaterial({ map: textures.containerBlueAlbedo, roughness: 0.62, metalness: 0.36 }),
    sand: new THREE.MeshStandardMaterial({ map: textures.containerSandAlbedo, roughness: 0.72, metalness: 0.24 }),
  };

  disposables.push(
    steelFrameMat,
    concreteMat,
    concreteHazardMat,
    sandbagMat,
    woodCrateMat,
    drumRedMat,
    drumOliveMat,
    rockMat,
    alphaTrimMat,
    bravoTrimMat,
    containerMats.red,
    containerMats.olive,
    containerMats.blue,
    containerMats.sand,
  );

  // Helper to register axis-aligned bounding box obstacle
  const addBoxObstacle = (
    id: string,
    cx: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    materialKind: ObstacleBox['materialKind'],
    blocksSight = true,
  ) => {
    obstacles.push({
      id,
      minX: cx - w / 2,
      maxX: cx + w / 2,
      minY: 0,
      maxY: h,
      minZ: cz - d / 2,
      maxZ: cz + d / 2,
      blocksSight,
      materialKind,
    });
  };

  // Composite 1: Shipping Container (hull + 8 corner castings + roof rib frames + end lock bars)
  const addContainer = (
    id: string,
    cx: number,
    cz: number,
    w: number,
    d: number,
    variant: keyof typeof containerMats,
    stacked = false,
  ) => {
    const h = 2.8;
    const levels = stacked ? 2 : 1;
    const cGroup = new THREE.Group();
    cGroup.position.set(cx, 0, cz);

    const bodyGeo = new THREE.BoxGeometry(w, h, d);
    const cornerGeo = new THREE.BoxGeometry(0.28, 0.28, 0.28);
    const railGeo = new THREE.BoxGeometry(w + 0.08, 0.14, 0.14);
    const barGeo = new THREE.CylinderGeometry(0.032, 0.032, h - 0.35, 6);
    disposables.push(bodyGeo, cornerGeo, railGeo, barGeo);

    for (let lvl = 0; lvl < levels; lvl++) {
      const yBase = lvl * h;
      const body = new THREE.Mesh(bodyGeo, containerMats[variant]);
      body.position.y = yBase + h / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      cGroup.add(body);
      raycastMeshes.push(body);

      // Steel corner castings
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          for (const sy of [0.14, h - 0.14]) {
            const corner = new THREE.Mesh(cornerGeo, steelFrameMat);
            corner.position.set(sx * (w / 2 - 0.08), yBase + sy, sz * (d / 2 - 0.08));
            cGroup.add(corner);
          }
        }
      }

      // Roof top beams
      for (const sz of [-1, 1]) {
        const rail = new THREE.Mesh(railGeo, steelFrameMat);
        rail.position.set(0, yBase + h + 0.01, sz * (d / 2 - 0.07));
        cGroup.add(rail);
      }

      // Vertical door lock bars on +Z / -Z end if length > width, else +X / -X
      const lockOnZ = w < d;
      for (const side of [-1, 1]) {
        for (const offset of [-0.45, 0.45]) {
          const bar = new THREE.Mesh(barGeo, steelFrameMat);
          if (lockOnZ) {
            bar.position.set(offset, yBase + h / 2, side * (d / 2 + 0.035));
          } else {
            bar.position.set(side * (w / 2 + 0.035), yBase + h / 2, offset);
          }
          cGroup.add(bar);
        }
      }
    }

    group.add(cGroup);
    addBoxObstacle(id, cx, cz, w, h * levels, d, 'metal', true);
  };

  // Composite 2: Concrete Jersey Barrier (stepped base + tapered upper wall + steel lift hooks)
  const addJerseyBarrier = (
    id: string,
    cx: number,
    cz: number,
    length: number,
    alongX: boolean,
    hazard = false,
  ) => {
    const h = 1.25;
    const thick = 0.72;
    const bGroup = new THREE.Group();
    bGroup.position.set(cx, 0, cz);
    if (!alongX) bGroup.rotation.y = Math.PI / 2;

    const baseGeo = new THREE.BoxGeometry(length, 0.34, thick);
    const midGeo = new THREE.BoxGeometry(length, 0.46, thick * 0.74);
    const topGeo = new THREE.BoxGeometry(length, 0.45, thick * 0.5);
    const capGeo = new THREE.BoxGeometry(length + 0.04, 0.06, thick * 0.52);
    disposables.push(baseGeo, midGeo, topGeo, capGeo);

    const mat = hazard ? concreteHazardMat : concreteMat;
    const base = new THREE.Mesh(baseGeo, concreteMat);
    base.position.y = 0.17;
    base.castShadow = true;
    base.receiveShadow = true;
    bGroup.add(base);
    raycastMeshes.push(base);

    const mid = new THREE.Mesh(midGeo, mat);
    mid.position.y = 0.57;
    mid.castShadow = true;
    mid.receiveShadow = true;
    bGroup.add(mid);
    raycastMeshes.push(mid);

    const top = new THREE.Mesh(topGeo, mat);
    top.position.y = 1.025;
    top.castShadow = true;
    top.receiveShadow = true;
    bGroup.add(top);
    raycastMeshes.push(top);

    const cap = new THREE.Mesh(capGeo, concreteMat);
    cap.position.y = 1.26;
    bGroup.add(cap);

    group.add(bGroup);
    addBoxObstacle(
      id,
      cx,
      cz,
      alongX ? length : thick,
      h,
      alongX ? thick : length,
      'concrete',
      true,
    );
  };

  // Composite 3: Sandbag Emplacement (3 staggered courses of rounded sandbags)
  const addSandbagWall = (id: string, cx: number, cz: number, length: number, alongX: boolean) => {
    const sGroup = new THREE.Group();
    sGroup.position.set(cx, 0, cz);
    if (!alongX) sGroup.rotation.y = Math.PI / 2;

    const bagGeo = new THREE.CapsuleGeometry(0.18, 0.46, 4, 8);
    bagGeo.rotateZ(Math.PI / 2);
    disposables.push(bagGeo);

    const rows = 4;
    const countPerRow = Math.max(3, Math.floor(length / 0.72));
    for (let r = 0; r < rows; r++) {
      const stagger = (r % 2) * 0.28;
      for (let i = 0; i < countPerRow; i++) {
        const bx = -length / 2 + 0.4 + i * ((length - 0.8) / Math.max(1, countPerRow - 1)) + stagger * 0.2;
        if (Math.abs(bx) > length / 2 - 0.15) continue;
        const bag = new THREE.Mesh(bagGeo, sandbagMat);
        bag.position.set(bx, 0.16 + r * 0.27, (r % 2 === 0 ? -0.05 : 0.05));
        bag.scale.set(1, 0.82, 1.32);
        bag.castShadow = true;
        bag.receiveShadow = true;
        sGroup.add(bag);
        raycastMeshes.push(bag);
      }
    }

    // Invisible simplified box for consistent FPS line-of-sight blocking
    const blockerGeo = new THREE.BoxGeometry(length, 1.12, 0.78);
    const blockerMat = new THREE.MeshBasicMaterial({ visible: false });
    const blocker = new THREE.Mesh(blockerGeo, blockerMat);
    blocker.position.y = 0.56;
    sGroup.add(blocker);
    raycastMeshes.push(blocker);
    disposables.push(blockerGeo, blockerMat);

    group.add(sGroup);
    addBoxObstacle(
      id,
      cx,
      cz,
      alongX ? length : 0.82,
      1.15,
      alongX ? 0.82 : length,
      'sandbag',
      true,
    );
  };

  // Composite 4: Supply Crate Stack + Fuel Drums
  const addCrateCluster = (id: string, cx: number, cz: number, withDrums = true) => {
    const cg = new THREE.Group();
    cg.position.set(cx, 0, cz);

    const crateGeo = new THREE.BoxGeometry(1.35, 1.15, 1.35);
    const smallGeo = new THREE.BoxGeometry(0.95, 0.85, 0.95);
    const strapGeo = new THREE.BoxGeometry(1.39, 0.08, 1.39);
    disposables.push(crateGeo, smallGeo, strapGeo);

    const c1 = new THREE.Mesh(crateGeo, woodCrateMat);
    c1.position.set(-0.5, 0.575, 0);
    c1.castShadow = true;
    c1.receiveShadow = true;
    cg.add(c1);
    raycastMeshes.push(c1);

    const s1 = new THREE.Mesh(strapGeo, steelFrameMat);
    s1.position.set(-0.5, 0.575, 0);
    cg.add(s1);

    const c2 = new THREE.Mesh(smallGeo, woodCrateMat);
    c2.position.set(-0.45, 1.15 + 0.425, 0.05);
    c2.rotation.y = 0.22;
    c2.castShadow = true;
    c2.receiveShadow = true;
    cg.add(c2);
    raycastMeshes.push(c2);

    if (withDrums) {
      const drumGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.95, 12);
      const ribGeo = new THREE.TorusGeometry(0.33, 0.025, 6, 14);
      ribGeo.rotateX(Math.PI / 2);
      disposables.push(drumGeo, ribGeo);

      const d1 = new THREE.Mesh(drumGeo, drumRedMat);
      d1.position.set(0.75, 0.475, -0.2);
      d1.castShadow = true;
      d1.receiveShadow = true;
      cg.add(d1);
      raycastMeshes.push(d1);

      const d2 = new THREE.Mesh(drumGeo, drumOliveMat);
      d2.position.set(0.85, 0.475, 0.48);
      d2.castShadow = true;
      d2.receiveShadow = true;
      cg.add(d2);
      raycastMeshes.push(d2);

      for (const dy of [0.28, 0.68]) {
        const rib = new THREE.Mesh(ribGeo, steelFrameMat);
        rib.position.set(0.75, dy, -0.2);
        cg.add(rib);
      }
    }

    group.add(cg);
    addBoxObstacle(id, cx, cz, 2.4, 2.0, 1.65, 'wood', true);
  };

  // Composite 5: Steel Watchtower with Rotating Radar Dish (landmark prop outside main mid lane)
  let radarDish: THREE.Object3D | null = null;
  const addWatchtower = (cx: number, cz: number, trimMat: THREE.Material) => {
    const tg = new THREE.Group();
    tg.position.set(cx, 0, cz);

    const legGeo = new THREE.CylinderGeometry(0.12, 0.16, 7.6, 8);
    const deckGeo = new THREE.BoxGeometry(4.4, 0.28, 4.4);
    const roofGeo = new THREE.BoxGeometry(4.9, 0.22, 4.9);
    const railGeo = new THREE.BoxGeometry(4.4, 0.1, 0.1);
    const panelGeo = new THREE.BoxGeometry(4.4, 0.85, 0.12);
    const dishPoleGeo = new THREE.CylinderGeometry(0.08, 0.1, 2.4, 8);
    const dishGeo = new THREE.SphereGeometry(1.15, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.42);
    disposables.push(legGeo, deckGeo, roofGeo, railGeo, panelGeo, dishPoleGeo, dishGeo);

    for (const sx of [-1.85, 1.85]) {
      for (const sz of [-1.85, 1.85]) {
        const leg = new THREE.Mesh(legGeo, steelFrameMat);
        leg.position.set(sx, 3.8, sz);
        leg.castShadow = true;
        tg.add(leg);
      }
    }

    const deck = new THREE.Mesh(deckGeo, concreteMat);
    deck.position.y = 5.4;
    deck.castShadow = true;
    deck.receiveShadow = true;
    tg.add(deck);

    // Armored parapet skirt with team trim
    for (const sz of [-2.12, 2.12]) {
      const p = new THREE.Mesh(panelGeo, steelFrameMat);
      p.position.set(0, 5.95, sz);
      tg.add(p);
      const r = new THREE.Mesh(railGeo, trimMat);
      r.position.set(0, 6.45, sz);
      tg.add(r);
    }

    const roof = new THREE.Mesh(roofGeo, steelFrameMat);
    roof.position.y = 7.7;
    roof.castShadow = true;
    tg.add(roof);

    // Rotating radar dish on top
    const dishPivot = new THREE.Group();
    dishPivot.position.set(0, 7.8, 0);
    const pole = new THREE.Mesh(dishPoleGeo, steelFrameMat);
    pole.position.y = 1.2;
    dishPivot.add(pole);

    const dish = new THREE.Mesh(dishGeo, concreteMat);
    dish.position.set(0, 2.4, 0.3);
    dish.rotation.x = Math.PI * 0.35;
    dishPivot.add(dish);
    tg.add(dishPivot);
    radarDish = dishPivot;

    group.add(tg);
    addBoxObstacle('watchtower_' + cx, cx, cz, 4.2, 7.8, 4.2, 'metal', true);
  };

  // === SYMMETRICAL 3-LANE TACTICAL COMPOUND LAYOUT ===
  // Central cargo lane dividers (creates crisp flanking corridors)
  addContainer('mid_center', 0, 0, 6.4, 2.8, 'olive', false);
  addContainer('mid_west', -13.5, -2.5, 2.8, 7.4, 'sand', false);
  addContainer('mid_east', 13.5, 2.5, 2.8, 7.4, 'sand', false);

  // North (Bravo) forward defensive containers
  addContainer('bravo_left', -20, -18, 7.2, 2.9, 'red', true);
  addContainer('bravo_right', 19, -17, 7.0, 2.9, 'red', false);
  addJerseyBarrier('bravo_mid_bar_l', -6.8, -15, 5.2, true, true);
  addJerseyBarrier('bravo_mid_bar_r', 6.8, -15, 5.2, true, true);
  addSandbagWall('bravo_sand_c', 0, -24, 5.6, true);
  addCrateCluster('bravo_crates_l', -11, -26, true);
  addCrateCluster('bravo_crates_r', 12, -25, true);

  // South (Alpha) forward defensive containers
  addContainer('alpha_left', -19, 17, 7.0, 2.9, 'blue', false);
  addContainer('alpha_right', 20, 18, 7.2, 2.9, 'blue', true);
  addJerseyBarrier('alpha_mid_bar_l', -6.8, 15, 5.2, true, true);
  addJerseyBarrier('alpha_mid_bar_r', 6.8, 15, 5.2, true, true);
  addSandbagWall('alpha_sand_c', 0, 24, 5.6, true);
  addCrateCluster('alpha_crates_l', -12, 25, true);
  addCrateCluster('alpha_crates_r', 11, 26, true);

  // Side lane cover & tactical choke points
  addJerseyBarrier('lane_west_n', -25, -6, 5.5, false, false);
  addJerseyBarrier('lane_west_s', -25, 7, 5.5, false, false);
  addJerseyBarrier('lane_east_n', 25, -7, 5.5, false, false);
  addJerseyBarrier('lane_east_s', 25, 6, 5.5, false, false);
  addSandbagWall('mid_sand_w', -7.2, 6.2, 4.2, true);
  addSandbagWall('mid_sand_e', 7.2, -6.2, 4.2, true);
  addCrateCluster('side_crate_w', -28, 0, true);
  addCrateCluster('side_crate_e', 28, 0, true);

  // HQ Landmarks (outside central fire lanes)
  addWatchtower(-28, -32, bravoTrimMat);
  addWatchtower(28, 32, alphaTrimMat);

  // HQ Banner Signifiers (grounded steel pylons showing team base zones clearly)
  const addTeamPylon = (x: number, z: number, trimMat: THREE.Material) => {
    const pg = new THREE.Group();
    pg.position.set(x, 0, z);
    const poleGeo = new THREE.CylinderGeometry(0.11, 0.14, 5.6, 8);
    const flagGeo = new THREE.BoxGeometry(2.8, 0.9, 0.08);
    disposables.push(poleGeo, flagGeo);
    const pole = new THREE.Mesh(poleGeo, steelFrameMat);
    pole.position.y = 2.8;
    pole.castShadow = true;
    pg.add(pole);
    const flag = new THREE.Mesh(flagGeo, trimMat);
    flag.position.set(1.45, 4.9, 0);
    pg.add(flag);
    group.add(pg);
  };
  addTeamPylon(-22, -37, bravoTrimMat);
  addTeamPylon(22, -37, bravoTrimMat);
  addTeamPylon(-22, 37, alphaTrimMat);
  addTeamPylon(22, 37, alphaTrimMat);

  // Low perimeter concrete barricades + chain-link vibe fence marking tactical boundary
  const perimeterWall = (id: string, x: number, z: number, w: number, d: number) => {
    const wallGeo = new THREE.BoxGeometry(w, 2.2, d);
    const capGeo = new THREE.BoxGeometry(w + 0.12, 0.16, d + 0.12);
    disposables.push(wallGeo, capGeo);
    const mesh = new THREE.Mesh(wallGeo, concreteMat);
    mesh.position.set(x, 1.1, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    raycastMeshes.push(mesh);

    const cap = new THREE.Mesh(capGeo, steelFrameMat);
    cap.position.set(x, 2.24, z);
    group.add(cap);
    addBoxObstacle(id, x, z, w, 2.4, d, 'concrete', true);
  };

  perimeterWall('bound_n', 0, -ARENA_HALF_L - 1.2, ARENA_HALF_W * 2 + 4, 2.2);
  perimeterWall('bound_s', 0, ARENA_HALF_L + 1.2, ARENA_HALF_W * 2 + 4, 2.2);
  perimeterWall('bound_w', -ARENA_HALF_W - 1.2, 0, 2.2, ARENA_HALF_L * 2 + 4);
  perimeterWall('bound_e', ARENA_HALF_W + 1.2, 0, 2.2, ARENA_HALF_L * 2 + 4);

  // Natural Desert Mesa Cliffs & Rock Outcrops surrounding the outpost beyond the walls
  const rockGeo = new THREE.DodecahedronGeometry(1, 1);
  disposables.push(rockGeo);
  const cliffCount = 48;
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, cliffCount);
  rockInst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  for (let i = 0; i < cliffCount; i++) {
    const angle = (i / cliffCount) * Math.PI * 2;
    const ring = 64 + (i % 4) * 14 + Math.sin(i * 3.1) * 7;
    const rx = Math.cos(angle) * ring * 1.15;
    const rz = Math.sin(angle) * ring * 1.25;
    const sx = 8 + (i % 5) * 3.4;
    const sy = 5 + ((i * 7) % 9) * 1.9;
    const sz = 7 + ((i * 3) % 5) * 3.1;
    dummy.position.set(rx, sy * 0.38 - 1.2, rz);
    dummy.rotation.set(0, angle + i * 0.5, 0);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    rockInst.setMatrixAt(i, dummy.matrix);

    const tint = 0.85 + ((i * 19) % 10) * 0.028;
    color.setRGB(tint, tint * 0.94, tint * 0.86);
    rockInst.setColorAt(i, color);
  }
  rockInst.instanceMatrix.needsUpdate = true;
  if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
  rockInst.computeBoundingSphere();
  group.add(rockInst);

  scene.add(group);

  // Tactical Cover Nodes for 6x6 Squad AI Navigation
  const coverNodes: CoverNode[] = [
    // Center line
    { x: -5.5, z: -2.2, lane: 'mid', side: 'center' },
    { x: 5.5, z: 2.2, lane: 'mid', side: 'center' },
    { x: -7.5, z: 4.5, lane: 'mid', side: 'alpha' },
    { x: 7.5, z: -4.5, lane: 'mid', side: 'bravo' },
    // Left flank
    { x: -20, z: -12, lane: 'left', side: 'bravo' },
    { x: -21, z: 0, lane: 'left', side: 'center' },
    { x: -20, z: 12, lane: 'left', side: 'alpha' },
    { x: -29, z: -8, lane: 'left', side: 'bravo' },
    { x: -29, z: 8, lane: 'left', side: 'alpha' },
    { x: -16, z: -6, lane: 'left', side: 'center' },
    { x: -16, z: 6, lane: 'left', side: 'center' },
    // Right flank
    { x: 20, z: -12, lane: 'right', side: 'bravo' },
    { x: 21, z: 0, lane: 'right', side: 'center' },
    { x: 20, z: 12, lane: 'right', side: 'alpha' },
    { x: 29, z: -8, lane: 'right', side: 'bravo' },
    { x: 29, z: 8, lane: 'right', side: 'alpha' },
    { x: 16, z: -6, lane: 'right', side: 'center' },
    { x: 16, z: 6, lane: 'right', side: 'center' },
    // Forward barriers
    { x: -6.8, z: -12.5, lane: 'mid', side: 'bravo' },
    { x: 6.8, z: -12.5, lane: 'mid', side: 'bravo' },
    { x: -6.8, z: 12.5, lane: 'mid', side: 'alpha' },
    { x: 6.8, z: 12.5, lane: 'mid', side: 'alpha' },
    { x: 0, z: -21.5, lane: 'mid', side: 'bravo' },
    { x: 0, z: 21.5, lane: 'mid', side: 'alpha' },
  ];

  // Crisp 6-unit formations for Alpha (south +Z side) and Bravo (north -Z side)
  const spawnPoints: ArenaData['spawnPoints'] = {
    alpha: [
      { x: -14, z: 31, role: 'flank' },
      { x: -6.5, z: 29, role: 'scout' },
      { x: -2.2, z: 32, role: 'support' },
      { x: 2.2, z: 32, role: 'support' },
      { x: 6.5, z: 29, role: 'scout' },
      { x: 14, z: 31, role: 'flank' },
    ],
    bravo: [
      { x: -14, z: -31, role: 'flank' },
      { x: -6.5, z: -29, role: 'scout' },
      { x: -2.2, z: -32, role: 'support' },
      { x: 2.2, z: -32, role: 'support' },
      { x: 6.5, z: -29, role: 'scout' },
      { x: 14, z: -31, role: 'flank' },
    ],
  };

  return {
    group,
    obstacles,
    coverNodes,
    spawnPoints,
    playerSpawn: { x: 0, z: 37, yaw: 0 },
    raycastMeshes,
    radarDish,
    update: (dt: number) => {
      if (radarDish) {
        radarDish.rotation.y += dt * 0.72;
      }
    },
    dispose: () => {
      scene.remove(group);
      envTarget.dispose();
      disposables.forEach((d) => d.dispose());
    },
  };
}
