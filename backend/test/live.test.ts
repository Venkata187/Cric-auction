import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { io, type Socket } from 'socket.io-client';
import { connectDatabase, loadCatalog, type Database } from '@arena/db';
import type { RoomView, Session } from '@arena/shared';
import { createAuctionServer } from '../src/http';
import { FileStore, MySqlStore } from '../src/store';
import { playedPool, quickSettings } from './fixtures';

async function temp(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'auction-arena-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function setup(t: TestContext, fixture = false, realClock = false) {
  const dir = await temp(t);
  const source = await loadCatalog();
  const catalog = fixture ? { ...source, players: playedPool } : source;
  let now = Date.now();
  let pool: Database | undefined;
  if (process.env.ARENA_TEST_DATABASE_URL) {
    process.env.DATABASE_URL = process.env.ARENA_TEST_DATABASE_URL;
    pool = connectDatabase();
    delete process.env.DATABASE_URL;
  }
  const store = pool ? new MySqlStore(pool) : new FileStore(dir);
  const app = await createAuctionServer(store, catalog, [], realClock ? Date.now : () => now);
  const url = `http://127.0.0.1:${await app.listen(0)}`;
  t.after(async () => { await app.close(); await pool?.end(); });
  return { app, url, jump: (ms: number) => { now += ms; }, dir, store };
}

async function client(t: TestContext, url: string) {
  const socket = io(url, { forceNew: true, transports: ['websocket'], reconnection: false, timeout: 2500, autoConnect: false });
  t.after(() => { socket.disconnect(); });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
    socket.connect();
  });
  return socket;
}

function command(socket: Socket, type: string, payload: object = {}) {
  return socket.timeout(4500).emitWithAck(type, { commandId: randomUUID(), ...payload });
}
async function ok(socket: Socket, type: string, payload: object = {}) {
  const reply = await command(socket, type, payload);
  assert.equal(reply.ok, true, `${type}: ${JSON.stringify(reply)}`);
  return reply;
}

async function addTeam(t: TestContext, url: string, team: string, code?: string) {
  const socket = await client(t, url);
  const reply = await ok(socket, code ? 'room:join' : 'room:create', { team, avatar: 'tiger', ...(code ? { code } : {}) });
  if (code) await ok(socket, 'room:ready', { ready: true });
  return { socket, session: reply.session as Session };
}

test('seed registrations are sourced and a practice CPU places a real, legal bid', { timeout: 12000 }, async t => {
  const { app, url } = await setup(t, false, true);
  const response = await fetch(`${url}/players`).then(response => response.json());
  assert.equal(response.meta.overseasUnknown, 0);
  assert.equal(response.players.length, 408);
  assert.ok(response.players.every((player: { overseas: boolean; country: string; countrySource: string }) =>
    player.overseas === (player.country !== 'India') && /^https:\/\//.test(player.countrySource)));
  assert.equal(response.players.find((player: { id: string }) => player.id === '5f547c8b').country, 'Afghanistan');
  assert.equal(response.players.find((player: { id: string }) => player.id === '28c78fb3').country, 'United Arab Emirates');
  const socket = await client(t, url);
  const { session } = await ok(socket, 'room:create', { team: 'Practice Host', avatar: 'hare', practice: true });
  const lobby = (await app.arena.getRoom(session.code))!;
  const opponent = lobby.members.find(member => member.cpu)!;
  assert.ok(opponent?.ready);
  const cpuBid = new Promise<{ memberId: string; amount: number }>(resolve => socket.once('bid:accepted', resolve));
  await ok(socket, 'room:start');
  const bid = await cpuBid;
  const current = (await app.arena.getRoom(session.code))!;
  assert.equal(bid.memberId, opponent.id);
  assert.equal(bid.amount, current.lot!.base);
  assert.equal(current.lot!.leader, opponent.id);
  await ok(socket, 'host:pause');
  assert.equal((await app.arena.getRoom(session.code))!.paused, true);
});

test('10 simultaneous valid bids at the same price accept exactly one; duplicate IDs are safe; rejoin restores state', async t => {
  const { app, url, jump } = await setup(t);
  const host = await addTeam(t, url, 'Host');
  const code = host.session.code;
  const members = await Promise.all(Array.from({ length: 10 }, (_, index) => addTeam(t, url, `Team ${index}`, code)));
  await ok(host.socket, 'room:updateSettings', { settings: { ...quickSettings, poolSize: 250 } });
  await ok(host.socket, 'room:start');
  await ok(host.socket, 'lot:next');
  const first = (await app.arena.getRoom(code))!;
  const id = randomUUID();
  const payload = { commandId: id, lotId: first.lot!.id, amount: first.lot!.base };
  const replies = await Promise.all(members.map(member => command(member.socket, 'bid:place', payload)));
  assert.equal(replies.filter(reply => reply.ok).length, 1);
  assert.ok(replies.filter(reply => !reply.ok).every(reply => reply.error === 'BID_TOO_LOW'));
  const winner = members[replies.findIndex(reply => reply.ok)];
  await ok(winner.socket, 'bid:place', payload);
  const bidding = (await app.arena.getRoom(code))!;
  assert.equal(bidding.lot!.trail.length, 1);
  assert.equal(bidding.lot!.leader, winner.session.memberId);
  const newer = await client(t, url);
  const replaced = new Promise<void>(resolve => winner.socket.once('session:replaced', resolve));
  const synced = new Promise<RoomView>(resolve => newer.once('state:sync', resolve));
  assert.equal((await newer.timeout(2500).emitWithAck('room:rejoin', winner.session)).ok, true);
  const view = await synced;
  await replaced;
  assert.equal(view.deadlineAt, bidding.deadlineAt);
  assert.equal(view.lot!.bid, payload.amount);
  assert.equal(view.members.find(member => member.id === winner.session.memberId)!.purse, quickSettings.purse);
  assert.ok(view.members.every(member => !('tokenHash' in member)));
  newer.disconnect();
  const fresh = await client(t, url);
  const resynced = new Promise<RoomView>(resolve => fresh.once('state:sync', resolve));
  assert.equal((await fresh.timeout(2500).emitWithAck('room:rejoin', winner.session)).ok, true);
  assert.equal((await resynced).lot!.leader, winner.session.memberId);
  jump(3100);
  assert.equal((await command(fresh, 'bid:place', { lotId: payload.lotId, amount: payload.amount + 100 })).error, 'LOT_CLOSED');
  const sold = (await app.arena.getRoom(code))!;
  const buyer = sold.members.find(member => member.id === winner.session.memberId)!;
  assert.equal(buyer.purse, quickSettings.purse - payload.amount);
  assert.equal(buyer.squad.length, 1);
});

test('host-only pause, resume and termination; ended results are public and the room cannot reopen', async t => {
  const { app, url, jump } = await setup(t);
  const host = await addTeam(t, url, 'Pavilion');
  const guest = await addTeam(t, url, 'Boundary', host.session.code);
  const code = host.session.code;
  await ok(host.socket, 'room:start');
  await ok(host.socket, 'lot:next');
  assert.equal((await command(guest.socket, 'host:pause')).error, 'NOT_HOST');
  assert.equal((await command(guest.socket, 'host:terminate', { showResults: true })).error, 'NOT_HOST');
  await ok(host.socket, 'host:pause');
  const before = (await app.arena.getRoom(code))!;
  const bid = { lotId: before.lot!.id, amount: before.lot!.base };
  assert.equal((await command(guest.socket, 'bid:place', bid)).error, 'PAUSED');
  jump(60_000);
  await ok(host.socket, 'host:resume');
  const resumed = (await app.arena.getRoom(code))!;
  assert.equal(resumed.deadlineAt, resumed.updatedAt + before.remainingMs!);
  await ok(guest.socket, 'bid:place', bid);
  await ok(host.socket, 'host:terminate', { showResults: true });
  const res = await fetch(`${url}/rooms/${code}/results`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).terminated, true);
  assert.equal((await command(host.socket, 'host:resume')).error, 'ROOM_ENDED');
});

async function launch(dir: string, children: ChildProcess[]): Promise<{ process: ChildProcess; url: string }> {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    env: { ...process.env, PORT: '0', NODE_ENV: 'test', DATABASE_URL: process.env.ARENA_TEST_DATABASE_URL ?? '',
      ROOM_DATA_DIR: dir, CLIENT_ORIGIN: 'http://localhost:5173' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  children.push(child);
  let output = '';
  const url = await new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Server startup timed out: ${output}`)), 9000);
    child.stdout.on('data', data => {
      output += data;
      const port = /listening on http:\/\/localhost:(\d+)/.exec(output)?.[1];
      if (port) { clearTimeout(timeout); resolve(`http://127.0.0.1:${port}`); }
    });
    child.stderr.on('data', data => { output += data; });
    child.once('exit', code => { clearTimeout(timeout); reject(new Error(`Server exited with ${code}: ${output}`)); });
    child.once('error', error => { clearTimeout(timeout); reject(error); });
  });
  return { process: child, url };
}

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
  child.kill('SIGKILL');
  await exited;
}

test('a killed server recovers the authoritative lot, latest bid and remaining time in paused state', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'arena-restart-test-'));
  const children: ChildProcess[] = [];
  t.after(async () => {
    await Promise.all(children.map(stop));
    await rm(dir, { recursive: true, force: true });
  });
  const first = await launch(dir, children);
  const host = await addTeam(t, first.url, 'Restart Host');
  const guest = await addTeam(t, first.url, 'Restart Guest', host.session.code);
  await ok(host.socket, 'room:start');
  await ok(host.socket, 'lot:next');
  let view: RoomView | undefined;
  host.socket.on('state:sync', snapshot => { view = snapshot; });
  await host.socket.timeout(2500).emitWithAck('room:rejoin', host.session);
  assert.ok(view?.lot?.base);
  await ok(guest.socket, 'bid:place', { lotId: view.lot.id, amount: view.lot.base });
  await stop(first.process);
  const second = await launch(dir, children);
  const fresh = await client(t, second.url);
  const snapshot = new Promise<RoomView>(resolve => fresh.once('state:sync', resolve));
  assert.equal((await fresh.timeout(2500).emitWithAck('room:rejoin', host.session)).ok, true);
  const recovered = await snapshot;
  assert.equal(recovered.paused, true);
  assert.match(recovered.pauseReason, /server restarted/);
  assert.equal(recovered.lot?.leader, guest.session.memberId);
  assert.equal(recovered.lot?.bid, view.lot.base);
  assert.equal(recovered.deadlineAt, null);
  assert.equal(recovered.remainingMs, 15000);
  assert.equal(recovered.members.find(member => member.id === guest.session.memberId)?.online, false);
  await ok(fresh, 'host:resume');
});

test('six bots draft 72 players, recall an unsold lot, trade, pick lineups and publish six scores', async t => {
  const { app, url, jump } = await setup(t, true);
  const host = await addTeam(t, url, 'Bot Zero');
  const code = host.session.code;
  const teams = [host, ...await Promise.all(Array.from({ length: 5 }, (_, index) => addTeam(t, url, `Bot ${index + 1}`, code)))];
  await ok(host.socket, 'room:updateSettings', { settings: { ...quickSettings, poolSize: 73, discountUnsold: true } });
  await ok(host.socket, 'room:start');
  for (let index = 0; index < 73; index++) {
    await ok(host.socket, 'lot:next');
    const { lot } = (await app.arena.getRoom(code))!;
    const [prefix, team] = lot!.playerId.split('-');
    const bidder = prefix === 'p' ? teams[Number(team)] : null;
    const bid = { lotId: lot!.id, amount: lot!.base };
    if (bidder) await ok(bidder.socket, 'bid:place', bid);
    jump(3100);
    assert.equal((await command(host.socket, 'bid:place', bid)).error, 'LOT_CLOSED');
  }
  const recall = (await app.arena.getRoom(code))!;
  assert.equal(recall.phase, 'UNSOLD_ROUND');
  assert.deepEqual(recall.unsold, ['late-lot']);
  await ok(host.socket, 'unsold:nominate', { playerIds: ['late-lot'] });
  for (const team of teams.slice(1)) await ok(team.socket, 'unsold:skip');
  await ok(host.socket, 'lot:next');
  const retryLot = (await app.arena.getRoom(code))!.lot!;
  assert.equal(retryLot.base, 37);
  jump(3100);
  assert.equal((await command(host.socket, 'bid:place', { lotId: retryLot.id, amount: retryLot.base })).error, 'LOT_CLOSED');
  assert.equal((await app.arena.getRoom(code))!.round, 2);
  jump(1100);
  await ok(host.socket, 'host:advance');
  assert.equal((await app.arena.getRoom(code))!.phase, 'TRADE');
  const guest = teams[1];
  const offer = { to: guest.session.memberId, give: { players: ['p-0-11'], cash: 100 }, take: { players: ['p-1-11'], cash: 0 } };
  await ok(host.socket, 'trade:propose', offer);
  await ok(host.socket, 'trade:propose', offer);
  const [first, second] = (await app.arena.getRoom(code))!.trades;
  await ok(guest.socket, 'trade:respond', { tradeId: first.id, accept: true });
  assert.equal((await command(guest.socket, 'trade:respond', { tradeId: second.id, accept: true })).error, 'INVALID_TRADE');
  for (const team of teams) await ok(team.socket, 'trade:skip');
  assert.equal((await app.arena.getRoom(code))!.phase, 'LINEUP');
  for (const team of teams.slice(0, 5)) {
    await ok(team.socket, 'lineup:autoPick');
    const seat = (await app.arena.getRoom(code))!.members.find(seat => seat.id === team.session.memberId)!;
    await ok(team.socket, 'lineup:lock', { lineup: seat.lineup });
  }
  jump(301000);
  assert.equal((await command(host.socket, 'lineup:autoPick')).error, 'ROOM_ENDED');
  const results = await (await fetch(`${url}/rooms/${code}/results`)).json();
  assert.equal(results.results.length, 6);
  assert.ok(results.results.every((result: { score: number; lineup: { xi: string[] } }) => result.score > 0 && result.lineup.xi.length === 11));
  assert.equal(results.results.find((result: { team: string }) => result.team === 'Bot Zero').purse, 9300);
  assert.equal(results.results.find((result: { team: string }) => result.team === 'Bot 1').purse, 9500);
});
