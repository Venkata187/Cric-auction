import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, CircleDot, Crosshair, ExternalLink, ShieldCheck, Star } from 'lucide-react';
import { money, type Player, type RoomView } from '@arena/shared';
import { toggleTarget, useLive } from './live';
import { Empty, Modal } from './ui';

const roleLabels = { batter: 'Batter', bowler: 'Bowler', 'all-rounder': 'All-rounder' };
const filters = [['all', 'All players'], ['batter', 'Batters'], ['bowler', 'Bowlers'],
  ['keeper', 'Keepers'], ['overseas', 'Overseas'], ['targets', 'My targets']] as const;

export function Registration({ player }: { player: Player }) {
  return <span className={`registration ${player.overseas === true ? 'overseas' : ''}`}>
    <span className="registration-dot" />
    {player.country ?? (player.overseas === null ? 'Unverified' : player.overseas ? 'Overseas' : 'Domestic')}
    {player.country && player.overseas && <span className="registration-type">Overseas</span>}
  </span>;
}

export function TargetButton({ player }: { player: Player }) {
  const saved = useLive(state => state.targets.includes(player.id));
  return <button type="button" className={`target-button ${saved ? 'is-target' : ''}`}
    aria-label={`${saved ? 'Remove' : 'Save'} ${player.name} ${saved ? 'from' : 'to'} targets`}
    aria-pressed={saved} onClick={() => toggleTarget(player.id)}><Star size={18} fill={saved ? 'currentColor' : 'none'} /></button>;
}

export function ScoutReport({ player }: { player: Player }) {
  const [sample, setSample] = useState<'career' | 'recent' | 'latest'>('career');
  const record = player[sample];
  return <div className="scout-report">
    <div className="scout-report-heading"><div>
      <span className="quiet">{player.keeper ? 'Wicketkeeper' : roleLabels[player.role]}</span>
      <Registration player={player} />
    </div><TargetButton player={player} /></div>
    <div className="scout-tabs" aria-label="Statistics period">
      {([['career', 'Career'], ['recent', '2021 onward'], ['latest', 'Latest season']] as const).map(([key, label]) =>
        <button key={key} className="filter-chip" aria-pressed={sample === key} onClick={() => setSample(key)}>{label}</button>)}
    </div>
    <dl className="scout-stats" key={sample}>
      <div><dt>Matches</dt><dd>{record.matches}</dd></div>
      <div><dt>Runs</dt><dd>{record.runs}</dd></div>
      <div><dt>Strike rate</dt><dd>{record.balls ? record.strikeRate : '–'}</dd></div>
      <div><dt>Wickets</dt><dd>{record.wickets}</dd></div>
      <div><dt>Economy</dt><dd>{record.bowlingBalls ? record.economy : '–'}</dd></div>
      <div><dt>Impact</dt><dd>{player.rating}</dd></div>
    </dl>
    {player.countrySource && <a className="source-link" href={player.countrySource} target="_blank" rel="noreferrer">
      <ShieldCheck size={17} /> Registration source <ExternalLink size={14} /></a>}
  </div>;
}

export function ScoutBoard({ players, room }: { players: ReadonlyMap<string, Player>; room: RoomView }) {
  const [filter, setFilter] = useState<typeof filters[number][0]>('all');
  const [page, setPage] = useState(0);
  const [selected, select] = useState<Player | null>(null);
  const targets = useLive(state => state.targets);
  const pool = useMemo(() => [...players.values()].filter(player => {
    const settings = room.settings;
    return player.overseas !== null && player.career.matches >= Math.max(settings.fullPool ? 0 : 10, settings.minMatches) &&
      (!settings.activeOnly || player.active) && settings.tiers.includes(player.tier);
  }), [players, room.settings]);
  const filtered = pool.filter(player => filter === 'all' || filter === 'keeper' && player.keeper ||
    filter === 'overseas' && player.overseas || filter === 'targets' && targets.includes(player.id) || player.role === filter);
  const pages = Math.max(1, Math.ceil(filtered.length / 3));
  const index = Math.min(page, pages - 1);
  const slate = filtered.slice(index * 3, index * 3 + 3);
  return <section className="panel scout-board" aria-label="Scouting desk">
    <div className="scout-header"><div><span className="eyebrow"><Crosshair size={17} /> SCOUTING DESK</span><h2>Who’s on your list?</h2></div>
      <div className="carousel-controls">
        <button className="icon-button" aria-label="Previous players" disabled={!index} onClick={() => setPage(index - 1)}><ChevronLeft size={21} /></button>
        <button className="icon-button" aria-label="Next players" disabled={index >= pages - 1} onClick={() => setPage(index + 1)}><ChevronRight size={21} /></button>
      </div>
    </div>
    <div className="scout-tabs" aria-label="Filter players">
      {filters.map(([key, label]) => <button key={key} className="filter-chip" aria-pressed={key === filter}
        onClick={() => { setFilter(key); setPage(0); }}>{key === 'targets' && <Star size={15} />}{label}{key === 'targets' && targets.length > 0 && ` (${targets.length})`}</button>)}
    </div>
    {slate.length ? <div className="scout-grid" key={`${filter}-${index}`}>
      {slate.map(player => <article className={`scout-card scout-${player.role}`} key={player.id}>
        <button className="scout-card-main" onClick={() => select(player)} aria-label={`View ${player.name} scouting report`}>
          <span className="scout-card-role"><CircleDot size={14} /> {player.keeper ? 'Keeper' : roleLabels[player.role]}</span>
          <strong>{player.name}</strong>
          <Registration player={player} />
          <span className="scout-card-numbers"><span>{money(player.base)}<small>Base price</small></span><span>{player.rating}<small>Impact</small></span></span>
        </button>
        <TargetButton player={player} />
      </article>)}
    </div> : <Empty title={filter === 'targets' ? 'No targets saved for this pool' : 'No matching players'}>{filter === 'targets' ?
      'Tap a star to shortlist a player for auction night.' : 'Try another scouting filter or widen the room’s player pool.'}</Empty>}
    {selected && <Modal title={selected.name} close={() => select(null)}><ScoutReport player={selected} /></Modal>}
  </section>;
}