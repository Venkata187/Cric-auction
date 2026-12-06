import { createServer } from 'node:http';
import express from 'express';
import cors from 'cors';
import { Server } from 'socket.io';
import type { PlayersResponse } from '@arena/shared';
import { Arena } from './arena';
import { finished } from './room';
import type { Store } from './store';

export async function createAuctionServer(store: Store, catalog: PlayersResponse, origins: string[], clock = Date.now) {
  const app = express();
  app.disable('x-powered-by');
  const originAllowed = (origin: string | undefined) => !origin || origins.includes(origin);
  app.use(cors({ origin: (origin, cb) => cb(null, originAllowed(origin)) }));
  const server = createServer(app);
  const io = new Server(server, {
    cors: { origin: origins }, allowRequest: (request, cb) => cb(null, originAllowed(request.headers.origin)),
    maxHttpBufferSize: 16000,
  });
  const arena = new Arena(io, store, catalog.players, clock);
  await arena.recover();
  io.on('connection', socket => arena.bind(socket));

  app.get('/health', (_request, response) => response.json({ ok: true }));
  app.get('/players', (_request, response) => {
    response.set('Cache-Control', 'public, max-age=180');
    response.json(catalog);
  });
  app.get('/rooms/:code/results', async (request, response) => {
    const code = request.params.code.toUpperCase();
    if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) {
      response.status(404).json({ message: 'Invalid auction room code.' });
      return;
    }
    const room = await arena.getRoom(code);
    if (!room || !finished(room)) {
      response.status(404).json({ message: 'Results are available once the room ends.' });
      return;
    }
    if (!room.results) {
      response.status(410).json({ message: 'The host ended this room without publishing results.' });
      return;
    }
    response.json({ code, results: room.results, terminated: room.phase === 'TERMINATED' });
  });
  app.use(((error, _request, response, _next) => {
    console.error(error);
    response.status(500).json({ message: 'The server could not load this information.' });
  }) as express.ErrorRequestHandler);

  return {
    server, arena,
    async listen(port: number) {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '0.0.0.0', () => { server.off('error', reject); resolve(); });
      });
      return (server.address() as import('node:net').AddressInfo).port;
    },
    async close() {
      await arena.stop();
      await io.close();
    },
  };
}