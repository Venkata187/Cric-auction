import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { defaultSettings, type Ack, type Player, type RoomView, type Session } from '@arena/shared';
import { ArenaError, requireRule } from './errors';
import { addCpu, applyCommand, finished, newRoom, newSeat, pause, roomView, tick, type Room, type SaveEvent, type Seat } from './room';
import { cpuAction, lockCpuLineups } from './cpu';
import type { Store } from './store';
import { entrySchemas, schemas, validatePayload, type Command } from './validation';

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const day = 24 * 60 * 60 * 1000;
type Reply = (result: Ack<Record<string, unknown>>) => void;

interface RoomSlot {
  state: Room;
  tail: Promise<unknown>;
  timer?: ReturnType<typeof setTimeout>;
  sessions: Map<string, Socket>;
}

export class Arena {
  readonly players: ReadonlyMap<string, Player>;
  private rooms = new Map<string, RoomSlot>();
  private creating = new Set<string>();
  private createBudget = new Map<string, number[]>();
  private entryReceipts = new Map<string, { promise: Promise<Session>; expires: number }>();
  private closing = false;

  constructor(private io: Server, private store: Store, players: Player[], private clock = Date.now) {
    this.players = new Map(players.map(player => [player.id, player]));
  }

  async recover() {
    const now = this.clock();
    for (const previous of await this.store.loadActive()) {
      const room = structuredClone(previous);
      for (const seat of room.members) {
        if (seat.cpu) continue;
        if (seat.online) seat.lastSeen = now;
        seat.online = false;
      }
      if (room.phase !== 'LOBBY') {
        if (!room.paused) pause(room, room.updatedAt, 'The server restarted. The host can resume when ready.');
        room.pauseReason = 'The server restarted. The host can resume when ready.';
      }
      const slot = this.register(previous);
      await this.commit(slot, room, { type: 'server:recovered', actor: null, data: {}, at: now });
    }
  }

  async getRoom(code: string) {
    return this.rooms.get(code)?.state ?? this.store.find(code);
  }

  async stop() {
    this.closing = true;
    for (const slot of this.rooms.values()) clearTimeout(slot.timer);
    await Promise.allSettled([...this.rooms.values()].map(slot => slot.tail));
  }

  private register(state: Room) {
    const slot: RoomSlot = { state, tail: Promise.resolve(), sessions: new Map() };
    this.rooms.set(state.code, slot);
    return slot;
  }

  private serialize<T>(slot: RoomSlot, action: () => Promise<T>) {
    const pending = slot.tail.then(action);
    slot.tail = pending.catch(() => {});
    return pending;
  }

  private event(type: string, actor: string | null, data: unknown = {}, at = this.clock()): SaveEvent {
    return { type, actor, data, at };
  }

  private async commit(slot: RoomSlot, next: Room, event: SaveEvent, initial = false) {
    const previous = slot.state;
    if (next.phase === 'LINEUP' && previous.phase !== 'LINEUP') lockCpuLineups(next, this.players);
    next.version = previous.version + 1;
    next.updatedAt = event.at;
    try {
      await this.store.save(next, event, initial ? undefined : previous);
    } catch (error) {
      console.error('Room checkpoint failed', previous.code, event.type, error);
      if (previous.phase !== 'LOBBY' && !finished(previous)) {
        const halted = structuredClone(previous);
        if (!halted.paused) pause(halted, event.at, 'Storage is unavailable. The room is paused.');
        halted.pauseReason = 'Storage is unavailable. The host can resume once it reconnects.';
        halted.version = previous.version + 1;
        halted.updatedAt = event.at;
        try {
          await this.store.save(halted, this.event('storage:paused', null, {}, event.at), previous);
        } catch {
          // Freeze the in-memory room even when the database cannot currently save.
          halted.version = previous.version;
        }
        slot.state = halted;
        this.io.to(next.code).emit('state:sync', roomView(halted, this.players, this.clock()));
        this.io.to(next.code).emit('room:paused', { reason: halted.pauseReason });
      }
      this.schedule(slot, 1000);
      throw new ArenaError('STORAGE_UNAVAILABLE', 'The room couldn’t save this action. Try again shortly.');
    }
    slot.state = next;
    this.publish(previous, next, event);
    this.schedule(slot);
  }

  private publish(previous: Room, next: Room, event: SaveEvent) {
    const channel = this.io.to(next.code);
    const now = this.clock();
    const before = roomView(previous, this.players, now);
    const after = roomView(next, this.players, now);
    const patch: Partial<RoomView> = { serverTime: now, version: after.version };
    for (const key of Object.keys(after) as (keyof RoomView)[]) {
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) Object.assign(patch, { [key]: after[key] });
    }
    channel.emit('state:patch', patch);
    if (previous.phase !== next.phase) channel.emit('phase:changed', { phase: next.phase });
    if (next.lot && next.lot.id !== previous.lot?.id) channel.emit('lot:started', { lot: next.lot });
    if (next.commentary !== previous.commentary) channel.emit('commentary:line', { text: next.commentary });
    if (next.paused !== previous.paused) channel.emit(next.paused ? 'room:paused' : 'room:resumed', { reason: next.pauseReason });
    if (event.type === 'bid:place') {
      channel.emit('bid:accepted', { ...event.data as object, memberId: event.actor });
      if (next.deadlineAt !== previous.deadlineAt) channel.emit('timer:extended', { deadlineAt: next.deadlineAt });
    }
    if (event.type === 'lot:sold' || event.type === 'lot:unsold') channel.emit(event.type, event.data);
    if (event.type.startsWith('member:')) channel.emit(event.type, { ...event.data as object, memberId: event.actor });
    if (event.type === 'trade:propose' || event.type === 'trade:respond') {
      channel.emit(event.type === 'trade:propose' ? 'trade:offered' : 'trade:resolved', { memberId: event.actor });
    }
    if (next.phase === 'TERMINATED' && previous.phase !== 'TERMINATED') channel.emit('room:terminated', { results: !!next.results });
  }

  private schedule(slot: RoomSlot, delay = 0) {
    clearTimeout(slot.timer);
    if (this.closing) return;
    const state = slot.state;
    if (finished(state)) return;
    const host = state.members.find(member => member.id === state.hostId);
    const autoPause = state.phase !== 'LOBBY' && state.settings.autoPause && !host?.online && !state.paused && host ?
      host.lastSeen + 30000 : Infinity;
    const people = state.members.filter(member => !member.cpu);
    const abandon = state.phase === 'LOBBY' && people.every(member => !member.online) ?
      Math.max(...people.map(member => member.lastSeen)) + day : Infinity;
    const planned = cpuAction(state, this.players);
    const due = Math.min(state.deadlineAt ?? Infinity, autoPause, abandon, planned?.due ?? Infinity);
    if (!Number.isFinite(due)) return;
    slot.timer = setTimeout(() => {
      void this.serialize(slot, async () => {
        const current = slot.state;
        const now = this.clock();
        if (current.phase === 'LOBBY' && current.members.every(member => member.cpu || !member.online && now - member.lastSeen >= day)) {
          await this.store.remove(current.code);
          this.rooms.delete(current.code);
          return;
        }
        const next = structuredClone(current);
        const owner = next.members.find(member => member.id === next.hostId);
        if (!next.paused && next.phase !== 'LOBBY' && !finished(next) &&
          next.settings.autoPause && owner && !owner.online && now - owner.lastSeen >= 30000 &&
          (next.deadlineAt === null || owner.lastSeen + 30000 < next.deadlineAt)) {
          pause(next, now, 'The room paused after the host disconnected.');
          await this.commit(slot, next, this.event('host:away', owner.id, {}, now));
          return;
        }
        const update = tick(next, this.players, now);
        if (update) {
          await this.commit(slot, next, this.event(update.type, null, update.data, now));
          return;
        }
        const response = cpuAction(next, this.players);
        if (response && response.due <= now) {
          applyCommand(next, response.seat, response.action, this.players, now);
          await this.commit(slot, next, this.event(response.action.type, response.seat.id, response.action, now));
        } else this.schedule(slot);
      }).catch(error => {
        console.error('Scheduled room action failed', error);
        this.schedule(slot, 1000);
      });
    }, Math.max(delay, due - this.clock()));
    slot.timer.unref();
  }

  private attach(slot: RoomSlot, seat: Seat, socket: Socket) {
    const replaced = slot.sessions.get(seat.id);
    socket.data.roomCode = slot.state.code;
    socket.data.memberId = seat.id;
    slot.sessions.set(seat.id, socket);
    void socket.join(slot.state.code);
    if (replaced && replaced.id !== socket.id) {
      replaced.emit('session:replaced');
      replaced.disconnect();
    }
    socket.emit('state:sync', roomView(slot.state, this.players, this.clock()));
  }

  private async attachToken(session: { code: string; token: string }, socket: Socket) {
    requireRule(!socket.data.roomCode || socket.data.roomCode === session.code,
      'ALREADY_JOINED', 'Leave your current room before joining another one.');
    let slot = this.rooms.get(session.code);
    if (!slot) {
      const state = await this.store.find(session.code);
      requireRule(state, 'ROOM_NOT_FOUND', 'We couldn’t find that room.');
      slot = this.rooms.get(session.code) ?? this.register(state);
    }
    const activeSlot = slot;
    return this.serialize(activeSlot, async () => {
      const next = structuredClone(activeSlot.state);
      const seat = next.members.find(member => member.tokenHash === hash(session.token));
      requireRule(seat, 'SESSION_EXPIRED', 'Your saved seat is no longer available.');
      requireRule(!socket.data.memberId || socket.data.memberId === seat.id, 'ALREADY_JOINED', 'This connection already has a seat.');
      if (!seat.online && !finished(next)) {
        seat.online = true;
        seat.lastSeen = this.clock();
        await this.commit(activeSlot, next, this.event('member:online', seat.id));
      }
      if (socket.connected) this.attach(activeSlot, seat, socket);
      else if (seat.online && !finished(next) && !activeSlot.sessions.has(seat.id)) {
        const absent = structuredClone(activeSlot.state);
        const current = absent.members.find(member => member.id === seat.id)!;
        current.online = false;
        current.lastSeen = this.clock();
        await this.commit(activeSlot, absent, this.event('member:offline', seat.id));
      }
      return { code: session.code, memberId: seat.id, token: session.token };
    });
  }

  private async create(team: string, avatar: Seat['avatar'], ip: string, practice: boolean) {
    const now = this.clock();
    for (const [key, entries] of this.createBudget) if (entries.every(time => now - time >= day)) this.createBudget.delete(key);
    const budget = (this.createBudget.get(ip) ?? []).filter(time => now - time < day);
    requireRule(budget.length < 8, 'ROOM_LIMIT', 'This connection has created too many rooms today.');
    this.createBudget.set(ip, [...budget, now]);
    let code: string;
    for (;;) {
      code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('');
      if (this.rooms.has(code) || this.creating.has(code)) continue;
      this.creating.add(code);
      try {
        if (!await this.store.find(code)) break;
      } catch (error) {
        this.creating.delete(code);
        throw error;
      }
      this.creating.delete(code);
    }
    const token = randomBytes(32).toString('base64url');
    const host = newSeat(team, avatar, hash(token), defaultSettings.purse, now);
    host.online = false;
    const state = newRoom(code, host, now);
    if (practice) {
      state.practice = true;
      Object.assign(state.settings, { minSquad: 12, maxSquad: 14, substitutes: 1, poolSize: 32,
        bidSeconds: 8, antiSnipeSeconds: 3, tradeSeconds: 30, lineupSeconds: 60,
        unsoldRounds: 0, autoQueue: true, autoPause: true });
      addCpu(state, now);
    }
    const slot = this.register(state);
    try {
      await this.serialize(slot, () => this.commit(slot, structuredClone(state), this.event('room:create', host.id, { team }), true));
      return { code, memberId: host.id, token };
    } catch (error) {
      clearTimeout(slot.timer);
      this.rooms.delete(code);
      throw error;
    } finally {
      this.creating.delete(code);
    }
  }

  private async join(code: string, team: string, avatar: Seat['avatar']) {
    const slot = this.rooms.get(code);
    requireRule(slot, 'ROOM_NOT_FOUND', 'We couldn’t find an open room with that code.');
    return this.serialize(slot, async () => {
      const next = structuredClone(slot.state);
      requireRule(next.phase === 'LOBBY', 'ROOM_STARTED', 'The auction has already started.');
      requireRule(next.members.length < 12, 'ROOM_FULL', 'This auction room is full.');
      requireRule(!next.members.some(member => member.team.toLowerCase() === team.toLowerCase()),
        'TEAM_EXISTS', 'That team name is already taken in this room.');
      const token = randomBytes(32).toString('base64url');
      const seat = newSeat(team, avatar, hash(token), next.settings.purse, this.clock());
      seat.online = false;
      next.members.push(seat);
      await this.commit(slot, next, this.event('room:join', seat.id, { team }));
      return { code, memberId: seat.id, token };
    });
  }

  private async execute(socket: Socket, cmd: Command) {
    const slot = this.rooms.get(socket.data.roomCode);
    requireRule(slot, 'REJOIN_REQUIRED', 'Reconnect to your room before taking an action.');
    await this.serialize(slot, async () => {
      const next = structuredClone(slot.state);
      const seat = next.members.find(member => member.id === socket.data.memberId);
      requireRule(seat && slot.sessions.get(seat.id)?.id === socket.id, 'SESSION_EXPIRED', 'This tab no longer controls the seat.');
      if (seat.commands.includes(cmd.commandId)) return;
      const now = this.clock();
      const overdue = tick(next, this.players, now);
      if (overdue) {
        await this.commit(slot, next, this.event(overdue.type, null, overdue.data, now));
        if (cmd.type === 'bid:place') requireRule(false, 'LOT_CLOSED', 'Time is up on this lot.');
      }
      const draft = overdue ? structuredClone(slot.state) : next;
      const actor = draft.members.find(member => member.id === seat.id)!;
      applyCommand(draft, actor, cmd, this.players, now);
      actor.commands.push(cmd.commandId);
      await this.commit(slot, draft, this.event(cmd.type, actor.id, cmd, now));
      if (cmd.type === 'emote:send') this.io.to(draft.code).emit('emote:received', { memberId: actor.id, reaction: cmd.reaction });
      if (cmd.type === 'host:kick') {
        const removed = slot.sessions.get(cmd.memberId);
        slot.sessions.delete(cmd.memberId);
        removed?.emit('room:kicked');
        removed?.disconnect();
      }
    });
  }

  bind(socket: Socket) {
    const recent: number[] = [];
    const bidTimes: number[] = [];
    let entering = false;
    const guard = (event: string) => {
      const now = this.clock();
      if (this.closing) throw new ArenaError('SERVER_RESTARTING', 'The server is restarting. Reconnect shortly.');
      while (recent.length && now - recent[0] >= 1000) recent.shift();
      requireRule(recent.length < 35, 'RATE_LIMIT', 'Too many requests. Try again in a moment.');
      recent.push(now);
      if (event !== 'bid:place') return;
      while (bidTimes.length && now - bidTimes[0] >= 1000) bidTimes.shift();
      requireRule(bidTimes.length < 10, 'RATE_LIMIT', 'Too many bids. Try again in a moment.');
      bidTimes.push(now);
    };

    const handle = (event: string, run: (payload: unknown) => Promise<Record<string, unknown>>) => {
      socket.on(event, async (payload: unknown, reply: Reply) => {
        if (typeof reply !== 'function') return;
        try {
          guard(event);
          reply({ ok: true, ...await run(payload) });
        } catch (error) {
          const issue = error instanceof ArenaError ? error : new ArenaError('SERVER_ERROR', 'Something went wrong. Try again.');
          if (!(error instanceof ArenaError)) console.error(event, error);
          const response = { ok: false as const, error: issue.code, message: issue.message };
          if (event === 'bid:place') socket.emit('bid:rejected', response);
          reply(response);
        }
      });
    };

    for (const type of Object.keys(schemas) as (keyof typeof schemas)[]) {
      handle(type, async input => {
        await this.execute(socket, { ...validatePayload(schemas[type], input), type } as Command);
        return {};
      });
    }

    handle('room:rejoin', async input => ({ session: await this.attachToken(validatePayload(entrySchemas['room:rejoin'], input), socket) }));

    for (const event of ['room:create', 'room:join'] as const) {
      handle(event, async input => {
        const args = validatePayload(entrySchemas[event], input);
        requireRule(!entering, 'ALREADY_JOINED', 'This connection already has a join in progress.');
        entering = true;
        try {
          const forwarded = socket.handshake.headers['x-forwarded-for'];
          const ip = process.env.TRUST_PROXY === 'true' && typeof forwarded === 'string' ?
            forwarded.split(',').at(-1)!.trim() : socket.handshake.address;
          const now = this.clock();
          for (const [key, receipt] of this.entryReceipts) if (receipt.expires <= now) this.entryReceipts.delete(key);
          const practice = 'practice' in args && args.practice === true;
          const key = [ip, event, args.commandId, args.team, args.avatar, 'code' in args ? args.code : '', practice].join('|');
          let receipt = this.entryReceipts.get(key);
          if (!receipt) {
            requireRule(!socket.data.memberId, 'ALREADY_JOINED', 'This connection already has a seat.');
            const promise = 'code' in args && typeof args.code === 'string' ?
              this.join(args.code, args.team, args.avatar) : this.create(args.team, args.avatar, ip, practice);
            receipt = { promise, expires: now + 300000 };
            this.entryReceipts.set(key, receipt);
            void promise.catch(() => this.entryReceipts.delete(key));
          }
          return { session: await this.attachToken(await receipt.promise, socket) };
        } finally {
          entering = false;
        }
      });
    }

    socket.on('disconnect', () => {
      const slot = this.rooms.get(socket.data.roomCode);
      const actorId = socket.data.memberId;
      if (!slot || this.closing) return;
      void this.serialize(slot, async () => {
        if (slot.sessions.get(actorId)?.id !== socket.id) return;
        slot.sessions.delete(actorId);
        if (finished(slot.state)) return;
        const next = structuredClone(slot.state);
        const member = next.members.find(seat => seat.id === actorId);
        if (!member?.online) return;
        member.online = false;
        member.lastSeen = this.clock();
        await this.commit(slot, next, this.event('member:offline', actorId));
      }).catch(error => console.error('Presence update failed', error));
    });
  }
}
