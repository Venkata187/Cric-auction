export type Role = 'batter' | 'bowler' | 'all-rounder';
export type Tier = 'S' | 'A' | 'B' | 'C' | 'D';
export type Phase = 'LOBBY' | 'AUCTION' | 'UNSOLD_ROUND' | 'TRADE' | 'LINEUP' | 'RESULTS' | 'TERMINATED';

export interface StatLine {
  matches: number;
  runs: number;
  balls: number;
  outs: number;
  sixes: number;
  wickets: number;
  bowlingBalls: number;
  bowlingRuns: number;
  deathBalls: number;
  deathRuns: number;
  deathWickets: number;
  strikeRate: number;
  average: number;
  economy: number;
}

export interface Player {
  id: string;
  name: string;
  role: Role;
  keeper: boolean;
  overseas: boolean | null;
  country?: string;
  countrySource?: string;
  active: boolean;
  lastTeam: string;
  rating: number;
  impact: number;
  tier: Tier;
  base: number;
  career: StatLine;
  recent: StatLine;
  latest: StatLine;
  attributes: { power: number; consistency: number; deathBowling: number };
}

export interface PlayerMeta {
  matches: number;
  seasons: number;
  latestYear: number;
  latestDate: string;
  poolSize: number;
  totalPlayers: number;
  overseasUnknown: number;
}

export interface Settings {
  purse: number;
  minSquad: number;
  maxSquad: number;
  overseasSquad: number;
  overseasXI: number;
  substitutes: number;
  lowStep: number;
  highStep: number;
  stepAt: number;
  bidSeconds: number;
  antiSnipeSeconds: number;
  poolSize: number;
  fullPool: boolean;
  activeOnly: boolean;
  minMatches: number;
  tiers: Tier[];
  order: 'shuffle' | 'sets';
  autoQueue: boolean;
  autoPause: boolean;
  unsoldRounds: number;
  nominations: number;
  discountUnsold: boolean;
  tradeSeconds: number;
  lineupSeconds: number;
}

export const defaultSettings: Settings = {
  purse: 10000, minSquad: 15, maxSquad: 25, overseasSquad: 8, overseasXI: 4,
  substitutes: 4, lowStep: 20, highStep: 25, stepAt: 200,
  bidSeconds: 15, antiSnipeSeconds: 5, poolSize: 130, fullPool: false,
  activeOnly: false, minMatches: 10, tiers: ['S', 'A', 'B', 'C', 'D'],
  order: 'sets', autoQueue: false, autoPause: false, unsoldRounds: 2,
  nominations: 3, discountUnsold: false, tradeSeconds: 600, lineupSeconds: 300,
};

export const avatars = ['tiger', 'heron', 'bull', 'fox', 'owl', 'cobra', 'hare', 'elephant'] as const;
export type Avatar = typeof avatars[number];

export interface Buy { playerId: string; price: number }
export interface Lineup { xi: string[]; bench: string[]; impact: string | null }
export interface Member {
  id: string; team: string; avatar: Avatar; purse: number; squad: Buy[]; ready: boolean;
  online: boolean; joinedAt: number; lastSeen: number; lineup: Lineup | null; locked: boolean;
  cpu?: boolean;
}

export interface Lot {
  id: number; playerId: string; base: number; bid: number; leader: string | null;
  trail: { memberId: string; amount: number }[];
}

export interface TradeSide { players: string[]; cash: number }
export interface Trade {
  id: string; from: string; to: string; give: TradeSide; take: TradeSide;
  status: 'pending' | 'accepted' | 'rejected' | 'expired';
}

export interface AuctionResult {
  memberId: string; team: string; avatar: Avatar; score: number | null;
  lineup: Lineup | null; xiAverage: number | null; weightedAverage: number | null;
  balance: number; reference: number; spent: number; purse: number; squad: Buy[];
  best: Buy | null; steal: Buy | null; bust: Buy | null;
}

export interface RoomView {
  code: string; version: number; phase: Phase; hostId: string; settings: Settings; members: Member[];
  lot: Lot | null; deadlineAt: number | null; serverTime: number; remainingMs: number | null;
  paused: boolean; pauseReason: string; pendingCount: number; lotCount: number;
  sales: { playerId: string; memberId: string | null; price: number }[];
  unsold: string[]; round: number; nominating: boolean; nominations: Record<string, string[]>;
  done: string[]; trades: Trade[]; results: AuctionResult[] | null; commentary: string;
  poolAvailable: number; unknownOverseas: number; minBase: number; nextBid: number;
}

export type Reaction = '👏' | '😂' | '😢' | '🔥';
export type Ack<T = object> = ({ ok: true } & T) | { ok: false; error: string; message: string };
export interface Session { code: string; memberId: string; token: string }
export interface PlayersResponse { players: Player[]; meta: PlayerMeta }
export interface ResultsResponse { code: string; results: AuctionResult[]; terminated: boolean }

export function money(lakh: number) {
  return lakh >= 100 ? `₹${(lakh / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })} Cr` : `₹${lakh} L`;
}

export function maxBid(member: Member, settings: Settings, minBase: number) {
  return Math.max(0, member.purse - Math.max(0, settings.minSquad - member.squad.length - 1) * minBase);
}

export function lineupChecks(lineup: Lineup, players: ReadonlyMap<string, Player>, settings: Settings) {
  const xi = lineup.xi.map(id => players.get(id));
  const overseas = xi.filter(player => player?.overseas).length;
  const bowlers = xi.filter(player => player && player.role !== 'batter').length;
  const benchRequired = settings.substitutes;
  return [
    { text: 'Exactly 11 eligible starters', ok: xi.length === 11 && xi.every(player => player && player.overseas !== null) && new Set(lineup.xi).size === 11 },
    { text: `At most ${settings.overseasXI} overseas starters`, ok: overseas <= settings.overseasXI },
    { text: 'At least 1 wicketkeeper', ok: xi.some(player => player?.keeper) },
    { text: 'At least 5 bowling options', ok: bowlers >= 5 },
    { text: `${benchRequired} on the bench`, ok: lineup.bench.length === benchRequired &&
      new Set(lineup.bench).size === lineup.bench.length &&
      lineup.bench.every(id => players.has(id) && players.get(id)!.overseas !== null && !lineup.xi.includes(id)) },
    { text: 'Eligible impact substitute from the bench', ok: !!lineup.impact && lineup.bench.includes(lineup.impact) &&
      (!players.get(lineup.impact)?.overseas || overseas < settings.overseasXI) },
  ];
}
