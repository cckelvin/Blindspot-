export type Team = 'alpha' | 'bravo';

export type WeaponId = 'carbine' | 'shotgun' | 'marksman';

export type Difficulty = 'standard' | 'veteran' | 'elite';

export type MapId = 'highway' | 'harbor' | 'arctic';

export type GameMode = 'elimination' | 'tdm' | 'domination';

export type SquadOrder = 'advance' | 'hold' | 'regroup';

export type GamePhase =
  | 'title'
  | 'playing'
  | 'paused'
  | 'roundEnd'
  | 'matchEnd';

export interface MapConfig {
  id: MapId;
  label: string;
  shortLabel: string;
  subtitle: string;
  halfW: number;
  halfL: number;
  captureZone: { x: number; z: number; radius: number };
}

export const MAP_ORDER: MapId[] = ['highway', 'harbor', 'arctic'];

export const MAP_CONFIGS: Record<MapId, MapConfig> = {
  highway: {
    id: 'highway',
    label: 'NY Highway I-95',
    shortLabel: 'I-95 NY',
    subtitle: 'Trans-Manhattan Expressway · real-scale NYC skyline',
    halfW: 25,
    halfL: 44,
    captureZone: { x: 0, z: 0, radius: 7.5 },
  },
  harbor: {
    id: 'harbor',
    label: 'Harbor Yard',
    shortLabel: 'Harbor',
    subtitle: 'Coastal cargo dock · tight choke alleys',
    halfW: 38,
    halfL: 44,
    captureZone: { x: 0, z: 0, radius: 8.0 },
  },
  arctic: {
    id: 'arctic',
    label: 'Arctic Relay',
    shortLabel: 'Arctic',
    subtitle: 'Alpine radar base · long bunker sightlines',
    halfW: 36,
    halfL: 42,
    captureZone: { x: 0, z: 0, radius: 7.5 },
  },
};

export interface ModeConfig {
  id: GameMode;
  label: string;
  shortLabel: string;
  description: string;
  durationSeconds: number;
  targetScore: number;
  respawns: boolean;
  respawnDelay: number;
}

export const MODE_ORDER: GameMode[] = ['elimination', 'tdm', 'domination'];

export const MODE_CONFIGS: Record<GameMode, ModeConfig> = {
  elimination: {
    id: 'elimination',
    label: 'Elimination',
    shortLabel: 'Elim',
    description: 'Best of 5 · no respawns per round',
    durationSeconds: 150,
    targetScore: 3,
    respawns: false,
    respawnDelay: 0,
  },
  tdm: {
    id: 'tdm',
    label: 'Team Deathmatch',
    shortLabel: 'TDM',
    description: 'First squad to 25 kills · fast respawns',
    durationSeconds: 240,
    targetScore: 25,
    respawns: true,
    respawnDelay: 3.0,
  },
  domination: {
    id: 'domination',
    label: 'Zone Control',
    shortLabel: 'Zone',
    description: 'Hold center sector to reach 100 pts',
    durationSeconds: 240,
    targetScore: 100,
    respawns: true,
    respawnDelay: 3.5,
  },
};

export interface WeaponSpec {
  id: WeaponId;
  slot: 1 | 2 | 3;
  name: string;
  shortName: string;
  damage: number;
  headshotMult: number;
  pellets: number;
  fireRate: number;
  automatic: boolean;
  magSize: number;
  reserveMax: number;
  reloadTime: number;
  spreadHip: number;
  spreadAds: number;
  recoilPitch: number;
  recoilYaw: number;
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

export interface SquadFaction {
  id: number;
  name: string;
  shortName: string;
  colorHex: number;
  colorCss: string;
}

export const NY_TEN_SQUADS: SquadFaction[] = [
  { id: 0, name: 'Alpha',   shortName: 'ALP', colorHex: 0x38bdf8, colorCss: '#38bdf8' },
  { id: 1, name: 'Bravo',   shortName: 'BRV', colorHex: 0xef4444, colorCss: '#ef4444' },
  { id: 2, name: 'Charlie', shortName: 'CHL', colorHex: 0xf59e0b, colorCss: '#f59e0b' },
  { id: 3, name: 'Delta',   shortName: 'DLT', colorHex: 0x22c55e, colorCss: '#22c55e' },
  { id: 4, name: 'Echo',    shortName: 'ECH', colorHex: 0xa855f7, colorCss: '#a855f7' },
  { id: 5, name: 'Foxtrot', shortName: 'FOX', colorHex: 0xec4899, colorCss: '#ec4899' },
  { id: 6, name: 'Golf',    shortName: 'GLF', colorHex: 0x14b8a6, colorCss: '#14b8a6' },
  { id: 7, name: 'Hotel',   shortName: 'HTL', colorHex: 0xf97316, colorCss: '#f97316' },
  { id: 8, name: 'India',   shortName: 'IND', colorHex: 0xeab308, colorCss: '#eab308' },
  { id: 9, name: 'Juliet',  shortName: 'JUL', colorHex: 0x84cc16, colorCss: '#84cc16' },
];

export interface SquadStatus {
  id: number;
  name: string;
  shortName: string;
  colorCss: string;
  alive: number;
  score: number;
}

export interface KillFeedItem {
  id: number;
  killer: string;
  killerTeam: Team;
  killerColor?: string;
  victim: string;
  victimTeam: Team;
  victimColor?: string;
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
  mapId: MapId;
  mode: GameMode;
  roundNumber: number;
  maxRounds: number;
  alphaRounds: number;
  bravoRounds: number;
  alphaScore: number;
  bravoScore: number;
  targetScore: number;
  alphaAlive: number;
  bravoAlive: number;
  alphaTotal: number;
  bravoTotal: number;
  timeRemaining: number;
  playerAlive: boolean;
  respawnTimer: number;
  captureProgress: number; // -1 bravo, 0 neutral, +1 alpha
  captureOwner: Team | null;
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
  damageAngle: number;
  killFeed: KillFeedItem[];
  stats: MatchStats;
  roundSummary: RoundSummary | null;
  modelLoaded: boolean;
  modelError: string | null;
  spectateName: string | null;
  teamNames: { alpha: string; bravo: string };
  teamCount: number;
  teamsAlive: number;
  squads: SquadStatus[];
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
export const MATCH_TARGET_ROUNDS = 3;
export const ROUND_DURATION_SECONDS = 150;
export const SQUAD_SIZE = 6;
