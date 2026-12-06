import type { Lineup, Lot, Member, Player, Settings, Trade, AuctionResult } from '@arena/shared';
import { lineupChecks, maxBid } from '@arena/shared';
import scoring from '../../shared/scoring.json';
import { requireRule } from './errors';

export type Catalog = ReadonlyMap<string, Player>;

export function eligible(players: Iterable<Player>, settings: Settings) {
  const matches = Math.max(settings.fullPool ? 0 : scoring.minimumCareerMatches, settings.minMatches);
  return Array.from(players).filter(player => player.overseas !== null && player.career.matches >= matches &&
    (!settings.activeOnly || player.active) && settings.tiers.includes(player.tier));
}

export function nextBid(lot: Lot, settings: Settings) {
  if (!lot.leader) return lot.base;
  return lot.bid + (lot.bid < settings.stepAt ? settings.lowStep : settings.highStep);
}

export function bidDeadline(now: number, deadline: number, settings: Settings) {
  const extension = settings.antiSnipeSeconds * 1000;
  return now + (deadline - now <= extension ? extension : settings.bidSeconds * 1000);
}

export function validateBid(
  lot: Lot, member: Member, player: Player, players: Catalog, settings: Settings, minBase: number, amount: number,
) {
  requireRule(lot.leader !== member.id, 'ALREADY_LEADING', 'You already have the highest bid.');
  requireRule(amount >= nextBid(lot, settings), 'BID_TOO_LOW', 'A higher bid came in. Check the new asking price.');
  requireRule(member.squad.length < settings.maxSquad, 'SQUAD_FULL', 'Your squad is full.');
  requireRule(player.overseas !== null, 'UNVERIFIED_PLAYER', 'This player’s registration must be verified before bidding.');
  const overseas = member.squad.filter(buy => players.get(buy.playerId)?.overseas).length;
  requireRule(!player.overseas || overseas < settings.overseasSquad, 'OVERSEAS_CAP', 'Your squad has reached its overseas limit.');
  requireRule(amount <= maxBid(member, settings, minBase), 'INSUFFICIENT_PURSE', 'Keep enough in your purse to reach the squad minimum.');
}

export function validateLineup(lineup: Lineup, member: Member, players: Catalog, settings: Settings, complete: boolean) {
  const ownIds = new Set(member.squad.map(buy => buy.playerId));
  const all = [...lineup.xi, ...lineup.bench];
  requireRule(all.every(id => ownIds.has(id) && players.has(id) && players.get(id)!.overseas !== null) && new Set(all).size === all.length,
    'INVALID_LINEUP', 'Only one spot per player in your squad is allowed.');
  requireRule(lineup.xi.length <= 11 && lineup.bench.length <= settings.substitutes &&
    (!lineup.impact || lineup.bench.includes(lineup.impact)), 'INVALID_LINEUP', 'Check the starting and substitute slots.');
  if (complete) {
    const invalid = lineupChecks(lineup, players, settings).find(check => !check.ok);
    requireRule(!invalid, 'INVALID_LINEUP', invalid?.text ?? 'Fix your lineup.');
  }
}

interface Selection {
  players: Player[]; value: number; overseas: number; bowlers: number; keeper: boolean;
}

export function autoPick(squad: Player[], settings: Settings): Lineup | null {
  const ranked = squad.filter(player => player.overseas !== null).sort((a, b) => b.rating - a.rating || a.id.localeCompare(b.id));
  if (ranked.length < 11 + settings.substitutes) return null;
  let best: { value: number; lineup: Lineup } | null = null;
  for (const impact of ranked) {
    const cap = settings.overseasXI - Number(!!impact.overseas);
    if (cap < 0) continue;
    const choices = new Map<string, Selection>();
    choices.set('0,0,0,0', { players: [], value: 0, overseas: 0, bowlers: 0, keeper: false });
    for (const player of ranked) {
      if (player === impact) continue;
      for (const selection of [...choices.values()]) {
        const count = selection.players.length + 1;
        const overseas = selection.overseas + Number(!!player.overseas);
        if (count > 11 || overseas > cap) continue;
        const bowlers = Math.min(5, selection.bowlers + Number(player.role !== 'batter'));
        const keeper = selection.keeper || player.keeper;
        const value = selection.value + player.rating;
        const key = [count, overseas, bowlers, Number(keeper)].join(',');
        if ((choices.get(key)?.value ?? -1) < value) {
          choices.set(key, { players: [...selection.players, player], value, overseas, bowlers, keeper });
        }
      }
    }
    for (const selection of choices.values()) {
      if (selection.players.length !== 11 || selection.bowlers < 5 || !selection.keeper) continue;
      const value = selection.value + impact.rating * scoring.impactWeight;
      if (best && best.value >= value) continue;
      const xi = new Set(selection.players.map(player => player.id));
      const extras = ranked.filter(player => player !== impact && !xi.has(player.id));
      best = { value, lineup: { xi: [...xi], impact: impact.id,
        bench: [impact.id, ...extras.slice(0, settings.substitutes - 1).map(player => player.id)] } };
    }
  }
  return best?.lineup ?? null;
}

export function validateTrade(trade: Trade, from: Member, to: Member, players: Catalog, settings: Settings) {
  const moved = (member: Member, ids: string[]) => {
    requireRule(new Set(ids).size === ids.length, 'INVALID_TRADE', 'A player can only be included once.');
    const buys = member.squad.filter(buy => ids.includes(buy.playerId));
    requireRule(buys.length === ids.length, 'INVALID_TRADE', 'One of the players is no longer in the squad.');
    return buys;
  };
  const fromMoves = moved(from, trade.give.players);
  const toMoves = moved(to, trade.take.players);
  const fromSquad = [...from.squad.filter(buy => !fromMoves.includes(buy)), ...toMoves];
  const toSquad = [...to.squad.filter(buy => !toMoves.includes(buy)), ...fromMoves];
  const fromPurse = from.purse + trade.take.cash - trade.give.cash;
  const toPurse = to.purse + trade.give.cash - trade.take.cash;
  requireRule(fromPurse >= 0 && toPurse >= 0,
    'INSUFFICIENT_PURSE', 'One team cannot cover the cash on offer.');
  for (const squad of [fromSquad, toSquad]) {
    requireRule(squad.every(buy => players.has(buy.playerId) && players.get(buy.playerId)!.overseas !== null),
      'UNVERIFIED_PLAYER', 'Every player in the resulting squads must have a verified registration.');
    requireRule(squad.length >= settings.minSquad && squad.length <= settings.maxSquad,
      'INVALID_TRADE', 'Both squads must stay within the room’s squad limits.');
    requireRule(squad.filter(buy => players.get(buy.playerId)?.overseas).length <= settings.overseasSquad,
      'OVERSEAS_CAP', 'The trade would exceed a squad’s overseas limit.');
  }
  return { fromSquad, toSquad, fromPurse, toPurse };
}

const round = (value: number) => Math.round(value * 10) / 10;

export function scoreLineup(lineup: Lineup, players: Catalog, reference: number) {
  const starters = lineup.xi.map(id => players.get(id)!);
  const total = starters.reduce((sum, player) => sum + player.rating, 0);
  const impact = players.get(lineup.impact ?? '')?.rating ?? 0;
  const xiAverage = round(total / 11);
  const weighted = (total + impact * scoring.impactWeight) / (11 + scoring.impactWeight);
  const balance = starters.filter(player => player.role !== 'bowler').length >= 6 &&
    starters.filter(player => player.role !== 'batter').length >= 6 ? scoring.balanceBonus : 0;
  return { score: round(Math.min(100, Math.max(0, 100 * weighted / Math.max(1, reference) + balance))),
    xiAverage, weightedAverage: round(weighted), balance };
}

export function resultReference(pool: Player[]) {
  const ranked = [...pool].sort((a, b) => b.rating - a.rating).slice(0, 12);
  return (ranked.slice(0, 11).reduce((sum, player) => sum + player.rating, 0) +
    (ranked[11]?.rating ?? 0) * scoring.impactWeight) / (11 + scoring.impactWeight);
}

export function buildResults(members: Member[], players: Catalog, pool: string[], settings: Settings, spend: Record<string, number>) {
  const reference = resultReference(pool.map(id => players.get(id)!).filter(Boolean));
  return members.map<AuctionResult>(member => {
    let lineup = member.lineup;
    const valid = lineup && lineupChecks(lineup, players, settings).every(check => check.ok);
    if (!valid) lineup = autoPick(member.squad.map(buy => players.get(buy.playerId)!).filter(Boolean), settings);
    const scores = lineup ? scoreLineup(lineup, players, reference) :
      { score: null, xiAverage: null, weightedAverage: null, balance: 0 };
    const rating = (id: string) => players.get(id)?.rating ?? 0;
    const value = (id: string, price: number) => rating(id) - price / 12;
    const buys = [...member.squad];
    const best = buys.sort((a, b) => rating(b.playerId) - rating(a.playerId))[0] ?? null;
    const steal = buys.sort((a, b) => value(b.playerId, b.price) - value(a.playerId, a.price))[0] ?? null;
    const bust = buys.sort((a, b) => value(a.playerId, a.price) - value(b.playerId, b.price))[0] ?? null;
    return { memberId: member.id, team: member.team, avatar: member.avatar, ...scores, lineup,
      reference: round(reference), spent: spend[member.id] ?? 0, purse: member.purse, squad: member.squad, best, steal, bust };
  }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.spent - b.spent || a.team.localeCompare(b.team));
}
