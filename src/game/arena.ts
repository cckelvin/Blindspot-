import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { fetchCachedAssetBuffer } from './assetCache';
import {
  buildHelipadTexture,
  buildThemedGroundTexture,
  buildThemedSkyTexture,
  type ProceduralTextureSet,
} from './textures';
import {
  MAP_CONFIGS,
  type CoverNode,
  type MapId,
  type ObstacleBox,
  type Team,
} from './types';

let cachedHighwayPromise: Promise<THREE.Group | null> | null = null;
const HIGHWAY_GLB_URL = '/models/ny_highway_i95.glb';

// Measured straight flat Trans-Manhattan Expressway / I-95 deck in the GLB:
//   X: [-600 .. -200], Z: [-4449 .. -4237] (width = 212u), Y: -33.0 (dead flat)
//   Bridge Apartments Tower sits right above X = -658, rising to Y = +369.
// Uniform 0.26 scale maps 1u -> 0.26m (1.14m barriers, 55m wide highway, 104m tower).
const HIGHWAY_SCALE = 0.26;
const HIGHWAY_ANCHOR_X = -400;
const HIGHWAY_ANCHOR_Y = -33.0;
const HIGHWAY_ANCHOR_Z = -4342.5;

function loadHighwayModel(): Promise<THREE.Group | null> {
  if (!cachedHighwayPromise) {
    cachedHighwayPromise = (async () => {
      try {
        const buffer = await fetchCachedAssetBuffer(HIGHWAY_GLB_URL);
        const loader = new GLTFLoader();
        const gltf = await loader.parseAsync(buffer, '/models/');
        const root = gltf.scene;

        // Uniform 1:1:1 scaling preserves exact real-world aspect ratio & proportions.
        // Seat the flat I-95 road deck (local y = -33.0) directly at arena ground y = 0.0.
        root.scale.setScalar(HIGHWAY_SCALE);
        root.position.set(
          -HIGHWAY_ANCHOR_X * HIGHWAY_SCALE,
          -HIGHWAY_ANCHOR_Y * HIGHWAY_SCALE,
          -HIGHWAY_ANCHOR_Z * HIGHWAY_SCALE,
        );

        // Rotate -90 deg around Y around the arena origin so the straight highway runs along Z
        // and the iconic 104m tower + tunnel sit directly ahead looking north (-Z).
        const pivot = new THREE.Group();
        pivot.add(root);
        pivot.rotation.y = -Math.PI / 2;

        pivot.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            mesh.receiveShadow = true;
            mesh.castShadow = false;
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const mat of mats) {
              if (!mat) continue;
              const name = (mat.name || '').toLowerCase();
              if (name.includes('tree')) {
                const std = mat as THREE.MeshStandardMaterial;
                std.alphaTest = 0.35;
                std.transparent = false;
                std.depthWrite = true;
              }
            }
          }
        });

        pivot.updateMatrixWorld(true);
        return pivot;
      } catch (err) {
        cachedHighwayPromise = null;
        console.warn('[arena] NY Highway I-95 GLB failed to load:', err);
        return null;
      }
    })();
  }
  return cachedHighwayPromise;
}

export interface ScatteredSquadSpawn {
  squadId: number;
  members: Array<{ x: number; z: number; role: 'scout' | 'flank' | 'support' }>;
}

export interface ArenaData {
  mapId: MapId;
  unbounded: boolean;
  halfW: number;
  halfL: number;
  captureZone: { x: number; z: number; radius: number };
  group: THREE.Group;
  obstacles: ObstacleBox[];
  coverNodes: CoverNode[];
  spawnPoints: Record<Team, Array<{ x: number; z: number; role: 'scout' | 'flank' | 'support' }>>;
  scatteredSquadSpawns?: ScatteredSquadSpawn[];
  playerSpawn: { x: number; z: number; yaw: number };
  raycastMeshes: THREE.Object3D[];
  radarDish: THREE.Object3D | null;
  whenReady: Promise<void>;
  setCaptureVisual: (visible: boolean, owner: Team | null, progress: number) => void;
  update: (dt: number, elapsed: number) => void;
  dispose: () => void;
}

export function buildArena(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  textures: ProceduralTextureSet,
  isSoftwareGl: boolean,
  mapId: MapId = 'highway',
  maxAniso = 4,
): ArenaData {
  const cfg = MAP_CONFIGS[mapId];
  const halfW = cfg.halfW;
  const halfL = cfg.halfL;

  const group = new THREE.Group();
  const obstacles: ObstacleBox[] = [];
  const raycastMeshes: THREE.Object3D[] = [];
  const disposables: Array<{ dispose: () => void }> = [];

  // Shared environment reflection map
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envTarget.texture;
  pmrem.dispose();

  // Map-specific sky, fog, ground & lighting palette
  let groundAlbedoTex: THREE.Texture = textures.groundAlbedo;
  let groundRoughTex: THREE.Texture = textures.groundRoughness;
  let skyTex: THREE.Texture = textures.skyDome;

  if (mapId === 'harbor') {
    const themed = buildThemedGroundTexture('harbor', maxAniso);
    groundAlbedoTex = themed.albedo;
    groundRoughTex = themed.roughness;
    skyTex = buildThemedSkyTexture('harbor');
    disposables.push(themed.albedo, themed.roughness, skyTex);
    scene.background = new THREE.Color(0x8ba2b3);
    scene.fog = new THREE.FogExp2(0x8ba2b3, 0.0086);
  } else if (mapId === 'arctic') {
    const themed = buildThemedGroundTexture('arctic', maxAniso);
    groundAlbedoTex = themed.albedo;
    groundRoughTex = themed.roughness;
    skyTex = buildThemedSkyTexture('arctic');
    disposables.push(themed.albedo, themed.roughness, skyTex);
    scene.background = new THREE.Color(0xc8dcf0);
    scene.fog = new THREE.FogExp2(0xc8dcf0, 0.0072);
  } else if (mapId === 'refinery') {
    const themed = buildThemedGroundTexture('refinery', maxAniso);
    groundAlbedoTex = themed.albedo;
    groundRoughTex = themed.roughness;
    skyTex = buildThemedSkyTexture('refinery');
    disposables.push(themed.albedo, themed.roughness, skyTex);
    scene.background = new THREE.Color(0xc78f6a);
    scene.fog = new THREE.FogExp2(0xc78f6a, 0.0056);
  } else {
    skyTex = buildThemedSkyTexture('harbor');
    disposables.push(skyTex);
    scene.background = new THREE.Color(0x9fb9d1);
    scene.fog = new THREE.FogExp2(0x9fb9d1, 0.0011);
  }

  // Sky Dome (giant radius on Chill City so open exploration never hits the horizon wall)
  const skyGeo = new THREE.SphereGeometry(mapId === 'highway' ? 2400 : 280, 32, 18);
  const skyMat = new THREE.MeshBasicMaterial({
    map: skyTex,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.rotation.y = Math.PI * 0.25;
  group.add(skyMesh);
  disposables.push(skyGeo, skyMat);

  // 3-Point Lighting Rig tailored per theatre
  const hemiTop =
    mapId === 'harbor'
      ? 0x9cb4c9
      : mapId === 'arctic'
        ? 0xb8daf8
        : mapId === 'refinery'
          ? 0xf3be8b
          : 0x8db9e6;
  const hemiBottom =
    mapId === 'harbor'
      ? 0x4b5561
      : mapId === 'arctic'
        ? 0x7b96b0
        : mapId === 'refinery'
          ? 0x734930
          : 0x9e825e;
  const sunColor =
    mapId === 'harbor'
      ? 0xffe4c4
      : mapId === 'arctic'
        ? 0xf2f8ff
        : mapId === 'refinery'
          ? 0xffcf96
          : 0xfff1d2;
  const sunIntensity =
    mapId === 'harbor' ? 2.0 : mapId === 'arctic' ? 2.1 : mapId === 'refinery' ? 2.45 : 2.35;

  const hemiLight = new THREE.HemisphereLight(hemiTop, hemiBottom, mapId === 'arctic' ? 1.05 : 0.94);
  group.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(sunColor, sunIntensity);
  sunLight.position.set(
    mapId === 'harbor' ? -48 : mapId === 'refinery' ? -64 : 52,
    mapId === 'harbor' ? 54 : mapId === 'refinery' ? 48 : 68,
    mapId === 'refinery' ? 42 : 38,
  );
  if (!isSoftwareGl) {
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = 210;
    const d = 64;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.025;
  }
  group.add(sunLight);

  const rimLight = new THREE.DirectionalLight(
    mapId === 'arctic' ? 0x8abef0 : mapId === 'refinery' ? 0x7ba4d8 : 0x9fc4ec,
    0.58,
  );
  rimLight.position.set(-45, 28, -50);
  group.add(rimLight);

  // Ground Plane (harbor sits on ocean quay; highway uses unlimited raycast floor so Chill City has zero land limits)
  if (mapId === 'highway') {
    const hitFloorGeo = new THREE.PlaneGeometry(2800, 2800);
    const hitFloorMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
    });
    const hitFloor = new THREE.Mesh(hitFloorGeo, hitFloorMat);
    hitFloor.rotation.x = -Math.PI / 2;
    hitFloor.position.y = 0.0;
    group.add(hitFloor);
    raycastMeshes.push(hitFloor);
    disposables.push(hitFloorGeo, hitFloorMat);
  } else if (mapId === 'harbor') {
    const seaGeo = new THREE.PlaneGeometry(520, 520);
    const seaMat = new THREE.MeshStandardMaterial({
      color: 0x264b64,
      roughness: 0.24,
      metalness: 0.35,
    });
    const sea = new THREE.Mesh(seaGeo, seaMat);
    sea.rotation.x = -Math.PI / 2;
    sea.position.y = -0.65;
    group.add(sea);
    disposables.push(seaGeo, seaMat);

    const quayGeo = new THREE.BoxGeometry(halfW * 2 + 16, 1.0, halfL * 2 + 16);
    const quayMat = new THREE.MeshStandardMaterial({
      map: groundAlbedoTex,
      roughnessMap: groundRoughTex,
      roughness: 0.86,
      metalness: 0.06,
    });
    const quay = new THREE.Mesh(quayGeo, quayMat);
    quay.position.y = -0.5;
    quay.receiveShadow = true;
    group.add(quay);
    raycastMeshes.push(quay);
    disposables.push(quayGeo, quayMat);
  } else {
    const groundGeo = new THREE.PlaneGeometry(480, 480, 1, 1);
    const groundMat = new THREE.MeshStandardMaterial({
      map: groundAlbedoTex,
      roughnessMap: groundRoughTex,
      roughness: 0.88,
      metalness: 0.02,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    group.add(ground);
    raycastMeshes.push(ground);
    disposables.push(groundGeo, groundMat);
  }

  // Central compacted courtyard / tarmac pad (skip on highway so real GLB road markings show)
  if (mapId !== 'highway') {
    const padColor = mapId === 'harbor' ? 0x4b535c : mapId === 'refinery' ? 0x6b5c4d : 0xb9ccd9;
    const padGeo = new THREE.PlaneGeometry(halfW * 1.62, halfL * 1.68);
    const padMat = new THREE.MeshStandardMaterial({
      color: padColor,
      roughness: mapId === 'arctic' ? 0.72 : 0.94,
      metalness: mapId === 'arctic' ? 0.08 : 0.02,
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

    // Midline stripe
    const lineColor = mapId === 'harbor' ? 0xe5a93c : mapId === 'refinery' ? 0xe5a93c : 0xd96b27;
    const lineGeo = new THREE.PlaneGeometry(halfW * 1.44, 0.35);
    const lineMat = new THREE.MeshStandardMaterial({
      color: lineColor,
      roughness: 0.84,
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
  }

  // Shared PBR Materials
  const steelFrameMat = new THREE.MeshStandardMaterial({
    color: 0x3a3d40,
    roughness: 0.42,
    metalness: 0.82,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    map: textures.concreteAlbedo,
    color: mapId === 'arctic' ? 0xdbe4ec : mapId === 'harbor' ? 0x9aa2aa : 0xffffff,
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
    color: mapId === 'arctic' ? 0xcfd6de : 0xffffff,
    roughness: 0.94,
    metalness: 0.0,
  });
  const woodCrateMat = new THREE.MeshStandardMaterial({
    map: textures.woodCrateAlbedo,
    roughness: 0.82,
    metalness: 0.05,
  });
  const drumRedMat = new THREE.MeshStandardMaterial({ color: 0x99342b, roughness: 0.46, metalness: 0.52 });
  const drumOliveMat = new THREE.MeshStandardMaterial({ color: 0x4d5c40, roughness: 0.52, metalness: 0.42 });
  const craneYellowMat = new THREE.MeshStandardMaterial({ color: 0xd49622, roughness: 0.48, metalness: 0.55 });
  const arcticOrangeMat = new THREE.MeshStandardMaterial({ color: 0xc95e28, roughness: 0.52, metalness: 0.25 });
  const domeMat = new THREE.MeshStandardMaterial({ color: 0xe6edf4, roughness: 0.45, metalness: 0.14 });
  const rockMat = new THREE.MeshStandardMaterial({
    color: mapId === 'arctic' ? 0x9ab0c4 : mapId === 'refinery' ? 0xa15538 : 0xa6835c,
    roughness: mapId === 'arctic' ? 0.78 : 0.95,
    metalness: mapId === 'arctic' ? 0.08 : 0.03,
  });
  const alphaTrimMat = new THREE.MeshStandardMaterial({ color: 0x3182bd, roughness: 0.55, metalness: 0.25 });
  const bravoTrimMat = new THREE.MeshStandardMaterial({ color: 0xc93b32, roughness: 0.55, metalness: 0.25 });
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
    craneYellowMat,
    arcticOrangeMat,
    domeMat,
    rockMat,
    alphaTrimMat,
    bravoTrimMat,
    containerMats.red,
    containerMats.olive,
    containerMats.blue,
    containerMats.sand,
  );

  // Helpers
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

      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          for (const sy of [0.14, h - 0.14]) {
            const corner = new THREE.Mesh(cornerGeo, steelFrameMat);
            corner.position.set(sx * (w / 2 - 0.08), yBase + sy, sz * (d / 2 - 0.08));
            cGroup.add(corner);
          }
        }
      }

      for (const sz of [-1, 1]) {
        const rail = new THREE.Mesh(railGeo, steelFrameMat);
        rail.position.set(0, yBase + h + 0.01, sz * (d / 2 - 0.07));
        cGroup.add(rail);
      }

      const lockOnZ = w < d;
      for (const side of [-1, 1]) {
        for (const offset of [-0.45, 0.45]) {
          const bar = new THREE.Mesh(barGeo, steelFrameMat);
          if (lockOnZ) bar.position.set(offset, yBase + h / 2, side * (d / 2 + 0.035));
          else bar.position.set(side * (w / 2 + 0.035), yBase + h / 2, offset);
          cGroup.add(bar);
        }
      }
    }

    group.add(cGroup);
    addBoxObstacle(id, cx, cz, w, h * levels, d, 'metal', true);
  };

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
    addBoxObstacle(id, cx, cz, alongX ? length : thick, h, alongX ? thick : length, 'concrete', true);
  };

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
        bag.position.set(bx, 0.16 + r * 0.27, r % 2 === 0 ? -0.05 : 0.05);
        bag.scale.set(1, 0.82, 1.32);
        bag.castShadow = true;
        bag.receiveShadow = true;
        sGroup.add(bag);
        raycastMeshes.push(bag);
      }
    }

    const blockerGeo = new THREE.BoxGeometry(length, 1.12, 0.78);
    const blockerMat = new THREE.MeshBasicMaterial({ visible: false });
    const blocker = new THREE.Mesh(blockerGeo, blockerMat);
    blocker.position.y = 0.56;
    sGroup.add(blocker);
    raycastMeshes.push(blocker);
    disposables.push(blockerGeo, blockerMat);

    group.add(sGroup);
    addBoxObstacle(id, cx, cz, alongX ? length : 0.82, 1.15, alongX ? 0.82 : length, 'sandbag', true);
  };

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

  const addArcticBunker = (id: string, cx: number, cz: number, w: number, d: number, orangeBand = false) => {
    const h = 3.0;
    const bg = new THREE.Group();
    bg.position.set(cx, 0, cz);

    const hullGeo = new THREE.BoxGeometry(w, h, d);
    const bandGeo = new THREE.BoxGeometry(w + 0.08, 0.38, d + 0.08);
    const roofGeo = new THREE.BoxGeometry(w + 0.25, 0.22, d + 0.25);
    disposables.push(hullGeo, bandGeo, roofGeo);

    const hull = new THREE.Mesh(hullGeo, concreteMat);
    hull.position.y = h / 2;
    hull.castShadow = true;
    hull.receiveShadow = true;
    bg.add(hull);
    raycastMeshes.push(hull);

    const band = new THREE.Mesh(bandGeo, orangeBand ? arcticOrangeMat : steelFrameMat);
    band.position.y = h * 0.72;
    bg.add(band);

    const roof = new THREE.Mesh(roofGeo, domeMat);
    roof.position.y = h + 0.11;
    roof.castShadow = true;
    bg.add(roof);

    group.add(bg);
    addBoxObstacle(id, cx, cz, w, h + 0.2, d, 'concrete', true);
  };

  const addRadome = (id: string, cx: number, cz: number, radius = 3.6) => {
    const rg = new THREE.Group();
    rg.position.set(cx, 0, cz);
    const baseGeo = new THREE.CylinderGeometry(radius * 0.92, radius * 1.0, 2.2, 16);
    const sphereGeo = new THREE.SphereGeometry(radius, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.62);
    const trimGeo = new THREE.TorusGeometry(radius * 0.93, 0.14, 6, 20);
    trimGeo.rotateX(Math.PI / 2);
    disposables.push(baseGeo, sphereGeo, trimGeo);

    const base = new THREE.Mesh(baseGeo, concreteMat);
    base.position.y = 1.1;
    base.castShadow = true;
    base.receiveShadow = true;
    rg.add(base);
    raycastMeshes.push(base);

    const dome = new THREE.Mesh(sphereGeo, domeMat);
    dome.position.y = 2.05;
    dome.castShadow = true;
    dome.receiveShadow = true;
    rg.add(dome);
    raycastMeshes.push(dome);

    const trim = new THREE.Mesh(trimGeo, arcticOrangeMat);
    trim.position.y = 2.15;
    rg.add(trim);

    group.add(rg);
    addBoxObstacle(id, cx, cz, radius * 1.75, 5.2, radius * 1.75, 'metal', true);
  };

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

  const addGantryCrane = (xPos: number, zSpan: number) => {
    const cg = new THREE.Group();
    cg.position.set(xPos, 0, 0);
    const legGeo = new THREE.BoxGeometry(1.4, 21, 1.4);
    const beamGeo = new THREE.BoxGeometry(1.8, 1.8, zSpan + 10);
    const cabGeo = new THREE.BoxGeometry(2.8, 2.2, 3.2);
    disposables.push(legGeo, beamGeo, cabGeo);
    for (const sz of [-zSpan / 2, zSpan / 2]) {
      const leg = new THREE.Mesh(legGeo, craneYellowMat);
      leg.position.set(0, 10.5, sz);
      cg.add(leg);
    }
    const beam = new THREE.Mesh(beamGeo, craneYellowMat);
    beam.position.set(0, 21, 0);
    cg.add(beam);
    const cab = new THREE.Mesh(cabGeo, steelFrameMat);
    cab.position.set(0, 19.2, 2);
    cg.add(cab);
    group.add(cg);
  };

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

  let coverNodes: CoverNode[] = [];
  let spawnPoints: ArenaData['spawnPoints'];
  let scatteredSquadSpawns: ScatteredSquadSpawn[] | undefined;
  let playerSpawn = { x: 0, z: 36, yaw: 0 };

  let disposed = false;
  let whenReady: Promise<void> = Promise.resolve();

  if (mapId === 'highway') {
    // === NY HIGHWAY I-95: Real-scale Cached Trans-Manhattan Expressway GLB (Full Corridor) ===
    whenReady = loadHighwayModel().then((template) => {
      if (disposed || !template) return;
      const clone = template.clone(true);
      group.add(clone);
    });

    // Real center median runs near arena X = -1.95 across full expressway with crossover gaps
    addBoxObstacle('hwy_real_med_fn', -1.95, -56, 1.4, 1.15, 18, 'concrete', false);
    addBoxObstacle('hwy_real_med_n', -1.95, -28, 1.4, 1.15, 18, 'concrete', false);
    addBoxObstacle('hwy_real_med_c', -1.95, 0, 1.4, 1.15, 16, 'concrete', false);
    addBoxObstacle('hwy_real_med_s', -1.95, 28, 1.4, 1.15, 18, 'concrete', false);
    addBoxObstacle('hwy_real_med_fs', -1.95, 56, 1.4, 1.15, 18, 'concrete', false);

    // Register subtle colliders over GLB south ramp concrete dividers so AI steers smoothly around them
    addBoxObstacle('hwy_ramp_div_w', -15.2, 65, 1.3, 1.0, 14, 'concrete', false);
    addBoxObstacle('hwy_ramp_div_e', 9.2, 65, 1.3, 1.0, 14, 'concrete', false);

    // Tactical roadblocks, abandoned cargo trailers & cover spread across entire 156m highway
    addContainer('hwy_truck_w_mid', -11.5, -2, 2.7, 8.8, 'red', false);
    addContainer('hwy_truck_e_mid', 9.5, -2, 2.7, 8.8, 'blue', false);
    addContainer('hwy_truck_nw', -11.5, -48, 2.7, 8.4, 'blue', false);
    addContainer('hwy_truck_se', 9.5, 48, 2.7, 8.4, 'red', false);

    addJerseyBarrier('hwy_bar_nw', -12.5, -26, 5.4, true, true);
    addJerseyBarrier('hwy_bar_ne', 10.5, -26, 5.4, true, true);
    addJerseyBarrier('hwy_bar_sw', -12.5, 22, 5.4, true, true);
    addJerseyBarrier('hwy_bar_se', 10.5, 22, 5.4, true, true);
    addJerseyBarrier('hwy_bar_fne', 9.5, -49, 5.2, true, true);
    addJerseyBarrier('hwy_bar_fsw', -11.5, 49, 5.2, true, true);

    addSandbagWall('hwy_chk_nw', -9.5, -70, 4.8, true);
    addSandbagWall('hwy_chk_ne', 8.5, -70, 4.8, true);
    addSandbagWall('hwy_chk_sw', -8.5, 70, 4.8, true);
    addSandbagWall('hwy_chk_se', 14.5, 72, 4.8, true);

    addCrateCluster('hwy_c_mnw', -7.2, -14, true);
    addCrateCluster('hwy_c_mse', 5.2, 14, true);
    addCrateCluster('hwy_c_sne', 5.6, -38, true);
    addCrateCluster('hwy_c_ssw', -7.0, 38, true);

    addTeamPylon(-20, -72, bravoTrimMat);
    addTeamPylon(20, -72, bravoTrimMat);
    addTeamPylon(-20, 72, alphaTrimMat);
    addTeamPylon(20, 72, alphaTrimMat);

    coverNodes = [
      { x: -12.5, z: -23.5, lane: 'left', side: 'bravo' },
      { x: 10.5, z: -23.5, lane: 'right', side: 'bravo' },
      { x: -12.5, z: 24.5, lane: 'left', side: 'alpha' },
      { x: 10.5, z: 24.5, lane: 'right', side: 'alpha' },
      { x: -7.2, z: -11.2, lane: 'mid', side: 'bravo' },
      { x: 5.2, z: 11.2, lane: 'mid', side: 'alpha' },
      { x: 9.5, z: -46.5, lane: 'right', side: 'bravo' },
      { x: -11.5, z: 46.5, lane: 'left', side: 'alpha' },
      { x: -9.5, z: -67.5, lane: 'left', side: 'bravo' },
      { x: 8.5, z: -67.5, lane: 'right', side: 'bravo' },
      { x: -8.5, z: 67.5, lane: 'left', side: 'alpha' },
      { x: 14.5, z: 69.5, lane: 'right', side: 'alpha' },
    ];
    spawnPoints = {
      alpha: [
        { x: -18, z: 64, role: 'flank' },
        { x: -9, z: 61, role: 'scout' },
        { x: -5, z: 65, role: 'support' },
        { x: 4, z: 65, role: 'support' },
        { x: 14, z: 61, role: 'scout' },
        { x: 20, z: 64, role: 'flank' },
      ],
      bravo: [
        { x: -18, z: -64, role: 'flank' },
        { x: -9, z: -61, role: 'scout' },
        { x: -5, z: -65, role: 'support' },
        { x: 4, z: -65, role: 'support' },
        { x: 11, z: -61, role: 'scout' },
        { x: 15, z: -64, role: 'flank' },
      ],
    };
    // 12 widely scattered teams × up to 6 soldiers across the full 54m × 156m expressway
    scatteredSquadSpawns = [
      // 0: Alpha (South-East Ramp — Player + up to 5 allies)
      {
        squadId: 0,
        members: [
          { x: 13.5, z: 62.0, role: 'scout' },
          { x: 17.5, z: 61.5, role: 'support' },
          { x: 20.5, z: 64.5, role: 'flank' },
          { x: 14.5, z: 66.0, role: 'scout' },
          { x: 22.5, z: 61.5, role: 'flank' },
          { x: 22.0, z: 66.0, role: 'support' },
        ],
      },
      // 1: Bravo (Far North-West Tunnel)
      {
        squadId: 1,
        members: [
          { x: -22.0, z: -63.0, role: 'flank' },
          { x: -18.0, z: -63.5, role: 'scout' },
          { x: -21.5, z: -57.5, role: 'support' },
          { x: -17.0, z: -58.0, role: 'scout' },
          { x: -25.0, z: -61.5, role: 'support' },
          { x: -15.5, z: -60.5, role: 'flank' },
        ],
      },
      // 2: Charlie (Far North-East Tunnel)
      {
        squadId: 2,
        members: [
          { x: 6.5, z: -63.5, role: 'support' },
          { x: 11.0, z: -63.0, role: 'scout' },
          { x: 7.0, z: -57.5, role: 'flank' },
          { x: 12.0, z: -58.0, role: 'scout' },
          { x: 16.0, z: -63.0, role: 'flank' },
          { x: 16.0, z: -58.0, role: 'support' },
        ],
      },
      // 3: Delta (North-West Express)
      {
        squadId: 3,
        members: [
          { x: -22.0, z: -40.0, role: 'flank' },
          { x: -18.5, z: -39.5, role: 'scout' },
          { x: -22.5, z: -34.5, role: 'support' },
          { x: -17.5, z: -34.0, role: 'scout' },
          { x: -25.0, z: -37.5, role: 'flank' },
          { x: -14.5, z: -37.0, role: 'support' },
        ],
      },
      // 4: Echo (North-East Express)
      {
        squadId: 4,
        members: [
          { x: 13.0, z: -40.0, role: 'support' },
          { x: 18.0, z: -39.5, role: 'scout' },
          { x: 13.5, z: -34.0, role: 'flank' },
          { x: 18.5, z: -34.5, role: 'scout' },
          { x: 22.0, z: -39.5, role: 'flank' },
          { x: 22.0, z: -34.5, role: 'support' },
        ],
      },
      // 5: Foxtrot (Mid-North West Carriageway)
      {
        squadId: 5,
        members: [
          { x: -22.0, z: -17.5, role: 'scout' },
          { x: -17.5, z: -17.0, role: 'flank' },
          { x: -22.0, z: -11.5, role: 'support' },
          { x: -17.0, z: -11.5, role: 'scout' },
          { x: -25.0, z: -15.0, role: 'flank' },
          { x: -14.0, z: -14.5, role: 'support' },
        ],
      },
      // 6: Golf (Mid-North East Carriageway)
      {
        squadId: 6,
        members: [
          { x: 13.0, z: -17.5, role: 'support' },
          { x: 18.0, z: -17.0, role: 'scout' },
          { x: 13.5, z: -11.5, role: 'flank' },
          { x: 18.5, z: -11.5, role: 'scout' },
          { x: 22.0, z: -17.0, role: 'flank' },
          { x: 22.0, z: -12.0, role: 'support' },
        ],
      },
      // 7: Hotel (Center-South West Carriageway)
      {
        squadId: 7,
        members: [
          { x: -22.0, z: 6.5, role: 'flank' },
          { x: -17.5, z: 7.0, role: 'scout' },
          { x: -22.0, z: 12.5, role: 'support' },
          { x: -17.0, z: 12.0, role: 'scout' },
          { x: -25.0, z: 9.5, role: 'flank' },
          { x: -14.0, z: 9.5, role: 'support' },
        ],
      },
      // 8: India (Center-South East Carriageway)
      {
        squadId: 8,
        members: [
          { x: 13.0, z: 6.5, role: 'scout' },
          { x: 18.0, z: 7.0, role: 'support' },
          { x: 13.5, z: 12.5, role: 'flank' },
          { x: 18.5, z: 12.0, role: 'scout' },
          { x: 22.0, z: 7.0, role: 'flank' },
          { x: 22.0, z: 12.0, role: 'support' },
        ],
      },
      // 9: Juliet (South-West Approach)
      {
        squadId: 9,
        members: [
          { x: -22.0, z: 33.5, role: 'scout' },
          { x: -17.5, z: 34.0, role: 'flank' },
          { x: -22.0, z: 39.5, role: 'support' },
          { x: -17.5, z: 39.5, role: 'scout' },
          { x: -25.0, z: 36.5, role: 'flank' },
          { x: -14.5, z: 36.5, role: 'support' },
        ],
      },
      // 10: Kilo (South-East Approach)
      {
        squadId: 10,
        members: [
          { x: 13.5, z: 33.5, role: 'flank' },
          { x: 18.5, z: 34.0, role: 'scout' },
          { x: 14.0, z: 39.5, role: 'support' },
          { x: 18.5, z: 39.5, role: 'scout' },
          { x: 22.0, z: 34.0, role: 'flank' },
          { x: 22.0, z: 39.0, role: 'support' },
        ],
      },
      // 11: Lima (Far South-West Ramp)
      {
        squadId: 11,
        members: [
          { x: -11.5, z: 60.5, role: 'scout' },
          { x: -6.5, z: 61.0, role: 'flank' },
          { x: -11.5, z: 65.5, role: 'support' },
          { x: -6.0, z: 65.5, role: 'scout' },
          { x: -11.5, z: 56.5, role: 'flank' },
          { x: -6.0, z: 56.5, role: 'support' },
        ],
      },
    ];
    playerSpawn = { x: 15.5, z: 67.5, yaw: 0 };
  } else if (mapId === 'refinery') {
    // === MESA REFINERY: Rich Canyon Petrochemical Compound, Flare Stacks, Catwalks & Cracking Vessels ===
    const refinerySteelMat = new THREE.MeshStandardMaterial({
      color: 0x6f767d,
      roughness: 0.38,
      metalness: 0.76,
    });
    const tankWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xded9cf,
      roughness: 0.48,
      metalness: 0.35,
    });
    const rustPipeMat = new THREE.MeshStandardMaterial({
      color: 0x8f462d,
      roughness: 0.62,
      metalness: 0.48,
    });
    const amberBeaconMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.75,
      roughness: 0.28,
    });
    const asphaltRoadMat = new THREE.MeshStandardMaterial({
      color: 0x35312e,
      roughness: 0.91,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    });
    const hazardStripeMat = new THREE.MeshStandardMaterial({
      color: 0xe5a93c,
      roughness: 0.65,
      metalness: 0.12,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -3,
    });
    const shelterGlassMat = new THREE.MeshStandardMaterial({
      color: 0x203240,
      emissive: 0x2b4b63,
      emissiveIntensity: 0.42,
      roughness: 0.2,
      metalness: 0.68,
    });
    const drumBlueMat = new THREE.MeshStandardMaterial({
      color: 0x2a5b8c,
      roughness: 0.48,
      metalness: 0.48,
    });
    const flareInnerMat = new THREE.MeshBasicMaterial({
      color: 0xfff0a8,
      transparent: true,
      opacity: 0.94,
    });
    const flareOuterMat = new THREE.MeshBasicMaterial({
      color: 0xff6a14,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const floodLampMat = new THREE.MeshStandardMaterial({
      color: 0xfff2cc,
      emissive: 0xffcf70,
      emissiveIntensity: 1.4,
      roughness: 0.2,
    });
    const helipadTex = buildHelipadTexture(maxAniso);
    const helipadDeckMat = new THREE.MeshStandardMaterial({
      map: helipadTex,
      roughness: 0.84,
      metalness: 0.08,
    });
    disposables.push(
      refinerySteelMat,
      tankWhiteMat,
      rustPipeMat,
      amberBeaconMat,
      asphaltRoadMat,
      hazardStripeMat,
      shelterGlassMat,
      drumBlueMat,
      flareInnerMat,
      flareOuterMat,
      floodLampMat,
      helipadTex,
      helipadDeckMat,
    );

    // Asphalt service roads & hazard curbing framing the central yard
    const roadEWGeo = new THREE.PlaneGeometry(54, 4.8);
    const roadNSGeo = new THREE.PlaneGeometry(4.8, 60);
    const stripeEWGeo = new THREE.PlaneGeometry(54, 0.28);
    const stripeNSGeo = new THREE.PlaneGeometry(0.28, 60);
    const padBorderGeo = new THREE.PlaneGeometry(14.8, 14.8);
    disposables.push(roadEWGeo, roadNSGeo, stripeEWGeo, stripeNSGeo, padBorderGeo);

    const heliApron = new THREE.Mesh(padBorderGeo, asphaltRoadMat);
    heliApron.rotation.x = -Math.PI / 2;
    heliApron.position.y = 0.028;
    heliApron.receiveShadow = true;
    group.add(heliApron);

    for (const rz of [-28, 28]) {
      const road = new THREE.Mesh(roadEWGeo, asphaltRoadMat);
      road.rotation.x = -Math.PI / 2;
      road.position.set(0, 0.03, rz);
      road.receiveShadow = true;
      group.add(road);

      const stripe = new THREE.Mesh(stripeEWGeo, hazardStripeMat);
      stripe.rotation.x = -Math.PI / 2;
      stripe.position.set(0, 0.034, rz + (rz < 0 ? 2.25 : -2.25));
      group.add(stripe);
    }
    for (const rx of [-24.5, 24.5]) {
      const road = new THREE.Mesh(roadNSGeo, asphaltRoadMat);
      road.rotation.x = -Math.PI / 2;
      road.position.set(rx, 0.03, 0);
      road.receiveShadow = true;
      group.add(road);

      const stripe = new THREE.Mesh(stripeNSGeo, hazardStripeMat);
      stripe.rotation.x = -Math.PI / 2;
      stripe.position.set(rx + (rx < 0 ? 2.25 : -2.25), 0.034, 0);
      group.add(stripe);
    }

    const addDistillationTower = (id: string, cx: number, cz: number) => {
      const tg = new THREE.Group();
      tg.position.set(cx, 0, cz);
      const plinthGeo = new THREE.BoxGeometry(5.2, 1.2, 5.2);
      const colGeo = new THREE.CylinderGeometry(1.45, 1.65, 16.5, 18);
      const domeGeo = new THREE.SphereGeometry(1.45, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.5);
      const ringGeo = new THREE.CylinderGeometry(2.15, 2.15, 0.24, 18);
      const pipeGeo = new THREE.CylinderGeometry(0.32, 0.32, 14.5, 10);
      const collarGeo = new THREE.TorusGeometry(1.68, 0.09, 6, 18);
      collarGeo.rotateX(Math.PI / 2);
      disposables.push(plinthGeo, colGeo, domeGeo, ringGeo, pipeGeo, collarGeo);

      const plinth = new THREE.Mesh(plinthGeo, concreteMat);
      plinth.position.y = 0.6;
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      tg.add(plinth);
      raycastMeshes.push(plinth);

      const col = new THREE.Mesh(colGeo, refinerySteelMat);
      col.position.y = 9.45;
      col.castShadow = true;
      col.receiveShadow = true;
      tg.add(col);
      raycastMeshes.push(col);

      const cap = new THREE.Mesh(domeGeo, craneYellowMat);
      cap.position.y = 17.7;
      tg.add(cap);

      for (const py of [5.8, 11.2, 15.6]) {
        const ring = new THREE.Mesh(ringGeo, steelFrameMat);
        ring.position.y = py;
        ring.castShadow = true;
        tg.add(ring);
        const rail = new THREE.Mesh(collarGeo, craneYellowMat);
        rail.position.y = py + 0.55;
        tg.add(rail);
      }

      const sidePipe = new THREE.Mesh(pipeGeo, rustPipeMat);
      sidePipe.position.set(1.95, 8.4, 0);
      sidePipe.castShadow = true;
      tg.add(sidePipe);

      group.add(tg);
      addBoxObstacle(id, cx, cz, 5.2, 17.5, 5.2, 'metal', true);
    };

    const addSphereStorageTank = (id: string, cx: number, cz: number) => {
      const sg = new THREE.Group();
      sg.position.set(cx, 0, cz);
      const radius = 3.2;
      const padGeo = new THREE.CylinderGeometry(4.2, 4.4, 0.35, 16);
      const legGeo = new THREE.CylinderGeometry(0.24, 0.28, 5.2, 8);
      const sphereGeo = new THREE.SphereGeometry(radius, 22, 14);
      const beltGeo = new THREE.TorusGeometry(radius + 0.06, 0.14, 6, 24);
      beltGeo.rotateX(Math.PI / 2);
      const manifoldGeo = new THREE.BoxGeometry(1.1, 0.9, 1.1);
      disposables.push(padGeo, legGeo, sphereGeo, beltGeo, manifoldGeo);

      const pad = new THREE.Mesh(padGeo, concreteHazardMat);
      pad.position.y = 0.175;
      pad.receiveShadow = true;
      sg.add(pad);

      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2 + Math.PI / 4;
        const leg = new THREE.Mesh(legGeo, steelFrameMat);
        leg.position.set(Math.cos(a) * 2.55, 2.6, Math.sin(a) * 2.55);
        leg.castShadow = true;
        sg.add(leg);
      }

      const sphere = new THREE.Mesh(sphereGeo, tankWhiteMat);
      sphere.position.y = 4.9;
      sphere.castShadow = true;
      sphere.receiveShadow = true;
      sg.add(sphere);
      raycastMeshes.push(sphere);

      const belt = new THREE.Mesh(beltGeo, craneYellowMat);
      belt.position.y = 4.9;
      sg.add(belt);

      const manifold = new THREE.Mesh(manifoldGeo, rustPipeMat);
      manifold.position.y = 8.25;
      sg.add(manifold);

      group.add(sg);
      addBoxObstacle(id, cx, cz, 5.6, 8.2, 5.6, 'metal', true);
    };

    const addTankerRailcar = (id: string, cx: number, cz: number, colorMat: THREE.Material) => {
      const rg = new THREE.Group();
      rg.position.set(cx, 0, cz);
      const tieGeo = new THREE.BoxGeometry(3.2, 0.1, 0.28);
      const railGeo = new THREE.BoxGeometry(0.12, 0.14, 14);
      const chassisGeo = new THREE.BoxGeometry(2.5, 0.35, 11.4);
      const barrelGeo = new THREE.CylinderGeometry(1.18, 1.18, 10.6, 16);
      barrelGeo.rotateX(Math.PI / 2);
      const domeGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.45, 12);
      const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.18, 12);
      wheelGeo.rotateZ(Math.PI / 2);
      disposables.push(tieGeo, railGeo, chassisGeo, barrelGeo, domeGeo, wheelGeo);

      for (let z = -6.2; z <= 6.2; z += 1.0) {
        const tie = new THREE.Mesh(tieGeo, woodCrateMat);
        tie.position.set(0, 0.05, z);
        rg.add(tie);
      }
      for (const rx of [-1.05, 1.05]) {
        const rail = new THREE.Mesh(railGeo, steelFrameMat);
        rail.position.set(rx, 0.16, 0);
        rg.add(rail);
      }
      for (const wz of [-4.4, -3.5, 3.5, 4.4]) {
        for (const wx of [-1.05, 1.05]) {
          const wh = new THREE.Mesh(wheelGeo, steelFrameMat);
          wh.position.set(wx, 0.52, wz);
          rg.add(wh);
        }
      }
      const chassis = new THREE.Mesh(chassisGeo, steelFrameMat);
      chassis.position.y = 0.96;
      chassis.castShadow = true;
      rg.add(chassis);
      raycastMeshes.push(chassis);

      const barrel = new THREE.Mesh(barrelGeo, colorMat);
      barrel.position.y = 2.28;
      barrel.castShadow = true;
      barrel.receiveShadow = true;
      rg.add(barrel);
      raycastMeshes.push(barrel);

      const dome = new THREE.Mesh(domeGeo, craneYellowMat);
      dome.position.y = 3.58;
      rg.add(dome);

      group.add(rg);
      addBoxObstacle(id, cx, cz, 2.7, 3.6, 11.4, 'metal', true);
    };

    const addPipeGantry = (cz: number, spanW: number) => {
      const gg = new THREE.Group();
      gg.position.set(0, 0, cz);
      const colGeo = new THREE.BoxGeometry(0.95, 6.2, 0.95);
      const crossGeo = new THREE.BoxGeometry(spanW, 0.55, 2.2);
      const pipeGeo = new THREE.CylinderGeometry(0.32, 0.32, spanW, 10);
      pipeGeo.rotateZ(Math.PI / 2);
      disposables.push(colGeo, crossGeo, pipeGeo);

      for (const sx of [-11.5, 11.5]) {
        for (const sz of [-0.8, 0.8]) {
          const col = new THREE.Mesh(colGeo, steelFrameMat);
          col.position.set(sx, 3.1, sz);
          col.castShadow = true;
          gg.add(col);
          raycastMeshes.push(col);
        }
        addBoxObstacle(`ref_gantry_col_${cz}_${sx}`, sx, cz, 1.15, 6.2, 2.4, 'metal', true);
      }
      const deck = new THREE.Mesh(crossGeo, craneYellowMat);
      deck.position.y = 5.4;
      deck.castShadow = true;
      gg.add(deck);
      for (const [px, pz, mat] of [
        [6.1, -0.55, refinerySteelMat],
        [6.1, 0.55, rustPipeMat],
        [6.6, 0, tankWhiteMat],
      ] as const) {
        const p = new THREE.Mesh(pipeGeo, mat);
        p.position.set(0, px, pz);
        p.castShadow = true;
        gg.add(p);
      }
      group.add(gg);
    };

    const addCrackingVessel = (id: string, cx: number, cz: number) => {
      const vg = new THREE.Group();
      vg.position.set(cx, 0, cz);
      const padGeo = new THREE.BoxGeometry(3.2, 0.25, 7.2);
      const saddleGeo = new THREE.BoxGeometry(2.4, 1.15, 0.55);
      const vesselGeo = new THREE.CylinderGeometry(1.12, 1.12, 6.2, 18);
      vesselGeo.rotateX(Math.PI / 2);
      const domeGeo = new THREE.SphereGeometry(1.12, 16, 10);
      const stackGeo = new THREE.CylinderGeometry(0.26, 0.28, 1.3, 10);
      const valveGeo = new THREE.TorusGeometry(0.28, 0.05, 6, 12);
      disposables.push(padGeo, saddleGeo, vesselGeo, domeGeo, stackGeo, valveGeo);

      const pad = new THREE.Mesh(padGeo, concreteHazardMat);
      pad.position.y = 0.125;
      pad.receiveShadow = true;
      vg.add(pad);
      raycastMeshes.push(pad);

      for (const sz of [-2.0, 2.0]) {
        const sad = new THREE.Mesh(saddleGeo, concreteMat);
        sad.position.set(0, 0.82, sz);
        sad.castShadow = true;
        vg.add(sad);
        raycastMeshes.push(sad);
      }

      const body = new THREE.Mesh(vesselGeo, tankWhiteMat);
      body.position.y = 1.88;
      body.castShadow = true;
      body.receiveShadow = true;
      vg.add(body);
      raycastMeshes.push(body);

      for (const dz of [-3.1, 3.1]) {
        const dome = new THREE.Mesh(domeGeo, rustPipeMat);
        dome.scale.z = 0.55;
        dome.position.set(0, 1.88, dz);
        dome.castShadow = true;
        vg.add(dome);
        raycastMeshes.push(dome);
      }

      for (const sz of [-1.4, 1.4]) {
        const stack = new THREE.Mesh(stackGeo, craneYellowMat);
        stack.position.set(0, 3.15, sz);
        vg.add(stack);
      }
      const wheel = new THREE.Mesh(valveGeo, drumRedMat);
      wheel.position.set(1.22, 1.95, 0);
      wheel.rotation.y = Math.PI / 2;
      vg.add(wheel);

      group.add(vg);
      addBoxObstacle(id, cx, cz, 2.8, 3.2, 7.1, 'metal', true);
    };

    const addControlShelter = (id: string, cx: number, cz: number, trimMat: THREE.Material) => {
      const cg = new THREE.Group();
      cg.position.set(cx, 0, cz);
      const baseGeo = new THREE.BoxGeometry(5.0, 0.25, 4.0);
      const bodyGeo = new THREE.BoxGeometry(4.6, 2.8, 3.6);
      const roofGeo = new THREE.BoxGeometry(5.1, 0.28, 4.1);
      const winGeo = new THREE.BoxGeometry(3.2, 0.72, 3.66);
      const doorGeo = new THREE.BoxGeometry(1.05, 2.05, 3.65);
      const acGeo = new THREE.BoxGeometry(1.2, 0.58, 1.0);
      const bollardGeo = new THREE.CylinderGeometry(0.11, 0.12, 0.88, 8);
      disposables.push(baseGeo, bodyGeo, roofGeo, winGeo, doorGeo, acGeo, bollardGeo);

      const base = new THREE.Mesh(baseGeo, concreteHazardMat);
      base.position.y = 0.125;
      base.receiveShadow = true;
      cg.add(base);

      const body = new THREE.Mesh(bodyGeo, refinerySteelMat);
      body.position.y = 1.65;
      body.castShadow = true;
      body.receiveShadow = true;
      cg.add(body);
      raycastMeshes.push(body);

      const roof = new THREE.Mesh(roofGeo, trimMat);
      roof.position.y = 3.18;
      roof.castShadow = true;
      cg.add(roof);
      raycastMeshes.push(roof);

      const win = new THREE.Mesh(winGeo, shelterGlassMat);
      win.position.set(0.35, 2.05, 0);
      cg.add(win);

      const door = new THREE.Mesh(doorGeo, steelFrameMat);
      door.position.set(-1.35, 1.25, 0);
      cg.add(door);

      const ac = new THREE.Mesh(acGeo, tankWhiteMat);
      ac.position.set(1.1, 3.6, 0);
      cg.add(ac);

      for (const bx of [-2.4, 2.4]) {
        for (const bz of [-2.05, 2.05]) {
          const bol = new THREE.Mesh(bollardGeo, craneYellowMat);
          bol.position.set(bx, 0.44, bz);
          cg.add(bol);
        }
      }

      group.add(cg);
      addBoxObstacle(id, cx, cz, 4.9, 3.3, 3.9, 'metal', true);
    };

    const addDrumCluster = (id: string, cx: number, cz: number) => {
      const dg = new THREE.Group();
      dg.position.set(cx, 0, cz);
      const palletGeo = new THREE.BoxGeometry(2.3, 0.16, 1.9);
      const drumGeo = new THREE.CylinderGeometry(0.36, 0.36, 1.08, 12);
      const bandGeo = new THREE.TorusGeometry(0.37, 0.028, 6, 14);
      bandGeo.rotateX(Math.PI / 2);
      disposables.push(palletGeo, drumGeo, bandGeo);

      const pallet = new THREE.Mesh(palletGeo, woodCrateMat);
      pallet.position.y = 0.08;
      pallet.castShadow = true;
      pallet.receiveShadow = true;
      dg.add(pallet);
      raycastMeshes.push(pallet);

      const layout: [number, number, THREE.Material][] = [
        [-0.62, -0.45, drumRedMat],
        [0.18, -0.48, drumOliveMat],
        [0.72, 0.25, drumBlueMat],
        [-0.45, 0.44, craneYellowMat],
        [0.24, 0.42, drumRedMat],
      ];
      for (const [dx, dz, mat] of layout) {
        const drum = new THREE.Mesh(drumGeo, mat);
        drum.position.set(dx, 0.7, dz);
        drum.castShadow = true;
        drum.receiveShadow = true;
        dg.add(drum);
        raycastMeshes.push(drum);

        const band = new THREE.Mesh(bandGeo, steelFrameMat);
        band.position.set(dx, 0.7, dz);
        dg.add(band);
      }

      group.add(dg);
      addBoxObstacle(id, cx, cz, 2.3, 1.32, 1.9, 'metal', false);
    };

    const addCatwalkSpan = (cx: number, z1: number, z2: number, height: number) => {
      const length = Math.abs(z2 - z1);
      const cz = (z1 + z2) * 0.5;
      const cw = new THREE.Group();
      cw.position.set(cx, height, cz);
      const deckGeo = new THREE.BoxGeometry(2.1, 0.16, length);
      const railGeo = new THREE.BoxGeometry(0.08, 0.08, length);
      const postGeo = new THREE.BoxGeometry(0.08, 1.0, 0.08);
      disposables.push(deckGeo, railGeo, postGeo);

      const deck = new THREE.Mesh(deckGeo, steelFrameMat);
      deck.castShadow = true;
      cw.add(deck);
      raycastMeshes.push(deck);

      for (const rx of [-0.98, 0.98]) {
        const topRail = new THREE.Mesh(railGeo, craneYellowMat);
        topRail.position.set(rx, 0.96, 0);
        cw.add(topRail);

        const midRail = new THREE.Mesh(railGeo, craneYellowMat);
        midRail.position.set(rx, 0.5, 0);
        cw.add(midRail);

        for (let z = -length * 0.45; z <= length * 0.46; z += 2.6) {
          const post = new THREE.Mesh(postGeo, steelFrameMat);
          post.position.set(rx, 0.5, z);
          cw.add(post);
        }
      }
      group.add(cw);
    };

    const addFlareStack = (cx: number, cz: number, phaseOffset: number) => {
      const fg = new THREE.Group();
      fg.position.set(cx, 0, cz);
      const baseGeo = new THREE.BoxGeometry(3.4, 0.9, 3.4);
      const stackGeo = new THREE.CylinderGeometry(0.36, 0.62, 22, 12);
      const collarGeo = new THREE.CylinderGeometry(0.82, 0.42, 0.85, 12);
      const outerFlameGeo = new THREE.ConeGeometry(1.15, 3.8, 10);
      const innerFlameGeo = new THREE.ConeGeometry(0.62, 2.3, 10);
      const legGeo = new THREE.CylinderGeometry(0.1, 0.14, 14, 6);
      disposables.push(baseGeo, stackGeo, collarGeo, outerFlameGeo, innerFlameGeo, legGeo);

      const base = new THREE.Mesh(baseGeo, concreteMat);
      base.position.y = 0.45;
      fg.add(base);

      const pipe = new THREE.Mesh(stackGeo, steelFrameMat);
      pipe.position.y = 11.4;
      fg.add(pipe);

      for (let k = 0; k < 3; k++) {
        const a = (k * Math.PI * 2) / 3;
        const brace = new THREE.Mesh(legGeo, rustPipeMat);
        brace.position.set(Math.cos(a) * 0.95, 6.8, Math.sin(a) * 0.95);
        brace.rotation.z = Math.cos(a) * 0.08;
        brace.rotation.x = -Math.sin(a) * 0.08;
        fg.add(brace);
      }

      const tip = new THREE.Mesh(collarGeo, refinerySteelMat);
      tip.position.y = 22.7;
      fg.add(tip);

      const outerFlame = new THREE.Mesh(outerFlameGeo, flareOuterMat);
      outerFlame.position.y = 24.8;
      fg.add(outerFlame);

      const innerFlame = new THREE.Mesh(innerFlameGeo, flareInnerMat);
      innerFlame.position.y = 24.1;
      fg.add(innerFlame);

      const glow = new THREE.Mesh(innerFlameGeo, amberBeaconMat);
      glow.scale.set(0.45, 0.35, 0.45);
      glow.position.y = 23.3;
      fg.add(glow);

      (fg as unknown as { __phase?: number }).__phase = phaseOffset;
      group.add(fg);

      // Register dynamic flame animation in group.userData so arena.update animates it
      if (!Array.isArray(group.userData.refineryFlares)) {
        group.userData.refineryFlares = [];
      }
      group.userData.refineryFlares.push({ outerFlame, innerFlame, phase: phaseOffset });
    };

    const addFloodlightTower = (cx: number, cz: number, aimYaw: number) => {
      const lg = new THREE.Group();
      lg.position.set(cx, 0, cz);
      lg.rotation.y = aimYaw;
      const poleGeo = new THREE.CylinderGeometry(0.16, 0.24, 13.5, 8);
      const barGeo = new THREE.BoxGeometry(2.6, 0.22, 0.22);
      const housingGeo = new THREE.BoxGeometry(0.68, 0.42, 0.36);
      const lensGeo = new THREE.BoxGeometry(0.58, 0.32, 0.06);
      disposables.push(poleGeo, barGeo, housingGeo, lensGeo);

      const pole = new THREE.Mesh(poleGeo, steelFrameMat);
      pole.position.y = 6.75;
      lg.add(pole);

      const bar = new THREE.Mesh(barGeo, craneYellowMat);
      bar.position.y = 13.5;
      lg.add(bar);

      for (const lx of [-0.85, 0, 0.85]) {
        const box = new THREE.Mesh(housingGeo, steelFrameMat);
        box.position.set(lx, 13.65, 0.18);
        box.rotation.x = 0.42;
        lg.add(box);

        const lens = new THREE.Mesh(lensGeo, floodLampMat);
        lens.position.set(lx, 13.56, 0.34);
        lens.rotation.x = 0.42;
        lg.add(lens);
      }
      group.add(lg);
    };

    // Central raised Helipad (no center blockage so Domination zone & sightlines stay dynamic)
    const heliGroup = new THREE.Group();
    const heliDeckGeo = new THREE.BoxGeometry(11.6, 0.24, 11.6);
    const bollardGeo = new THREE.CylinderGeometry(0.14, 0.16, 0.72, 8);
    const lightGeo = new THREE.SphereGeometry(0.15, 8, 6);
    disposables.push(heliDeckGeo, bollardGeo, lightGeo);

    const heliDeck = new THREE.Mesh(heliDeckGeo, helipadDeckMat);
    heliDeck.position.set(0, 0.12, 0);
    heliDeck.receiveShadow = true;
    heliGroup.add(heliDeck);
    raycastMeshes.push(heliDeck);

    for (const bx of [-5.5, 5.5]) {
      for (const bz of [-5.5, 5.5]) {
        const post = new THREE.Mesh(bollardGeo, steelFrameMat);
        post.position.set(bx, 0.48, bz);
        post.castShadow = true;
        heliGroup.add(post);
        const lamp = new THREE.Mesh(lightGeo, amberBeaconMat);
        lamp.position.set(bx, 0.9, bz);
        heliGroup.add(lamp);
      }
    }
    group.add(heliGroup);

    // Architectural refinery landmarks, catwalks, cracking vessels & multi-lane cover
    addDistillationTower('ref_tower_nw', -20, -15);
    addDistillationTower('ref_tower_se', 20, 15);
    addSphereStorageTank('ref_sphere_ne', 21, -18);
    addSphereStorageTank('ref_sphere_sw', -21, 18);
    addPipeGantry(-8.8, 38);
    addPipeGantry(8.8, 38);
    addCatwalkSpan(-11.5, -8.8, 8.8, 5.75);
    addCatwalkSpan(11.5, -8.8, 8.8, 5.75);

    addCrackingVessel('ref_vessel_w', -21.5, -4.5);
    addCrackingVessel('ref_vessel_e', 21.5, 4.5);
    addControlShelter('ref_ctrl_nw', -29.5, -18, bravoTrimMat);
    addControlShelter('ref_ctrl_se', 29.5, 18, alphaTrimMat);

    addTankerRailcar('ref_train_w', -29, 0, rustPipeMat);
    addContainer('ref_tank_e', 29, 0, 3.0, 10.5, 'red', true);

    addJerseyBarrier('ref_mid_nw', -7.2, -5.2, 4.4, true, true);
    addJerseyBarrier('ref_mid_ne', 7.2, -5.2, 4.4, true, true);
    addJerseyBarrier('ref_mid_sw', -7.2, 5.2, 4.4, true, true);
    addJerseyBarrier('ref_mid_se', 7.2, 5.2, 4.4, true, true);

    addContainer('ref_brv_c', 0, -25, 7.6, 2.8, 'sand', false);
    addContainer('ref_alp_c', 0, 25, 7.6, 2.8, 'olive', false);
    addSandbagWall('ref_sb_nw', -13, -23, 4.8, true);
    addSandbagWall('ref_sb_ne', 13, -23, 4.8, true);
    addSandbagWall('ref_sb_sw', -13, 23, 4.8, true);
    addSandbagWall('ref_sb_se', 13, 23, 4.8, true);

    addCrateCluster('ref_cr_nw', -9.5, -13, true);
    addCrateCluster('ref_cr_ne', 9.5, -13, true);
    addCrateCluster('ref_cr_sw', -9.5, 13, true);
    addCrateCluster('ref_cr_se', 9.5, 13, true);

    addDrumCluster('ref_dr_nw', -15.2, -11.5);
    addDrumCluster('ref_dr_ne', 15.2, -11.5);
    addDrumCluster('ref_dr_sw', -15.2, 11.5);
    addDrumCluster('ref_dr_se', 15.2, 11.5);

    addWatchtower(-30, -30, bravoTrimMat);
    addWatchtower(30, 30, alphaTrimMat);
    addFlareStack(-32.5, -24, 0.0);
    addFlareStack(32.5, 24, 2.1);
    addFloodlightTower(-33.5, 21.5, Math.PI * 0.72);
    addFloodlightTower(33.5, -21.5, -Math.PI * 0.28);

    addTeamPylon(-21, -38, bravoTrimMat);
    addTeamPylon(21, -38, bravoTrimMat);
    addTeamPylon(-21, 38, alphaTrimMat);
    addTeamPylon(21, 38, alphaTrimMat);

    coverNodes = [
      { x: -7.2, z: -2.8, lane: 'mid', side: 'bravo' },
      { x: 7.2, z: 2.8, lane: 'mid', side: 'alpha' },
      { x: -9.5, z: -10.5, lane: 'left', side: 'bravo' },
      { x: 9.5, z: 10.5, lane: 'right', side: 'alpha' },
      { x: -25.5, z: 0, lane: 'left', side: 'center' },
      { x: 25.5, z: 0, lane: 'right', side: 'center' },
      { x: -13, z: -20.5, lane: 'left', side: 'bravo' },
      { x: 13, z: 20.5, lane: 'right', side: 'alpha' },
    ];
    spawnPoints = {
      alpha: [
        { x: -17, z: 34, role: 'flank' },
        { x: -7, z: 31, role: 'scout' },
        { x: -2.5, z: 35, role: 'support' },
        { x: 2.5, z: 35, role: 'support' },
        { x: 7, z: 31, role: 'scout' },
        { x: 17, z: 34, role: 'flank' },
      ],
      bravo: [
        { x: -17, z: -34, role: 'flank' },
        { x: -7, z: -31, role: 'scout' },
        { x: -2.5, z: -35, role: 'support' },
        { x: 2.5, z: -35, role: 'support' },
        { x: 7, z: -31, role: 'scout' },
        { x: 17, z: -34, role: 'flank' },
      ],
    };
    playerSpawn = { x: 0, z: 38, yaw: 0 };
  } else if (mapId === 'harbor') {
    // === HARBOR YARD: Tight Cargo Container Canyons + Central Pier ===
    addContainer('harb_mid_w', -10.5, 0, 2.8, 10.5, 'red', true);
    addContainer('harb_mid_e', 10.5, 0, 2.8, 10.5, 'blue', true);
    addJerseyBarrier('harb_c_n', 0, -9.5, 5.4, true, true);
    addJerseyBarrier('harb_c_s', 0, 9.5, 5.4, true, true);
    addCrateCluster('harb_c_crates_w', -4.2, -3.0, true);
    addCrateCluster('harb_c_crates_e', 4.2, 3.0, true);

    // West heavy shipping alley
    addContainer('harb_w1', -24, -14, 3.0, 9.2, 'olive', true);
    addContainer('harb_w2', -24, 14, 3.0, 9.2, 'sand', true);
    addContainer('harb_w3', -31, 0, 2.8, 8.0, 'blue', false);
    addSandbagWall('harb_ws_n', -18.5, -21, 5.0, true);
    addSandbagWall('harb_ws_s', -18.5, 21, 5.0, true);

    // East heavy shipping alley
    addContainer('harb_e1', 24, -14, 3.0, 9.2, 'blue', true);
    addContainer('harb_e2', 24, 14, 3.0, 9.2, 'red', true);
    addContainer('harb_e3', 31, 0, 2.8, 8.0, 'olive', false);
    addSandbagWall('harb_es_n', 18.5, -21, 5.0, true);
    addSandbagWall('harb_es_s', 18.5, 21, 5.0, true);

    // Spawn defenders
    addContainer('harb_brv_c', 0, -24, 7.6, 2.8, 'red', false);
    addContainer('harb_alp_c', 0, 24, 7.6, 2.8, 'blue', false);
    addCrateCluster('harb_brv_l', -11, -27, true);
    addCrateCluster('harb_brv_r', 11, -27, true);
    addCrateCluster('harb_alp_l', -11, 27, true);
    addCrateCluster('harb_alp_r', 11, 27, true);

    // Towering Gantry Cranes framing horizon outside playable box
    addGantryCrane(-43, 62);
    addGantryCrane(43, 62);
    addWatchtower(29, 34, alphaTrimMat);

    addTeamPylon(-22, -37, bravoTrimMat);
    addTeamPylon(22, -37, bravoTrimMat);
    addTeamPylon(-22, 37, alphaTrimMat);
    addTeamPylon(22, 37, alphaTrimMat);

    coverNodes = [
      { x: 0, z: -6.5, lane: 'mid', side: 'bravo' },
      { x: 0, z: 6.5, lane: 'mid', side: 'alpha' },
      { x: -14.5, z: -4, lane: 'left', side: 'center' },
      { x: 14.5, z: 4, lane: 'right', side: 'center' },
      { x: -20, z: -12, lane: 'left', side: 'bravo' },
      { x: -20, z: 12, lane: 'left', side: 'alpha' },
      { x: 20, z: -12, lane: 'right', side: 'bravo' },
      { x: 20, z: 12, lane: 'right', side: 'alpha' },
    ];
    spawnPoints = {
      alpha: [
        { x: -16, z: 33, role: 'flank' },
        { x: -7, z: 30, role: 'scout' },
        { x: -2.5, z: 33, role: 'support' },
        { x: 2.5, z: 33, role: 'support' },
        { x: 7, z: 30, role: 'scout' },
        { x: 16, z: 33, role: 'flank' },
      ],
      bravo: [
        { x: -16, z: -33, role: 'flank' },
        { x: -7, z: -30, role: 'scout' },
        { x: -2.5, z: -33, role: 'support' },
        { x: 2.5, z: -33, role: 'support' },
        { x: 7, z: -30, role: 'scout' },
        { x: 16, z: -33, role: 'flank' },
      ],
    };
    playerSpawn = { x: 0, z: 37, yaw: 0 };
  } else {
    // === ARCTIC RELAY: Open Alpine Dish Basin + Reinforced Bunkers ===
    addRadome('arc_dome_w', -19, 0, 3.8);
    addRadome('arc_dome_e', 19, 0, 3.8);
    addJerseyBarrier('arc_mid_nw', -6.5, -10.5, 5.2, true, true);
    addJerseyBarrier('arc_mid_ne', 6.5, -10.5, 5.2, true, true);
    addJerseyBarrier('arc_mid_sw', -6.5, 10.5, 5.2, true, true);
    addJerseyBarrier('arc_mid_se', 6.5, 10.5, 5.2, true, true);
    addSandbagWall('arc_center_w', -5.2, 0, 4.2, false);
    addSandbagWall('arc_center_e', 5.2, 0, 4.2, false);

    // North & South research shelters
    addArcticBunker('arc_bunk_nw', -18, -20, 8.2, 3.6, true);
    addArcticBunker('arc_bunk_ne', 18, -20, 8.2, 3.6, false);
    addArcticBunker('arc_bunk_sw', -18, 20, 8.2, 3.6, false);
    addArcticBunker('arc_bunk_se', 18, 20, 8.2, 3.6, true);

    addSandbagWall('arc_s_n', 0, -23.5, 6.0, true);
    addSandbagWall('arc_s_s', 0, 23.5, 6.0, true);
    addCrateCluster('arc_c_nw', -10, -26, true);
    addCrateCluster('arc_c_ne', 10, -26, true);
    addCrateCluster('arc_c_sw', -10, 26, true);
    addCrateCluster('arc_c_se', 10, 26, true);

    addWatchtower(-27, -30, bravoTrimMat);
    addWatchtower(27, 30, alphaTrimMat);

    addTeamPylon(-20, -35, bravoTrimMat);
    addTeamPylon(20, -35, bravoTrimMat);
    addTeamPylon(-20, 35, alphaTrimMat);
    addTeamPylon(20, 35, alphaTrimMat);

    coverNodes = [
      { x: -6.5, z: -8, lane: 'mid', side: 'bravo' },
      { x: 6.5, z: -8, lane: 'mid', side: 'bravo' },
      { x: -6.5, z: 8, lane: 'mid', side: 'alpha' },
      { x: 6.5, z: 8, lane: 'mid', side: 'alpha' },
      { x: -19, z: -7, lane: 'left', side: 'bravo' },
      { x: -19, z: 7, lane: 'left', side: 'alpha' },
      { x: 19, z: -7, lane: 'right', side: 'bravo' },
      { x: 19, z: 7, lane: 'right', side: 'alpha' },
    ];
    spawnPoints = {
      alpha: [
        { x: -15, z: 31, role: 'flank' },
        { x: -6.5, z: 29, role: 'scout' },
        { x: -2.2, z: 32, role: 'support' },
        { x: 2.2, z: 32, role: 'support' },
        { x: 6.5, z: 29, role: 'scout' },
        { x: 15, z: 31, role: 'flank' },
      ],
      bravo: [
        { x: -15, z: -31, role: 'flank' },
        { x: -6.5, z: -29, role: 'scout' },
        { x: -2.2, z: -32, role: 'support' },
        { x: 2.2, z: -32, role: 'support' },
        { x: 6.5, z: -29, role: 'scout' },
        { x: 15, z: -31, role: 'flank' },
      ],
    };
    playerSpawn = { x: 0, z: 35, yaw: 0 };
  }

  // Perimeter Walls: completely omitted on Chill City so players have zero land limits or barriers!
  if (mapId === 'harbor' || mapId === 'arctic') {
    perimeterWall('bound_n', 0, -halfL - 1.2, halfW * 2 + 4, 2.2);
    perimeterWall('bound_s', 0, halfL + 1.2, halfW * 2 + 4, 2.2);
    perimeterWall('bound_w', -halfW - 1.2, 0, 2.2, halfL * 2 + 4);
    perimeterWall('bound_e', halfW + 1.2, 0, 2.2, halfL * 2 + 4);
  }

  // Horizon landmarks: Stepped Red-Rock Canyon Mesas (Refinery) & Glacial Peaks (Arctic)
  if (mapId === 'refinery') {
    const mesaGeo = new THREE.CylinderGeometry(0.68, 1.0, 1, 7);
    const mesaCapMat = new THREE.MeshStandardMaterial({
      color: 0x7b3e29,
      roughness: 0.94,
      metalness: 0.03,
    });
    disposables.push(mesaGeo, mesaCapMat);
    const mesaCount = 46;
    const baseInst = new THREE.InstancedMesh(mesaGeo, rockMat, mesaCount);
    const capInst = new THREE.InstancedMesh(mesaGeo, mesaCapMat, mesaCount);
    baseInst.receiveShadow = true;
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    for (let i = 0; i < mesaCount; i++) {
      const angle = (i / mesaCount) * Math.PI * 2 + Math.sin(i * 1.9) * 0.04;
      const ring = 72 + (i % 4) * 14;
      const rx = Math.cos(angle) * ring * 1.16;
      const rz = Math.sin(angle) * ring * 1.24;
      const sx = 14 + (i % 5) * 4.5;
      const sy = 10 + ((i * 5) % 9) * 2.2;
      const sz = 11 + ((i * 3) % 4) * 3.8;

      dummy.position.set(rx, sy * 0.45 - 0.5, rz);
      dummy.rotation.set(0, angle + i * 0.4, 0);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      baseInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(rx, sy * 0.92 + sy * 0.2, rz);
      dummy.scale.set(sx * 0.64, sy * 0.42, sz * 0.64);
      dummy.updateMatrix();
      capInst.setMatrixAt(i, dummy.matrix);

      const tint = 0.85 + ((i * 17) % 10) * 0.025;
      color.setRGB(tint * 1.08, tint * 0.72, tint * 0.52);
      baseInst.setColorAt(i, color);
      capInst.setColorAt(i, color);
    }
    baseInst.instanceMatrix.needsUpdate = true;
    capInst.instanceMatrix.needsUpdate = true;
    if (baseInst.instanceColor) baseInst.instanceColor.needsUpdate = true;
    if (capInst.instanceColor) capInst.instanceColor.needsUpdate = true;
    baseInst.computeBoundingSphere();
    capInst.computeBoundingSphere();
    group.add(baseInst, capInst);
  } else if (mapId === 'arctic') {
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
      const sx = 8 + (i % 5) * 3.8;
      const sy = 8 + ((i * 7) % 9) * 2.4;
      const sz = 7 + ((i * 3) % 5) * 3.4;
      dummy.position.set(rx, sy * 0.36 - 1.2, rz);
      dummy.rotation.set(0, angle + i * 0.5, 0);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      rockInst.setMatrixAt(i, dummy.matrix);

      const tint = 0.85 + ((i * 19) % 10) * 0.028;
      color.setRGB(tint * 0.92, tint * 0.97, tint);
      rockInst.setColorAt(i, color);
    }
    rockInst.instanceMatrix.needsUpdate = true;
    if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
    rockInst.computeBoundingSphere();
    group.add(rockInst);
  }

  // Zone Control Beacon (shown only when mode === 'domination')
  const capGroup = new THREE.Group();
  capGroup.position.set(cfg.captureZone.x, 0.06, cfg.captureZone.z);
  capGroup.visible = false;

  const capRingGeo = new THREE.RingGeometry(cfg.captureZone.radius - 0.38, cfg.captureZone.radius, 48);
  const capRingMat = new THREE.MeshBasicMaterial({
    color: 0xe5a93c,
    transparent: true,
    opacity: 0.78,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const capRing = new THREE.Mesh(capRingGeo, capRingMat);
  capRing.rotation.x = -Math.PI / 2;
  capGroup.add(capRing);

  const capFillGeo = new THREE.CircleGeometry(cfg.captureZone.radius - 0.38, 48);
  const capFillMat = new THREE.MeshBasicMaterial({
    color: 0xe5a93c,
    transparent: true,
    opacity: 0.14,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const capFill = new THREE.Mesh(capFillGeo, capFillMat);
  capFill.rotation.x = -Math.PI / 2;
  capFill.position.y = -0.01;
  capGroup.add(capFill);

  const capPoleGeo = new THREE.CylinderGeometry(0.11, 0.11, 7.2, 8);
  const capPoleMat = new THREE.MeshBasicMaterial({
    color: 0xe5a93c,
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
  });
  const capPole = new THREE.Mesh(capPoleGeo, capPoleMat);
  capPole.position.y = 3.6;
  capGroup.add(capPole);

  group.add(capGroup);
  disposables.push(capRingGeo, capRingMat, capFillGeo, capFillMat, capPoleGeo, capPoleMat);

  scene.add(group);

  return {
    mapId,
    unbounded: mapId === 'highway',
    halfW,
    halfL,
    captureZone: { ...cfg.captureZone },
    group,
    obstacles,
    coverNodes,
    spawnPoints,
    scatteredSquadSpawns,
    playerSpawn,
    raycastMeshes,
    radarDish,
    whenReady,
    setCaptureVisual: (visible: boolean, owner: Team | null, progress: number) => {
      capGroup.visible = visible;
      if (!visible) return;
      const colorHex =
        owner === 'alpha'
          ? 0x38bdf8
          : owner === 'bravo'
            ? 0xef4444
            : progress > 0.12
              ? 0x7dd3fc
              : progress < -0.12
                ? 0xf87171
                : 0xe5a93c;
      capRingMat.color.setHex(colorHex);
      capFillMat.color.setHex(colorHex);
      capPoleMat.color.setHex(colorHex);
    },
    update: (dt: number, elapsed: number) => {
      if (radarDish) {
        radarDish.rotation.y += dt * 0.72;
      }
      if (capGroup.visible) {
        capRing.rotation.z += dt * 0.35;
      }
      const flares = group.userData.refineryFlares as
        | Array<{ outerFlame: THREE.Mesh; innerFlame: THREE.Mesh; phase: number }>
        | undefined;
      if (flares) {
        for (let i = 0; i < flares.length; i++) {
          const fl = flares[i];
          const t = elapsed * 11 + fl.phase;
          const pulse = 0.85 + Math.sin(t) * 0.2 + Math.cos(t * 1.7) * 0.12;
          fl.outerFlame.scale.set(0.92 + Math.sin(t * 1.3) * 0.1, pulse, 0.92 + Math.cos(t * 1.1) * 0.1);
          fl.innerFlame.scale.set(1.0, 0.82 + Math.cos(t * 2.1) * 0.25, 1.0);
        }
      }
    },
    dispose: () => {
      disposed = true;
      scene.remove(group);
      envTarget.dispose();
      disposables.forEach((d) => d.dispose());
    },
  };
}
