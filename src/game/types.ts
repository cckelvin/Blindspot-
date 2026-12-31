export type Team = 'alpha' | 'bravo';

export type WeaponId = 'carbine' | 'shotgun' | 'marksman';

export type Difficulty = 'standard' | 'veteran' | 'elite';

export type MapId = 'highway' | 'refinery' | 'harbor' | 'arctic';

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

export const MAP_ORDER: MapId[] = ['highway', 'refinery', 'harbor', 'arctic'];

export const MAP_CONFIGS: Record<MapId, MapConfig> = {
  highway: {
    id: 'highway',
    label: 'Chill City',
    shortLabel: 'Chill City',
    subtitle: 'Open NYC Metropolis · Zero exploration barriers · 12 scattered teams',
    halfW: 27,
    halfL: 78,
    captureZone: { x: 0, z: 0, radius: 9.0 },
  },
  refinery: {
    id: 'refinery',
    label: 'Mesa Refinery',
    shortLabel: 'Refinery',
    subtitle: 'Canyon oil facility · helipad, towers & pipe catwalks',
    halfW: 40,
    halfL: 46,
    captureZone: { x: 0, z: 0, radius: 8.5 },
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
    name: 'M4A1 Carbine',
    shortName: 'M4A1',
    damage: 27,
    headshotMult: 2.35,
    pellets: 1,
    fireRate: 9.4,
    automatic: true,
    magSize: 30,
    reserveMax: 150,
    reloadTime: 1.65,
    spreadHip: 0.021,
    spreadAds: 0.0042,
    recoilPitch: 0.013,
    recoilYaw: 0.0055,
    adsFov: 48,
    range: 145,
    moveSpreadMult: 1.5,
  },
  shotgun: {
    id: 'shotgun',
    slot: 2,
    name: 'M240B LMG',
    shortName: 'M240B',
    damage: 24,
    headshotMult: 1.95,
    pellets: 1,
    fireRate: 10.6,
    automatic: true,
    magSize: 60,
    reserveMax: 180,
    reloadTime: 2.35,
    spreadHip: 0.032,
    spreadAds: 0.0085,
    recoilPitch: 0.016,
    recoilYaw: 0.011,
    adsFov: 52,
    range: 155,
    moveSpreadMult: 1.65,
  },
  marksman: {
    id: 'marksman',
    slot: 3,
    name: 'SCAR-H Marksman',
    shortName: 'SCAR-H',
    damage: 58,
    headshotMult: 2.45,
    pellets: 1,
    fireRate: 3.1,
    automatic: false,
    magSize: 20,
    reserveMax: 80,
    reloadTime: 1.95,
    spreadHip: 0.032,
    spreadAds: 0.0014,
    recoilPitch: 0.032,
    recoilYaw: 0.008,
    adsFov: 32,
    range: 195,
    moveSpreadMult: 1.85,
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

export const NY_TWELVE_SQUADS: SquadFaction[] = [
  { id: 0,  name: 'Alpha',   shortName: 'ALP', colorHex: 0x38bdf8, colorCss: '#38bdf8' },
  { id: 1,  name: 'Bravo',   shortName: 'BRV', colorHex: 0xef4444, colorCss: '#ef4444' },
  { id: 2,  name: 'Charlie', shortName: 'CHL', colorHex: 0xf59e0b, colorCss: '#f59e0b' },
  { id: 3,  name: 'Delta',   shortName: 'DLT', colorHex: 0x22c55e, colorCss: '#22c55e' },
  { id: 4,  name: 'Echo',    shortName: 'ECH', colorHex: 0xa855f7, colorCss: '#a855f7' },
  { id: 5,  name: 'Foxtrot', shortName: 'FOX', colorHex: 0xec4899, colorCss: '#ec4899' },
  { id: 6,  name: 'Golf',    shortName: 'GLF', colorHex: 0x14b8a6, colorCss: '#14b8a6' },
  { id: 7,  name: 'Hotel',   shortName: 'HTL', colorHex: 0xf97316, colorCss: '#f97316' },
  { id: 8,  name: 'India',   shortName: 'IND', colorHex: 0xeab308, colorCss: '#eab308' },
  { id: 9,  name: 'Juliet',  shortName: 'JUL', colorHex: 0x84cc16, colorCss: '#84cc16' },
  { id: 10, name: 'Kilo',    shortName: 'KIL', colorHex: 0x06b6d4, colorCss: '#06b6d4' },
  { id: 11, name: 'Lima',    shortName: 'LIM', colorHex: 0xfb7185, colorCss: '#fb7185' },
];

export const NY_TEN_SQUADS = NY_TWELVE_SQUADS;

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
  aimLocked: boolean;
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
  teamSize: number;
  mapLoading: boolean;
  grenades: number;
  maxGrenades: number;
  medkits: number;
  maxMedkits: number;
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
export const MIN_TEAM_SIZE = 1;
export const MAX_TEAM_SIZE = 6;
export const DEFAULT_TEAM_SIZE = 4;
export const SQUAD_SIZE = 6;

