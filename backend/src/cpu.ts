import { randomUUID } from 'node:crypto';
import { ArenaError } from './errors';
import { autoPick, nextBid, validateBid, validateTrade, type Catalog } from './rules';
import type { Room, Seat } from './room';
import type { Command } from './validation';

export function cpuAction(room: Room, players: Catalog): { seat: Seat; action: Command; due: number } | null {
  if (room.paused || room.phase === 'LOBBY') return null;
  const cpu = room.members.filter(seat => seat.cpu);
  const commandId = randomUUID();
  if (room.phase === 'UNSOLD_ROUND' && room.nominating) {
    const seat = cpu.find(team => !room.done.includes(team.id));
    return seat ? { seat, action: { type: 'unsold:skip', commandId }, due: room.updatedAt + 700 } : null;
  }
  if (room.phase === 'TRADE') {
    const offer = room.trades.find(trade => trade.status === 'pending' && cpu.some(seat => seat.id === trade.to));
    if (offer) {
      const seat = cpu.find(seat => seat.id === offer.to)!;
      const sender = room.members.find(member => member.id === offer.from)!;
      let accept = false;
      try {
        const deal = validateTrade(offer, sender, seat, players, room.settings);
        const value = (squad: Seat['squad']) => squad.reduce((total, buy) => total + (players.get(buy.playerId)?.rating ?? 0), 0);
        accept = value(deal.toSquad) - value(seat.squad) + (deal.toPurse - seat.purse) / 20 >= 0;
      } catch (error) {
        if (!(error instanceof ArenaError)) throw error;
      }
      return { seat, action: { type: 'trade:respond', tradeId: offer.id, accept, commandId }, due: room.updatedAt + 1200 };
    }
    const everyoneDone = room.members.every(seat => seat.cpu || room.done.includes(seat.id));
    const seat = everyoneDone && cpu.find(seat => !room.done.includes(seat.id));
    return seat ? { seat, action: { type: 'trade:skip', commandId }, due: room.updatedAt + 700 } : null;
  }
  const lot = room.lot;
  const player = lot && players.get(lot.playerId);
  if (!lot || !player || !cpu.length) return null;

  const amount = nextBid(lot, room.settings);
  const candidates = [...cpu].sort((a, b) => a.squad.length - b.squad.length);
  for (const seat of candidates) {
    const own = seat.squad.map(buy => players.get(buy.playerId));
    const needsKeeper = !own.some(option => option?.keeper);
    const needsBowling = own.filter(option => option && option.role !== 'batter').length < 5;
    const needed = player.keeper && needsKeeper || player.role !== 'batter' && needsBowling;
    const attempts = lot.trail.filter(bid => bid.memberId === seat.id).length;
    const reserveSlots = Number(needsKeeper && !player.keeper);
    if (seat.squad.length + reserveSlots >= room.settings.maxSquad || attempts >= (needed ? 3 : 2)) continue;
    if (lot.leader && amount > lot.base + (needed ? 125 : 45) + player.rating * 0.85) continue;
    try {
      validateBid(lot, seat, player, players, room.settings, room.minBase, amount);
      const due = room.updatedAt + 1450 + (lot.id * 137 + lot.trail.length * 179) % 680;
      return { seat, action: { type: 'bid:place', commandId, lotId: lot.id, amount }, due };
    } catch (error) {
      if (!(error instanceof ArenaError)) throw error;
    }
  }
  return null;
}

export function lockCpuLineups(room: Room, players: Catalog) {
  if (room.phase !== 'LINEUP') return;
  for (const seat of room.members) {
    if (!seat.cpu || seat.locked) continue;
    seat.lineup = autoPick(seat.squad.flatMap(buy => {
      const player = players.get(buy.playerId);
      return player ? [player] : [];
    }), room.settings);
    seat.locked = true;
  }
}
