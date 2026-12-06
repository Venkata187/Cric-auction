import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RowDataPacket } from 'mysql2/promise';
import { parseJSON, type Database } from '@arena/db';
import { finished, type Room, type SaveEvent } from './room';

export interface Store {
  loadActive(): Promise<Room[]>;
  find(code: string): Promise<Room | null>;
  save(room: Room, event: SaveEvent, previous?: Room): Promise<void>;
  remove(code: string): Promise<void>;
}

interface LocalRecord { state: Room; events: (SaveEvent & { seq: number })[] }

export class FileStore implements Store {
  constructor(private directory: string) {}

  private path(code: string) {
    return join(this.directory, `${code}.json`);
  }

  private async record(code: string): Promise<LocalRecord | null> {
    try {
      return JSON.parse(await readFile(this.path(code), 'utf8')) as LocalRecord;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async loadActive() {
    await mkdir(this.directory, { recursive: true });
    const files = (await readdir(this.directory)).filter(file => /^[A-HJ-NP-Z2-9]{6}\.json$/.test(file));
    const records = await Promise.all(files.map(file => this.record(file.slice(0, 6))));
    return records.flatMap(record => record && !finished(record.state) ? [record.state] : []);
  }

  async find(code: string) {
    return (await this.record(code))?.state ?? null;
  }

  async save(room: Room, event: SaveEvent) {
    const archive = (await this.record(room.code))?.events ?? [];
    const temporary = this.path(room.code) + '.tmp';
    const record: LocalRecord = { state: room, events: [...archive, { ...event, seq: room.version }] };
    await writeFile(temporary, JSON.stringify(record), { mode: 0o600 });
    await rename(temporary, this.path(room.code));
  }

  async remove(code: string) {
    await rm(this.path(code), { force: true });
  }
}

export class MySqlStore implements Store {
  constructor(private pool: Database) {}

  async loadActive() {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT s.state_json FROM room_snapshots s JOIN rooms r ON r.room_code=s.room_code
       WHERE r.status NOT IN ('RESULTS', 'TERMINATED')`,
    );
    return rows.map(row => parseJSON<Room>(row.state_json));
  }

  async find(code: string) {
    const [rows] = await this.pool.execute<RowDataPacket[]>('SELECT state_json FROM room_snapshots WHERE room_code=?', [code]);
    return rows.length ? parseJSON<Room>(rows[0].state_json) : null;
  }

  async save(room: Room, event: SaveEvent, previous?: Room) {
    const connection = await this.pool.getConnection();
    const code = room.code;
    try {
      await connection.beginTransaction();
      await connection.execute(
        `INSERT INTO rooms (room_code,status,paused,remaining_ms,settings_json,phase_started_at,version)
         VALUES (?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE status=VALUES(status), paused=VALUES(paused),
         remaining_ms=VALUES(remaining_ms), settings_json=VALUES(settings_json),
         phase_started_at=VALUES(phase_started_at), version=VALUES(version)`,
        [code, room.phase, room.paused, room.remainingMs, JSON.stringify(room.settings), room.phaseStartedAt, room.version],
      );
      await connection.execute(
        `INSERT INTO room_snapshots (room_code,state_json,version,updated_at) VALUES (?,?,?,?)
         ON DUPLICATE KEY UPDATE state_json=VALUES(state_json), version=VALUES(version), updated_at=VALUES(updated_at)`,
        [code, JSON.stringify(room), room.version, event.at],
      );
      await connection.execute('INSERT INTO room_events (room_code,seq,type,payload_json,created_at) VALUES (?,?,?,?,?)',
        [code, room.version, event.type, JSON.stringify({ actor: event.actor, data: event.data }), event.at]);

      for (const member of previous?.members ?? []) {
        if (!room.members.some(seat => seat.id === member.id)) {
          await connection.execute('DELETE FROM members WHERE room_code=? AND member_id=?', [code, member.id]);
        }
      }
      for (const member of room.members) {
        const old = previous?.members.find(seat => seat.id === member.id);
        if (old && old.online === member.online && old.lastSeen === member.lastSeen && old.purse === member.purse &&
          (room.hostId === member.id) === (previous?.hostId === member.id)) continue;
        await connection.execute(
          `INSERT INTO members (room_code,member_id,team_name,session_token,avatar,is_host,last_seen_at,online,purse_lakh)
           VALUES (?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE is_host=VALUES(is_host), last_seen_at=VALUES(last_seen_at),
           online=VALUES(online), purse_lakh=VALUES(purse_lakh)`,
          [code, member.id, member.team, member.tokenHash, member.avatar, room.hostId === member.id, member.lastSeen, member.online, member.purse],
        );
      }

      const sale = room.sales.length > (previous?.sales.length ?? 0) ? room.sales.at(-1) : null;
      const owners = sale ? [sale] : [];
      if (event.type === 'trade:respond') {
        for (const member of room.members) {
          const old = previous?.members.find(seat => seat.id === member.id);
          owners.push(...member.squad.filter(buy => !old?.squad.some(item => item.playerId === buy.playerId))
            .map(buy => ({ ...buy, memberId: member.id })));
        }
      }
      for (const buy of owners) {
        await connection.execute(
          `INSERT INTO room_players (room_code,player_id,member_id,price_lakh) VALUES (?,?,?,?)
           ON DUPLICATE KEY UPDATE member_id=VALUES(member_id), price_lakh=VALUES(price_lakh)`,
          [code, buy.playerId, buy.memberId, buy.price],
        );
      }

      for (const trade of room.trades) {
        if (previous?.trades.find(old => old.id === trade.id)?.status === trade.status) continue;
        await connection.execute(
          `INSERT INTO trades (room_code,trade_id,status,payload_json) VALUES (?,?,?,?)
           ON DUPLICATE KEY UPDATE status=VALUES(status), payload_json=VALUES(payload_json)`,
          [code, trade.id, trade.status, JSON.stringify(trade)],
        );
      }

      for (const seat of room.members) {
        const previousSeat = previous?.members.find(member => member.id === seat.id);
        const lineup = room.results?.find(result => result.memberId === seat.id)?.lineup ?? seat.lineup;
        if (!lineup || !room.results && seat.locked === previousSeat?.locked &&
          JSON.stringify(lineup) === JSON.stringify(previousSeat?.lineup)) continue;
        await connection.execute(
          `INSERT INTO lineups (room_code,member_id,locked,payload_json) VALUES (?,?,?,?)
           ON DUPLICATE KEY UPDATE locked=VALUES(locked), payload_json=VALUES(payload_json)`,
          [code, seat.id, seat.locked || !!room.results, JSON.stringify(lineup)],
        );
      }
      if (room.results && !previous?.results) {
        for (const result of room.results) {
          await connection.execute('INSERT INTO results (room_code,member_id,score,payload_json) VALUES (?,?,?,?)',
            [code, result.memberId, result.score, JSON.stringify(result)]);
        }
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async remove(code: string) {
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      for (const table of ['results', 'lineups', 'trades', 'room_players', 'members', 'room_events', 'room_snapshots', 'rooms']) {
        await connection.execute(`DELETE FROM ${table} WHERE room_code=?`, [code]);
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
}