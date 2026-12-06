import { defaultSettings, type Member, type Player, type Role, type StatLine } from '@arena/shared';

const line: StatLine = {
  matches: 30, runs: 420, balls: 290, outs: 21, sixes: 24, wickets: 18,
  bowlingBalls: 180, bowlingRuns: 180, deathBalls: 30, deathRuns: 40, deathWickets: 3,
  strikeRate: 144.8, average: 20, economy: 6,
};

export function player(id: string, role: Role = 'batter', keeper = false, overseas: boolean | null = false, rating = 50): Player {
  return {
    id, name: `Player ${id}`, role, keeper, overseas, active: true, lastTeam: '',
    rating, impact: rating / 10, tier: 'C', base: 50, career: line, recent: line, latest: line,
    attributes: { power: 80, consistency: 50, deathBowling: 70 },
  };
}

export function member(id: string, purse = 10000): Member {
  return { id, team: `Team ${id}`, avatar: 'tiger', purse, squad: [], ready: true, online: true, joinedAt: 0, lastSeen: 0, lineup: null, locked: false };
}

export const quickSettings = { ...defaultSettings, minSquad: 12, maxSquad: 12, substitutes: 1, bidSeconds: 3, antiSnipeSeconds: 1 };
export const playedPool = Array.from({ length: 6 }, (_, team) =>
  Array.from({ length: 12 }, (_, index) => player(`p-${team}-${index}`,
    index >= 1 && index <= 5 ? 'bowler' : 'batter', index === 0, index === 6, 90 - index))).flat();
playedPool.push(player('late-lot', 'batter', false, false, 20));
