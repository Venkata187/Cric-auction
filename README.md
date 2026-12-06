# Auction Arena

A live, account-free cricket auction for 2–12 teams. Draft a squad with a virtual purse, recall unsold players, trade, lock a playing XI, and share the final scorecard.

| Folder | Contains | Deployment |
| --- | --- | --- |
| `frontend/` | React, TypeScript, Vite, Tailwind, Zustand, Socket.IO client, original artwork | Vercel |
| `backend/` | Express, TypeScript, Socket.IO, room engine and tests | Single Render web service |
| `db/` | MySQL/TiDB migrations, administration scripts and the seeded catalog | TiDB Cloud Starter or MySQL |
| `shared/` | Types, game defaults and scoring settings | Included in both builds |
| `Details/` | Original Cricsheet match archive supplied for this project | Used by the data build |

## Run locally

Use Node.js 22.12 or newer. The project pins Node 24 for deployments. Run these commands at the repository root.

```sh
npm ci
npm run dev
```

Open [the local app](http://localhost:5173/). Choose **Practice against CPU** for a quick table, or create a room and share the invite. Hosts can also add CPU opponents in any lobby. Tabs within a browser profile share the saved seat, and the newest connection takes over. With a blank `DATABASE_URL`, rooms persist under `backend/.runtime/`. The bundled player seed works out of the box.

Config templates are in `frontend/.env.example`, `backend/.env.example`, and `db/.env.example`. Vite proxies local REST and WebSockets to port 4000. If you change the backend port, update the Vite proxy or set `VITE_API_URL`.

## Use local MySQL

1. Create an empty MySQL database called `auction_arena`.
2. Copy `backend/.env.example` to `backend/.env`. Set `DATABASE_URL` to the connection string for that database. URL-encode the username and password where needed. The database scripts also read this file.
3. Run the migration and seed import from the repository root. Restart the backend after updating any player data.

```sh
npm run migrate
npm run import-players
npm run dev
```

The SQL schema includes `players`, `rooms`, `members`, `room_players`, `trades`, `lineups`, `results`, `room_snapshots`, and `room_events`. Live rooms use one in-process command queue per room. Each accepted command writes its checkpoint and audit event in the same transaction as any related SQL changes. A restart recovers live phases as paused, with the time remaining at the latest checkpoint. Seat tokens are stored as hashes in snapshots and SQL. Abandoned lobbies expire after 24 hours. Horizontal scaling would require a shared Socket.IO adapter such as Redis and distributed ownership of each room's timer and command queue.

## Player data and ratings

The bundled seed was built from 1,243 matches, from the 2007/08 season through May 31, 2026. The standard pool contains 281 players who appeared from 2021 onward and have at least 10 career matches in the archive. The full pool contains 408 players. The source uses abbreviated names and season-by-season appearances. The original archive includes its license. [Cricsheet](https://cricsheet.org/) · [ODC Attribution License](https://opendatacommons.org/licenses/by/1-0/)

Use Python 3.10+ to rebuild the seed or give the script a replacement archive with `--archive`. The first command below regenerates the bundled JSON using the existing archive. The second regenerates it and updates rows in the connected database. Both print the 20 highest and 20 lowest ratings from the standard pool.

```sh
python db/scripts/compute_ratings.py
npm run compute-ratings
```

All 408 players have a source URL and a registration country in [the registration ledger](db/data/registrations.csv), keyed by Cricsheet ID. It uses IPL auction and retention lists, national-team appearances, and individual profiles where needed. The country represents cricket registration or national side, which can differ from birthplace. A player without a verified registration is excluded from the pool. The player report links to the supporting record.

Existing SQL deployments can run `npm run import-players` to fill previously blank registrations from the seed. For a manual eligibility override, pass a CSV with `player_id,is_overseas` headers and an entry per verified Cricsheet ID. Use `true` and `false`, or `1` and `0`. Import is transactional.

```sh
npm run import-overseas -- path/to/overseas.csv
```

Batting impact credits runs above the season's runs-per-ball baseline, using balls faced. Bowling impact compares runs conceded with the season economy over legal deliveries, then adds four runs of credit per bowler wicket. An all-rounder gets both components. Roles are inferred from career participation. A player who bowls at least six legal balls per appearance is a bowler, or an all-rounder if they also face at least four balls per appearance. Keepers are identified from recorded stumpings and receive a small fixed bonus. Inferred roles and keeper flags can differ from a player's real-world listing.

Season impacts are added and divided by career appearances, then multiplied by `matches / (matches + 20)` to shrink small samples toward zero. Impact becomes a percentile within the standard pool, which sets the S–D tier and opening price. The top 20 are bowling-heavy under this model and include Sunil Narine, Rashid Khan, Jasprit Bumrah, Axar Patel, and batter Vaibhav Suryavanshi. Lower places include players with modest or negative season-adjusted impact under the selected weights. See `shared/scoring.json` for the parameters.

The starting XI is equally weighted. The bench impact player has half weight, and a team with depth in batting and bowling can gain one point. Scores are scaled against the top available ratings in the room's pool and capped at 100. A team that cannot field a valid XI and bench is unranked. The results panel shows the weighted average, reference and bonus.

## Deployment

### TiDB Cloud Starter

Create a Starter cluster and database. Copy the public MySQL host and port from TiDB's Connect dialog. Set `DATABASE_URL` in `db/.env` and `DB_SSL=true`, then run `npm run migrate` and `npm run import-players` from the repository root. Use the database connection string as a secret on Render. `DB_SSL_CA` is an optional certificate path if your endpoint requires a custom trust root. The production backend verifies the server certificate and hostname. [TiDB mysql2 connection guide](https://docs.pingcap.com/tidb/dev/dev-guide-sample-application-nodejs-mysql2/)

### Render backend

Connect the repository as a Blueprint using the root `render.yaml`. It declares one Node web service with `npm ci --include=dev && npm run build -w backend` as the build command and `npm start -w backend` as the start command. Set `DATABASE_URL` and `CLIENT_ORIGIN` in Render. The latter is the frontend origin, including `https://` and with no trailing slash. Add comma-separated origins for any approved previews.

Render provides the service port. Test `https://YOUR-SERVICE.onrender.com/health` before starting the frontend. Free services can take about a minute to start after idle time. The landing form shows this state while the socket connects. [Render Blueprint reference](https://render.com/docs/blueprint-spec) · [Free web services](https://render.com/docs/free) · [WebSockets](https://render.com/docs/websocket)

### Vercel frontend

Import the same repository as a Vite project and select `frontend` as its Root Directory. Enable inclusion of source files outside the Root Directory for the npm workspace and shared code. Use Vercel's npm workspace installation, the default `npm run build` build command, and `dist` as the output directory. Set `VITE_API_URL` to the Render HTTPS origin and set the Vercel origin on Render. The included rewrite supports direct links to scorecards. [Vercel monorepos](https://vercel.com/docs/monorepos)

## Verification

```sh
npm run build
npm test
```

The tests cover bid increments and reserves, overseas rules, lineup checks, trade validation, scoring, and timer maths. They also run 10 simultaneous bids, same-token tab replacement, refresh mid-lot, a killed-server restart, host-only pause and termination, and a six-team auction through a discounted recall round, trade, lineup timeout, and published results. Tests use temporary room data by default. To test MySQL persistence, migrate and seed a dedicated test database and pass its URL as `ARENA_TEST_DATABASE_URL`.
