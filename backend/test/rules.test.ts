import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, maxBid, type Lot, type Trade } from '@arena/shared';
import { newRoom, newSeat, pause, resume } from '../src/room';
import { autoPick, bidDeadline, nextBid, resultReference, scoreLineup, validateBid, validateLineup, validateTrade } from '../src/rules';
import { member, playedPool, player, quickSettings } from './fixtures';

const catalog = new Map(playedPool.map(player => [player.id, player]));
const baseLot: Lot = { id: 1, playerId: 'p-0-1', base: 50, bid: 0, leader: null, trail: [] };
const withSquad = (id: string, team: number) => ({ ...member(id),
  squad: playedPool.filter(p => p.id.startsWith(`p-${team}-`)).map(p => ({ playerId: p.id, price: 50 })) });

test('opening price and tier increments; reserve, self-bid, squad and overseas rules', () => {
  const opening = catalog.get(baseLot.playerId)!;
  const buyer = member('buyer', 500);
  assert.equal(nextBid(baseLot, defaultSettings), 50);
  assert.equal(nextBid({ ...baseLot, leader: 'other', bid: 160 }, defaultSettings), 180);
  assert.equal(nextBid({ ...baseLot, leader: 'other', bid: 200 }, defaultSettings), 225);
  assert.equal(maxBid(buyer, quickSettings, 30), 170);
  assert.doesNotThrow(() => validateBid(baseLot, buyer, opening, catalog, quickSettings, 30, 170));
  assert.throws(() => validateBid(baseLot, buyer, opening, catalog, quickSettings, 30, 171), { code: 'INSUFFICIENT_PURSE' });
  assert.throws(() => validateBid(baseLot, buyer, opening, catalog, quickSettings, 30, 49), { code: 'BID_TOO_LOW' });
  assert.throws(() => validateBid({ ...baseLot, leader: buyer.id }, buyer, opening, catalog, quickSettings, 30, 50), { code: 'ALREADY_LEADING' });
  assert.throws(() => validateBid(baseLot, withSquad('buyer', 0), opening, catalog, quickSettings, 30, 50), { code: 'SQUAD_FULL' });
  assert.throws(() => validateBid(baseLot, buyer, player('overseas', 'bowler', false, true), catalog,
    { ...quickSettings, overseasSquad: 0 }, 30, 50), { code: 'OVERSEAS_CAP' });
  assert.doesNotThrow(() => validateBid(baseLot, buyer, opening, catalog, { ...quickSettings, overseasSquad: 0 }, 30, 50));
  assert.throws(() => validateBid(baseLot, buyer, { ...opening, overseas: null }, catalog, quickSettings, 30, 50),
    { code: 'UNVERIFIED_PLAYER' });
});

test('auto-pick meets XI, keeper, bowling, bench and impact rules; invalid and duplicate spots fail', () => {
  const seat = withSquad('buyer', 0);
  const squad = seat.squad.map(buy => catalog.get(buy.playerId)!);
  const picked = autoPick(squad, quickSettings);
  assert.ok(picked);
  assert.doesNotThrow(() => validateLineup(picked, seat, catalog, quickSettings, true));
  assert.throws(() => validateLineup({ ...picked, xi: [...picked.xi.slice(0, 10), picked.xi[0]] }, seat, catalog, quickSettings, true),
    { code: 'INVALID_LINEUP' });
  assert.throws(() => validateLineup({ ...picked, impact: null }, seat, catalog, quickSettings, true), { code: 'INVALID_LINEUP' });
  assert.equal(autoPick(squad.map(p => ({ ...p, keeper: false })), quickSettings), null);
  assert.equal(autoPick(squad.map(p => ({ ...p, role: 'batter' })), quickSettings), null);
  const overseasBench = squad.map(p => ({ ...p, overseas: true }));
  assert.equal(autoPick(overseasBench, quickSettings), null);
});

test('trade checks ownership, purse and squad shape, then calculates both sides', () => {
  const from = withSquad('a', 0);
  const to = withSquad('b', 1);
  const trade: Trade = { id: 'offer', from: 'a', to: 'b', status: 'pending',
    give: { players: ['p-0-11'], cash: 50 }, take: { players: ['p-1-11'], cash: 0 } };
  const deal = validateTrade(trade, from, to, catalog, quickSettings);
  assert.equal(deal.fromPurse, from.purse - 50);
  assert.equal(deal.toPurse, to.purse + 50);
  assert.ok(deal.toSquad.some(buy => buy.playerId === 'p-0-11'));
  assert.throws(() => validateTrade(trade, { ...from, purse: 10 }, to, catalog, quickSettings), { code: 'INSUFFICIENT_PURSE' });
  assert.throws(() => validateTrade(trade, { ...from, squad: deal.fromSquad }, to, catalog, quickSettings), { code: 'INVALID_TRADE' });
  assert.throws(() => validateTrade({ ...trade, take: { players: ['p-1-10', 'p-1-11'], cash: 0 } },
    from, to, catalog, quickSettings), { code: 'INVALID_TRADE' });
});

test('team rating weights the impact sub, adds balance and clamps to 100', () => {
  const squad = playedPool.slice(0, 12);
  const lineup = autoPick(squad, quickSettings)!;
  const actual = scoreLineup(lineup, catalog, resultReference(squad));
  const expected = lineup.xi.reduce((sum, id) => sum + catalog.get(id)!.rating, 0);
  assert.equal(actual.xiAverage, Math.round(expected / 11 * 10) / 10);
  assert.equal(actual.weightedAverage, Math.round((expected + catalog.get(lineup.impact!)!.rating / 2) / 11.5 * 10) / 10);
  assert.equal(actual.score, 100);
});

test('pause and resume preserve exact time; late-window bids only get the configured extension', () => {
  const room = newRoom('ABCDEF', newSeat('Test', 'owl', 'hash', 10000, 100), 100);
  room.phase = 'AUCTION';
  room.deadlineAt = 16000;
  pause(room, 5000, 'test');
  assert.equal(room.remainingMs, 11000);
  assert.equal(room.deadlineAt, null);
  resume(room, 120000);
  assert.equal(room.deadlineAt, 131000);
  assert.equal(bidDeadline(3000, 16000, defaultSettings), 18000);
  assert.equal(bidDeadline(13000, 16000, defaultSettings), 18000);
});
