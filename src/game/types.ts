export type Team = 'alpha' | 'bravo';

export type WeaponId = 'carbine' | 'shotgun' | 'marksman';

export type Difficulty = 'standard' | 'veteran' | 'elite';

export type SquadOrder = 'advance' | 'hold' | 'regroup';

export type GamePhase =
  | 'title'
  | 'playing'
  | 'paused'
  | 'roundEnd'
  | 'matchEnd';

export interface WeaponSpec {
  id: WeaponId;
  slot: 1 | 2 | 3;
  name: string;
  shortName: string;
  damage: number;
  headshotMult: number;
  pellets: number;
  fireRate: number; // shots per second
  automatic: boolean;
  magSize: number;
  reserveMax: number;
  reloadTime: number; // seconds
  spreadHip: number; // radians
  spreadAds: number; // radians
  recoilPitch: number; // radians
  recoilYaw: number; // radians
  adsFov: number;
  range: number;
  moveSpreadMult: number;
}

export const WEAPONS: Record<WeaponId, WeaponSpec> = {
  carbine: {
    id: 'carbine',
    slot: 1,
    name: 'MK-18 Carbine',
    shortName: 'MK-18',
    damage: 27,
    headshotMult: 2.35,
    pellets: 1,
    fireRate: 9.2,
    automatic: true,
    magSize: 30,
    reserveMax: 150,
    reloadTime: 1.55,
    spreadHip: 0.022,
    spreadAds: 0.0045,
    recoilPitch: 0.014,
    recoilYaw: 0.006,
    adsFov: 48,
    range: 130,
    moveSpreadMult: 1.55,
  },
  shotgun: {
    id: 'shotgun',
    slot: 2,
    name: 'M870 Tactical',
    shortName: 'M870',
    damage: 16,
    headshotMult: 1.75,
    pellets: 8,
    fireRate: 1.35,
    automatic: false,
    magSize: 8,
    reserveMax: 32,
    reloadTime: 1.9,
    spreadHip: 0.072,
    spreadAds: 0.048,
    recoilPitch: 0.055,
    recoilYaw: 0.022,
    adsFov: 58,
    range: 48,
    moveSpreadMult: 1.15,
  },
  marksman: {
    id: 'marksman',
    slot: 3,
    name: 'SR-25 Marksman',
    shortName: 'SR-25',
    damage: 72,
    headshotMult: 2.6,
    pellets: 1,
    fireRate: 1.75,
    automatic: false,
    magSize: 10,
    reserveMax: 40,
    reloadTime: 1.85,
    spreadHip: 0.036,
    spreadAds: 0.0012,
    recoilPitch: 0.038,
    recoilYaw: 0.008,
    adsFov: 28,
    range: 180,
    moveSpreadMult: 2.0,
  },
};

export const WEAPON_ORDER: WeaponId[] = ['carbine', 'shotgun', 'marksman'];

export interface ObstacleBox {
  id: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  blocksSight: boolean;
  materialKind: 'metal' | 'concrete' | 'wood' | 'sandbag' | 'rock';
}

export interface CoverNode {
  x: number;
  z: number;
  lane: 'left' | 'mid' | 'right';
  side: 'alpha' | 'center' | 'bravo';
}

export interface KillFeedItem {
  id: number;
  killer: string;
  killerTeam: Team;
  victim: string;
  victimTeam: Team;
  weapon: string;
  headshot: boolean;
  timestamp: number;
}

export interface MatchStats {
  eliminations: number;
  headshots: number;
  assists: number;
  damageDealt: number;
  shotsFired: number;
  shotsHit: number;
  roundsWon: number;
  roundsLost: number;
  deaths: number;
}

export interface RoundSummary {
  winner: Team;
  reason: string;
  roundNumber: number;
  alphaAlive: number;
  bravoAlive: number;
  playerElimsThisRound: number;
  matchOver: boolean;
}

export interface WeaponAmmoState {
  mag: number;
  reserve: number;
}

export interface HudSnapshot {
  phase: GamePhase;
  roundNumber: number;
  maxRounds: number;
  alphaRounds: number;
  bravoRounds: number;
  alphaAlive: number;
  bravoAlive: number;
  alphaTotal: number;
  bravoTotal: number;
  timeRemaining: number;
  playerAlive: boolean;
  hp: number;
  maxHp: number;
  armor: number;
  maxArmor: number;
  weaponId: WeaponId;
  ammo: Record<WeaponId, WeaponAmmoState>;
  reloading: boolean;
  reloadProgress: number;
  ads: boolean;
  sprinting: boolean;
  crouching: boolean;
  crosshairSpread: number;
  squadOrder: SquadOrder;
  difficulty: Difficulty;
  pointerLocked: boolean;
  muted: boolean;
  invertY: boolean;
  alphaInCover: number;
  bravoInCover: number;
  hitmarkerSeq: number;
  hitmarkerHeadshot: boolean;
  hitmarkerKill: boolean;
  damageSeq: number;
  damageAngle: number; // radians relative to player forward
  killFeed: KillFeedItem[];
  stats: MatchStats;
  roundSummary: RoundSummary | null;
  modelLoaded: boolean;
  modelError: string | null;
  spectateName: string | null;
}

export interface DifficultyConfig {
  label: string;
  enemyHp: number;
  allyHp: number;
  enemyAccuracy: number;
  enemyReactionTime: number;
  enemyBurstCooldown: number;
  enemyDamageScale: number;
}

export const DIFFICULTY_CONFIGS: Record<Difficulty, DifficultyConfig> = {
  standard: {
    label: 'Standard',
    enemyHp: 100,
    allyHp: 110,
    enemyAccuracy: 0.42,
    enemyReactionTime: 0.58,
    enemyBurstCooldown: 0.65,
    enemyDamageScale: 0.72,
  },
  veteran: {
    label: 'Veteran',
    enemyHp: 115,
    allyHp: 105,
    enemyAccuracy: 0.58,
    enemyReactionTime: 0.4,
    enemyBurstCooldown: 0.48,
    enemyDamageScale: 0.92,
  },
  elite: {
    label: 'Elite',
    enemyHp: 130,
    allyHp: 100,
    enemyAccuracy: 0.74,
    enemyReactionTime: 0.28,
    enemyBurstCooldown: 0.36,
    enemyDamageScale: 1.12,
  },
};

export const ARENA_HALF_W = 36;
export const ARENA_HALF_L = 44;
export const MATCH_TARGET_ROUNDS = 3; // First to 3 rounds (best of 5)
export const ROUND_DURATION_SECONDS = 150;
export const SQUAD_SIZE = 6;
