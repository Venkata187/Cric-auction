import { useMemo, useState, type FormEvent } from 'react';
import { ArrowUpRight, BadgeIndianRupee, BookOpen, ChevronLeft, ChevronRight, CircleHelp, DoorOpen, Gamepad2, Gavel, Search, Shield, Users } from 'lucide-react';
import { avatars, money, type Avatar, type Player, type Role } from '@arena/shared';
import { enter, loadPlayers, useLive } from './live';
import { AvatarMark, Empty, Modal } from './ui';
import { Registration, ScoutReport } from './scout';
import { MotionToggle, RollingHeadline, useReveals } from './motion';

export type Overlay = 'create' | 'join' | 'practice' | 'players' | 'scoring' | 'help' | null;

export function Landing({ open }: { open: (kind: Overlay) => void }) {
  const catalog = useLive(state => state.catalog);
  const meta = catalog?.meta;
  const revealRef = useReveals();
  const [slide, setSlide] = useState(0);
  const [spotlight, setSpotlight] = useState(false);
  const marquee = (catalog?.players ?? []).filter(player => player.overseas !== null && player.active && player.tier === 'S').slice(0, 8);
  const featured = marquee[slide % marquee.length];
  return <main className="landing shell" ref={revealRef}>
    <section className="hero stadium-hero">
      <div className="hero-copy">
        <span className="eyebrow"><span className="ball-dot" /> THE CRICKET AUCTION GAME</span>
        <RollingHeadline />
        <p>Your budget. Your big call. Bring your friends to the auction floor and build the team they wish they had.</p>
        <div className="hero-actions">
          <button className="button primary" onClick={() => open('create')}><Gavel size={19} /> Create a room</button>
          <button className="button outline" onClick={() => open('join')}><DoorOpen size={20} /> Join a room</button>
        </div>
        <button className="practice-link" onClick={() => open('practice')}><Gamepad2 size={19} /> Practice against CPU</button>
        <div className="hero-caption"><Users size={17} strokeWidth={2.2} /> 2–12 players <span /> No accounts needed</div>
      </div>
      <figure className="hero-poster collectible">
        <div className="collectible-top"><span>THE MARQUEE COLLECTION</span><span>IPL / {meta?.latestYear ?? 2026}</span></div>
        <div className={`poster-clip featured-art player-${featured?.role ?? 'batter'}`}><div className="role-illustration" aria-hidden="true" /><span className="card-watermark" aria-hidden="true">GAME<br />CHANGER.</span><span className="collectible-tag">SCOUT YOUR NEXT SIGNING</span></div>
        {featured && <figcaption className="spotlight">
          <button className="spotlight-player" key={featured.id} onClick={() => setSpotlight(true)}>
            <span className={`tier tier-${featured.tier}`}>{featured.tier}</span><span>
              <small>MARQUEE PLAYER</small><strong>{featured.name}</strong></span>
            <span className="spotlight-rating">{featured.rating}<small>IMPACT</small></span>
          </button>
          <div className="carousel-controls">
            <button className="icon-button" aria-label="Previous marquee player" onClick={() => setSlide((slide + marquee.length - 1) % marquee.length)}><ChevronLeft size={19} /></button>
            <button className="icon-button" aria-label="Next marquee player" onClick={() => setSlide((slide + 1) % marquee.length)}><ChevronRight size={19} /></button>
          </div>
        </figcaption>}
      </figure>
      <div className="hero-groundline"><span>THE FLOOR IS YOURS.</span><MotionToggle /></div>
    </section>
    <div className="boundary-marquee" aria-label="Scout. Bid. Build. Win."><div aria-hidden="true">{[0, 1, 2, 3].map(index => <span key={index}>SCOUT. <i>✳</i> BID. <i>✳</i> BUILD. <i>✳</i> WIN. <i>✳</i> </span>)}</div></div>
    <section data-reveal className="archive-strip" aria-label="Player archive">
      <div className="archive-title"><BookOpen size={24} /><span><strong>The Player Register</strong><small>Ratings built on real match data</small></span></div>
      <div className="archive-stat"><strong>{meta?.poolSize.toLocaleString() ?? '281'}</strong><span>standard pool</span></div>
      <div className="archive-stat"><strong>{meta?.matches.toLocaleString() ?? '1,243'}</strong><span>matches</span></div>
      <div className="archive-stat archive-season"><strong>{meta?.latestYear ?? '2026'}</strong><span>latest season</span></div>
      <button className="text-button archive-link" onClick={() => open('players')}>Browse players <ArrowUpRight size={16} /></button>
    </section>
    <section data-reveal className="how-strip" id="how-to-play">
      <div className="section-heading"><h2>From paddle to pavilion.</h2><button className="text-button" onClick={() => open('help')}>How to play <ChevronRight size={17} /></button></div>
      <div className="steps">
        <article tabIndex={0}><span className="step-icon sage"><Users size={22} /></span><div><h3>Gather your table</h3><p>Share a room code and claim your team.</p></div></article>
        <article tabIndex={0}><span className="step-icon rust"><BadgeIndianRupee size={22} /></span><div><h3>Bid with your purse</h3><p>Win your targets and keep enough cash for a full squad.</p></div></article>
        <article tabIndex={0}><span className="step-icon gold"><Shield size={22} /></span><div><h3>Pick your XI</h3><p>Trade, set your lineup, and see how it scores.</p></div></article>
      </div>
    </section>
    {spotlight && featured && <Modal title={featured.name} close={() => setSpotlight(false)}><ScoutReport player={featured} /></Modal>}
  </main>;
}

export function EntryForm({ kind, close }: { kind: 'create' | 'join' | 'practice'; close: () => void }) {
  const [team, setTeam] = useState('');
  const [code, setCode] = useState(new URLSearchParams(location.search).get('room')?.toUpperCase() ?? '');
  const [avatar, setAvatar] = useState<Avatar>('tiger');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const status = useLive(state => state.status);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setWorking(true);
    try {
      await enter(kind === 'practice' ? 'create' : kind, { team: team.trim(), avatar,
        ...(kind === 'join' ? { code } : kind === 'practice' ? { practice: true } : {}) });
      close();
    } catch (issue) { setError((issue as Error).message); }
    finally { setWorking(false); }
  }

  return <Modal title={kind === 'practice' ? 'Practice table' : kind === 'create' ? 'Create a room' : 'Join a room'} close={close}>
    <form className="entry-form" onSubmit={submit}>
      {kind === 'practice' && <p>A live auction against a CPU team, with 32 lots and an 8-second bid clock.</p>}
      {kind === 'join' && <label>Room code<input value={code} onChange={event => setCode(event.target.value.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, ''))}
        required minLength={6} maxLength={6} placeholder="6-character code" autoComplete="off" spellCheck={false} /></label>}
      <label>Team name<input value={team} onChange={event => setTeam(event.target.value)} required minLength={2} maxLength={30}
        placeholder="e.g. Boundary Club" autoComplete="off" /></label>
      <fieldset><legend>Team crest</legend><div className="avatar-picker">
        {avatars.map(item => <button key={item} type="button" aria-pressed={item === avatar} aria-label={item} className={item === avatar ? 'selected' : ''}
          onClick={() => setAvatar(item)}><AvatarMark avatar={item} /></button>)}
      </div></fieldset>
      {error && <p className="form-error" role="alert">{error}</p>}
      {status !== 'connected' && <p className="quiet" role="status">The auction server is waking up. This can take about a minute.</p>}
      <button className="button primary" disabled={working || status !== 'connected'}>{working ? 'Taking your seat…' :
        kind === 'practice' ? 'Open practice table' : kind === 'create' ? 'Create room' : 'Join auction'}</button>
    </form>
  </Modal>;
}

export function Register({ close }: { close: () => void }) {
  const catalog = useLive(state => state.catalog);
  const catalogError = useLive(state => state.catalogError);
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const [active, setActive] = useState(false);
  const [full, setFull] = useState(false);
  const [country, setCountry] = useState('');
  const [limit, setLimit] = useState(18);
  const [selected, select] = useState<Player | null>(null);
  const filtered = useMemo(() => (catalog?.players ?? []).filter(player =>
    (full || player.career.matches >= 10) && (!active || player.active) && (!role || player.role === role) &&
    (!country || (country === 'overseas' ? player.overseas === true : player.country === country)) &&
    `${player.name} ${player.country ?? ''}`.toLowerCase().includes(query.trim().toLowerCase())), [catalog, query, role, active, full, country]);

  return <Modal title="The Player Register" close={close} wide>
    <div className="register-filters">
      <label className="search-field"><Search size={18} /><input type="search" aria-label="Search players" placeholder="Search players…" value={query}
        onChange={event => { setQuery(event.target.value); setLimit(18); }} /></label>
      <select aria-label="Player role" value={role} onChange={event => setRole(event.target.value as Role | '')}>
        <option value="">All roles</option><option value="batter">Batters</option><option value="bowler">Bowlers</option><option value="all-rounder">All-rounders</option>
      </select>
      <select aria-label="Player registration" value={country} onChange={event => { setCountry(event.target.value); setLimit(18); }}>
        <option value="">All registrations</option><option value="India">India</option><option value="overseas">All overseas</option>
        {[...new Set(catalog?.players.flatMap(player => player.country && player.country !== 'India' ? [player.country] : []) ?? [])].sort()
          .map(name => <option key={name} value={name}>{name}</option>)}
      </select>
      <label className="check"><input type="checkbox" checked={active} onChange={event => setActive(event.target.checked)} /> Active in {catalog?.meta.latestYear ?? 2026}</label>
      <label className="check"><input type="checkbox" checked={full} onChange={event => setFull(event.target.checked)} /> Full archive pool</label>
    </div>
    {selected && <div className="register-selected"><div className="register-report-title"><h3>{selected.name}</h3>
      <button className="text-button" onClick={() => select(null)}>Hide report</button></div><ScoutReport key={selected.id} player={selected} /></div>}
    {!catalog ? <Empty title={catalogError ? 'Player data is still connecting' : 'Opening the register…'}>
      {catalogError ? <button className="text-button" onClick={() => void loadPlayers()}>Try again</button> : 'The register will open when the server is ready.'}
    </Empty> : <>
      <p className="quiet">{filtered.length} {filtered.length === 1 ? 'player' : 'players'}</p>
      <div className="register-list">
        {filtered.slice(0, limit).map(player => <button key={player.id} onClick={() => select(player)} className="register-row">
          <span className={`tier tier-${player.tier}`}>{player.tier}</span>
          <span><strong>{player.name}</strong><small>{player.keeper ? 'Wicketkeeper · ' : ''}{player.role}</small><Registration player={player} /></span>
          <span className="register-rating"><strong>{player.rating}</strong><small>Impact</small></span>
          <span className="register-price"><strong>{money(player.base)}</strong><small>Base</small></span>
        </button>)}
      </div>
      {!filtered.length && <Empty title="No matching players">Try a shorter name or change the filters.</Empty>}
      {limit < filtered.length && <button className="button outline more" onClick={() => setLimit(limit + 18)}>Show more players</button>}
    </>}
  </Modal>;
}

export function Guide({ kind, close, open }: { kind: 'help' | 'scoring'; close: () => void; open: (kind: Overlay) => void }) {
  return <Modal title={kind === 'help' ? 'How to play' : 'How scoring works'} close={close}>
    {kind === 'help' ? <div className="guide">
      <p><strong>Take a seat.</strong> Create a room, share its code, and get at least two teams ready. The host sets the pool, purse and timers.</p>
      <p><strong>Raise your paddle.</strong> The highest valid bid wins when the clock hits zero. The game reserves enough money to reach the squad minimum.</p>
      <p><strong>Finish your squad.</strong> Nominate unsold players for another chance, then swap players and cash during the trade window.</p>
      <p><strong>Pick your XI.</strong> Include a keeper and five bowling options. Fill the bench, name an impact substitute, and lock your team.</p>
      <button className="button outline" onClick={() => open('scoring')}><CircleHelp size={17} /> How scoring works</button>
    </div> : <div className="guide">
      <p><strong>Player impact.</strong> Batting measures runs above the season strike-rate baseline. Bowling measures runs saved against season economy and gives credit for wickets. We total those differences per match.</p>
      <p><strong>Player ratings.</strong> Small samples pull toward average. The standard pool gives each player a percentile from 0 to 100 and an S–D tier.</p>
      <p><strong>Team score.</strong> The XI counts equally, the impact substitute gets half weight, and a balanced XI can earn one bonus point. We scale against the strongest ratings available in the room pool.</p>
    </div>}
  </Modal>;
}
