import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { defaultSettings, type AuctionResult, type Avatar, type Lot, type Member, type Phase, type RoomView,
  type Settings, type Trade } from '@arena/shared';
import { requireRule } from './errors';
import { autoPick, bidDeadline, buildResults, eligible, nextBid, validateBid, validateLineup, validateTrade, type Catalog } from './rules';
import type { Command } from './validation';

export interface Seat extends Member { tokenHash: string; commands: string[] }
export interface SaveEvent {
  type: string; actor: string | null; data: unknown; at: number;
}
export interface Room {
  code: string; version: number; phase: Phase; phaseStartedAt: number; updatedAt: number;
  practice?: boolean;
  hostId: string; members: Seat[]; settings: Settings;
  deadlineAt: number | null; remainingMs: number | null; paused: boolean; pauseReason: string;
  lot: Lot | null; lotCount: number; queue: { id: string; base: number }[]; pool: string[];
  sales: RoomView['sales']; unsold: string[]; round: number; nominating: boolean;
  nominations: Record<string, string[]>; done: string[]; trades: Trade[];
  results: AuctionResult[] | null; commentary: string; minBase: number;
}

export const finished = (room: Room) => room.phase === 'RESULTS' || room.phase === 'TERMINATED';
const liveAuction = (room: Room) => room.phase === 'AUCTION' || room.phase === 'UNSOLD_ROUND' && !room.nominating;
const allDone = (room: Room) => room.members.every(member => room.done.includes(member.id));

export function newSeat(team: string, avatar: Avatar, tokenHash: string, purse: number, now: number): Seat {
  return { id: randomUUID(), team, avatar, tokenHash, commands: [], purse,
    squad: [], ready: false, online: true, joinedAt: now, lastSeen: now, lineup: null, locked: false };
}

const cpuTeams: [string, Avatar][] = [
  ['Pavilion XI', 'fox'], ['Crease Cats', 'tiger'], ['Fine Leg Club', 'owl'], ['Boundary Bulls', 'bull'],
  ['Silly Mid-On', 'hare'], ['Yorker Yaks', 'elephant'], ['Spin City', 'cobra'], ['Dugout Eleven', 'heron'],
];

export function addCpu(room: Room, now: number) {
  requireRule(room.members.length < 12, 'ROOM_FULL', 'This auction room is full.');
  const [team, avatar] = cpuTeams.find(([team]) => !room.members.some(member => member.team.toLowerCase() === team.toLowerCase())) ??
    [`Pavilion CPU ${randomUUID().slice(0, 8)}`, 'fox'];
  const seat = newSeat(team, avatar, randomBytes(32).toString('hex'), room.settings.purse, now);
  room.members.push({ ...seat, ready: true, cpu: true });
}

export function newRoom(code: string, host: Seat, now: number): Room {
  host.ready = true;
  return {
    code, version: 0, phase: 'LOBBY', phaseStartedAt: now, updatedAt: now, hostId: host.id,
    members: [host], settings: structuredClone(defaultSettings), deadlineAt: null, remainingMs: null,
    paused: false, pauseReason: '', lot: null, lotCount: 0, queue: [], pool: [], sales: [], unsold: [],
    round: 0, nominating: false, nominations: {}, done: [], trades: [], results: null, minBase: 30,
    commentary: 'The auctioneer is getting the room ready.',
  };
}

export function roomView(room: Room, players: Catalog, now: number): RoomView {
  const filtered = room.pool.length ? room.pool.map(id => players.get(id)!).filter(Boolean) : eligible(players.values(), room.settings);
  const { code, version, phase, hostId, settings, lot, deadlineAt, remainingMs, paused, pauseReason, lotCount,
    sales, unsold, round, nominating, nominations, done, trades, results, commentary } = room;
  const members = room.members.map(({ tokenHash: _token, commands: _commands, ...member }) => member);
  return {
    code, version, phase, hostId, settings, members, lot, deadlineAt, remainingMs, paused, pauseReason,
    pendingCount: room.queue.length, lotCount, sales, unsold, round, nominating, nominations, done, trades,
    results, commentary, serverTime: now, poolAvailable: filtered.length,
    unknownOverseas: Array.from(players.values()).filter(player => player.overseas === null &&
      player.career.matches >= (settings.fullPool ? settings.minMatches : Math.max(10, settings.minMatches)) &&
      (!settings.activeOnly || player.active) && settings.tiers.includes(player.tier)).length,
    minBase: room.pool.length ? room.minBase : Math.min(...filtered.map(player => player.base), 200),
    nextBid: lot ? nextBid(lot, settings) : 0,
  };
}

function setPhase(room: Room, phase: Phase, now: number, commentary: string) {
  room.phase = phase;
  room.phaseStartedAt = now;
  room.deadlineAt = null;
  room.remainingMs = null;
  room.done = [];
  room.commentary = commentary;
}

export function pause(room: Room, now: number, reason: string) {
  room.remainingMs = room.deadlineAt === null ? null : Math.max(0, room.deadlineAt - now);
  room.deadlineAt = null;
  room.paused = true;
  room.pauseReason = reason;
}

export function resume(room: Room, now: number) {
  room.deadlineAt = room.remainingMs === null ? null : now + room.remainingMs;
  room.remainingMs = null;
  room.paused = false;
  room.pauseReason = '';
}

function finish(room: Room, players: Catalog, now: number, terminated = false, showResults = true) {
  for (const trade of room.trades) if (trade.status === 'pending') trade.status = 'expired';
  const spend: Record<string, number> = {};
  for (const sale of room.sales) if (sale.memberId) spend[sale.memberId] = (spend[sale.memberId] ?? 0) + sale.price;
  room.results = showResults ? buildResults(room.members, players, room.pool, room.settings, spend) : null;
  room.paused = false;
  room.pauseReason = '';
  room.lot = null;
  room.queue = [];
  setPhase(room, terminated ? 'TERMINATED' : 'RESULTS', now, 'That’s stumps. The auction is over.');
}

function nextPhase(room: Room, now: number) {
  if (room.unsold.length && room.round < room.settings.unsoldRounds) {
    room.round++;
    room.nominating = true;
    room.nominations = {};
    setPhase(room, 'UNSOLD_ROUND', now, 'A second chance. Which players should come back?');
  } else {
    room.nominating = false;
    setPhase(room, 'TRADE', now, 'The market is open. Make a deal before the window shuts.');
    room.deadlineAt = now + room.settings.tradeSeconds * 1000;
  }
}

function startLot(room: Room, players: Catalog, now: number) {
  const next = room.queue.shift();
  requireRule(next, 'EMPTY_POOL', 'There are no more lots in this set.');
  room.lot = { id: ++room.lotCount, playerId: next.id, base: next.base, bid: 0, leader: null, trail: [] };
  room.deadlineAt = now + room.settings.bidSeconds * 1000;
  room.commentary = `On the block: ${players.get(next.id)?.name}. Who’ll open the bidding?`;
}

function betweenLots(room: Room, now: number) {
  if (!room.queue.length) nextPhase(room, now);
  else room.deadlineAt = room.settings.autoQueue ? now + 1600 : null;
}

function closeLot(room: Room, players: Catalog, now: number) {
  const lot = room.lot!;
  const player = players.get(lot.playerId)!;
  const winner = room.members.find(member => member.id === lot.leader);
  if (winner) {
    winner.purse -= lot.bid;
    winner.squad.push({ playerId: lot.playerId, price: lot.bid });
    room.commentary = `SOLD! ${player.name} goes to ${winner.team}.`;
    if (lot.bid <= lot.base && player.tier === 'S') room.commentary += ' What a steal!';
  } else {
    if (!room.unsold.includes(lot.playerId)) room.unsold.push(lot.playerId);
    room.commentary = `No takers this time. ${player.name} goes unsold.`;
  }
  room.sales.push({ playerId: lot.playerId, memberId: lot.leader, price: lot.bid });
  room.lot = null;
  betweenLots(room, now);
}

function endNominations(room: Room, players: Catalog, now: number) {
  const chosen = new Set(Object.values(room.nominations).flat());
  room.queue = room.unsold.filter(id => chosen.has(id)).map(id => {
    const base = players.get(id)!.base;
    return { id, base: room.settings.discountUnsold ? Math.max(10, Math.floor(base * 0.75)) : base };
  });
  room.unsold = room.unsold.filter(id => !chosen.has(id));
  room.nominating = false;
  room.done = [];
  if (room.queue.length) {
    room.minBase = Math.min(...room.queue.map(entry => entry.base));
    room.commentary = 'The recall list is set. Back to the auction floor.';
    betweenLots(room, now);
  } else {
    nextPhase(room, now);
  }
}

function startLineup(room: Room, now: number) {
  for (const trade of room.trades) if (trade.status === 'pending') trade.status = 'expired';
  setPhase(room, 'LINEUP', now, 'Name your starting XI and impact substitute.');
  room.deadlineAt = now + room.settings.lineupSeconds * 1000;
}

function poolOrder(pool: PlayerOrder[], order: Settings['order']) {
  if (order === 'shuffle') {
    for (let index = pool.length - 1; index > 0; index--) {
      const other = randomInt(index + 1);
      [pool[index], pool[other]] = [pool[other], pool[index]];
    }
  } else {
    const group = ({ tier, keeper, role }: PlayerOrder) =>
      tier === 'S' ? 0 : keeper ? 1 : role === 'batter' ? 2 : role === 'all-rounder' ? 3 : 4;
    pool.sort((a, b) => group(a) - group(b) || b.rating - a.rating);
  }
}

type PlayerOrder = ReturnType<typeof eligible>[number];

export function applyCommand(room: Room, actor: Seat, cmd: Command, players: Catalog, now: number) {
  const host = room.hostId === actor.id;
  const hostOnly = () => requireRule(host, 'NOT_HOST', 'Only the room host can do that.');
  const inPhase = (phase: Phase) => requireRule(room.phase === phase, 'WRONG_PHASE', 'That action isn’t available in this phase.');
  requireRule(!finished(room), 'ROOM_ENDED', 'This room has ended.');
  const allowedWhilePaused = ['host:resume', 'host:terminate', 'host:transfer', 'host:claim', 'emote:send'];
  requireRule(!room.paused || allowedWhilePaused.includes(cmd.type), 'PAUSED', 'The host has paused the room.');
  if (room.deadlineAt !== null && now >= room.deadlineAt) {
    if (cmd.type === 'bid:place') requireRule(false, 'LOT_CLOSED', 'Time is up on this lot.');
    requireRule(room.phase !== 'TRADE' && room.phase !== 'LINEUP' || allowedWhilePaused.includes(cmd.type),
      'PHASE_CLOSED', 'Time is up for this phase.');
  }

  switch (cmd.type) {
    case 'room:updateSettings':
      hostOnly();
      inPhase('LOBBY');
      room.settings = cmd.settings;
      for (const member of room.members) member.purse = cmd.settings.purse;
      break;
    case 'room:ready':
      inPhase('LOBBY');
      actor.ready = cmd.ready;
      break;
    case 'host:addCpu':
      hostOnly();
      inPhase('LOBBY');
      addCpu(room, now);
      break;
    case 'host:kick':
      hostOnly();
      inPhase('LOBBY');
      requireRule(cmd.memberId !== actor.id && room.members.some(member => member.id === cmd.memberId),
        'NO_MEMBER', 'Choose another member in this room.');
      room.members = room.members.filter(member => member.id !== cmd.memberId);
      break;
    case 'host:transfer':
    case 'host:claim': {
      if (cmd.type === 'host:transfer') hostOnly();
      const old = room.members.find(member => member.id === room.hostId)!;
      const successor = cmd.type === 'host:transfer' ?
        room.members.find(member => member.id === cmd.memberId && member.online && !member.cpu && member.id !== old.id) :
        room.members.find(member => member.online && !member.cpu && member.id !== old.id);
      if (cmd.type === 'host:claim') requireRule(!old.online && now - old.lastSeen >= 300000 && successor?.id === actor.id,
        'HOST_PRESENT', 'The longest-standing online member can take over after five minutes.');
      requireRule(successor, 'NO_MEMBER', 'Choose a member who is online.');
      room.hostId = successor.id;
      room.commentary = `${successor.team} is now hosting the auction.`;
      break;
    }
    case 'room:start': {
      hostOnly();
      inPhase('LOBBY');
      requireRule(room.members.length >= 2 && room.members.every(member => member.ready && member.online),
        'NOT_READY', 'At least two teams must be in the room, and everyone must be online and ready.');
      const filtered = eligible(players.values(), room.settings);
      if (room.settings.order === 'shuffle') poolOrder(filtered, 'shuffle');
      const keepers = room.practice ? filtered.filter(player => player.keeper).slice(0, room.members.length + 2) : [];
      const pool = [...new Set([...keepers, ...filtered])].slice(0, room.settings.poolSize);
      requireRule(pool.length > 0, 'EMPTY_POOL', 'Change the pool filters to include at least one player.');
      if (room.settings.order === 'sets') poolOrder(pool, 'sets');
      room.pool = pool.map(player => player.id);
      room.queue = pool.map(player => ({ id: player.id, base: player.base }));
      room.minBase = Math.min(...pool.map(player => player.base));
      requireRule(room.settings.purse >= room.minBase * room.settings.minSquad,
        'INSUFFICIENT_PURSE', 'Raise the starting purse so teams can afford the squad minimum.');
      setPhase(room, 'AUCTION', now, 'Paddles up! The room is open for bidding.');
      betweenLots(room, now);
      break;
    }
    case 'lot:next':
      hostOnly();
      requireRule(liveAuction(room) && !room.lot, 'LOT_ACTIVE', 'Wait for the current lot to close.');
      startLot(room, players, now);
      break;
    case 'bid:place': {
      requireRule(liveAuction(room) && room.lot?.id === cmd.lotId && room.deadlineAt !== null,
        'LOT_CLOSED', 'This lot has already closed.');
      validateBid(room.lot, actor, players.get(room.lot.playerId)!, players, room.settings, room.minBase, cmd.amount);
      room.lot.bid = cmd.amount;
      room.lot.leader = actor.id;
      room.lot.trail.push({ memberId: actor.id, amount: cmd.amount });
      const tail = room.lot.trail.slice(-4);
      const war = tail.length === 4 && new Set(tail.map(bid => bid.memberId)).size === 2;
      room.commentary = war ? 'Bidding war! Two paddles, neither backing down.' :
        cmd.amount >= 1000 ? 'That’s a big bid. The pavilion is paying attention.' :
          [`${actor.team} raises the paddle.`, 'The price is climbing. Any advance?', 'Another bid from the floor!'][randomInt(3)];
      room.deadlineAt = bidDeadline(now, room.deadlineAt, room.settings);
      break;
    }
    case 'host:skipLot':
      hostOnly();
      requireRule(liveAuction(room) && room.lot, 'LOT_CLOSED', 'There is no current lot to skip.');
      room.queue.push({ id: room.lot.playerId, base: room.lot.base });
      room.lot = null;
      room.commentary = 'This player will return at the end of the set.';
      betweenLots(room, now);
      break;
    case 'host:pause':
      hostOnly();
      requireRule(room.phase !== 'LOBBY', 'WRONG_PHASE', 'The auction hasn’t started.');
      pause(room, now, 'The host paused the room.');
      break;
    case 'host:resume':
      hostOnly();
      requireRule(room.paused, 'NOT_PAUSED', 'The room is already running.');
      resume(room, now);
      break;
    case 'host:terminate':
      hostOnly();
      requireRule(room.phase !== 'LOBBY', 'WRONG_PHASE', 'The auction hasn’t started.');
      finish(room, players, now, true, cmd.showResults);
      break;
    case 'unsold:nominate':
    case 'unsold:skip':
      inPhase('UNSOLD_ROUND');
      requireRule(room.nominating, 'WRONG_PHASE', 'Nominations have closed.');
      requireRule(!room.done.includes(actor.id), 'ALREADY_DONE', 'You already submitted for this round.');
      if (cmd.type === 'unsold:nominate') {
        requireRule(cmd.playerIds.length <= room.settings.nominations &&
          new Set(cmd.playerIds).size === cmd.playerIds.length && cmd.playerIds.every(id => room.unsold.includes(id)),
        'INVALID_NOMINATIONS', 'Choose eligible unsold players within your nomination limit.');
        room.nominations[actor.id] = cmd.playerIds;
      }
      room.done.push(actor.id);
      if (allDone(room)) endNominations(room, players, now);
      break;
    case 'host:advance':
      hostOnly();
      if (room.phase === 'UNSOLD_ROUND' && room.nominating) endNominations(room, players, now);
      else if (room.phase === 'TRADE') startLineup(room, now);
      else if (room.phase === 'LINEUP') finish(room, players, now);
      else requireRule(false, 'WRONG_PHASE', 'This phase cannot be advanced.');
      break;
    case 'trade:propose': {
      inPhase('TRADE');
      const target = room.members.find(member => member.id === cmd.to && member.id !== actor.id);
      requireRule(target, 'NO_MEMBER', 'Choose another team in this room.');
      requireRule(!room.done.includes(actor.id) && !room.done.includes(target.id),
        'ALREADY_DONE', 'One of these teams has left the trade window.');
      requireRule(room.trades.length < 200, 'TRADE_LIMIT', 'This room has reached its trade limit.');
      const trade: Trade = { id: randomUUID(), from: actor.id, to: target.id, give: cmd.give, take: cmd.take, status: 'pending' };
      validateTrade(trade, actor, target, players, room.settings);
      room.trades.push(trade);
      break;
    }
    case 'trade:respond': {
      inPhase('TRADE');
      const trade = room.trades.find(item => item.id === cmd.tradeId && item.to === actor.id && item.status === 'pending');
      requireRule(trade, 'NO_TRADE', 'This offer is no longer open.');
      if (cmd.accept) {
        requireRule(!room.done.includes(actor.id) && !room.done.includes(trade.from),
          'ALREADY_DONE', 'One of these teams has left the trade window.');
        const offered = room.members.find(member => member.id === trade.from)!;
        const deal = validateTrade(trade, offered, actor, players, room.settings);
        offered.squad = deal.fromSquad;
        offered.purse = deal.fromPurse;
        actor.squad = deal.toSquad;
        actor.purse = deal.toPurse;
      }
      trade.status = cmd.accept ? 'accepted' : 'rejected';
      break;
    }
    case 'trade:skip':
      inPhase('TRADE');
      if (!room.done.includes(actor.id)) room.done.push(actor.id);
      for (const trade of room.trades) {
        if (trade.status === 'pending' && [trade.from, trade.to].includes(actor.id)) trade.status = 'expired';
      }
      if (allDone(room)) startLineup(room, now);
      break;
    case 'lineup:autoPick':
    case 'lineup:save':
    case 'lineup:lock': {
      inPhase('LINEUP');
      requireRule(!actor.locked, 'ALREADY_LOCKED', 'Your XI is already locked.');
      const lineup = cmd.type === 'lineup:autoPick' ?
        autoPick(actor.squad.map(buy => players.get(buy.playerId)!).filter(Boolean), room.settings) : cmd.lineup;
      requireRule(lineup, 'NO_VALID_XI', 'This squad cannot field a valid XI and bench.');
      validateLineup(lineup, actor, players, room.settings, cmd.type === 'lineup:lock');
      actor.lineup = lineup;
      actor.locked = cmd.type === 'lineup:lock';
      if (room.members.every(member => member.locked)) finish(room, players, now);
      break;
    }
    case 'emote:send':
      break;
  }
}

export function tick(room: Room, players: Catalog, now: number) {
  if (room.paused || finished(room) || room.deadlineAt === null || room.deadlineAt > now) return null;
  if (liveAuction(room) && room.lot) {
    const type = room.lot.leader ? 'lot:sold' : 'lot:unsold';
    const data = { playerId: room.lot.playerId, memberId: room.lot.leader, price: room.lot.bid };
    closeLot(room, players, now);
    return { type, data };
  }
  if (liveAuction(room) && room.queue.length) {
    startLot(room, players, now);
    return { type: 'lot:started', data: room.lot };
  }
  if (room.phase === 'TRADE') startLineup(room, now);
  else if (room.phase === 'LINEUP') {
    for (const seat of room.members) {
      if (!seat.locked) seat.lineup = autoPick(seat.squad.map(buy => players.get(buy.playerId)!).filter(Boolean), room.settings);
    }
    finish(room, players, now);
  } else return null;
  return { type: 'phase:changed', data: { phase: room.phase } };
}
