import * as THREE from 'three';
import { buildArena, type ArenaData } from './arena';
import { TacticalAudio } from './audio';
import { createProceduralTextures, type ProceduralTextureSet } from './textures';
import {
  createTroopVisual,
  loadMixedTroopTemplates,
  type NpcTacticalState,
  type TroopTemplateSet,
  type TroopVisual,
} from './troops';
import {
  DEFAULT_TEAM_SIZE,
  DIFFICULTY_CONFIGS,
  MATCH_TARGET_ROUNDS,
  MAX_TEAM_SIZE,
  MIN_TEAM_SIZE,
  MODE_CONFIGS,
  NY_TWELVE_SQUADS,
  SQUAD_SIZE,
  WEAPONS,
  WEAPON_ORDER,
  type Difficulty,
  type GameMode,
  type GamePhase,
  type HudSnapshot,
  type KillFeedItem,
  type MapId,
  type MatchStats,
  type ObstacleBox,
  type RoundSummary,
  type SquadOrder,
  type SquadStatus,
  type Team,
  type WeaponAmmoState,
  type WeaponId,
} from './types';
import { createWeaponViewRig, preloadWeaponPrototypes, type WeaponViewRig } from './weapons';
import type { NetRoomPlayer, NetRoomState, ServerEvent, StrikeSixNetClient } from './net';

interface RemotePlayerEntity {
  userId: string;
  username: string;
  team: Team;
  visual: TroopVisual;
  pos: THREE.Vector3;
  targetPos: THREE.Vector3;
  yaw: number;
  targetYaw: number;
  crouching: boolean;
  sprinting: boolean;
  weaponId: WeaponId;
  hp: number;
  maxHp: number;
  alive: boolean;
  lastTurnRate: number;
}

interface NpcEntity {
  id: string;
  name: string;
  team: Team;
  squadId: number;
  squadName: string;
  squadColorHex: number;
  squadColorCss: string;
  role: 'scout' | 'flank' | 'support';
  visual: TroopVisual;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  yaw: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  crouching: boolean;
  weaponId: WeaponId;
  mag: number;
  reloadTimer: number;
  fireCooldown: number;
  reactionTimer: number;
  strafeDir: number;
  strafeTimer: number;
  targetPos: THREE.Vector3;
  targetTimer: number;
  lastSeenEnemyPos: THREE.Vector3 | null;
  lastDamagedByPlayer: number;
  spottedTimer: number; // shows on radar briefly when firing/spotted
  homeSpawn: { x: number; z: number; role: 'scout' | 'flank' | 'support' };
  slotIndex: number;
  state: NpcTacticalState;
  stateTimer: number;
  coverPos: THREE.Vector3 | null;
  coverNormalX: number;
  coverNormalZ: number;
  inCover: boolean;
  lastTurnRate: number;
  respawnTimer: number;
}

interface TracerEffect {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
}

interface ParticleEffect {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  gravity: number;
}

interface ActiveGrenade {
  group: THREE.Group;
  ledMesh: THREE.Mesh;
  vel: THREE.Vector3;
  fuse: number;
  smokeAccum: number;
}

interface ExplosionSmokePuff {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  dirX: number;
  dirZ: number;
  rise: number;
  delay: number;
  baseScale: number;
}

interface ExplosionSpark {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vel: THREE.Vector3;
}

interface ExplosionEffect {
  group: THREE.Group;
  flashLight: THREE.PointLight;
  innerCore: THREE.Mesh;
  innerCoreMat: THREE.MeshBasicMaterial;
  fireball: THREE.Mesh;
  fireballMat: THREE.MeshBasicMaterial;
  shockwave: THREE.Mesh;
  shockwaveMat: THREE.MeshBasicMaterial;
  smokePuffs: ExplosionSmokePuff[];
  sparks: ExplosionSpark[];
  age: number;
  duration: number;
  active: boolean;
}

const PLAYER_EYE_STAND = 1.66;
const PLAYER_EYE_CROUCH = 1.12;
const PLAYER_RADIUS = 0.44;
const NPC_RADIUS = 0.42;

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function segmentBlockedByBox(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  box: ObstacleBox,
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  let tmin = 0;
  let tmax = 1;

  if (Math.abs(dx) < 1e-6) {
    if (ax < box.minX || ax > box.maxX) return false;
  } else {
    const inv = 1 / dx;
    let t1 = (box.minX - ax) * inv;
    let t2 = (box.maxX - ax) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return false;
  }

  if (Math.abs(dy) < 1e-6) {
    if (ay < box.minY || ay > box.maxY) return false;
  } else {
    const inv = 1 / dy;
    let t1 = (box.minY - ay) * inv;
    let t2 = (box.maxY - ay) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return false;
  }

  if (Math.abs(dz) < 1e-6) {
    if (az < box.minZ || az > box.maxZ) return false;
  } else {
    const inv = 1 / dz;
    let t1 = (box.minZ - az) * inv;
    let t2 = (box.maxZ - az) * inv;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return false;
  }

  return tmin >= 0 && tmin <= 1;
}

function resolveCircleObstacles(
  pos: THREE.Vector3,
  radius: number,
  obstacles: ObstacleBox[],
  halfW: number,
  halfL: number,
  clampBounds = true,
) {
  for (let i = 0; i < obstacles.length; i++) {
    const o = obstacles[i];
    if (o.maxY < 0.35) continue;
    const closestX = Math.max(o.minX, Math.min(pos.x, o.maxX));
    const closestZ = Math.max(o.minZ, Math.min(pos.z, o.maxZ));
    const dx = pos.x - closestX;
    const dz = pos.z - closestZ;
    const distSq = dx * dx + dz * dz;
    if (distSq < radius * radius) {
      if (distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const push = radius - dist;
        pos.x += (dx / dist) * push;
        pos.z += (dz / dist) * push;
      } else {
        // Inside box: push along shallowest axis
        const penLeft = Math.abs(pos.x - o.minX);
        const penRight = Math.abs(o.maxX - pos.x);
        const penTop = Math.abs(pos.z - o.minZ);
        const penBottom = Math.abs(o.maxZ - pos.z);
        const minPen = Math.min(penLeft, penRight, penTop, penBottom);
        if (minPen === penLeft) pos.x = o.minX - radius;
        else if (minPen === penRight) pos.x = o.maxX + radius;
        else if (minPen === penTop) pos.z = o.minZ - radius;
        else pos.z = o.maxZ + radius;
      }
    }
  }
  if (clampBounds) {
    pos.x = THREE.MathUtils.clamp(pos.x, -halfW + radius + 0.5, halfW - radius - 0.5);
    pos.z = THREE.MathUtils.clamp(pos.z, -halfL + radius + 0.5, halfL - radius - 0.5);
  }
}

export class StrikeSixEngine {
  private mountEl: HTMLElement;
  private radarCanvas: HTMLCanvasElement | null = null;
  private onHudUpdate: (snapshot: HudSnapshot) => void;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private textures: ProceduralTextureSet;
  private arena: ArenaData | null = null;
  private weaponRig: WeaponViewRig;
  private audio = new TacticalAudio();
  private isSoftwareGl: boolean;
  private frameId = 0;
  private disposed = false;
  private lastTime = 0;
  private elapsed = 0;
  private hudEmitAccum = 0;
  private contextLost = false;

  private raycaster = new THREE.Raycaster();
  private troopTemplates: TroopTemplateSet | null = null;
  private npcs: NpcEntity[] = [];
  private npcHitboxes: THREE.Object3D[] = [];
  private npcById = new Map<string, NpcEntity>();
  private modelLoaded = false;
  private modelError: string | null = null;

  // Online Multiplayer State
  private netClient: StrikeSixNetClient | null = null;
  private netUnsub: (() => void) | null = null;
  private onlineRoomCode: string | null = null;
  private onlineHostUserId: string | null = null;
  private onlineSelfUserId: string | null = null;
  private onlineTeam: Team = 'alpha';
  private onlineAlphaName = 'Alpha';
  private onlineBravoName = 'Bravo';
  private remotePlayers = new Map<string, RemotePlayerEntity>();
  private remoteHitboxes: THREE.Object3D[] = [];
  private netMoveAccum = 0;

  // VFX Pools
  private tracers: TracerEffect[] = [];
  private particles: ParticleEffect[] = [];
  private activeGrenades: ActiveGrenade[] = [];
  private explosions: ExplosionEffect[] = [];
  private tracerGeo = new THREE.CylinderGeometry(0.016, 0.016, 1, 5);
  private particleGeo = new THREE.BoxGeometry(0.08, 0.08, 0.08);
  private grenadeBodyGeo = new THREE.SphereGeometry(0.11, 10, 8);
  private grenadeCapGeo = new THREE.CylinderGeometry(0.045, 0.055, 0.06, 8);
  private grenadeLedGeo = new THREE.SphereGeometry(0.032, 6, 5);
  private grenadeMat = new THREE.MeshStandardMaterial({ color: 0x3b4d38, roughness: 0.55, metalness: 0.45 });
  private grenadeLedMat = new THREE.MeshBasicMaterial({ color: 0xff3b2f });
  private expSphereGeo = new THREE.SphereGeometry(1, 16, 12);
  private expRingGeo = new THREE.RingGeometry(0.62, 1.0, 32);
  private expSparkGeo = new THREE.BoxGeometry(0.06, 0.06, 0.48);

  // Game State
  private phase: GamePhase = 'title';
  private mapId: MapId = 'highway';
  private mode: GameMode = 'elimination';
  private difficulty: Difficulty = 'standard';
  private maxAniso = 4;
  private roundNumber = 1;
  private alphaRounds = 0;
  private bravoRounds = 0;
  private alphaScore = 0;
  private bravoScore = 0;
  private captureProgress = 0; // -1 bravo, 0 neutral, +1 alpha
  private captureOwner: Team | null = null;
  private playerRespawnTimer = 0;
  private timeRemaining = MODE_CONFIGS.elimination.durationSeconds;
  private squadOrder: SquadOrder = 'advance';
  private killFeed: KillFeedItem[] = [];
  private nextKillId = 1;
  private roundSummary: RoundSummary | null = null;
  private playerElimsThisRound = 0;
  private activeTeamCount = 2;
  private teamSize = DEFAULT_TEAM_SIZE;
  private mapLoading = false;
  private loadSeq = 0;
  private squadScores: number[] = new Array(12).fill(0);

  private stats: MatchStats = this.createEmptyStats();

  // Player State
  private playerPos = new THREE.Vector3(0, 0, 37);
  private playerVel = new THREE.Vector3();
  private playerYaw = 0;
  private playerPitch = 0;
  private playerOnGround = true;
  private playerAlive = true;
  private hp = 100;
  private maxHp = 100;
  private armor = 50;
  private maxArmor = 50;
  private grenades = 2;
  private maxGrenades = 2;
  private medkits = 2;
  private maxMedkits = 2;
  private weaponId: WeaponId = 'carbine';
  private ammo: Record<WeaponId, WeaponAmmoState> = this.createFullAmmo();
  private fireCooldown = 0;
  private reloading = false;
  private reloadTimer = 0;
  private recoilKickPitch = 0;
  private recoilKickYaw = 0;
  private ads = false;
  private firingHeld = false;
  private pointerLocked = false;
  private dragLooking = false;
  private lastDragX = 0;
  private lastDragY = 0;
  private hitmarkerSeq = 0;
  private hitmarkerHeadshot = false;
  private hitmarkerKill = false;
  private damageSeq = 0;
  private damageAngle = 0;
  private spectateTargetId: string | null = null;
  private keys = new Set<string>();
  private resizeObserver: ResizeObserver | null = null;

  // Mobile / Touch Virtual Controls State
  private touchMoveX = 0; // -1..1 (left/right)
  private touchMoveY = 0; // -1..1 (back/forward)
  private touchFiring = false;
  private touchAds = false;
  private touchCrouch = false;
  private touchJumpQueued = false;
  private invertY = false;

  // Sticky Target Lock-On & Camera Blast Shake
  private lockedTarget: { kind: 'npc' | 'remote'; id: string; prevX: number; prevZ: number; prevLatVel: number } | null = null;
  private manualAimImpulse = 0;
  private aimLocked = false;
  private cameraShake = 0;

  // Squad Formation Anchors (each 6-unit squad advances together in tactical formation)
  private squadAnchors: Record<Team, THREE.Vector3> = {
    alpha: new THREE.Vector3(0, 0, 22),
    bravo: new THREE.Vector3(0, 0, -22),
  };
  private formationTimer = 0;

  constructor(mountEl: HTMLElement, onHudUpdate: (snapshot: HudSnapshot) => void) {
    this.mountEl = mountEl;
    this.onHudUpdate = onHudUpdate;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.scene = new THREE.Scene();
    const width = Math.max(1, mountEl.clientWidth);
    const height = Math.max(1, mountEl.clientHeight);
    this.camera = new THREE.PerspectiveCamera(75, width / height, 0.08, 3600);
    this.scene.add(this.camera);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    mountEl.appendChild(this.renderer.domElement);

    this.maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createProceduralTextures(this.maxAniso);
    // Defer 3D map building/GLB download until the player starts a match; only load troops & weapons on boot
    this.scene.background = new THREE.Color(0x151412);
    this.camera.position.set(0, 10, 50);
    this.camera.lookAt(0, 3, -40);
    this.weaponRig = createWeaponViewRig(this.camera, this.textures);
    this.weaponRig.root.visible = false;

    this.initVfxPools();
    this.bindEvents();

    this.loadSquads();
    this.lastTime = performance.now();
    this.scheduleNextFrame();
    this.emitHud(true);
  }

  private createEmptyStats(): MatchStats {
    return {
      eliminations: 0,
      headshots: 0,
      assists: 0,
      damageDealt: 0,
      shotsFired: 0,
      shotsHit: 0,
      roundsWon: 0,
      roundsLost: 0,
      deaths: 0,
    };
  }

  private createFullAmmo(): Record<WeaponId, WeaponAmmoState> {
    return {
      carbine: { mag: WEAPONS.carbine.magSize, reserve: WEAPONS.carbine.reserveMax },
      shotgun: { mag: WEAPONS.shotgun.magSize, reserve: WEAPONS.shotgun.reserveMax },
      marksman: { mag: WEAPONS.marksman.magSize, reserve: WEAPONS.marksman.reserveMax },
    };
  }

  public setRadarCanvas(canvas: HTMLCanvasElement | null) {
    this.radarCanvas = canvas;
  }

  private async loadSquads() {
    const [templates] = await Promise.all([
      loadMixedTroopTemplates(),
      preloadWeaponPrototypes(),
    ]);
    if (this.disposed) return;
    this.troopTemplates = templates;
    this.modelLoaded = true;
    this.modelError =
      templates.classic.isFallback && templates.cod.isFallback
        ? 'Loaded tactical fallback rigs'
        : null;
    this.emitHud(true);
  }

  private clearActiveGrenades() {
    for (const g of this.activeGrenades) {
      this.scene.remove(g.group);
    }
    this.activeGrenades = [];
  }

  private clearSquadEntities() {
    for (const npc of this.npcs) {
      this.scene.remove(npc.visual.root);
      npc.visual.dispose?.();
    }
    this.npcs = [];
    this.npcHitboxes = [];
    this.npcById.clear();
    this.clearActiveGrenades();
  }

  private async ensureArenaLoaded(): Promise<ArenaData | null> {
    if (!this.arena || this.arena.mapId !== this.mapId) {
      if (this.arena) {
        this.arena.dispose();
        this.arena = null;
      }
      const nextArena = buildArena(
        this.scene,
        this.renderer,
        this.textures,
        this.isSoftwareGl,
        this.mapId,
        this.maxAniso,
      );
      this.arena = nextArena;
      if (!this.isSoftwareGl) {
        this.renderer.compile(this.scene, this.camera);
      }
      await nextArena.whenReady;
      if (this.disposed || this.arena !== nextArena) return null;
    } else {
      await this.arena.whenReady;
    }
    return this.arena;
  }

  private spawnSquadEntities(forceTeamSize?: number) {
    this.clearSquadEntities();

    if (!this.troopTemplates || !this.arena) return;
    const diff = DIFFICULTY_CONFIGS[this.difficulty];
    const perTeam = THREE.MathUtils.clamp(forceTeamSize ?? this.teamSize, MIN_TEAM_SIZE, MAX_TEAM_SIZE);
    this.squadScores = new Array(12).fill(0);

    const useScatteredTeams =
      !this.onlineRoomCode &&
      !!this.arena.scatteredSquadSpawns &&
      this.arena.scatteredSquadSpawns.length >= 12;

    if (useScatteredTeams && this.arena.scatteredSquadSpawns) {
      this.activeTeamCount = this.arena.scatteredSquadSpawns.length;
      for (const group of this.arena.scatteredSquadSpawns) {
        const faction = NY_TWELVE_SQUADS[group.squadId] ?? NY_TWELVE_SQUADS[1];
        const team: Team = group.squadId === 0 ? 'alpha' : 'bravo';
        // Squad 0 (Alpha): player + (perTeam - 1) AI allies = perTeam total; Rival squads 1..11: perTeam AI each
        const targetBots = group.squadId === 0 ? Math.max(0, perTeam - 1) : perTeam;
        const members = group.members.slice(0, targetBots);
        members.forEach((sp, i) => {
          const id = `sq${group.squadId}_${i + 1}`;
          const label = `${faction.name}-${i + 1}`;
          const wId: WeaponId =
            sp.role === 'support' ? 'marksman' : sp.role === 'scout' && i % 2 === 0 ? 'shotgun' : 'carbine';
          const visual = createTroopVisual(
            this.troopTemplates!.cod,
            team,
            id,
            this.textures,
            this.isSoftwareGl,
            faction.colorHex,
            wId,
          );
          const maxHp = group.squadId === 0 ? diff.allyHp : Math.round(diff.enemyHp * 0.92);
          const yaw = Math.atan2(-sp.x, -sp.z);

          const entity: NpcEntity = {
            id,
            name: label,
            team,
            squadId: faction.id,
            squadName: faction.name,
            squadColorHex: faction.colorHex,
            squadColorCss: faction.colorCss,
            role: sp.role,
            visual,
            pos: new THREE.Vector3(sp.x, 0, sp.z),
            vel: new THREE.Vector3(),
            yaw,
            hp: maxHp,
            maxHp,
            alive: true,
            crouching: false,
            weaponId: wId,
            mag: WEAPONS[wId].magSize,
            reloadTimer: 0,
            fireCooldown: 0.4 + Math.random() * 0.7,
            reactionTimer: 0,
            strafeDir: Math.random() > 0.5 ? 1 : -1,
            strafeTimer: 1 + Math.random() * 2,
            targetPos: new THREE.Vector3(sp.x, 0, sp.z),
            targetTimer: 0,
            lastSeenEnemyPos: null,
            lastDamagedByPlayer: -999,
            spottedTimer: 0,
            homeSpawn: sp,
            slotIndex: i,
            state: 'formation',
            stateTimer: 0.3 + Math.random() * 0.9,
            coverPos: null,
            coverNormalX: 0,
            coverNormalZ: sp.z > 0 ? -1 : 1,
            inCover: false,
            lastTurnRate: 0,
            respawnTimer: 0,
          };

          visual.root.position.copy(entity.pos);
          visual.bodyPivot.rotation.y = entity.yaw;
          this.scene.add(visual.root);
          this.npcs.push(entity);
          this.npcById.set(id, entity);
          this.npcHitboxes.push(visual.headHitbox, visual.bodyHitbox);
        });
      }
      return;
    }

    this.activeTeamCount = 2;
    const teams: Team[] = ['alpha', 'bravo'];
    for (const team of teams) {
      const spawns = this.arena.spawnPoints[team];
      const botCount = this.onlineRoomCode
        ? perTeam
        : team === 'alpha'
          ? Math.max(0, perTeam - 1)
          : perTeam;
      for (let i = 0; i < botCount && i < spawns.length; i++) {
        const sp = spawns[i];
        const id = `${team}_${i + 1}`;
        const label = team === 'alpha' ? `Alpha-${i + 1}` : `Bravo-${i + 1}`;
        const colorHex = team === 'alpha' ? 0x38bdf8 : 0xef4444;
        const colorCss = team === 'alpha' ? '#38bdf8' : '#ef4444';
        const wId: WeaponId =
          sp.role === 'support' ? 'marksman' : sp.role === 'scout' && i % 2 === 0 ? 'shotgun' : 'carbine';
        const visual = createTroopVisual(
          this.troopTemplates.cod,
          team,
          id,
          this.textures,
          this.isSoftwareGl,
          colorHex,
          wId,
        );
        const maxHp = team === 'alpha' ? diff.allyHp : diff.enemyHp;

        const entity: NpcEntity = {
          id,
          name: label,
          team,
          squadId: team === 'alpha' ? 0 : 1,
          squadName: team === 'alpha' ? 'Alpha' : 'Bravo',
          squadColorHex: colorHex,
          squadColorCss: colorCss,
          role: sp.role,
          visual,
          pos: new THREE.Vector3(sp.x, 0, sp.z),
          vel: new THREE.Vector3(),
          yaw: team === 'alpha' ? Math.PI : 0, // Alpha looks -Z (north), Bravo looks +Z (south)
          hp: maxHp,
          maxHp,
          alive: true,
          crouching: false,
          weaponId: wId,
          mag: WEAPONS[wId].magSize,
          reloadTimer: 0,
          fireCooldown: 0.4 + Math.random() * 0.6,
          reactionTimer: 0,
          strafeDir: Math.random() > 0.5 ? 1 : -1,
          strafeTimer: 1 + Math.random() * 2,
          targetPos: new THREE.Vector3(sp.x, 0, sp.z),
          targetTimer: 0,
          lastSeenEnemyPos: null,
          lastDamagedByPlayer: -999,
          spottedTimer: 0,
          homeSpawn: sp,
          slotIndex: i,
          state: 'formation',
          stateTimer: 0.4 + Math.random() * 0.8,
          coverPos: null,
          coverNormalX: 0,
          coverNormalZ: team === 'alpha' ? -1 : 1,
          inCover: false,
          lastTurnRate: 0,
          respawnTimer: 0,
        };

        visual.root.position.copy(entity.pos);
        visual.bodyPivot.rotation.y = entity.yaw;
        this.scene.add(visual.root);
        this.npcs.push(entity);
        this.npcById.set(id, entity);
        this.npcHitboxes.push(visual.headHitbox, visual.bodyHitbox);
      }
    }
  }

  private resetRoundEntities() {
    if (!this.arena) return;
    const diff = DIFFICULTY_CONFIGS[this.difficulty];
    this.squadScores = new Array(12).fill(0);
    for (const npc of this.npcs) {
      const sp = npc.homeSpawn;
      npc.pos.set(sp.x, 0, sp.z);
      npc.vel.set(0, 0, 0);
      npc.yaw = this.activeTeamCount > 2 ? Math.atan2(-sp.x, -sp.z) : npc.team === 'alpha' ? Math.PI : 0;
      npc.maxHp =
        npc.squadId === 0
          ? diff.allyHp
          : this.activeTeamCount > 2
            ? Math.round(diff.enemyHp * 0.9)
            : diff.enemyHp;
      npc.hp = npc.maxHp;
      npc.alive = true;
      npc.crouching = false;
      npc.mag = WEAPONS[npc.weaponId].magSize;
      npc.reloadTimer = 0;
      npc.fireCooldown = 0.5 + Math.random() * 0.5;
      npc.reactionTimer = 0;
      npc.targetPos.set(sp.x, 0, sp.z);
      npc.targetTimer = 0.2 + Math.random() * 0.6;
      npc.lastSeenEnemyPos = null;
      npc.lastDamagedByPlayer = -999;
      npc.spottedTimer = 0;
      npc.state = 'formation';
      npc.stateTimer = 0.2 + Math.random() * 0.6;
      npc.coverPos = null;
      npc.inCover = false;
      npc.lastTurnRate = 0;
      npc.respawnTimer = 0;
      npc.visual.deathProgress = 0;
      npc.visual.bodyPivot.rotation.set(0, npc.yaw, 0);
      npc.visual.bodyPivot.position.set(0, 0, 0);
      npc.visual.root.position.copy(npc.pos);
      npc.visual.setHpRatio(1, false);
    }
    this.squadAnchors.alpha.set(0, 0, this.arena.halfL * 0.45);
    this.squadAnchors.bravo.set(0, 0, -this.arena.halfL * 0.45);
    this.formationTimer = 0;
    this.captureProgress = 0;
    this.captureOwner = null;
    this.arena.setCaptureVisual(this.mode === 'domination', null, 0);

    this.resetPlayerToSpawn();
    this.timeRemaining = MODE_CONFIGS[this.mode].durationSeconds;
    this.playerElimsThisRound = 0;
    this.roundSummary = null;
    this.spectateTargetId = null;
  }

  private resetPlayerToSpawn() {
    if (!this.arena) return;
    if (this.onlineRoomCode && this.onlineTeam === 'bravo' && this.arena.spawnPoints.bravo.length > 0) {
      const sp = this.arena.spawnPoints.bravo[0];
      this.playerPos.set(sp.x, 0, sp.z);
      this.playerYaw = Math.PI; // Bravo spawns north looking south (+Z) toward Alpha
    } else {
      this.playerPos.set(this.arena.playerSpawn.x, 0, this.arena.playerSpawn.z);
      this.playerYaw = this.arena.playerSpawn.yaw;
    }
    this.playerVel.set(0, 0, 0);
    this.playerPitch = 0;
    this.playerOnGround = true;
    this.playerAlive = true;
    this.hp = this.maxHp;
    this.armor = this.maxArmor;
    this.grenades = this.maxGrenades;
    this.medkits = this.maxMedkits;
    this.ammo = this.createFullAmmo();
    this.reloading = false;
    this.reloadTimer = 0;
    this.fireCooldown = 0;
    this.ads = false;
    this.firingHeld = false;
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchFiring = false;
    this.touchAds = false;
    this.touchCrouch = false;
    this.touchJumpQueued = false;
    this.recoilKickPitch = 0;
    this.recoilKickYaw = 0;
    this.lockedTarget = null;
    this.aimLocked = false;
    this.manualAimImpulse = 0;
    this.cameraShake = 0;
    this.playerRespawnTimer = 0;
    this.weaponRig.setActiveWeapon(this.weaponId);
  }

  private initVfxPools() {
    for (let i = 0; i < 40; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffdf8c,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.tracerGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.tracers.push({ mesh, mat, life: 0, maxLife: 0.14 });
    }

    for (let i = 0; i < 120; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xd8c3a5,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.particleGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.particles.push({ mesh, mat, vel: new THREE.Vector3(), life: 0, maxLife: 0.45, gravity: 9.8 });
    }

    for (let i = 0; i < 5; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const flashLight = new THREE.PointLight(0xff9b3d, 0, 26, 1.8);
      flashLight.position.y = 0.7;
      group.add(flashLight);

      const innerCoreMat = new THREE.MeshBasicMaterial({
        color: 0xfff6d6,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const innerCore = new THREE.Mesh(this.expSphereGeo, innerCoreMat);
      innerCore.position.y = 0.45;
      group.add(innerCore);

      const fireballMat = new THREE.MeshBasicMaterial({
        color: 0xff7b1c,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const fireball = new THREE.Mesh(this.expSphereGeo, fireballMat);
      fireball.position.y = 0.55;
      group.add(fireball);

      const shockwaveMat = new THREE.MeshBasicMaterial({
        color: 0xffcc70,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const shockwave = new THREE.Mesh(this.expRingGeo, shockwaveMat);
      shockwave.rotation.x = -Math.PI / 2;
      shockwave.position.y = 0.08;
      group.add(shockwave);

      const smokePuffs: ExplosionSmokePuff[] = [];
      for (let s = 0; s < 6; s++) {
        const ang = (s / 6) * Math.PI * 2 + (s % 2) * 0.35;
        const smMat = new THREE.MeshBasicMaterial({
          color: s % 2 === 0 ? 0x2f2d2a : 0x4b4640,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        });
        const smMesh = new THREE.Mesh(this.expSphereGeo, smMat);
        group.add(smMesh);
        smokePuffs.push({
          mesh: smMesh,
          mat: smMat,
          dirX: Math.cos(ang) * (0.45 + (s % 3) * 0.3),
          dirZ: Math.sin(ang) * (0.45 + (s % 3) * 0.3),
          rise: 2.8 + (s % 3) * 1.15,
          delay: s * 0.025,
          baseScale: 1.05 + (s % 2) * 0.45,
        });
      }

      const sparks: ExplosionSpark[] = [];
      for (let k = 0; k < 12; k++) {
        const spMat = new THREE.MeshBasicMaterial({
          color: k % 2 === 0 ? 0xffe07d : 0xff7a1a,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        });
        const spMesh = new THREE.Mesh(this.expSparkGeo, spMat);
        group.add(spMesh);
        sparks.push({ mesh: spMesh, mat: spMat, vel: new THREE.Vector3() });
      }

      this.scene.add(group);
      this.explosions.push({
        group,
        flashLight,
        innerCore,
        innerCoreMat,
        fireball,
        fireballMat,
        shockwave,
        shockwaveMat,
        smokePuffs,
        sparks,
        age: 0,
        duration: 1.45,
        active: false,
      });
    }
  }

  private spawnTracer(from: THREE.Vector3, to: THREE.Vector3, colorHex = 0xffdd88, duration = 0.11) {
    const slot = this.tracers.find((t) => t.life <= 0);
    if (!slot) return;
    _v1.subVectors(to, from);
    const len = Math.max(0.2, _v1.length());
    slot.mesh.position.copy(from).addScaledVector(_v1, 0.5);
    slot.mesh.scale.set(1, len, 1);
    _v1.normalize();
    _quat.setFromUnitVectors(_up, _v1);
    slot.mesh.quaternion.copy(_quat);
    slot.mat.color.setHex(colorHex);
    slot.mat.opacity = 0.85;
    slot.mesh.visible = true;
    slot.life = duration;
    slot.maxLife = duration;
  }

  private spawnBurst(point: THREE.Vector3, colorHex: number, count: number, speed = 4.2) {
    let spawned = 0;
    for (let i = 0; i < this.particles.length && spawned < count; i++) {
      const p = this.particles[i];
      if (p.life > 0) continue;
      p.mesh.position.copy(point);
      p.vel.set(
        (Math.random() - 0.5) * speed * 1.4,
        1.2 + Math.random() * speed,
        (Math.random() - 0.5) * speed * 1.4,
      );
      const s = 0.55 + Math.random() * 0.9;
      p.mesh.scale.setScalar(s);
      p.mat.color.setHex(colorHex);
      p.mat.opacity = 0.95;
      p.mesh.visible = true;
      p.life = 0.25 + Math.random() * 0.35;
      p.maxLife = p.life;
      p.gravity = colorHex === 0xd2b890 ? 5.5 : 10.5;
      spawned++;
    }
  }

  // === Public Actions ===
  public async startMatch(difficulty?: Difficulty) {
    this.audio.unlock();
    if (difficulty) this.difficulty = difficulty;
    const seq = ++this.loadSeq;
    this.mapLoading = true;
    this.requestPointerLock();
    this.emitHud(true);

    const arena = await this.ensureArenaLoaded();
    if (this.disposed || seq !== this.loadSeq || !arena) {
      this.mapLoading = false;
      this.emitHud(true);
      return;
    }

    if (!this.troopTemplates) {
      await this.loadSquads();
      if (this.disposed || seq !== this.loadSeq) return;
    }

    this.roundNumber = 1;
    this.alphaRounds = 0;
    this.bravoRounds = 0;
    this.alphaScore = 0;
    this.bravoScore = 0;
    this.captureProgress = 0;
    this.captureOwner = null;
    this.killFeed = [];
    this.stats = this.createEmptyStats();
    this.squadOrder = 'advance';
    this.spawnSquadEntities();
    this.resetRoundEntities();
    this.mapLoading = false;
    this.phase = 'playing';
    this.weaponRig.root.visible = true;
    this.requestPointerLock();
    this.emitHud(true);
  }

  public async startOnlineMatch(netClient: StrikeSixNetClient, room: NetRoomState, selfUserId: string) {
    this.audio.unlock();
    const seq = ++this.loadSeq;
    this.detachOnlineSession();
    this.netClient = netClient;
    this.onlineRoomCode = room.code;
    this.onlineHostUserId = room.hostUserId;
    this.onlineSelfUserId = selfUserId;
    this.onlineAlphaName = room.alphaName || 'Alpha';
    this.onlineBravoName = room.bravoName || 'Bravo';
    this.teamSize = THREE.MathUtils.clamp(room.teamSize ?? MAX_TEAM_SIZE, MIN_TEAM_SIZE, MAX_TEAM_SIZE);

    const selfEntry = room.players.find((p) => p.userId === selfUserId);
    this.onlineTeam = selfEntry?.team ?? 'alpha';
    this.mapId = room.mapId;
    this.mode = room.mode;
    this.mapLoading = true;
    this.requestPointerLock();
    this.emitHud(true);

    const arena = await this.ensureArenaLoaded();
    if (this.disposed || seq !== this.loadSeq || !arena) {
      this.mapLoading = false;
      this.emitHud(true);
      return;
    }

    if (!this.troopTemplates) {
      await this.loadSquads();
      if (this.disposed || seq !== this.loadSeq) return;
    }

    // Spawn 2-team 6-slot pool so applyOnlineNpcFill dynamically scales bots to match room.teamSize
    this.spawnSquadEntities(MAX_TEAM_SIZE);
    this.roundNumber = 1;
    this.alphaRounds = 0;
    this.bravoRounds = 0;
    this.alphaScore = room.alphaScore;
    this.bravoScore = room.bravoScore;
    this.captureProgress = 0;
    this.captureOwner = null;
    this.killFeed = [];
    this.stats = this.createEmptyStats();
    this.squadOrder = 'advance';
    this.resetRoundEntities();
    this.applyOnlineNpcFill(room);

    if (selfEntry) {
      this.playerPos.set(selfEntry.x, selfEntry.y, selfEntry.z);
      this.playerYaw = selfEntry.yaw;
    }

    for (const p of room.players) {
      if (p.userId !== selfUserId) {
        this.upsertRemotePlayer(p);
      }
    }

    this.netUnsub = netClient.onEvent((ev) => this.handleNetEvent(ev));
    this.mapLoading = false;
    this.phase = 'playing';
    this.weaponRig.root.visible = true;
    this.requestPointerLock();
    this.emitHud(true);
  }

  public leaveOnlineMatch() {
    this.detachOnlineSession();
    this.returnToTitle();
  }

  private detachOnlineSession() {
    if (this.netUnsub) {
      this.netUnsub();
      this.netUnsub = null;
    }
    this.netClient = null;
    this.onlineRoomCode = null;
    this.onlineHostUserId = null;
    this.onlineSelfUserId = null;
    this.onlineTeam = 'alpha';
    this.onlineAlphaName = 'Alpha';
    this.onlineBravoName = 'Bravo';
    for (const rp of this.remotePlayers.values()) {
      this.scene.remove(rp.visual.root);
      rp.visual.dispose?.();
    }
    this.remotePlayers.clear();
    this.remoteHitboxes = [];
  }

  private upsertRemotePlayer(p: NetRoomPlayer) {
    if (!this.troopTemplates) return;
    const existing = this.remotePlayers.get(p.userId);
    if (existing) {
      existing.targetPos.set(p.x, p.y, p.z);
      existing.targetYaw = p.yaw;
      existing.crouching = p.crouching;
      existing.sprinting = p.sprinting;
      if (existing.weaponId !== p.weaponId) {
        existing.weaponId = p.weaponId;
        existing.visual.setWeaponModel(p.weaponId);
      }
      existing.hp = p.hp;
      existing.alive = p.alive;
      existing.visual.root.visible = p.alive;
      existing.visual.setHpRatio(p.hp / Math.max(1, p.maxHp), p.alive && p.hp < p.maxHp);
      return;
    }
    const visual = createTroopVisual(
      this.troopTemplates.cod,
      p.team,
      p.userId,
      this.textures,
      this.isSoftwareGl,
      undefined,
      p.weaponId,
      p.username,
    );
    visual.root.position.set(p.x, p.y, p.z);
    // Remote camera yaw=0 looks -Z whereas cod_troop faces +Z; offset by PI so soldier always faces front
    visual.bodyPivot.rotation.y = p.yaw + Math.PI;
    for (const hb of [visual.headHitbox, visual.bodyHitbox]) {
      hb.userData.isRemotePlayer = true;
      hb.userData.remoteUserId = p.userId;
      hb.userData.team = p.team;
      this.remoteHitboxes.push(hb);
    }
    visual.root.visible = p.alive;
    this.scene.add(visual.root);
    this.remotePlayers.set(p.userId, {
      userId: p.userId,
      username: p.username,
      team: p.team,
      visual,
      pos: new THREE.Vector3(p.x, p.y, p.z),
      targetPos: new THREE.Vector3(p.x, p.y, p.z),
      yaw: p.yaw,
      targetYaw: p.yaw,
      crouching: p.crouching,
      sprinting: p.sprinting,
      weaponId: p.weaponId,
      hp: p.hp,
      maxHp: p.maxHp,
      alive: p.alive,
      lastTurnRate: 0,
    });
  }

  private removeRemotePlayer(userId: string) {
    const rp = this.remotePlayers.get(userId);
    if (!rp) return;
    this.scene.remove(rp.visual.root);
    rp.visual.dispose?.();
    this.remoteHitboxes = this.remoteHitboxes.filter((hb) => hb.userData.remoteUserId !== userId);
    this.remotePlayers.delete(userId);
  }

  private applyOnlineNpcFill(room: NetRoomState) {
    const alphaHumans = room.players.filter((p) => p.team === 'alpha').length;
    const bravoHumans = room.players.filter((p) => p.team === 'bravo').length;
    // Fill every vacant slot up to the room's chosen teamSize (1..6), scaling higher if extra humans sit on a side
    const desired = THREE.MathUtils.clamp(room.teamSize ?? this.teamSize, MIN_TEAM_SIZE, MAX_TEAM_SIZE);
    this.teamSize = desired;
    const targetPerTeam = Math.min(MAX_TEAM_SIZE, Math.max(desired, alphaHumans, bravoHumans));
    const alphaBotsNeeded = Math.max(0, targetPerTeam - alphaHumans);
    const bravoBotsNeeded = Math.max(0, targetPerTeam - bravoHumans);

    let alphaAssigned = 0;
    let bravoAssigned = 0;
    for (const npc of this.npcs) {
      if (npc.team === 'alpha') {
        const keep = alphaAssigned < alphaBotsNeeded;
        alphaAssigned += 1;
        if (!keep) {
          npc.alive = false;
          npc.respawnTimer = 0;
          npc.visual.root.visible = false;
          npc.visual.setHpRatio(0, false);
        }
      } else {
        const keep = bravoAssigned < bravoBotsNeeded;
        bravoAssigned += 1;
        if (!keep) {
          npc.alive = false;
          npc.respawnTimer = 0;
          npc.visual.root.visible = false;
          npc.visual.setHpRatio(0, false);
        }
      }
    }
  }

  private handleNetEvent(ev: ServerEvent) {
    if (!this.onlineRoomCode) return;
    if (ev.type === 'room:state') {
      this.onlineAlphaName = ev.room.alphaName || 'Alpha';
      this.onlineBravoName = ev.room.bravoName || 'Bravo';
      this.applyOnlineNpcFill(ev.room);
      this.emitHud(true);
    } else if (ev.type === 'player:joined') {
      if (ev.player.userId !== this.onlineSelfUserId) {
        this.upsertRemotePlayer(ev.player);
      }
      this.onlineHostUserId = ev.room.hostUserId;
      this.onlineAlphaName = ev.room.alphaName || 'Alpha';
      this.onlineBravoName = ev.room.bravoName || 'Bravo';
      this.applyOnlineNpcFill(ev.room);
    } else if (ev.type === 'player:left') {
      this.removeRemotePlayer(ev.userId);
      this.onlineHostUserId = ev.room.hostUserId;
      this.applyOnlineNpcFill(ev.room);
    } else if (ev.type === 'player:moved') {
      const rp = this.remotePlayers.get(ev.userId);
      if (!rp) return;
      rp.targetPos.set(ev.x, ev.y, ev.z);
      rp.targetYaw = ev.yaw;
      rp.crouching = ev.crouching;
      rp.sprinting = ev.sprinting;
      if (rp.weaponId !== ev.weaponId) {
        rp.weaponId = ev.weaponId;
        rp.visual.setWeaponModel(ev.weaponId);
      }
    } else if (ev.type === 'player:fired') {
      const rp = this.remotePlayers.get(ev.userId);
      rp?.visual.triggerMuzzleFlash();
      const origin = new THREE.Vector3(ev.ox, ev.oy, ev.oz);
      const target = new THREE.Vector3(ev.tx, ev.ty, ev.tz);
      this.spawnTracer(origin, target, 0xffd08a, 0.09);
      const dist = origin.distanceTo(this.camera.position);
      this.audio.playGunshot(ev.weaponId, Math.max(0.08, 1 - dist / 90), dist);
    } else if (ev.type === 'player:damaged') {
      if (this.mode === 'tdm') {
        this.alphaScore = ev.alphaScore;
        this.bravoScore = ev.bravoScore;
      }
      if (ev.targetUserId === this.onlineSelfUserId) {
        this.hp = Math.max(0, ev.targetHp);
        this.damageSeq += 1;
        this.audio.playDamageTaken();
        if (ev.killed) {
          this.playerAlive = false;
          this.playerRespawnTimer = MODE_CONFIGS[this.mode].respawns ? MODE_CONFIGS[this.mode].respawnDelay : 0;
          this.ads = false;
          this.firingHeld = false;
          this.touchFiring = false;
          this.weaponRig.root.visible = false;
          this.stats.deaths += 1;
        }
      } else {
        const rp = this.remotePlayers.get(ev.targetUserId);
        if (rp) {
          rp.hp = ev.targetHp;
          rp.alive = !ev.killed;
          rp.visual.triggerHitFlash();
          rp.visual.root.visible = rp.alive;
          rp.visual.setHpRatio(rp.hp / Math.max(1, rp.maxHp), rp.alive && rp.hp < rp.maxHp);
        }
      }
      if (ev.killed) {
        this.pushKillFeed(
          ev.attackerName,
          ev.attackerTeam,
          ev.targetUserId === this.onlineSelfUserId ? 'You' : ev.targetName,
          ev.targetTeam,
          WEAPONS[ev.weaponId]?.shortName ?? 'Rifle',
          ev.headshot,
        );
      }
      this.emitHud(true);
    } else if (ev.type === 'player:respawned') {
      const rp = this.remotePlayers.get(ev.userId);
      if (rp) {
        rp.alive = true;
        rp.hp = ev.hp;
        rp.pos.set(ev.x, ev.y, ev.z);
        rp.targetPos.set(ev.x, ev.y, ev.z);
        rp.yaw = ev.yaw;
        rp.targetYaw = ev.yaw;
        rp.visual.root.position.set(ev.x, ev.y, ev.z);
        rp.visual.bodyPivot.rotation.y = ev.yaw + Math.PI;
        rp.visual.root.visible = true;
        rp.visual.setHpRatio(1, false);
      }
    } else if (ev.type === 'match:ended') {
      this.alphaScore = ev.alphaScore;
      this.bravoScore = ev.bravoScore;
      if (this.phase === 'playing') {
        this.endRound(ev.winnerTeam, ev.reason);
      }
    }
  }

  private updateRemotePlayers(dt: number) {
    for (const rp of this.remotePlayers.values()) {
      if (!rp.alive) {
        rp.visual.root.visible = false;
        continue;
      }
      rp.visual.root.visible = true;
      const prevX = rp.pos.x;
      const prevZ = rp.pos.z;
      rp.pos.lerp(rp.targetPos, Math.min(1, dt * 12));
      const dYaw = Math.atan2(Math.sin(rp.targetYaw - rp.yaw), Math.cos(rp.targetYaw - rp.yaw));
      const stepYaw = dYaw * Math.min(1, dt * 12);
      rp.yaw += stepYaw;
      rp.lastTurnRate = THREE.MathUtils.damp(rp.lastTurnRate, stepYaw / Math.max(0.001, dt), 8, dt);

      const vx = (rp.pos.x - prevX) / Math.max(0.001, dt);
      const vz = (rp.pos.z - prevZ) / Math.max(0.001, dt);
      const speed = Math.hypot(vx, vz);
      const rightDot = vx * Math.cos(rp.yaw) - vz * Math.sin(rp.yaw);
      const strafeLean = THREE.MathUtils.clamp(rightDot / 4.8, -1, 1);

      rp.visual.root.position.copy(rp.pos);
      rp.visual.updateAnimation(
        dt,
        this.elapsed,
        true,
        speed,
        rp.yaw + Math.PI,
        rp.crouching,
        false,
        rp.lastTurnRate,
        strafeLean,
      );
      if (rp.visual.hpBarGroup.visible) {
        rp.visual.hpBarGroup.lookAt(this.camera.position);
      }
    }
  }

  public nextRound() {
    this.audio.unlock();
    if (this.phase === 'matchEnd') {
      void this.startMatch(this.difficulty);
      return;
    }
    this.roundNumber += 1;
    this.resetRoundEntities();
    this.phase = 'playing';
    this.weaponRig.root.visible = true;
    this.requestPointerLock();
    this.emitHud(true);
  }

  public resumeGame() {
    this.audio.unlock();
    if (this.phase !== 'paused') return;
    this.phase = 'playing';
    this.weaponRig.root.visible = this.playerAlive;
    this.requestPointerLock();
    this.emitHud(true);
  }

  public pauseGame() {
    if (this.phase !== 'playing') return;
    this.phase = 'paused';
    this.firingHeld = false;
    this.touchFiring = false;
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchAds = false;
    this.ads = false;
    this.keys.clear();
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock();
    }
    this.emitHud(true);
  }

  public returnToTitle() {
    this.loadSeq += 1;
    this.mapLoading = false;
    this.phase = 'title';
    this.firingHeld = false;
    this.touchFiring = false;
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchAds = false;
    this.touchCrouch = false;
    this.ads = false;
    this.lockedTarget = null;
    this.aimLocked = false;
    this.cameraShake = 0;
    this.keys.clear();
    this.weaponRig.root.visible = false;
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock();
    }
    // Dispose 3D arena when returning to title so only the selected stock image shows until match start
    this.clearSquadEntities();
    if (this.arena) {
      this.arena.dispose();
      this.arena = null;
    }
    this.scene.background = new THREE.Color(0x151412);
    this.scene.fog = null;
    this.emitHud(true);
  }

  public setDifficulty(diff: Difficulty) {
    this.difficulty = diff;
    if (this.phase === 'title') {
      this.resetRoundEntities();
    }
    this.emitHud(true);
  }

  public setTeamSize(size: number) {
    const clamped = Math.round(THREE.MathUtils.clamp(size, MIN_TEAM_SIZE, MAX_TEAM_SIZE));
    if (this.teamSize === clamped) return;
    this.teamSize = clamped;
    this.emitHud(true);
  }

  public setMap(mapId: MapId) {
    if (this.mapId === mapId) return;
    this.mapId = mapId;
    this.emitHud(true);
  }

  public setMode(mode: GameMode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.arena?.setCaptureVisual(this.mode === 'domination', null, 0);
    this.timeRemaining = MODE_CONFIGS[this.mode].durationSeconds;
    this.emitHud(true);
  }

  public selectWeapon(id: WeaponId) {
    if (this.weaponId === id || !this.playerAlive) return;
    this.weaponId = id;
    this.reloading = false;
    this.reloadTimer = 0;
    this.ads = false;
    this.weaponRig.setActiveWeapon(id);
    this.audio.playWeaponSwap();
    this.emitHud(true);
  }

  public setSquadOrder(order: SquadOrder) {
    this.squadOrder = order;
    this.audio.playOrderChime();
    for (const npc of this.npcs) {
      if (npc.team === 'alpha' && npc.alive) {
        npc.targetTimer = 0; // immediately re-evaluate waypoint
      }
    }
    this.emitHud(true);
  }

  public toggleMute() {
    this.audio.unlock();
    this.audio.toggleMute();
    this.emitHud(true);
  }

  // === Mobile / Touch Control API ===
  public setTouchMove(x: number, y: number) {
    this.touchMoveX = THREE.MathUtils.clamp(x, -1, 1);
    this.touchMoveY = THREE.MathUtils.clamp(y, -1, 1);
  }

  public addTouchAimDelta(dx: number, dy: number) {
    if (this.phase !== 'playing' || !this.playerAlive) return;
    const sens = this.ads ? 0.0034 : 0.0056;
    const ySign = this.invertY ? -1 : 1;
    this.playerYaw -= dx * sens;
    this.playerPitch = THREE.MathUtils.clamp(
      this.playerPitch - dy * sens * ySign,
      -1.32,
      1.32,
    );
    this.manualAimImpulse = Math.min(1.5, this.manualAimImpulse + Math.hypot(dx, dy) * 0.011);
    this.weaponRig.addLookSway(dx * 0.9, dy * 0.9 * ySign);
  }

  public setTouchFiring(active: boolean) {
    this.audio.unlock();
    this.touchFiring = active;
    if (active && this.phase === 'playing' && this.playerAlive) {
      this.tryPlayerShoot();
    }
  }

  public setTouchAds(active: boolean) {
    this.audio.unlock();
    this.touchAds = active;
    this.ads = active;
    this.emitHud(true);
  }

  public setTouchCrouch(active: boolean) {
    this.touchCrouch = active;
    this.emitHud(true);
  }

  public triggerTouchJump() {
    this.audio.unlock();
    this.touchJumpQueued = true;
  }

  public triggerTouchReload() {
    this.audio.unlock();
    this.startReload();
  }

  public triggerThrowGrenade() {
    this.audio.unlock();
    if (this.phase !== 'playing' || !this.playerAlive || this.grenades <= 0) return;
    this.grenades -= 1;
    this.audio.playGrenadeThrow();

    const group = new THREE.Group();
    const body = new THREE.Mesh(this.grenadeBodyGeo, this.grenadeMat);
    const cap = new THREE.Mesh(this.grenadeCapGeo, this.grenadeMat);
    cap.position.y = 0.11;
    const ledMesh = new THREE.Mesh(this.grenadeLedGeo, this.grenadeLedMat);
    ledMesh.position.set(0.055, 0.125, 0);
    group.add(body, cap, ledMesh);

    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    const spawnPos = this.camera.position.clone().addScaledVector(dir, 0.75);
    spawnPos.y = Math.max(0.4, spawnPos.y - 0.12);
    group.position.copy(spawnPos);
    this.scene.add(group);

    const vel = dir.multiplyScalar(17.5);
    vel.y += 4.2;
    this.activeGrenades.push({ group, ledMesh, vel, fuse: 1.55, smokeAccum: 0 });
    this.emitHud(true);
  }

  public triggerUseMedkit() {
    this.audio.unlock();
    if (this.phase !== 'playing' || !this.playerAlive || this.medkits <= 0 || this.hp >= this.maxHp) return;
    this.medkits -= 1;
    this.hp = Math.min(this.maxHp, this.hp + 50);
    this.audio.playHeal();
    this.emitHud(true);
  }

  public toggleInvertY() {
    this.invertY = !this.invertY;
    this.emitHud(true);
  }

  public skipSpectateRound() {
    if (this.phase !== 'playing' || this.playerAlive) return;
    // Fast-resolve remaining round based on surviving troop counts
    const alphaAlive = this.countAlive('alpha');
    const bravoAlive = this.countAlive('bravo');
    const winner: Team = alphaAlive >= bravoAlive ? 'alpha' : 'bravo';
    this.endRound(winner, 'Round resolved');
  }

  public requestPointerLock() {
    try {
      if (this.renderer.domElement.requestPointerLock) {
        this.renderer.domElement.requestPointerLock();
      }
    } catch {
      // Fallback click-drag aiming remains active
    }
  }

  // === Event Binding ===
  private onResize = () => {
    const w = Math.max(1, this.mountEl.clientWidth);
    const h = Math.max(1, this.mountEl.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      e.preventDefault();
    }
    this.keys.add(e.code);

    if (e.code === 'KeyM') {
      this.toggleMute();
      return;
    }

    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (this.phase === 'playing') {
        this.pauseGame();
      } else if (this.phase === 'paused') {
        this.resumeGame();
      }
      return;
    }

    if (this.phase !== 'playing') return;

    if (e.code === 'Digit1') this.selectWeapon('carbine');
    else if (e.code === 'Digit2') this.selectWeapon('shotgun');
    else if (e.code === 'Digit3') this.selectWeapon('marksman');
    else if (e.code === 'KeyR') this.startReload();
    else if (e.code === 'KeyG') this.triggerThrowGrenade();
    else if (e.code === 'KeyH') this.triggerUseMedkit();
    else if (e.code === 'KeyZ') this.setSquadOrder('advance');
    else if (e.code === 'KeyX') this.setSquadOrder('hold');
    else if (e.code === 'KeyC') this.setSquadOrder('regroup');
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private onMouseMove = (e: MouseEvent) => {
    if (this.phase !== 'playing') return;
    const sens = this.ads ? 0.00125 : 0.0022;
    const ySign = this.invertY ? -1 : 1;
    if (this.pointerLocked) {
      this.playerYaw -= e.movementX * sens;
      this.playerPitch = THREE.MathUtils.clamp(
        this.playerPitch - e.movementY * sens * ySign,
        -1.32,
        1.32,
      );
      this.manualAimImpulse = Math.min(1.5, this.manualAimImpulse + Math.hypot(e.movementX, e.movementY) * 0.0085);
      this.weaponRig.addLookSway(e.movementX, e.movementY * ySign);
    } else if (this.dragLooking) {
      const dx = e.clientX - this.lastDragX;
      const dy = e.clientY - this.lastDragY;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
      this.playerYaw -= dx * sens * 1.4;
      this.playerPitch = THREE.MathUtils.clamp(this.playerPitch - dy * sens * 1.4 * ySign, -1.32, 1.32);
      this.manualAimImpulse = Math.min(1.5, this.manualAimImpulse + Math.hypot(dx, dy) * 0.01);
      this.weaponRig.addLookSway(dx * 1.2, dy * 1.2 * ySign);
    }
  };

  private onMouseDown = (e: MouseEvent) => {
    if (this.phase !== 'playing') return;
    if (e.target !== this.renderer.domElement) return;
    this.audio.unlock();

    if (!this.pointerLocked) {
      this.requestPointerLock();
      this.dragLooking = true;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
    }

    if (e.button === 0) {
      this.firingHeld = true;
      if (this.playerAlive) {
        this.tryPlayerShoot();
      }
    } else if (e.button === 2) {
      this.ads = true;
    }
  };

  private onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) {
      this.firingHeld = false;
      this.dragLooking = false;
    } else if (e.button === 2) {
      this.ads = false;
    }
  };

  private onWheel = (e: WheelEvent) => {
    if (this.phase !== 'playing' || !this.playerAlive) return;
    const idx = WEAPON_ORDER.indexOf(this.weaponId);
    const next = (idx + (e.deltaY > 0 ? 1 : -1) + WEAPON_ORDER.length) % WEAPON_ORDER.length;
    this.selectWeapon(WEAPON_ORDER[next]);
  };

  private onContextMenu = (e: MouseEvent) => {
    if (this.phase === 'playing') {
      e.preventDefault();
    }
  };

  private onPointerLockChange = () => {
    this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
    this.emitHud(true);
  };

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
  };

  private onContextRestored = () => {
    this.contextLost = false;
  };

  private bindEvents() {
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    const canvas = this.renderer.domElement;
    canvas.addEventListener('mousedown', this.onMouseDown);
    canvas.addEventListener('contextmenu', this.onContextMenu);
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(this.onResize);
      this.resizeObserver.observe(this.mountEl);
    }
  }

  // === Player Actions ===
  private startReload() {
    if (!this.playerAlive || this.reloading) return;
    const spec = WEAPONS[this.weaponId];
    const st = this.ammo[this.weaponId];
    if (st.mag >= spec.magSize || st.reserve <= 0) return;
    this.reloading = true;
    this.reloadTimer = spec.reloadTime;
    this.ads = false;
    this.audio.playReloadSound(this.weaponId);
    this.emitHud(true);
  }

  private tryPlayerShoot() {
    if (!this.playerAlive || this.reloading || this.fireCooldown > 0) return;
    const spec = WEAPONS[this.weaponId];
    const st = this.ammo[this.weaponId];
    if (st.mag <= 0) {
      this.startReload();
      return;
    }

    st.mag -= 1;
    this.fireCooldown = 1 / spec.fireRate;
    this.stats.shotsFired += 1;
    this.weaponRig.triggerShot(this.weaponId);
    this.audio.playGunshot(this.weaponId, 0.92, 0);

    // Recoil kick
    this.recoilKickPitch += spec.recoilPitch * (this.ads ? 0.68 : 1);
    this.recoilKickYaw += (Math.random() - 0.5) * 2 * spec.recoilYaw * (this.ads ? 0.55 : 1);

    const speedRatio = Math.min(1, Math.hypot(this.playerVel.x, this.playerVel.z) / 8);
    const spread = (this.ads ? spec.spreadAds : spec.spreadHip) * (1 + speedRatio * (spec.moveSpreadMult - 1));

    const muzzlePos = this.weaponRig.getMuzzleWorldPosition(_v2);
    let anyHit = false;
    let anyHeadshot = false;
    let anyKill = false;

    for (let p = 0; p < spec.pellets; p++) {
      const sx = (Math.random() - 0.5) * spread * 2;
      const sy = (Math.random() - 0.5) * spread * 2;
      this.raycaster.setFromCamera(new THREE.Vector2(sx, sy), this.camera);
      this.raycaster.far = spec.range;

      // Intersect enemy NPC hitboxes, remote online player hitboxes, & world geometry
      const enemyTeam: Team = this.onlineTeam === 'bravo' ? 'alpha' : 'bravo';
      const combinedHitboxes =
        this.remoteHitboxes.length > 0 ? this.npcHitboxes.concat(this.remoteHitboxes) : this.npcHitboxes;
      const enemyHits = this.raycaster.intersectObjects(combinedHitboxes, false);
      const worldHits = this.arena ? this.raycaster.intersectObjects(this.arena.raycastMeshes, false) : [];
      const closestWorld = worldHits.length > 0 ? worldHits[0] : null;

      let chosenHit: THREE.Intersection | null = null;
      for (const h of enemyHits) {
        if (h.object.userData.team !== enemyTeam) continue;
        if (h.object.userData.isRemotePlayer) {
          const rp = this.remotePlayers.get(h.object.userData.remoteUserId);
          if (!rp || !rp.alive) continue;
        } else {
          const npc = this.npcById.get(h.object.userData.npcId);
          if (!npc || !npc.alive) continue;
        }
        if (closestWorld && h.distance > closestWorld.distance) break;
        chosenHit = h;
        break;
      }

      if (chosenHit) {
        const isHead = chosenHit.object.userData.zone === 'head';
        const dmg = Math.round(spec.damage * (isHead ? spec.headshotMult : 1));
        this.spawnTracer(muzzlePos, chosenHit.point, isHead ? 0xffc84a : 0xffe49c, 0.11);
        this.spawnBurst(chosenHit.point, isHead ? 0xf59e0b : 0xd93830, isHead ? 10 : 6, 4.5);
        anyHit = true;
        if (isHead) anyHeadshot = true;

        if (chosenHit.object.userData.isRemotePlayer && this.netClient && this.onlineRoomCode) {
          const rp = this.remotePlayers.get(chosenHit.object.userData.remoteUserId)!;
          this.stats.damageDealt += dmg;
          this.netClient.send({
            type: 'player:hit',
            targetUserId: rp.userId,
            weaponId: this.weaponId,
            damage: dmg,
            headshot: isHead,
          });
          if (rp.hp - dmg <= 0) {
            anyKill = true;
            this.stats.eliminations += 1;
            if (isHead) this.stats.headshots += 1;
          }
          if (p === 0) {
            this.netClient.send({
              type: 'player:fire',
              weaponId: this.weaponId,
              ox: muzzlePos.x,
              oy: muzzlePos.y,
              oz: muzzlePos.z,
              tx: chosenHit.point.x,
              ty: chosenHit.point.y,
              tz: chosenHit.point.z,
            });
          }
        } else {
          const npc = this.npcById.get(chosenHit.object.userData.npcId)!;
          const killed = this.damageNpc(npc, dmg, 'You', this.onlineTeam, spec.shortName, isHead, true);
          if (killed) anyKill = true;
        }
      } else if (closestWorld) {
        this.spawnTracer(muzzlePos, closestWorld.point, 0xffe49c, 0.1);
        this.spawnBurst(closestWorld.point, 0xd2b890, 5, 3.2);
        if (p === 0 && this.netClient && this.onlineRoomCode) {
          this.netClient.send({
            type: 'player:fire',
            weaponId: this.weaponId,
            ox: muzzlePos.x,
            oy: muzzlePos.y,
            oz: muzzlePos.z,
            tx: closestWorld.point.x,
            ty: closestWorld.point.y,
            tz: closestWorld.point.z,
          });
        }
      } else {
        _v3.copy(this.raycaster.ray.origin).addScaledVector(this.raycaster.ray.direction, 80);
        this.spawnTracer(muzzlePos, _v3, 0xffe49c, 0.09);
        if (p === 0 && this.netClient && this.onlineRoomCode) {
          this.netClient.send({
            type: 'player:fire',
            weaponId: this.weaponId,
            ox: muzzlePos.x,
            oy: muzzlePos.y,
            oz: muzzlePos.z,
            tx: _v3.x,
            ty: _v3.y,
            tz: _v3.z,
          });
        }
      }
    }

    if (anyHit) {
      this.stats.shotsHit += 1;
      this.hitmarkerSeq += 1;
      this.hitmarkerHeadshot = anyHeadshot;
      this.hitmarkerKill = anyKill;
      this.audio.playHitMarker(anyHeadshot, anyKill);
    }

    if (st.mag === 0 && st.reserve > 0) {
      this.startReload();
    }
  }

  private damageNpc(
    npc: NpcEntity,
    dmg: number,
    attackerName: string,
    attackerTeam: Team,
    weaponName: string,
    headshot: boolean,
    byPlayer: boolean,
    attackerSquadId?: number,
    attackerColor?: string,
  ): boolean {
    if (!npc.alive) return false;
    npc.hp = Math.max(0, npc.hp - dmg);
    npc.spottedTimer = 3.5;
    npc.visual.triggerHitFlash();
    if (byPlayer) {
      this.stats.damageDealt += dmg;
      npc.lastDamagedByPlayer = this.elapsed;
    }

    npc.visual.setHpRatio(npc.hp / npc.maxHp, npc.hp < npc.maxHp);

    if (npc.hp <= 0) {
      npc.alive = false;
      npc.visual.setHpRatio(0, false);
      npc.respawnTimer = MODE_CONFIGS[this.mode].respawns ? MODE_CONFIGS[this.mode].respawnDelay : 0;
      this.spawnBurst(npc.pos.clone().add(new THREE.Vector3(0, 1.1, 0)), npc.squadColorHex, 10, 3.6);

      const sqId = attackerSquadId ?? (attackerTeam === 'alpha' ? 0 : 1);
      if (this.mode === 'tdm') {
        this.squadScores[sqId] = (this.squadScores[sqId] ?? 0) + 1;
        if (sqId === 0) this.alphaScore += 1;
        else this.bravoScore = Math.max(this.bravoScore, this.squadScores[sqId]);
      }

      if (byPlayer) {
        this.stats.eliminations += 1;
        this.playerElimsThisRound += 1;
        if (headshot) this.stats.headshots += 1;
      } else if (this.elapsed - npc.lastDamagedByPlayer < 5 && npc.squadId !== 0) {
        this.stats.assists += 1;
      }

      this.pushKillFeed(
        attackerName,
        attackerTeam,
        npc.name,
        npc.team,
        weaponName,
        headshot,
        attackerColor ?? (sqId === 0 ? '#38bdf8' : '#ef4444'),
        npc.squadColorCss,
      );
      this.checkRoundOutcome();
      return true;
    }
    return false;
  }

  private damagePlayer(
    dmg: number,
    attackerPos: THREE.Vector3,
    attackerName: string,
    attackerSquadId = 1,
    attackerColor = '#ef4444',
  ) {
    if (!this.playerAlive || this.phase !== 'playing') return;
    // Directional damage indicator angle relative to player facing
    const dx = attackerPos.x - this.playerPos.x;
    const dz = attackerPos.z - this.playerPos.z;
    const angleToAttacker = Math.atan2(-dx, -dz);
    this.damageAngle = angleToAttacker - this.playerYaw;
    this.damageSeq += 1;

    // Armor absorbs 45% until depleted
    let remaining = dmg;
    if (this.armor > 0) {
      const absorbed = Math.min(this.armor, remaining * 0.45);
      this.armor = Math.max(0, this.armor - absorbed);
      remaining -= absorbed;
    }
    this.hp = Math.max(0, this.hp - remaining);
    this.audio.playDamageTaken();

    if (this.hp <= 0) {
      this.playerAlive = false;
      this.playerRespawnTimer = MODE_CONFIGS[this.mode].respawns ? MODE_CONFIGS[this.mode].respawnDelay : 0;
      this.ads = false;
      this.firingHeld = false;
      this.touchFiring = false;
      this.weaponRig.root.visible = false;
      this.stats.deaths += 1;
      const myTeam: Team = this.onlineRoomCode ? this.onlineTeam : 'alpha';
      const foeTeam: Team = myTeam === 'alpha' ? 'bravo' : 'alpha';
      if (this.mode === 'tdm') {
        this.squadScores[attackerSquadId] = (this.squadScores[attackerSquadId] ?? 0) + 1;
        if (foeTeam === 'alpha') this.alphaScore += 1;
        else this.bravoScore = Math.max(this.bravoScore, this.squadScores[attackerSquadId]);
      }
      this.pushKillFeed(
        attackerName,
        foeTeam,
        'You',
        myTeam,
        'Rifle',
        false,
        attackerColor,
        myTeam === 'alpha' ? '#38bdf8' : '#ef4444',
      );
      this.checkRoundOutcome();
    }
  }

  private pushKillFeed(
    killer: string,
    killerTeam: Team,
    victim: string,
    victimTeam: Team,
    weapon: string,
    headshot: boolean,
    killerColor?: string,
    victimColor?: string,
  ) {
    this.killFeed.unshift({
      id: this.nextKillId++,
      killer,
      killerTeam,
      killerColor,
      victim,
      victimTeam,
      victimColor,
      weapon,
      headshot,
      timestamp: this.elapsed,
    });
    if (this.killFeed.length > 4) {
      this.killFeed.length = 4;
    }
    this.emitHud(true);
  }

  private countAlive(team: Team): number {
    let n = 0;
    for (const npc of this.npcs) {
      if (npc.team === team && npc.alive) n++;
    }
    return n;
  }

  private getSquadStatuses(): SquadStatus[] {
    const aliveCounts = new Array(this.activeTeamCount).fill(0);
    for (const npc of this.npcs) {
      if (npc.alive && npc.squadId < this.activeTeamCount) {
        aliveCounts[npc.squadId]++;
      }
    }
    if (this.playerAlive && aliveCounts.length > 0) aliveCounts[0]++;
    const list: SquadStatus[] = [];
    for (let id = 0; id < this.activeTeamCount; id++) {
      const f = NY_TWELVE_SQUADS[id] ?? { id, name: id === 0 ? 'Alpha' : 'Bravo', shortName: id === 0 ? 'ALP' : 'BRV', colorCss: id === 0 ? '#38bdf8' : '#ef4444' };
      list.push({
        id,
        name: f.name,
        shortName: f.shortName,
        colorCss: f.colorCss,
        alive: aliveCounts[id],
        score: this.squadScores[id] ?? 0,
      });
    }
    return list;
  }

  private checkRoundOutcome() {
    if (this.phase !== 'playing') return;
    if (this.mode === 'tdm') {
      const target = MODE_CONFIGS.tdm.targetScore;
      if (this.alphaScore >= target) {
        this.endRound('alpha', `Reached ${target} kills first`);
      } else if (this.bravoScore >= target) {
        this.endRound('bravo', this.activeTeamCount > 2 ? `Rival squad hit ${target} kills` : `Bravo reached ${target} kills`);
      }
      return;
    }
    if (this.mode === 'domination') {
      const target = MODE_CONFIGS.domination.targetScore;
      if (this.alphaScore >= target) {
        this.endRound('alpha', `Controlled sector to ${target} pts`);
      } else if (this.bravoScore >= target) {
        this.endRound('bravo', `Rivals controlled sector to ${target} pts`);
      }
      return;
    }

    const alphaAlive = this.countAlive('alpha');
    const bravoAlive = this.countAlive('bravo');

    if (bravoAlive === 0) {
      this.endRound('alpha', this.activeTeamCount > 2 ? 'All 11 rival squads eliminated' : 'Bravo squad eliminated');
    } else if (alphaAlive === 0 && !this.playerAlive) {
      this.endRound('bravo', 'Alpha squad eliminated');
    }
  }

  private endRound(winner: Team, reason: string) {
    if (this.phase !== 'playing') return;
    if (winner === 'alpha') {
      this.alphaRounds += 1;
      this.stats.roundsWon += 1;
    } else {
      this.bravoRounds += 1;
      this.stats.roundsLost += 1;
    }

    const matchOver =
      this.mode !== 'elimination' ||
      this.alphaRounds >= MATCH_TARGET_ROUNDS ||
      this.bravoRounds >= MATCH_TARGET_ROUNDS;

    this.roundSummary = {
      winner,
      reason,
      roundNumber: this.roundNumber,
      alphaAlive: this.countAlive('alpha'),
      bravoAlive: this.countAlive('bravo'),
      playerElimsThisRound: this.playerElimsThisRound,
      matchOver,
    };

    this.phase = matchOver ? 'matchEnd' : 'roundEnd';
    this.firingHeld = false;
    this.touchFiring = false;
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchAds = false;
    this.touchCrouch = false;
    this.ads = false;
    this.keys.clear();
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock();
    }
    if (
      matchOver &&
      this.netClient &&
      this.onlineRoomCode &&
      this.onlineHostUserId &&
      this.onlineSelfUserId === this.onlineHostUserId
    ) {
      this.netClient.send({
        type: 'match:reportEnd',
        winnerTeam: winner,
        reason,
        alphaScore: this.mode === 'elimination' ? this.alphaRounds : this.alphaScore,
        bravoScore: this.mode === 'elimination' ? this.bravoRounds : this.bravoScore,
      });
    }

    const myTeam: Team = this.onlineRoomCode ? this.onlineTeam : 'alpha';
    this.audio.playRoundEnd(winner === myTeam);
    this.emitHud(true);
  }

  // === AI Helpers ===
  private hasLineOfSight(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
  ): boolean {
    if (!this.arena) return true;
    const obs = this.arena.obstacles;
    for (let i = 0; i < obs.length; i++) {
      const o = obs[i];
      if (!o.blocksSight) continue;
      if (segmentBlockedByBox(ax, ay, az, bx, by, bz, o)) return false;
    }
    return true;
  }

  // === Tactical 6x6 Formation + Real Obstacle Cover + Whisker Steering AI ===
  private getFormationOffset(slotIndex: number, team: Team): { x: number; z: number } {
    // 6-troop tactical Wedge / Echelon formation:
    // Forward scouts (slots 1, 4), flank wingmen (slots 0, 5), overwatch rear (slots 2, 3)
    const dir = team === 'alpha' ? -1 : 1;
    switch (slotIndex) {
      case 0: return { x: -13.5, z: -2.5 * dir };
      case 1: return { x: -6.2, z: 3.4 * dir };
      case 2: return { x: -2.6, z: -4.2 * dir };
      case 3: return { x: 2.6, z: -4.2 * dir };
      case 4: return { x: 6.2, z: 3.4 * dir };
      default: return { x: 13.5, z: -2.5 * dir };
    }
  }

  private updateSquadAnchors(dt: number) {
    if (!this.arena) return;
    this.formationTimer -= dt;
    if (this.formationTimer <= 0) {
      this.formationTimer = 1.6;
      const cz = this.arena.captureZone;
      if (this.mode === 'domination') {
        if (this.squadOrder === 'regroup' && this.playerAlive) {
          this.squadAnchors.alpha.set(
            THREE.MathUtils.clamp(this.playerPos.x * 0.75, -14, 14),
            0,
            THREE.MathUtils.clamp(this.playerPos.z - 2, -16, 26),
          );
        } else {
          this.squadAnchors.alpha.set(cz.x + Math.sin(this.elapsed * 0.22) * 3.5, 0, cz.z + 1.5);
        }
        this.squadAnchors.bravo.set(cz.x + Math.cos(this.elapsed * 0.22) * 3.5, 0, cz.z - 1.5);
        return;
      }

      // Alpha anchor tracks squad order (Advance -> center/north, Hold -> home half, Regroup -> player)
      if (this.squadOrder === 'regroup' && this.playerAlive) {
        this.squadAnchors.alpha.set(
          THREE.MathUtils.clamp(this.playerPos.x * 0.75, -14, 14),
          0,
          THREE.MathUtils.clamp(this.playerPos.z - 2, -16, 26),
        );
      } else if (this.squadOrder === 'hold') {
        this.squadAnchors.alpha.set(Math.sin(this.elapsed * 0.14) * 5, 0, 14);
      } else {
        const osc = Math.sin(this.elapsed * 0.18) * 6;
        this.squadAnchors.alpha.set(osc, 0, 2.5);
      }

      const bOsc = Math.cos(this.elapsed * 0.17) * 7.5;
      this.squadAnchors.bravo.set(bOsc, 0, -3.5);
    }
  }

  private findBestCoverPosition(npc: NpcEntity, threatX: number, threatZ: number): THREE.Vector3 | null {
    if (!this.arena) return null;
    let bestScore = Infinity;
    let bestX = 0;
    let bestZ = 0;
    let bestNx = 0;
    let bestNz = 0;
    let found = false;

    const obs = this.arena.obstacles;
    for (let i = 0; i < obs.length; i++) {
      const o = obs[i];
      if (o.id.startsWith('bound_') || o.maxY < 1.0) continue;
      const cx = (o.minX + o.maxX) * 0.5;
      const cz = (o.minZ + o.maxZ) * 0.5;
      const dToNpc = Math.hypot(cx - npc.pos.x, cz - npc.pos.z);
      if (dToNpc > 18) continue;

      // Vector from threat through obstacle center -> sheltered side behind obstacle
      let ax = cx - threatX;
      let az = cz - threatZ;
      const alen = Math.hypot(ax, az);
      if (alen < 0.5) continue;
      ax /= alen;
      az /= alen;

      // Pick the obstacle face most aligned with shelter direction
      const halfW = (o.maxX - o.minX) * 0.5 + 0.92;
      const halfD = (o.maxZ - o.minZ) * 0.5 + 0.92;
      let sx = cx;
      let sz = cz;
      let nx = 0;
      let nz = 0;
      if (Math.abs(az) >= Math.abs(ax)) {
        const s = az >= 0 ? 1 : -1;
        sz = cz + s * halfD;
        sx = cx + THREE.MathUtils.clamp((npc.pos.x - cx) * 0.5, -halfW * 0.4, halfW * 0.4);
        nz = s;
      } else {
        const s = ax >= 0 ? 1 : -1;
        sx = cx + s * halfW;
        sz = cz + THREE.MathUtils.clamp((npc.pos.z - cz) * 0.5, -halfD * 0.4, halfD * 0.4);
        nx = s;
      }

      if (Math.abs(sx) > this.arena.halfW - 2.2 || Math.abs(sz) > this.arena.halfL - 2.2) continue;

      // Penalize spots already occupied by another living teammate
      let crowdPenalty = 0;
      for (let j = 0; j < this.npcs.length; j++) {
        const other = this.npcs[j];
        if (other === npc || !other.alive) continue;
        if (Math.hypot(other.pos.x - sx, other.pos.z - sz) < 2.1) {
          crowdPenalty += 12;
        }
      }

      // Bonus if threat line-of-sight is actually blocked at crouching height
      const sheltered = !this.hasLineOfSight(sx, 1.0, sz, threatX, 1.3, threatZ);
      const score = dToNpc + crowdPenalty - (sheltered ? 6.5 : 0);
      if (score < bestScore) {
        bestScore = score;
        bestX = sx;
        bestZ = sz;
        bestNx = nx;
        bestNz = nz;
        found = true;
      }
    }

    if (!found) return null;
    npc.coverNormalX = bestNx;
    npc.coverNormalZ = bestNz;
    return new THREE.Vector3(bestX, 0, bestZ);
  }

  private steerAroundObstacles(
    npc: NpcEntity,
    dirX: number,
    dirZ: number,
  ): { x: number; z: number } {
    if (!this.arena) return { x: dirX, z: dirZ };
    const obs = this.arena.obstacles;
    const lookDist = 2.4;
    const baseBlocked = (dx: number, dz: number) => {
      const tx = npc.pos.x + dx * lookDist;
      const tz = npc.pos.z + dz * lookDist;
      for (let i = 0; i < obs.length; i++) {
        const o = obs[i];
        if (o.maxY < 0.35) continue;
        if (tx > o.minX - 0.55 && tx < o.maxX + 0.55 && tz > o.minZ - 0.55 && tz < o.maxZ + 0.55) {
          return true;
        }
      }
      return false;
    };

    if (!baseBlocked(dirX, dirZ)) return { x: dirX, z: dirZ };

    const angles = [0.55, -0.55, 1.05, -1.05, 1.55, -1.55];
    for (let i = 0; i < angles.length; i++) {
      const c = Math.cos(angles[i]);
      const s = Math.sin(angles[i]);
      const rx = dirX * c - dirZ * s;
      const rz = dirX * s + dirZ * c;
      if (!baseBlocked(rx, rz)) return { x: rx, z: rz };
    }
    return { x: dirX, z: dirZ };
  }

  private pickTacticalDestination(npc: NpcEntity, threatX: number, threatZ: number) {
    if (!this.arena) return;
    // 1. Alpha Regroup order pulls squad tightly around player across full map
    if (npc.team === 'alpha' && this.squadOrder === 'regroup' && this.playerAlive) {
      const offset = this.getFormationOffset(npc.slotIndex, 'alpha');
      npc.targetPos.set(
        THREE.MathUtils.clamp(this.playerPos.x + offset.x * 0.42, -this.arena.halfW + 3, this.arena.halfW - 3),
        0,
        THREE.MathUtils.clamp(this.playerPos.z + offset.z * 0.42 + 1.5, -this.arena.halfL + 4, this.arena.halfL - 4),
      );
      npc.state = 'regroup';
      npc.stateTimer = 1.6 + Math.random() * 0.9;
      npc.coverPos = null;
      return;
    }

    // 2. When wounded, reloading, or holding order -> actively find physical ObstacleBox cover
    const wantCover =
      npc.reloadTimer > 0 ||
      npc.hp < npc.maxHp * 0.58 ||
      (npc.team === 'alpha' && this.squadOrder === 'hold') ||
      Math.random() < 0.48;

    if (wantCover) {
      const cover = this.findBestCoverPosition(npc, threatX, threatZ);
      if (cover) {
        npc.coverPos = cover;
        npc.targetPos.copy(cover);
        npc.state = 'movingToCover';
        npc.stateTimer = 2.6 + Math.random() * 1.4;
        return;
      }
    }

    // 3. In 12-team scattered highway mode, roam aggressively across the entire corridor toward rival squads
    if (this.activeTeamCount > 2) {
      const patrolAngle = this.elapsed * 0.16 + npc.squadId * 1.15;
      const roamX = THREE.MathUtils.clamp(
        THREE.MathUtils.lerp(npc.pos.x, threatX, 0.55) + Math.cos(patrolAngle) * 11,
        -this.arena.halfW + 3,
        this.arena.halfW - 3,
      );
      const roamZ = THREE.MathUtils.clamp(
        THREE.MathUtils.lerp(npc.pos.z, threatZ, 0.55) + Math.sin(patrolAngle) * 18,
        -this.arena.halfL + 4,
        this.arena.halfL - 4,
      );
      npc.targetPos.set(roamX, 0, roamZ);
      npc.state = npc.role === 'flank' ? 'flank' : 'formation';
      npc.stateTimer = 2.0 + Math.random() * 1.6;
      npc.coverPos = null;
      return;
    }

    const anchor = this.squadAnchors[npc.team];
    const off = this.getFormationOffset(npc.slotIndex, npc.team);
    npc.targetPos.set(
      THREE.MathUtils.clamp(anchor.x + off.x, -this.arena.halfW + 3, this.arena.halfW - 3),
      0,
      THREE.MathUtils.clamp(anchor.z + off.z, -this.arena.halfL + 4, this.arena.halfL - 4),
    );
    npc.state = npc.role === 'flank' && Math.random() > 0.5 ? 'flank' : 'formation';
    npc.stateTimer = 2.2 + Math.random() * 1.4;
    npc.coverPos = null;
  }

  private updateNpcs(dt: number) {
    if (!this.arena) return;
    const diff = DIFFICULTY_CONFIGS[this.difficulty];
    const obstacles = this.arena.obstacles;
    this.updateSquadAnchors(dt);

    // Compute approximate enemy squad centroid for smart cover orientation
    let alphaSumX = 0, alphaSumZ = 0, alphaCnt = 0;
    let bravoSumX = 0, bravoSumZ = 0, bravoCnt = 0;
    for (let i = 0; i < this.npcs.length; i++) {
      const n = this.npcs[i];
      if (!n.alive) continue;
      if (n.team === 'alpha') {
        alphaSumX += n.pos.x; alphaSumZ += n.pos.z; alphaCnt++;
      } else {
        bravoSumX += n.pos.x; bravoSumZ += n.pos.z; bravoCnt++;
      }
    }
    if (this.playerAlive) {
      alphaSumX += this.playerPos.x; alphaSumZ += this.playerPos.z; alphaCnt++;
    }
    const alphaCenterX = alphaCnt > 0 ? alphaSumX / alphaCnt : 0;
    const alphaCenterZ = alphaCnt > 0 ? alphaSumZ / alphaCnt : 30;
    const bravoCenterX = bravoCnt > 0 ? bravoSumX / bravoCnt : 0;
    const bravoCenterZ = bravoCnt > 0 ? bravoSumZ / bravoCnt : -30;

    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      if (!npc.alive) {
        if (MODE_CONFIGS[this.mode].respawns && this.phase === 'playing') {
          npc.respawnTimer -= dt;
          if (npc.respawnTimer <= 0) {
            this.respawnNpc(npc);
            continue;
          }
        }
        npc.visual.updateAnimation(dt, this.elapsed, false, 0, npc.yaw, false, false, 0);
        continue;
      }

      if (npc.spottedTimer > 0) npc.spottedTimer = Math.max(0, npc.spottedTimer - dt);
      if (npc.fireCooldown > 0) npc.fireCooldown = Math.max(0, npc.fireCooldown - dt);
      if (npc.reloadTimer > 0) {
        npc.reloadTimer -= dt;
        if (npc.reloadTimer <= 0) {
          npc.mag = WEAPONS[npc.weaponId].magSize;
        }
      }

      npc.stateTimer -= dt;
      npc.strafeTimer -= dt;
      if (npc.strafeTimer <= 0) {
        npc.strafeDir = -npc.strafeDir;
        npc.strafeTimer = 1.0 + Math.random() * 1.5;
      }

      let threatX = npc.team === 'alpha' ? bravoCenterX : alphaCenterX;
      let threatZ = npc.team === 'alpha' ? bravoCenterZ : alphaCenterZ;
      if (this.activeTeamCount > 2) {
        let bestEnemyDist = 9999;
        for (let k = 0; k < this.npcs.length; k++) {
          const cand = this.npcs[k];
          if (!cand.alive || cand.squadId === npc.squadId) continue;
          const dSq = (cand.pos.x - npc.pos.x) ** 2 + (cand.pos.z - npc.pos.z) ** 2;
          if (dSq < bestEnemyDist) {
            bestEnemyDist = dSq;
            threatX = cand.pos.x;
            threatZ = cand.pos.z;
          }
        }
        if (npc.squadId !== 0 && this.playerAlive) {
          const pDistSq = (this.playerPos.x - npc.pos.x) ** 2 + (this.playerPos.z - npc.pos.z) ** 2;
          if (pDistSq < bestEnemyDist) {
            threatX = this.playerPos.x;
            threatZ = this.playerPos.z;
          }
        }
      }

      // 1. Acquire nearest visible enemy target (any different squadId; non-Alpha also targets player)
      let targetDist = 9999;
      let targetX = threatX;
      let targetY = 1.3;
      let targetZ = threatZ;
      let targetNpc: NpcEntity | null = null;
      let targetIsPlayer = false;

      const eyeY = npc.crouching ? 1.15 : 1.48;
      const maxDetectRange = this.activeTeamCount > 2 ? 120 : 68;

      for (let j = 0; j < this.npcs.length; j++) {
        const other = this.npcs[j];
        if (!other.alive || other.squadId === npc.squadId) continue;
        const dx = other.pos.x - npc.pos.x;
        const dz = other.pos.z - npc.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > maxDetectRange || d >= targetDist) continue;
        if (this.hasLineOfSight(npc.pos.x, eyeY, npc.pos.z, other.pos.x, 1.25, other.pos.z)) {
          targetDist = d;
          targetX = other.pos.x;
          targetY = other.crouching ? 1.02 : 1.25;
          targetZ = other.pos.z;
          targetNpc = other;
          targetIsPlayer = false;
        }
      }

      const playerIsEnemy = this.onlineRoomCode ? npc.team !== this.onlineTeam : npc.squadId !== 0;

      if (playerIsEnemy && this.playerAlive && this.phase === 'playing') {
        const dx = this.playerPos.x - npc.pos.x;
        const dz = this.playerPos.z - npc.pos.z;
        const d = Math.hypot(dx, dz);
        if (d < Math.min(maxDetectRange, 92) && d < targetDist) {
          const pCrouch = this.keys.has('ControlLeft') || this.keys.has('ControlRight') || this.touchCrouch;
          const pEye = pCrouch ? 1.05 : 1.42;
          if (this.hasLineOfSight(npc.pos.x, eyeY, npc.pos.z, this.playerPos.x, pEye, this.playerPos.z)) {
            targetDist = d;
            targetX = this.playerPos.x;
            targetY = pEye;
            targetZ = this.playerPos.z;
            targetNpc = null;
            targetIsPlayer = true;
          }
        }
      }

      const hasTarget = targetNpc !== null || targetIsPlayer;
      let moveX = 0;
      let moveZ = 0;
      let moveSpeed = 4.9;
      let desiredYaw = npc.yaw;
      npc.inCover = false;

      // 2. Tactical Finite State Machine
      if (npc.reloadTimer > 0 && npc.state !== 'movingToCover' && npc.state !== 'inCover') {
        const cov = this.findBestCoverPosition(npc, targetX, targetZ);
        if (cov) {
          npc.coverPos = cov;
          npc.targetPos.copy(cov);
          npc.state = 'movingToCover';
          npc.stateTimer = 2.0;
        }
      }

      if (npc.state === 'movingToCover' && npc.coverPos) {
        const dx = npc.coverPos.x - npc.pos.x;
        const dz = npc.coverPos.z - npc.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 1.15) {
          npc.state = 'inCover';
          npc.stateTimer = 1.6 + Math.random() * 1.4;
          npc.inCover = true;
          npc.crouching = true;
        } else {
          const steered = this.steerAroundObstacles(npc, dx / dist, dz / dist);
          moveX = steered.x;
          moveZ = steered.z;
          moveSpeed = 5.4;
          npc.crouching = false;
          desiredYaw = Math.atan2(moveX, moveZ);
        }
      } else if (npc.state === 'inCover') {
        npc.inCover = true;
        npc.crouching = true;
        moveSpeed = 1.2;
        desiredYaw = Math.atan2(targetX - npc.pos.x, targetZ - npc.pos.z);

        // Transition out of cover to peek & fire once reloaded and recovered
        if (npc.reloadTimer <= 0 && npc.stateTimer <= 0) {
          if (hasTarget || Math.random() < 0.65) {
            npc.state = 'peekFire';
            npc.stateTimer = 1.9 + Math.random() * 1.2;
            npc.crouching = false;
          } else {
            this.pickTacticalDestination(npc, threatX, threatZ);
          }
        }
      } else if (hasTarget) {
        // Active firefight: peek/strafe while maintaining ideal range & clean facing toward enemy
        npc.state = 'peekFire';
        npc.lastSeenEnemyPos = npc.lastSeenEnemyPos || new THREE.Vector3();
        npc.lastSeenEnemyPos.set(targetX, 0, targetZ);
        desiredYaw = Math.atan2(targetX - npc.pos.x, targetZ - npc.pos.z);

        const toX = (targetX - npc.pos.x) / Math.max(0.1, targetDist);
        const toZ = (targetZ - npc.pos.z) / Math.max(0.1, targetDist);
        const strafeX = -toZ * npc.strafeDir;
        const strafeZ = toX * npc.strafeDir;

        const idealMin = npc.weaponId === 'shotgun' ? 8 : npc.weaponId === 'marksman' ? 23 : 13;
        const idealMax = npc.weaponId === 'shotgun' ? 16 : npc.weaponId === 'marksman' ? 38 : 27;
        let radial = 0;
        if (targetDist > idealMax) radial = 0.6;
        else if (targetDist < idealMin) radial = -0.5;

        const steered = this.steerAroundObstacles(
          npc,
          strafeX * 0.72 + toX * radial,
          strafeZ * 0.72 + toZ * radial,
        );
        moveX = steered.x;
        moveZ = steered.z;
        moveSpeed = 3.35;
        npc.crouching = targetDist > 24 && npc.role === 'support';

        if (npc.stateTimer <= 0 && (npc.hp < npc.maxHp * 0.7 || Math.random() < 0.35)) {
          this.pickTacticalDestination(npc, targetX, targetZ);
        }
      } else {
        // Formation advance / regroup / flank
        npc.reactionTimer = 0;
        npc.crouching = false;

        if (npc.stateTimer <= 0 || npc.pos.distanceTo(npc.targetPos) < 1.8) {
          this.pickTacticalDestination(npc, threatX, threatZ);
        }

        const dx = npc.targetPos.x - npc.pos.x;
        const dz = npc.targetPos.z - npc.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.75) {
          const steered = this.steerAroundObstacles(npc, dx / dist, dz / dist);
          moveX = steered.x;
          moveZ = steered.z;
          moveSpeed = npc.state === 'regroup' ? 5.6 : 4.85;
          // Turn cleanly into actual walking direction so model never slides sideways
          desiredYaw = Math.atan2(moveX, moveZ);
        } else {
          // Face enemy direction while holding formation slot
          desiredYaw = Math.atan2(threatX - npc.pos.x, threatZ - npc.pos.z);
        }
      }

      // Smoothly turn toward desiredYaw and track angular velocity for banking lean
      const deltaYaw = Math.atan2(Math.sin(desiredYaw - npc.yaw), Math.cos(desiredYaw - npc.yaw));
      const maxTurn = hasTarget ? 9.0 : 7.0;
      const stepYaw = deltaYaw * Math.min(1, dt * maxTurn);
      npc.yaw += stepYaw;
      npc.lastTurnRate = THREE.MathUtils.damp(npc.lastTurnRate, stepYaw / Math.max(0.001, dt), 8, dt);

      // Fire burst when aligned with visible enemy & not hunkered down reloading
      if (
        hasTarget &&
        this.phase === 'playing' &&
        npc.reloadTimer <= 0 &&
        !npc.inCover &&
        Math.abs(deltaYaw) < 0.36
      ) {
        npc.reactionTimer += dt;
        const reactThreshold = npc.team === 'alpha' ? 0.32 : diff.enemyReactionTime;
        if (npc.reactionTimer >= reactThreshold && npc.fireCooldown <= 0) {
          this.fireNpcWeapon(npc, targetX, targetY, targetZ, targetDist, targetNpc, targetIsPlayer);
        }
      }

      // Soft squad separation so 6 troops keep crisp formation spacing
      for (let j = 0; j < this.npcs.length; j++) {
        if (i === j || !this.npcs[j].alive) continue;
        const other = this.npcs[j];
        const sx = npc.pos.x - other.pos.x;
        const sz = npc.pos.z - other.pos.z;
        const dSq = sx * sx + sz * sz;
        if (dSq > 0.001 && dSq < 2.5 * 2.5) {
          const d = Math.sqrt(dSq);
          const push = (2.5 - d) * 0.65;
          moveX += (sx / d) * push;
          moveZ += (sz / d) * push;
        }
      }

      const mLen = Math.hypot(moveX, moveZ);
      const targetVx = mLen > 0.01 ? (moveX / mLen) * moveSpeed * Math.min(1, mLen) : 0;
      const targetVz = mLen > 0.01 ? (moveZ / mLen) * moveSpeed * Math.min(1, mLen) : 0;
      npc.vel.x = THREE.MathUtils.damp(npc.vel.x, targetVx, 11, dt);
      npc.vel.z = THREE.MathUtils.damp(npc.vel.z, targetVz, 11, dt);

      npc.pos.x += npc.vel.x * dt;
      npc.pos.z += npc.vel.z * dt;
      resolveCircleObstacles(npc.pos, NPC_RADIUS, obstacles, this.arena.halfW, this.arena.halfL);

      npc.visual.root.position.copy(npc.pos);
      const speed = Math.hypot(npc.vel.x, npc.vel.z);
      const rightDot = npc.vel.x * Math.cos(npc.yaw) - npc.vel.z * Math.sin(npc.yaw);
      const strafeLean = THREE.MathUtils.clamp(rightDot / 4.8, -1, 1);
      const npcReloadDur = WEAPONS[npc.weaponId].reloadTime * 1.1;
      const npcReloading = npc.reloadTimer > 0;
      const npcReloadProgress = npcReloading
        ? THREE.MathUtils.clamp(1 - npc.reloadTimer / Math.max(0.1, npcReloadDur), 0, 1)
        : 0;
      npc.visual.updateAnimation(
        dt,
        this.elapsed,
        true,
        speed,
        npc.yaw,
        npc.crouching,
        npc.inCover,
        npc.lastTurnRate,
        strafeLean,
        npcReloading,
        npcReloadProgress,
      );

      if (npc.visual.hpBarGroup.visible) {
        npc.visual.hpBarGroup.lookAt(this.camera.position);
      }
    }
  }

  private fireNpcWeapon(
    npc: NpcEntity,
    targetX: number,
    targetY: number,
    targetZ: number,
    dist: number,
    targetNpc: NpcEntity | null,
    targetIsPlayer: boolean,
  ) {
    const spec = WEAPONS[npc.weaponId];
    const diff = DIFFICULTY_CONFIGS[this.difficulty];
    npc.mag -= 1;
    npc.spottedTimer = 2.6;
    npc.fireCooldown =
      npc.squadId !== 0
        ? diff.enemyBurstCooldown * (npc.weaponId === 'carbine' ? 0.52 : npc.weaponId === 'shotgun' ? 0.44 : 1.05)
        : 0.36 * (npc.weaponId === 'carbine' ? 0.65 : npc.weaponId === 'shotgun' ? 0.52 : 1.15);

    if (npc.mag <= 0) {
      npc.reloadTimer = spec.reloadTime * 1.1;
    }

    npc.visual.triggerMuzzleFlash();
    npc.visual.muzzleOffset.getWorldPosition(_v2);

    const playerDist = _v2.distanceTo(this.playerPos);
    this.audio.playGunshot(npc.weaponId, 0.34, playerDist);

    const baseAcc = npc.squadId !== 0 ? diff.enemyAccuracy : 0.46;
    const rangeFalloff = Math.max(0.22, 1 - dist / 95);
    const hitChance = baseAcc * rangeFalloff;
    const hit = Math.random() < hitChance;

    const missSpread = hit ? 0.14 : 1.35;
    _v3.set(
      targetX + (Math.random() - 0.5) * missSpread,
      targetY + (Math.random() - 0.5) * missSpread * 0.65,
      targetZ + (Math.random() - 0.5) * missSpread,
    );

    const tracerColor = npc.squadColorHex;
    this.spawnTracer(_v2, _v3, tracerColor, 0.12);

    if (!hit) {
      this.spawnBurst(_v3, 0xd2b890, 2, 2.2);
      return;
    }

    const baseDmg =
      npc.weaponId === 'marksman' ? 20 : npc.weaponId === 'shotgun' ? 11 : 12;
    const dmg = Math.round(baseDmg * (npc.squadId !== 0 ? diff.enemyDamageScale : 0.92));

    if (targetIsPlayer) {
      this.damagePlayer(dmg, npc.pos, npc.name, npc.squadId, npc.squadColorCss);
    } else if (targetNpc) {
      this.spawnBurst(_v3, 0xd93830, 3, 2.8);
      this.damageNpc(
        targetNpc,
        dmg,
        npc.name,
        npc.team,
        spec.shortName,
        false,
        false,
        npc.squadId,
        npc.squadColorCss,
      );
    }
  }

  // === Player Update ===
  private updatePlayer(dt: number) {
    if (this.phase === 'title') {
      if (this.mapId === 'highway') {
        // Sweep down the full I-95 corridor showcasing scattered squad battles & skyline tower
        this.camera.position.set(
          Math.sin(this.elapsed * 0.2) * 14.0 + 2.0,
          10.5 + Math.sin(this.elapsed * 0.32) * 2.0,
          52 + Math.cos(this.elapsed * 0.15) * 10.0,
        );
        this.camera.lookAt(0, 3.8, -42);
      } else {
        // Sweeping golden-hour tactical orbit showcasing both 6-soldier squads!
        const angle = this.elapsed * 0.16;
        const radius = 34;
        this.camera.position.set(
          Math.sin(angle) * radius,
          15.5 + Math.sin(this.elapsed * 0.28) * 2.2,
          Math.cos(angle) * radius * 0.92,
        );
        this.camera.lookAt(0, 1.5, 0);
      }
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 60, 4, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.phase !== 'playing') return;

    if (!this.playerAlive) {
      if (MODE_CONFIGS[this.mode].respawns && this.playerRespawnTimer > 0) {
        this.playerRespawnTimer = Math.max(0, this.playerRespawnTimer - dt);
        if (this.playerRespawnTimer <= 0) {
          this.resetPlayerToSpawn();
          this.weaponRig.root.visible = true;
          if (this.netClient && this.onlineRoomCode) {
            this.netClient.send({ type: 'player:respawn' });
          }
          this.emitHud(true);
          return;
        }
      }
      // Spectate a surviving squadmate smoothly
      const myTeam: Team = this.onlineRoomCode ? this.onlineTeam : 'alpha';
      let target = this.spectateTargetId ? this.npcById.get(this.spectateTargetId) : null;
      if (!target || !target.alive || target.team !== myTeam) {
        target = this.npcs.find((n) => n.team === myTeam && n.alive) || null;
        this.spectateTargetId = target ? target.id : null;
      }
      if (target) {
        const backX = Math.sin(target.yaw) * -4.8;
        const backZ = Math.cos(target.yaw) * -4.8;
        this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, target.pos.x + backX, 4, dt);
        this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, 4.1, 4, dt);
        this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, target.pos.z + backZ, 4, dt);
        this.camera.lookAt(target.pos.x, 1.4, target.pos.z);
      }
      return;
    }

    // Keyboard turn fallback for users without mouse lock
    if (this.keys.has('KeyQ')) this.playerYaw += dt * 2.0;
    if (this.keys.has('KeyE')) this.playerYaw -= dt * 2.0;

    // Cooldowns & reload
    if (this.fireCooldown > 0) this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    if (this.reloading) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        const spec = WEAPONS[this.weaponId];
        const st = this.ammo[this.weaponId];
        const need = spec.magSize - st.mag;
        const take = Math.min(need, st.reserve);
        st.mag += take;
        st.reserve -= take;
        this.reloading = false;
        this.audio.playReloadClick('end');
      }
    }

    // Continuous fire while holding mouse left click (auto) or mobile touch Shoot button
    if (this.touchFiring || (this.firingHeld && WEAPONS[this.weaponId].automatic)) {
      this.tryPlayerShoot();
    }

    // Combined Keyboard + Mobile Touch XY movement vector relative to camera yaw
    const kbFwd = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const kbRight = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const forward = THREE.MathUtils.clamp(kbFwd + this.touchMoveY, -1, 1);
    const right = THREE.MathUtils.clamp(kbRight + this.touchMoveX, -1, 1);

    const crouching = this.keys.has('ControlLeft') || this.keys.has('ControlRight') || this.touchCrouch;
    const sprinting =
      ((this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) && forward > 0.25 && !crouching && !this.ads) ||
      (this.touchMoveY > 0.85 && !crouching && !this.ads);
    const speed = crouching ? 3.8 : sprinting ? 9.1 : this.ads ? 4.3 : 6.4;

    const sinY = Math.sin(this.playerYaw);
    const cosY = Math.cos(this.playerYaw);
    let wishX = -sinY * forward + cosY * right;
    let wishZ = -cosY * forward - sinY * right;
    const wLen = Math.hypot(wishX, wishZ);
    if (wLen > 0.01) {
      const mag = Math.min(1, wLen);
      wishX = (wishX / wLen) * speed * mag;
      wishZ = (wishZ / wLen) * speed * mag;
      if (this.playerOnGround) {
        this.audio.playFootstep(sprinting);
      }
    }

    this.playerVel.x = THREE.MathUtils.damp(this.playerVel.x, wishX, 14, dt);
    this.playerVel.z = THREE.MathUtils.damp(this.playerVel.z, wishZ, 14, dt);

    // Jump & gravity (supports keyboard Space & mobile Jump button)
    if ((this.keys.has('Space') || this.touchJumpQueued) && this.playerOnGround && !crouching) {
      this.playerVel.y = 6.3;
      this.playerOnGround = false;
    }
    this.touchJumpQueued = false;
    if (!this.playerOnGround) {
      this.playerVel.y -= 17.5 * dt;
    }

    this.playerPos.x += this.playerVel.x * dt;
    this.playerPos.y += this.playerVel.y * dt;
    this.playerPos.z += this.playerVel.z * dt;

    if (this.playerPos.y <= 0) {
      this.playerPos.y = 0;
      this.playerVel.y = 0;
      this.playerOnGround = true;
    }

    if (!this.arena) return;
    resolveCircleObstacles(
      this.playerPos,
      PLAYER_RADIUS,
      this.arena.obstacles,
      this.arena.halfW,
      this.arena.halfL,
      !this.arena.unbounded,
    );

    // Smooth recoil decay
    this.recoilKickPitch = THREE.MathUtils.damp(this.recoilKickPitch, 0, 12, dt);
    this.recoilKickYaw = THREE.MathUtils.damp(this.recoilKickYaw, 0, 12, dt);

    // Update camera eye height
    const eyeHeight = crouching ? PLAYER_EYE_CROUCH : PLAYER_EYE_STAND;
    const eyeY = THREE.MathUtils.damp(this.camera.position.y, this.playerPos.y + eyeHeight, 15, dt);
    this.camera.position.set(this.playerPos.x, eyeY, this.playerPos.z);

    // Sticky target lock-on (catches when red dot passes near visible enemy; enemy can wiggle away or break LOS)
    this.updateAimLock(dt, this.playerPos.x, eyeY, this.playerPos.z);

    // Decay explosion camera shake and apply subtle blast tremor
    this.cameraShake = THREE.MathUtils.damp(this.cameraShake, 0, 10, dt);
    let shakePitch = 0;
    let shakeYaw = 0;
    if (this.cameraShake > 0.002) {
      shakePitch = Math.sin(this.elapsed * 47) * this.cameraShake * 0.22;
      shakeYaw = Math.cos(this.elapsed * 53) * this.cameraShake * 0.18;
      this.camera.position.x += Math.sin(this.elapsed * 61) * this.cameraShake * 0.12;
      this.camera.position.y += Math.cos(this.elapsed * 57) * this.cameraShake * 0.1;
    }

    _euler.set(
      THREE.MathUtils.clamp(this.playerPitch + this.recoilKickPitch + shakePitch, -1.35, 1.35),
      this.playerYaw + this.recoilKickYaw + shakeYaw,
      0,
      'YXZ',
    );
    this.camera.quaternion.setFromEuler(_euler);

    // Dynamic FOV (sprint widen + ADS zoom)
    const spec = WEAPONS[this.weaponId];
    const targetFov = this.ads && !this.reloading ? spec.adsFov : sprinting ? 82 : 75;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 13, dt);
      this.camera.updateProjectionMatrix();
    }

    const moveRatio = Math.min(1, Math.hypot(this.playerVel.x, this.playerVel.z) / 7);
    const reloadProgress = this.reloading ? 1 - this.reloadTimer / spec.reloadTime : 0;
    this.weaponRig.update(dt, this.elapsed, moveRatio, this.ads, sprinting, this.reloading, reloadProgress);
  }

  private resolveAimTargetPoint(
    kind: 'npc' | 'remote',
    id: string,
    out: THREE.Vector3,
  ): boolean {
    const myTeam: Team = this.onlineRoomCode ? this.onlineTeam : 'alpha';
    if (kind === 'npc') {
      const npc = this.npcById.get(id);
      if (!npc || !npc.alive) return false;
      const isEnemy = this.onlineRoomCode ? npc.team !== myTeam : npc.squadId !== 0;
      if (!isEnemy) return false;
      out.set(npc.pos.x, npc.pos.y + (npc.crouching ? 0.92 : 1.24), npc.pos.z);
      return true;
    }
    const rp = this.remotePlayers.get(id);
    if (!rp || !rp.alive || rp.team === myTeam) return false;
    out.set(rp.pos.x, rp.pos.y + (rp.crouching ? 0.92 : 1.24), rp.pos.z);
    return true;
  }

  private updateAimLock(dt: number, eyeX: number, eyeY: number, eyeZ: number) {
    this.manualAimImpulse = THREE.MathUtils.damp(this.manualAimImpulse, 0, 11, dt);

    if (this.reloading) {
      this.lockedTarget = null;
      this.aimLocked = false;
      return;
    }

    const cp = Math.cos(this.playerPitch);
    const fwdX = -Math.sin(this.playerYaw) * cp;
    const fwdY = Math.sin(this.playerPitch);
    const fwdZ = -Math.cos(this.playerYaw) * cp;

    const acquireCos = Math.cos(THREE.MathUtils.degToRad(this.ads ? 5.2 : 4.2));
    const breakCos = Math.cos(THREE.MathUtils.degToRad(this.ads ? 7.6 : 6.4));
    const maxLockDist = 86;

    // Maintain existing lock unless target broke LOS, player flicked hard, or target wiggled out of cone
    if (this.lockedTarget) {
      const tgt = this.lockedTarget;
      const ok = this.resolveAimTargetPoint(tgt.kind, tgt.id, _v1);
      if (!ok || this.manualAimImpulse > 0.24) {
        this.lockedTarget = null;
      } else {
        const dx = _v1.x - eyeX;
        const dy = _v1.y - eyeY;
        const dz = _v1.z - eyeZ;
        const dist = Math.hypot(dx, dy, dz);
        if (dist < 0.8 || dist > maxLockDist || !this.hasLineOfSight(eyeX, eyeY, eyeZ, _v1.x, _v1.y, _v1.z)) {
          this.lockedTarget = null;
        } else {
          const ux = dx / dist;
          const uy = dy / dist;
          const uz = dz / dist;
          const dot = fwdX * ux + fwdY * uy + fwdZ * uz;
          if (dot < breakCos) {
            this.lockedTarget = null;
          } else {
            // Compute target lateral velocity perpendicular to sightline so vigorous side-wiggling resists lock!
            const vx = (_v1.x - tgt.prevX) / Math.max(0.005, dt);
            const vz = (_v1.z - tgt.prevZ) / Math.max(0.005, dt);
            const rightX = Math.cos(this.playerYaw);
            const rightZ = -Math.sin(this.playerYaw);
            const latVel = vx * rightX + vz * rightZ;
            const latAccel = Math.abs(latVel - tgt.prevLatVel);
            tgt.prevX = _v1.x;
            tgt.prevZ = _v1.z;
            tgt.prevLatVel = latVel;

            const wiggleDrag = Math.abs(latVel) > 2.4 || latAccel > 3.5 ? 0.36 : 1.0;
            const desiredYaw = Math.atan2(-ux, -uz);
            const desiredPitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(uy, -0.95, 0.95)), -1.32, 1.32);

            const dyaw = Math.atan2(Math.sin(desiredYaw - this.playerYaw), Math.cos(desiredYaw - this.playerYaw));
            const dpitch = desiredPitch - this.playerPitch;

            const trackSpeed = (this.ads ? 5.6 : 4.2) * wiggleDrag;
            const maxStep = (this.ads ? 1.85 : 1.35) * wiggleDrag * dt;
            const stepYaw = THREE.MathUtils.clamp(dyaw * Math.min(1, dt * trackSpeed), -maxStep, maxStep);
            const stepPitch = THREE.MathUtils.clamp(dpitch * Math.min(1, dt * trackSpeed), -maxStep, maxStep);

            this.playerYaw += stepYaw;
            this.playerPitch = THREE.MathUtils.clamp(this.playerPitch + stepPitch, -1.32, 1.32);
            this.aimLocked = true;
            return;
          }
        }
      }
    }

    // Acquire closest visible enemy near center red dot
    this.aimLocked = false;
    if (this.manualAimImpulse > 0.24) return;

    const myTeam: Team = this.onlineRoomCode ? this.onlineTeam : 'alpha';
    let bestKind: 'npc' | 'remote' = 'npc';
    let bestId = '';
    let bestDot = acquireCos;
    let bestX = 0;
    let bestZ = 0;

    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      if (!npc.alive) continue;
      const isEnemy = this.onlineRoomCode ? npc.team !== myTeam : npc.squadId !== 0;
      if (!isEnemy) continue;
      const ty = npc.pos.y + (npc.crouching ? 0.92 : 1.24);
      const dx = npc.pos.x - eyeX;
      const dy = ty - eyeY;
      const dz = npc.pos.z - eyeZ;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 1.0 || dist > maxLockDist) continue;
      const dot = (fwdX * dx + fwdY * dy + fwdZ * dz) / dist;
      if (dot > bestDot && this.hasLineOfSight(eyeX, eyeY, eyeZ, npc.pos.x, ty, npc.pos.z)) {
        bestDot = dot;
        bestKind = 'npc';
        bestId = npc.id;
        bestX = npc.pos.x;
        bestZ = npc.pos.z;
      }
    }

    for (const rp of this.remotePlayers.values()) {
      if (!rp.alive || rp.team === myTeam) continue;
      const ty = rp.pos.y + (rp.crouching ? 0.92 : 1.24);
      const dx = rp.pos.x - eyeX;
      const dy = ty - eyeY;
      const dz = rp.pos.z - eyeZ;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 1.0 || dist > maxLockDist) continue;
      const dot = (fwdX * dx + fwdY * dy + fwdZ * dz) / dist;
      if (dot > bestDot && this.hasLineOfSight(eyeX, eyeY, eyeZ, rp.pos.x, ty, rp.pos.z)) {
        bestDot = dot;
        bestKind = 'remote';
        bestId = rp.userId;
        bestX = rp.pos.x;
        bestZ = rp.pos.z;
      }
    }

    if (bestId) {
      this.lockedTarget = {
        kind: bestKind,
        id: bestId,
        prevX: bestX,
        prevZ: bestZ,
        prevLatVel: 0,
      };
      this.aimLocked = true;
    }
  }

  private spawnExplosion(pos: THREE.Vector3) {
    let slot = this.explosions.find((e) => !e.active);
    if (!slot) {
      slot = this.explosions.reduce((oldest, curr) => (curr.age > oldest.age ? curr : oldest), this.explosions[0]);
    }
    if (!slot) return;

    slot.active = true;
    slot.age = 0;
    slot.group.position.set(pos.x, 0, pos.z);
    slot.group.visible = true;

    const baseHeight = Math.max(0.15, pos.y);
    slot.flashLight.position.set(0, baseHeight + 0.65, 0);
    slot.flashLight.intensity = 22;

    slot.innerCore.position.set(0, baseHeight + 0.25, 0);
    slot.innerCore.scale.setScalar(0.35);
    slot.innerCoreMat.opacity = 1;

    slot.fireball.position.set(0, baseHeight + 0.35, 0);
    slot.fireball.scale.setScalar(0.45);
    slot.fireballMat.color.setHex(0xffa733);
    slot.fireballMat.opacity = 0.95;

    slot.shockwave.position.set(0, 0.09, 0);
    slot.shockwave.scale.setScalar(0.4);
    slot.shockwaveMat.opacity = 0.92;

    for (let i = 0; i < slot.smokePuffs.length; i++) {
      const sp = slot.smokePuffs[i];
      sp.mesh.position.set(sp.dirX * 0.25, baseHeight + 0.2, sp.dirZ * 0.25);
      sp.mesh.scale.setScalar(0.35);
      sp.mat.opacity = 0;
    }

    for (let i = 0; i < slot.sparks.length; i++) {
      const sk = slot.sparks[i];
      const ang = (i / slot.sparks.length) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const spd = 8.5 + Math.random() * 9.5;
      sk.mesh.position.set(0, baseHeight + 0.35, 0);
      sk.vel.set(Math.cos(ang) * spd, 4.5 + Math.random() * 8.5, Math.sin(ang) * spd);
      sk.mat.opacity = 1;
      sk.mesh.visible = true;
    }
  }

  private detonateGrenade(pos: THREE.Vector3) {
    const distToPlayer = pos.distanceTo(this.playerPos);
    this.audio.playExplosion(distToPlayer);
    this.spawnExplosion(pos);
    this.spawnBurst(pos, 0xf97316, 16, 9.2);
    this.spawnBurst(pos, 0xfef08a, 10, 7.6);
    this.spawnBurst(pos, 0x262626, 14, 4.5);

    const proximity = Math.max(0, 1 - distToPlayer / 26);
    if (proximity > 0.02) {
      this.cameraShake = Math.max(this.cameraShake, proximity * 0.26);
    }

    const blastRadius = 8.5;
    let anyHit = false;
    let anyKill = false;
    const myTeam: Team = this.onlineRoomCode ? this.onlineTeam : 'alpha';

    for (const npc of this.npcs) {
      if (!npc.alive) continue;
      const isEnemy = this.onlineRoomCode ? npc.team !== myTeam : npc.squadId !== 0;
      if (!isEnemy) continue;
      const d = pos.distanceTo(npc.pos);
      if (d <= blastRadius) {
        const dmg = Math.round(125 * (1 - d / blastRadius));
        if (dmg > 4) {
          anyHit = true;
          const killed = this.damageNpc(npc, dmg, 'You', myTeam, 'Frag', false, true);
          if (killed) anyKill = true;
        }
      }
    }

    if (this.netClient && this.onlineRoomCode) {
      for (const rp of this.remotePlayers.values()) {
        if (!rp.alive || rp.team === myTeam) continue;
        const d = pos.distanceTo(rp.pos);
        if (d <= blastRadius) {
          const dmg = Math.round(Math.min(115, 120 * (1 - d / blastRadius)));
          if (dmg > 4) {
            anyHit = true;
            this.stats.damageDealt += dmg;
            this.netClient.send({
              type: 'player:hit',
              targetUserId: rp.userId,
              weaponId: this.weaponId,
              damage: dmg,
              headshot: false,
            });
            if (rp.hp - dmg <= 0) {
              anyKill = true;
              this.stats.eliminations += 1;
            }
          }
        }
      }
    }

    if (distToPlayer < 4.5 && this.playerAlive) {
      const selfDmg = Math.round(45 * (1 - distToPlayer / 4.5));
      if (selfDmg > 3) {
        this.damagePlayer(selfDmg, pos, 'Frag Self', myTeam === 'alpha' ? 0 : 1, '#f97316');
      }
    }

    if (anyHit) {
      this.hitmarkerSeq += 1;
      this.hitmarkerHeadshot = false;
      this.hitmarkerKill = anyKill;
      this.audio.playHitMarker(false, anyKill);
    }
    this.emitHud(true);
  }

  private updateGrenades(dt: number) {
    if (this.activeGrenades.length === 0) return;
    const obs = this.arena?.obstacles ?? [];
    for (let i = this.activeGrenades.length - 1; i >= 0; i--) {
      const g = this.activeGrenades[i];
      g.fuse -= dt;
      g.vel.y -= 17.5 * dt;
      g.group.position.addScaledVector(g.vel, dt);
      g.group.rotation.x += dt * 7;
      g.group.rotation.z += dt * 5;

      // Rapid fuse-warning LED blink + thin smoke trail
      const blinkRate = g.fuse < 0.55 ? 28 : 13;
      const blinkOn = Math.sin((1.55 - g.fuse) * blinkRate) > 0;
      g.ledMesh.scale.setScalar(blinkOn ? 1.35 : 0.45);
      g.smokeAccum += dt;
      if (g.smokeAccum >= 0.045) {
        g.smokeAccum = 0;
        this.spawnBurst(g.group.position, 0xc7bfb2, 1, 0.85);
      }

      if (g.group.position.y < 0.11) {
        g.group.position.y = 0.11;
        g.vel.y = Math.abs(g.vel.y) * 0.35;
        g.vel.x *= 0.65;
        g.vel.z *= 0.65;
      }

      for (let j = 0; j < obs.length; j++) {
        const o = obs[j];
        if (o.maxY < 0.35) continue;
        const p = g.group.position;
        if (p.y < o.maxY && p.x > o.minX - 0.12 && p.x < o.maxX + 0.12 && p.z > o.minZ - 0.12 && p.z < o.maxZ + 0.12) {
          g.vel.x *= -0.45;
          g.vel.z *= -0.45;
          p.addScaledVector(g.vel, dt * 1.5);
          break;
        }
      }

      if (g.fuse <= 0) {
        const blastPos = g.group.position.clone();
        this.scene.remove(g.group);
        this.activeGrenades.splice(i, 1);
        this.detonateGrenade(blastPos);
      }
    }
  }

  private updateEffects(dt: number) {
    for (let i = 0; i < this.tracers.length; i++) {
      const t = this.tracers[i];
      if (t.life <= 0) continue;
      t.life -= dt;
      if (t.life <= 0) {
        t.mesh.visible = false;
      } else {
        t.mat.opacity = (t.life / t.maxLife) * 0.85;
      }
    }

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
      } else {
        p.vel.y -= p.gravity * dt;
        p.mesh.position.addScaledVector(p.vel, dt);
        if (p.mesh.position.y < 0.05) {
          p.mesh.position.y = 0.05;
          p.vel.y *= -0.25;
        }
        p.mat.opacity = (p.life / p.maxLife) * 0.9;
      }
    }

    for (let i = 0; i < this.explosions.length; i++) {
      const ex = this.explosions[i];
      if (!ex.active) continue;
      ex.age += dt;
      if (ex.age >= ex.duration) {
        ex.active = false;
        ex.group.visible = false;
        ex.flashLight.intensity = 0;
        continue;
      }

      const age = ex.age;
      // Stage 1: blinding flash core & PointLight decay
      const lightFrac = Math.max(0, 1 - age / 0.28);
      ex.flashLight.intensity = 22 * lightFrac * lightFrac;

      const coreFrac = Math.max(0, 1 - age / 0.19);
      ex.innerCore.scale.setScalar(0.4 + Math.min(1, age / 0.12) * 2.1);
      ex.innerCoreMat.opacity = coreFrac;

      // Stage 2: fiery expanding plasma fireball
      const fireT = Math.min(1, age / 0.44);
      const fireEase = 1 - Math.pow(1 - fireT, 3);
      ex.fireball.scale.set(0.5 + fireEase * 3.5, 0.5 + fireEase * 3.2, 0.5 + fireEase * 3.5);
      ex.fireball.position.y = 0.45 + fireEase * 1.4;
      ex.fireballMat.opacity = Math.max(0, (1 - fireT) * 0.95);
      if (fireT > 0.45) {
        ex.fireballMat.color.setHex(0xd9480f);
      }

      // Stage 3: ground shockwave blast ring
      const ringT = Math.min(1, age / 0.46);
      const ringScale = 0.6 + (1 - Math.pow(1 - ringT, 2)) * 8.4;
      ex.shockwave.scale.setScalar(ringScale);
      ex.shockwaveMat.opacity = Math.max(0, (1 - ringT) * 0.88);

      // Stage 4: rising billowing dark smoke plumes
      for (let s = 0; s < ex.smokePuffs.length; s++) {
        const sp = ex.smokePuffs[s];
        const sAge = Math.max(0, age - sp.delay);
        const sT = Math.min(1, sAge / (ex.duration - sp.delay));
        const sEase = 1 - Math.pow(1 - sT, 2);
        sp.mesh.position.set(
          sp.dirX * (0.4 + sEase * 2.6),
          0.35 + sEase * sp.rise,
          sp.dirZ * (0.4 + sEase * 2.6),
        );
        sp.mesh.scale.setScalar(sp.baseScale * (0.45 + sEase * 2.25));
        const fadeIn = Math.min(1, sAge / 0.14);
        const fadeOut = Math.max(0, 1 - Math.max(0, sT - 0.22) / 0.78);
        sp.mat.opacity = fadeIn * fadeOut * 0.68;
      }

      // Stage 5: glowing shrapnel streaks aligned along velocity
      const sparkFade = Math.max(0, 1 - age / 0.68);
      for (let k = 0; k < ex.sparks.length; k++) {
        const sk = ex.sparks[k];
        if (sparkFade <= 0) {
          sk.mesh.visible = false;
          continue;
        }
        sk.vel.y -= 18.5 * dt;
        sk.mesh.position.addScaledVector(sk.vel, dt);
        if (sk.mesh.position.y < 0.05) {
          sk.mesh.position.y = 0.05;
          sk.vel.y *= -0.35;
          sk.vel.x *= 0.7;
          sk.vel.z *= 0.7;
        }
        if (sk.vel.lengthSq() > 0.1) {
          _v1.copy(sk.mesh.position).add(sk.vel);
          sk.mesh.lookAt(_v1);
        }
        sk.mat.opacity = sparkFade;
      }
    }
  }

  // === Circular Tactical Radar Canvas Renderer ===
  private renderRadar() {
    const canvas = this.radarCanvas;
    const arena = this.arena;
    if (!canvas || !arena || this.phase === 'title') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const cxCenter = w * 0.5;
    const cyCenter = h * 0.5;
    const radarR = Math.min(w, h) * 0.5;
    ctx.clearRect(0, 0, w, h);

    ctx.save();
    ctx.beginPath();
    ctx.arc(cxCenter, cyCenter, radarR - 1, 0, Math.PI * 2);
    ctx.clip();

    ctx.fillStyle = 'rgba(16, 16, 15, 0.86)';
    ctx.fillRect(0, 0, w, h);

    // Concentric tactical range rings + crosshairs
    ctx.strokeStyle = 'rgba(245, 240, 228, 0.12)';
    ctx.lineWidth = 1;
    for (const frac of [0.34, 0.68]) {
      ctx.beginPath();
      ctx.arc(cxCenter, cyCenter, radarR * frac, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cxCenter, 0);
    ctx.lineTo(cxCenter, h);
    ctx.moveTo(0, cyCenter);
    ctx.lineTo(w, cyCenter);
    ctx.stroke();

    // Unbounded Chill City centers radar on the player (105m range); bounded maps frame full arena
    const localRange = 105;
    const sx = (x: number) =>
      arena.unbounded
        ? cxCenter + ((x - this.playerPos.x) / (localRange * 2)) * w
        : ((x + arena.halfW) / (arena.halfW * 2)) * w;
    const sz = (z: number) =>
      arena.unbounded
        ? cyCenter + ((z - this.playerPos.z) / (localRange * 2)) * h
        : ((z + arena.halfL) / (arena.halfL * 2)) * h;

    // Clamp off-edge blip inside circular bezel so remote targets stay visible on perimeter
    const clampBlip = (bx: number, bz: number): [number, number, boolean] => {
      const dx = bx - cxCenter;
      const dy = bz - cyCenter;
      const dist = Math.hypot(dx, dy);
      const maxR = radarR - 6;
      if (dist <= maxR) return [bx, bz, false];
      const s = maxR / Math.max(1, dist);
      return [cxCenter + dx * s, cyCenter + dy * s, true];
    };

    // Zone Control ring on radar
    if (this.mode === 'domination') {
      const cz = arena.captureZone;
      const cx = sx(cz.x);
      const czz = sz(cz.z);
      const span = arena.unbounded ? localRange * 2 : arena.halfW * 2;
      const rad = (cz.radius / span) * w;
      const fill =
        this.captureOwner === 'alpha'
          ? 'rgba(56, 189, 248, 0.24)'
          : this.captureOwner === 'bravo'
            ? 'rgba(239, 68, 68, 0.24)'
            : 'rgba(229, 169, 60, 0.22)';
      const stroke =
        this.captureOwner === 'alpha'
          ? '#38bdf8'
          : this.captureOwner === 'bravo'
            ? '#ef4444'
            : '#e5a93c';
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(cx, czz, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Cover footprints
    ctx.fillStyle = 'rgba(186, 172, 148, 0.34)';
    for (const o of arena.obstacles) {
      if (o.id.startsWith('bound_')) continue;
      const x1 = sx(o.minX);
      const z1 = sz(o.minZ);
      const x2 = sx(o.maxX);
      const z2 = sz(o.maxZ);
      if (x2 < -10 || x1 > w + 10 || z2 < -10 || z1 > h + 10) continue;
      ctx.fillRect(x1, z1, x2 - x1, z2 - z1);
    }

    // Squad Markers (AI + Remote Human Players)
    const myTeam: Team = this.onlineRoomCode ? this.onlineTeam : 'alpha';
    for (const npc of this.npcs) {
      if (!npc.alive) continue;
      const [nx, nz] = clampBlip(sx(npc.pos.x), sz(npc.pos.z));
      const isAlly = this.onlineRoomCode ? npc.team === myTeam : npc.squadId === 0;
      if (isAlly) {
        ctx.fillStyle = npc.squadColorCss;
        ctx.beginPath();
        ctx.arc(nx, nz, 3.2, 0, Math.PI * 2);
        ctx.fill();
        if (npc.inCover) {
          ctx.strokeStyle = '#facc15';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(nx, nz, 4.9, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else {
        ctx.save();
        ctx.globalAlpha = npc.spottedTimer > 0 || this.activeTeamCount > 2 ? 0.9 : 0.48;
        ctx.fillStyle = npc.squadColorCss;
        ctx.beginPath();
        ctx.moveTo(nx, nz - 3.6);
        ctx.lineTo(nx + 3.2, nz + 2.8);
        ctx.lineTo(nx - 3.2, nz + 2.8);
        ctx.closePath();
        ctx.fill();
        if (npc.inCover && npc.spottedTimer > 0) {
          ctx.strokeStyle = '#facc15';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    for (const rp of this.remotePlayers.values()) {
      if (!rp.alive) continue;
      const [rx, rz] = clampBlip(sx(rp.pos.x), sz(rp.pos.z));
      if (rp.team === myTeam) {
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.arc(rx, rz, 3.8, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.moveTo(rx, rz - 4);
        ctx.lineTo(rx + 3.5, rz + 3);
        ctx.lineTo(rx - 3.5, rz + 3);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Player cone & chevron
    if (this.playerAlive) {
      const px = sx(this.playerPos.x);
      const pz = sz(this.playerPos.z);
      const dirAngle = -this.playerYaw - Math.PI / 2;
      ctx.fillStyle = 'rgba(250, 204, 21, 0.16)';
      ctx.beginPath();
      ctx.moveTo(px, pz);
      ctx.arc(px, pz, 18, dirAngle - 0.55, dirAngle + 0.55);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(px, pz, 3.8, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private emitHud(force = false) {
    if (!force && this.hudEmitAccum < 0.065) return;
    this.hudEmitAccum = 0;

    // Trim expired kill feed entries after 7s
    this.killFeed = this.killFeed.filter((k) => this.elapsed - k.timestamp < 7.5);

    const spec = WEAPONS[this.weaponId];
    const moveRatio = Math.min(1, Math.hypot(this.playerVel.x, this.playerVel.z) / 7);
    const spreadPx = Math.round(
      (this.ads ? 4 : 10) +
        spec.spreadHip * 260 +
        moveRatio * 10 +
        this.recoilKickPitch * 180,
    );
    const spectate = this.spectateTargetId ? this.npcById.get(this.spectateTargetId) : null;

    const squads = this.getSquadStatuses();
    const teamsAlive = squads.filter((s) => s.alive > 0).length;

    this.onHudUpdate({
      phase: this.phase,
      mapId: this.mapId,
      mode: this.mode,
      roundNumber: this.roundNumber,
      maxRounds: MATCH_TARGET_ROUNDS * 2 - 1,
      alphaRounds: this.alphaRounds,
      bravoRounds: this.bravoRounds,
      alphaScore: Math.floor(this.alphaScore),
      bravoScore: Math.floor(this.bravoScore),
      targetScore: MODE_CONFIGS[this.mode].targetScore,
      alphaAlive:
        this.countAlive('alpha') +
        (this.activeTeamCount > 2 && this.playerAlive && !this.onlineRoomCode ? 1 : 0),
      bravoAlive: this.countAlive('bravo'),
      alphaTotal: this.teamSize,
      bravoTotal: this.activeTeamCount > 2 ? 11 * this.teamSize : this.teamSize,
      timeRemaining: this.timeRemaining,
      playerAlive: this.playerAlive,
      respawnTimer: this.playerRespawnTimer,
      captureProgress: this.captureProgress,
      captureOwner: this.captureOwner,
      hp: Math.ceil(this.hp),
      maxHp: this.maxHp,
      armor: Math.ceil(this.armor),
      maxArmor: this.maxArmor,
      grenades: this.grenades,
      maxGrenades: this.maxGrenades,
      medkits: this.medkits,
      maxMedkits: this.maxMedkits,
      weaponId: this.weaponId,
      ammo: {
        carbine: { ...this.ammo.carbine },
        shotgun: { ...this.ammo.shotgun },
        marksman: { ...this.ammo.marksman },
      },
      reloading: this.reloading,
      reloadProgress: this.reloading ? 1 - this.reloadTimer / spec.reloadTime : 0,
      ads: this.ads,
      aimLocked: this.aimLocked,
      sprinting:
        (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) &&
        this.keys.has('KeyW') &&
        !this.ads,
      crouching:
        this.keys.has('ControlLeft') || this.keys.has('ControlRight') || this.touchCrouch,
      crosshairSpread: spreadPx,
      squadOrder: this.squadOrder,
      difficulty: this.difficulty,
      pointerLocked: this.pointerLocked,
      muted: this.audio.isMuted(),
      invertY: this.invertY,
      alphaInCover: this.npcs.filter((n) => n.alive && n.team === 'alpha' && n.inCover).length,
      bravoInCover: this.npcs.filter((n) => n.alive && n.team === 'bravo' && n.inCover).length,
      hitmarkerSeq: this.hitmarkerSeq,
      hitmarkerHeadshot: this.hitmarkerHeadshot,
      hitmarkerKill: this.hitmarkerKill,
      damageSeq: this.damageSeq,
      damageAngle: this.damageAngle,
      killFeed: [...this.killFeed],
      stats: { ...this.stats },
      roundSummary: this.roundSummary ? { ...this.roundSummary } : null,
      modelLoaded: this.modelLoaded,
      modelError: this.modelError,
      spectateName: !this.playerAlive && spectate ? spectate.name : null,
      teamNames: {
        alpha: this.onlineAlphaName,
        bravo: this.activeTeamCount > 2 ? `${teamsAlive}/12 Teams` : this.onlineBravoName,
      },
      teamCount: this.activeTeamCount,
      teamsAlive,
      squads,
      teamSize: this.teamSize,
      mapLoading: this.mapLoading,
    });
  }

  private respawnNpc(npc: NpcEntity) {
    const sp = npc.homeSpawn;
    const diff = DIFFICULTY_CONFIGS[this.difficulty];
    npc.pos.set(sp.x + (Math.random() - 0.5) * 1.4, 0, sp.z + (Math.random() - 0.5) * 1.4);
    npc.vel.set(0, 0, 0);
    npc.yaw = this.activeTeamCount > 2 ? Math.atan2(-sp.x, -sp.z) : npc.team === 'alpha' ? Math.PI : 0;
    npc.maxHp =
      npc.squadId === 0
        ? diff.allyHp
        : this.activeTeamCount > 2
          ? Math.round(diff.enemyHp * 0.9)
          : diff.enemyHp;
    npc.hp = npc.maxHp;
    npc.alive = true;
    npc.crouching = false;
    npc.mag = WEAPONS[npc.weaponId].magSize;
    npc.reloadTimer = 0;
    npc.fireCooldown = 0.5;
    npc.reactionTimer = 0;
    npc.state = 'formation';
    npc.stateTimer = 0.3;
    npc.coverPos = null;
    npc.inCover = false;
    npc.respawnTimer = 0;
    npc.visual.deathProgress = 0;
    npc.visual.bodyPivot.rotation.set(0, npc.yaw, 0);
    npc.visual.bodyPivot.position.set(0, 0, 0);
    npc.visual.root.position.copy(npc.pos);
    npc.visual.setHpRatio(1, false);
  }

  private updateDominationZone(dt: number) {
    if (this.mode !== 'domination' || this.phase !== 'playing' || !this.arena) return;
    const cz = this.arena.captureZone;
    const rSq = cz.radius * cz.radius;
    let alphaCount = 0;
    let bravoCount = 0;
    for (const npc of this.npcs) {
      if (!npc.alive) continue;
      const dx = npc.pos.x - cz.x;
      const dz = npc.pos.z - cz.z;
      if (dx * dx + dz * dz <= rSq) {
        if (npc.team === 'alpha') alphaCount++;
        else bravoCount++;
      }
    }
    if (this.playerAlive) {
      const dx = this.playerPos.x - cz.x;
      const dz = this.playerPos.z - cz.z;
      if (dx * dx + dz * dz <= rSq) {
        const myTeam: Team = this.onlineRoomCode ? this.onlineTeam : 'alpha';
        if (myTeam === 'alpha') alphaCount++;
        else bravoCount++;
      }
    }

    const diffCount = alphaCount - bravoCount;
    if (diffCount !== 0) {
      this.captureProgress = THREE.MathUtils.clamp(
        this.captureProgress + diffCount * dt * 0.24,
        -1,
        1,
      );
      if (this.captureProgress >= 1) this.captureOwner = 'alpha';
      else if (this.captureProgress <= -1) this.captureOwner = 'bravo';
      else if (
        (this.captureOwner === 'alpha' && this.captureProgress < 0) ||
        (this.captureOwner === 'bravo' && this.captureProgress > 0)
      ) {
        this.captureOwner = null;
      }
    }

    if (this.captureOwner === 'alpha') {
      this.alphaScore = Math.min(MODE_CONFIGS.domination.targetScore, this.alphaScore + dt * 2.6);
    } else if (this.captureOwner === 'bravo') {
      this.bravoScore = Math.min(MODE_CONFIGS.domination.targetScore, this.bravoScore + dt * 2.6);
    }

    this.arena.setCaptureVisual(true, this.captureOwner, this.captureProgress);
    this.checkRoundOutcome();
  }

  // === Render Loop (GPU rAF + Software-WebGL afterDraw Pacing) ===
  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
    if (!sync) {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        gl.deleteSync(sync);
        return;
      }
      const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 6);
      } else {
        gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 6);
  }

  private scheduleNextFrame() {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  private tick = () => {
    if (this.disposed) return;
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.elapsed += dt;
    this.hudEmitAccum += dt;

    if (!this.contextLost && this.arena) {
      this.arena.update(dt, this.elapsed);

      if (this.phase === 'playing') {
        this.timeRemaining = Math.max(0, this.timeRemaining - dt);
        this.updateDominationZone(dt);
        if (this.timeRemaining <= 0) {
          if (this.mode === 'elimination') {
            const alphaAlive = this.countAlive('alpha');
            const bravoAlive = this.countAlive('bravo');
            this.endRound(alphaAlive >= bravoAlive ? 'alpha' : 'bravo', 'Time expired');
          } else {
            this.endRound(this.alphaScore >= this.bravoScore ? 'alpha' : 'bravo', 'Time expired');
          }
        }
      }

      this.updatePlayer(dt);
      if (this.phase !== 'paused') {
        this.updateNpcs(dt);
        this.updateRemotePlayers(dt);
      }
      if (this.phase === 'playing' && this.playerAlive && this.netClient && this.onlineRoomCode) {
        this.netMoveAccum += dt;
        if (this.netMoveAccum >= 0.05) {
          this.netMoveAccum = 0;
          const crouching = this.keys.has('ControlLeft') || this.keys.has('ControlRight') || this.touchCrouch;
          const sprinting = (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) && !crouching && !this.ads;
          this.netClient.send({
            type: 'player:move',
            x: this.playerPos.x,
            y: this.playerPos.y,
            z: this.playerPos.z,
            yaw: this.playerYaw,
            pitch: this.playerPitch,
            crouching,
            sprinting,
            weaponId: this.weaponId,
          });
        }
      }
      this.updateGrenades(dt);
      this.updateEffects(dt);
      this.renderRadar();
      this.renderer.render(this.scene, this.camera);
    } else if (!this.contextLost) {
      this.renderer.render(this.scene, this.camera);
    }

    this.emitHud(false);
    this.scheduleNextFrame();
  };

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);

    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('wheel', this.onWheel);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('mousedown', this.onMouseDown);
    canvas.removeEventListener('contextmenu', this.onContextMenu);
    canvas.removeEventListener('webglcontextlost', this.onContextLost);
    canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.resizeObserver?.disconnect();

    this.detachOnlineSession();
    this.clearActiveGrenades();
    this.audio.dispose();
    this.weaponRig.dispose();
    this.arena?.dispose();
    this.arena = null;
    this.textures.dispose();
    this.tracerGeo.dispose();
    this.particleGeo.dispose();
    this.grenadeBodyGeo.dispose();
    this.grenadeCapGeo.dispose();
    this.grenadeLedGeo.dispose();
    this.grenadeMat.dispose();
    this.grenadeLedMat.dispose();
    this.expSphereGeo.dispose();
    this.expRingGeo.dispose();
    this.expSparkGeo.dispose();
    this.tracers.forEach((t) => t.mat.dispose());
    this.particles.forEach((p) => p.mat.dispose());
    this.explosions.forEach((ex) => {
      ex.innerCoreMat.dispose();
      ex.fireballMat.dispose();
      ex.shockwaveMat.dispose();
      ex.smokePuffs.forEach((s) => s.mat.dispose());
      ex.sparks.forEach((k) => k.mat.dispose());
    });
    this.renderer.dispose();
    if (canvas.parentElement === this.mountEl) {
      this.mountEl.removeChild(canvas);
    }
  }
}
