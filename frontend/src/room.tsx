import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Bot, Check, CircleAlert, Clipboard, Coins, Gavel, Hourglass, LogOut, Pause, Play, Radio, Settings2, Shield, SkipForward, Square, Ticket, Users, Zap } from 'lucide-react';
import { defaultSettings, maxBid, money, type Member, type Player, type RoomView, type Settings, type Tier } from '@arena/shared';
import { leaveRoom, notice, send, useLive } from './live';
import { AvatarMark, Countdown, Empty, Mascot, Modal } from './ui';
import { LineupBuilder, Recall, TradeCentre } from './phases';
import { Registration, ScoutBoard, ScoutReport, TargetButton } from './scout';
import { MotionToggle } from './motion';

export type PlayerMap = ReadonlyMap<string, Player>;
export interface PhaseProps { room: RoomView; me: Member; players: PlayerMap; host: boolean }

async function copy(text: string, description: string) {
  try {
    await navigator.clipboard.writeText(text);
    notice(`${description} copied.`);
    return true;
  } catch {
    notice(`${description}: ${text}`);
    return false;
  }
}

export function SquadList({ member, players }: { member: Member; players: PlayerMap }) {
  return member.squad.length ? <div className="squad-list">{member.squad.map(buy => {
    const player = players.get(buy.playerId);
    return <div className="list-row" key={buy.playerId}><span className={`tier tier-${player?.tier ?? 'C'}`}>{player?.tier ?? '–'}</span>
      <div><strong>{player?.name ?? buy.playerId}</strong><small>{player?.role}{player?.keeper ? ' · Keeper' : ''}</small>{player && <Registration player={player} />}</div>
      <strong>{money(buy.price)}</strong></div>;
  })}</div> : <Empty title="An empty dugout">Players you win at the auction will appear here.</Empty>;
}

function Teams({ room, me, host, lobby }: PhaseProps & { lobby?: boolean }) {
  return <section className="panel team-panel">
    <div className="panel-title"><Users size={19} /><h2>{lobby ? 'At the table' : 'Team purses'}</h2><span className="count-pill">{room.members.length}{lobby ? ' / 12' : ''}</span></div>
    <div className="team-list">{room.members.map(member => <div className={`team-row ${member.id === me.id ? 'my-team' : ''}`} key={member.id}>
      <AvatarMark avatar={member.avatar} size={22} />
      <div className="team-info"><strong>{member.team}{me.id === member.id && <small> · You</small>}</strong>
        <small>{member.id === room.hostId ? 'Host · ' : ''}{member.cpu ? 'CPU · ' : ''}{!member.online ? 'Offline' : lobby ? member.ready ? 'Ready' : 'Getting ready' : `${member.squad.length} / ${room.settings.maxSquad} players`}</small>
        {!lobby && <progress aria-label={`${member.team} purse remaining`} value={Math.min(member.purse, room.settings.purse)} max={room.settings.purse} />}
      </div>
      {!lobby ? <b>{money(member.purse)}</b> : host && member.id !== me.id && <button className="text-button small" onClick={() => void send('host:kick', { memberId: member.id })}>Remove</button>}
    </div>)}</div>
    {host && lobby && room.members.length < 12 && <button className="button cpu-add" onClick={() => void send('host:addCpu')}><Bot size={20} /> Add CPU opponent</button>}
  </section>;
}

const fields: { key: keyof Settings; label: string; min: number; max: number; scale?: number; step?: number }[] = [
  { key: 'purse', label: 'Purse per team (crore)', min: 5, max: 1000, scale: 100, step: 0.01 },
  { key: 'minSquad', label: 'Squad minimum', min: 12, max: 25 }, { key: 'maxSquad', label: 'Squad maximum', min: 12, max: 25 },
  { key: 'overseasSquad', label: 'Overseas in squad', min: 0, max: 25 }, { key: 'overseasXI', label: 'Overseas in XI', min: 0, max: 11 },
  { key: 'substitutes', label: 'Bench size', min: 1, max: 7 },
  { key: 'lowStep', label: 'Opening increment (lakh)', min: 1, max: 500 }, { key: 'highStep', label: 'Upper increment (lakh)', min: 1, max: 500 },
  { key: 'stepAt', label: 'Increment threshold (lakh)', min: 1, max: 5000 }, { key: 'bidSeconds', label: 'Bid clock (seconds)', min: 3, max: 90 },
  { key: 'antiSnipeSeconds', label: 'Final-bid extension (seconds)', min: 0, max: 30 },
  { key: 'poolSize', label: 'Number of lots', min: 1, max: 1000 }, { key: 'minMatches', label: 'Minimum career matches', min: 0, max: 500 },
  { key: 'unsoldRounds', label: 'Recall rounds', min: 0, max: 2 }, { key: 'nominations', label: 'Nominations per team', min: 1, max: 12 },
  { key: 'tradeSeconds', label: 'Trade window (seconds)', min: 5, max: 3600 }, { key: 'lineupSeconds', label: 'Lineup window (seconds)', min: 5, max: 3600 },
];
const flags = [
  ['fullPool', 'Allow players under 10 career matches'], ['activeOnly', 'Latest season only'], ['autoQueue', 'Auto-start the next lot'],
  ['autoPause', 'Pause after the host is offline for 30 seconds'], ['discountUnsold', 'Recall players at 25% off their base price'],
] as const;

function SettingsForm({ room, close }: { room: RoomView; close: () => void }) {
  const [draft, setDraft] = useState<Settings>(room.settings ?? defaultSettings);
  const [waiting, setWaiting] = useState(false);
  async function save(event: FormEvent) {
    event.preventDefault();
    setWaiting(true);
    if (await send('room:updateSettings', { settings: draft })) close();
    setWaiting(false);
  }
  return <Modal title="Auction settings" close={close} wide><form className="settings-form" onSubmit={save}>
    <div className="field-grid">
      {fields.map(({ key, label, min, max, scale = 1, step = 1 }) => <label key={key}>{label}
        <input type="number" required min={min} max={max} step={step} value={Number.isNaN(draft[key]) ? '' : Number(draft[key]) / scale}
          onChange={event => setDraft({ ...draft, [key]: event.target.value === '' ? NaN : Math.round(Number(event.target.value) * scale) })} />
      </label>)}
      <label>Lot order<select value={draft.order} onChange={event => setDraft({ ...draft, order: event.target.value as Settings['order'] })}>
        <option value="sets">Marquee and role sets</option><option value="shuffle">Shuffle</option></select></label>
    </div>
    <fieldset><legend>Player tiers</legend><div className="tier-filters">{(['S', 'A', 'B', 'C', 'D'] as Tier[]).map(tier => <label className="check" key={tier}>
      <input type="checkbox" checked={draft.tiers.includes(tier)} onChange={event => setDraft({ ...draft, tiers: event.target.checked ?
        [...draft.tiers, tier] : draft.tiers.filter(item => item !== tier) })} /><span className={`tier tier-${tier}`}>{tier}</span></label>)}</div></fieldset>
    <div className="setting-switches">{flags.map(([key, label]) => <label className="check" key={key}>
      <input type="checkbox" checked={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.checked,
        ...(key === 'fullPool' ? { minMatches: event.target.checked ? 0 : Math.max(10, draft.minMatches) } : {}) })} /> {label}</label>)}</div>
    <button className="button primary" disabled={waiting}>Save settings</button>
  </form></Modal>;
}

function Lobby(props: PhaseProps) {
  const { room, me, host, players } = props;
  const [editing, edit] = useState(false);
  const canStart = room.members.length >= 2 && room.members.every(member => member.ready && member.online);
  const available = Math.min(room.settings.poolSize, room.poolAvailable);
  const advised = room.members.length * room.settings.maxSquad;
  const ready = room.members.filter(member => member.ready && member.online).length;
  const [copied, setCopied] = useState(false);
  async function invite() {
    setCopied(await copy(`${location.origin}/?room=${room.code}`, 'Invite link'));
  }
  return <div className="room-grid lobby-grid">
    <section className="panel lobby-card">
      <div className="lobby-hero">
        <div className="lobby-hero-copy"><span className="eyebrow"><Ticket size={16} /> CLUBHOUSE</span>
          <h1>Get your team in.</h1>
          <p>{canStart ? 'Everybody is ready. The first lot is yours to call.' : 'Invite a friend or seat a CPU opponent to get the auction going.'}</p>
        </div>
        <div className="lobby-ready"><strong key={ready}>{ready}/{room.members.length}</strong><span>READY</span></div>
      </div>
      <div className="code-card">
        <div><small>INVITE CODE</small><strong>{room.code}</strong></div>
        <button className="button outline" onClick={() => void invite()}>{copied ? <Check size={18} /> : <Clipboard size={17} />} {copied ? 'Copy invite again' : 'Copy invite'}</button>
      </div>
      <div className="lobby-settings">
        <div><span>Starting purse</span><strong>{money(room.settings.purse)}</strong></div>
        <div><span>Squad size</span><strong>{room.settings.minSquad}–{room.settings.maxSquad}</strong></div>
        <div><span>Player pool</span><strong>{available} lots</strong></div>
        <div><span>Bid clock</span><strong>{room.settings.bidSeconds}s</strong></div>
      </div>
      {host && available < advised && <p className="warning"><CircleAlert size={17} /> Aim for at least {advised} lots so there’s room for unsold players.</p>}
      {host && room.unknownOverseas > 0 && <p className="warning"><CircleAlert size={17} /> {room.unknownOverseas} players are excluded pending registration verification.</p>}
      <div className="bar-actions">
        {host && <button className="button primary" disabled={!canStart} onClick={() => void send('room:start')}><Gavel size={19} /> Start auction</button>}
        <button className={`button ${host ? 'outline' : 'primary'}`} onClick={() => void send('room:ready', { ready: !me.ready })}>
          {me.ready ? 'Mark not ready' : 'I’m ready'}</button>
        {host && <button className="button outline" onClick={() => edit(true)}><Settings2 size={18} /> Room settings</button>}
      </div>
    </section>
    <Teams {...props} lobby />
    <ScoutBoard players={players} room={room} />
    {editing && <SettingsForm room={room} close={() => edit(false)} />}
  </div>;
}

function PlayerCard({ player }: { player: Player }) {
  const [report, showReport] = useState(false);
  return <div className={`player-card player-${player.role} ${player.tier === 'S' ? 'marquee' : ''}`}>
    <div className="player-card-top"><span>{player.keeper ? 'Wicketkeeper' : player.role}</span>
      <div><span className={`tier tier-${player.tier}`}>{player.tier}</span><TargetButton player={player} /></div></div>
    <div className="role-illustration" aria-hidden="true" />
    <h2>{player.name}</h2>
    <div className="card-details"><Registration player={player} /></div>
    <div className="skill-stats">
      <div><strong>{player.rating}</strong><small>Impact</small></div>
      <div><strong>{player.role === 'bowler' ? player.career.wickets : player.attributes.power}</strong><small>{player.role === 'bowler' ? 'Wickets' : 'Power'}</small></div>
      <div><strong>{player.role === 'batter' ? player.attributes.consistency : player.attributes.deathBowling}</strong><small>{player.role === 'batter' ? 'Consistency' : 'Death bowling'}</small></div>
    </div>
    <button className="text-button scout-open" onClick={() => showReport(true)}>Scouting report</button>
    {report && <Modal title={player.name} close={() => showReport(false)}><ScoutReport player={player} /></Modal>}
  </div>;
}

function Stage(props: PhaseProps) {
  const { room, me, players, host } = props;
  const player = room.lot ? players.get(room.lot.playerId) : null;
  const leader = room.members.find(member => member.id === room.lot?.leader);
  const [custom, setCustom] = useState('');
  const [waiting, setWaiting] = useState(false);
  const status = useLive(state => state.status);
  const reaction = useLive(state => state.reaction);
  const lastSale = room.sales.at(-1);
  const lot = room.lot;
  const max = maxBid(me, room.settings, room.minBase);
  const overseasFull = me.squad.filter(buy => players.get(buy.playerId)?.overseas).length >= room.settings.overseasSquad;
  const bidBlocked = room.paused || status !== 'connected' || waiting || leader?.id === me.id || max < room.nextBid || player?.overseas === null ||
    me.squad.length >= room.settings.maxSquad || !!player?.overseas && overseasFull;
  const disabledReason = leader?.id === me.id ? 'You’re leading this lot.' : me.squad.length >= room.settings.maxSquad ?
    'Your squad is full.' : player?.overseas && overseasFull ? 'Your overseas slots are full.' :
      !room.paused && max < room.nextBid ? 'This bid would exceed your maximum.' : '';
  const bid = useCallback(async (amount: number) => {
    if (!lot) return;
    setWaiting(true);
    await send('bid:place', { amount, lotId: lot.id });
    setWaiting(false);
  }, [lot]);
  useEffect(() => {
    if (!lot || bidBlocked) return;
    function keydown(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== 'b' || event.repeat || event.altKey || event.metaKey || event.ctrlKey ||
        (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) ||
        document.querySelector('dialog[open]')) return;
      event.preventDefault();
      void bid(room.nextBid);
    }
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [lot, bidBlocked, bid, room.nextBid]);

  return <div className="room-grid stage-grid">
    <section className={`panel stage ${room.lot ? 'lot-live' : 'lot-waiting'}`}>
      <div className="stage-heading"><span className="eyebrow"><Radio size={16} /> {room.phase === 'AUCTION' ? 'AUCTION FLOOR' : `RECALL ROUND ${room.round}`}</span>
        <span className="mount-queue">{room.lot ? `LOT ${room.lot.id}  /  ` : ''}{room.pendingCount} IN QUEUE</span></div>
      {room.lot && player ? <div className="stage-body">
        <PlayerCard player={player} />
        <div className="bid-board">
          <Countdown deadline={room.deadlineAt} remaining={room.remainingMs} total={room.settings.bidSeconds} paused={room.paused} audible />
          <div className={`bid-value ${leader?.id === me.id ? 'leading' : ''}`} aria-live="polite"><span>{leader ? 'HIGHEST BID' : 'OPENING PRICE'}</span>
            <strong key={room.lot.bid}>{money(leader ? room.lot.bid : room.lot.base)}</strong>
            <small>{leader ? <><AvatarMark avatar={leader.avatar} size={16} />{leader.id === me.id ? 'You’re leading' : leader.team}</> : 'Waiting for the opening bid'}</small></div>
          <button className="button primary bid-button" disabled={bidBlocked} onClick={() => void bid(room.nextBid)}><Gavel size={21} /> Bid {money(room.nextBid)}<kbd>B</kbd></button>
          <details className="custom-amount"><summary>Set a custom bid</summary><form className="custom-bid" onSubmit={event => { event.preventDefault(); void bid(Number(custom)); }}>
            <input type="number" aria-label="Custom bid in lakh" placeholder="Custom bid (lakh)" min={room.nextBid} max={max} step={1} value={custom} required
              onChange={event => setCustom(event.target.value)} disabled={bidBlocked} />
            <button className="button outline" disabled={bidBlocked || !custom}>Bid</button>
          </form></details>
          <small className="quiet">{disabledReason || `Your max bid: ${money(max)}`}</small>
        </div>
      </div> : <div className="between-lots">
        {lastSale ? <span className={`sale-stamp ${lastSale.memberId ? 'sold' : 'unsold'}`}>{lastSale.memberId ? 'SOLD' : 'UNSOLD'}</span> : <Hourglass size={33} />}
        <h1>{lastSale ? players.get(lastSale.playerId)?.name ?? 'Previous lot' : 'Paddles ready?'}</h1>
        <p>{lastSale ? `${players.get(lastSale.playerId)?.name ?? 'The previous player'}${lastSale.memberId ?
          ` · ${room.members.find(member => member.id === lastSale.memberId)?.team} · ${money(lastSale.price)}` : ''}` :
          room.settings.autoQueue ? 'The first lot is coming up.' : 'The host will put the first player on the block.'}</p>
        {host && <button className="button primary" disabled={!room.pendingCount || room.paused} onClick={() => void send('lot:next')}><Play size={17} /> Next lot</button>}
      </div>}
      <div className="commentary">
        <Mascot speaking={!!room.lot && !room.paused} /><p><strong>The auctioneer</strong><span aria-live="polite">{room.commentary}</span></p>
        {reaction && <span className="reaction-popup" key={reaction.key} aria-label="Team reaction">{reaction.reaction}</span>}
      </div>
      <div className="stage-bottom">
        <div className="reaction-buttons">{(['👏', '😂', '😢', '🔥'] as const).map((item, index) => <button className="icon-button" key={item}
          aria-label={['Clap', 'Laugh', 'Cry', 'Fire'][index]} onClick={() => void send('emote:send', { reaction: item })}>{item}</button>)}</div>
        {host && room.lot && <button className="text-button" onClick={() => void send('host:skipLot')}><SkipForward size={17} /> Send to queue</button>}
      </div>
    </section>
    {lot && player && !room.paused && <div className="mobile-paddle" aria-label="Quick bid">
      <Countdown deadline={room.deadlineAt} total={room.settings.bidSeconds} />
      <button className="button primary" disabled={bidBlocked} onClick={() => void bid(room.nextBid)}>
        <Gavel size={20} /> {leader?.id === me.id ? 'You’re leading' : `Bid ${money(room.nextBid)}`}
      </button>
    </div>}
    <aside className="room-sidebar">
      <Teams {...props} />
      <section className="panel ticker"><div className="panel-title"><Zap size={19} /><h2>Bid feed</h2></div>
        {room.lot?.trail.length ? <ul>{room.lot.trail.slice(-6).reverse().map(bid => <li key={bid.amount}><span>{room.members.find(member => member.id === bid.memberId)?.team}</span><strong>{money(bid.amount)}</strong></li>)}</ul> :
          <p className="quiet">Bids will show here as they come in.</p>}</section>
    </aside>
  </div>;
}

const phases = ['Lobby', 'Auction', 'Recall', 'Trade', 'Lineup', 'Results'];
const phaseIndex = { LOBBY: 0, AUCTION: 1, UNSOLD_ROUND: 2, TRADE: 3, LINEUP: 4, RESULTS: 5, TERMINATED: 5 };

export function InRoom(props: PhaseProps) {
  const { room, me, players, host } = props;
  const [squad, showSquad] = useState(false);
  const [terminate, showTerminate] = useState(false);
  const [transfer, showTransfer] = useState(false);
  const [leave, showLeave] = useState(false);
  const owner = room.members.find(member => member.id === room.hostId);
  const [now, setNow] = useState(Date.now);
  const ownerOffline = !!owner && !owner.online;
  useEffect(() => {
    if (!ownerOffline) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ownerOffline]);
  const canClaim = ownerOffline && now - owner.lastSeen >= 300000 &&
    room.members.find(member => member.online && !member.cpu && member.id !== owner.id)?.id === me.id;
  return <main className="room-main shell">
    <div className="room-top match-hud"><div className="room-identity"><span>ROOM</span><strong>{room.code}</strong></div>
      <div className="my-purse"><Coins size={21} /><span><small>YOUR PURSE</small><strong key={me.purse}>{money(me.purse)}</strong></span></div>
      <div className="room-actions">
        {canClaim && <button className="button outline compact" onClick={() => void send('host:claim')}>Claim host</button>}
        {host && room.members.some(member => !member.cpu && member.online && member.id !== me.id) && <button className="button outline compact" onClick={() => showTransfer(true)}>Transfer host</button>}
        {host && room.phase !== 'LOBBY' && <>
          <button className="button outline compact" onClick={() => void send(room.paused ? 'host:resume' : 'host:pause')}>
            {room.paused ? <Play size={16} /> : <Pause size={16} />}{room.paused ? 'Resume' : 'Pause'}</button>
          <button className="button outline compact" onClick={() => showTerminate(true)}><Square size={15} /> End room</button>
        </>}
        <button className="button outline compact" onClick={() => showSquad(true)}><Shield size={17} /> My squad <b>{me.squad.length}</b></button>
        <button className="icon-button" aria-label="Leave table view" onClick={() => showLeave(true)}><LogOut size={19} /></button>
      </div>
    </div>
    <div className="room-atmosphere"><span>YOUR TABLE. YOUR TEAM. YOUR MOMENT.</span><MotionToggle /></div>
    <ol className="phase-track" aria-label="Auction progress">{phases.map((phase, index) => <li key={phase}
      className={index <= phaseIndex[room.phase] ? 'reached' : ''} aria-current={index === phaseIndex[room.phase] ? 'step' : undefined}>
      <span />{phase}</li>)}</ol>

    {room.paused && <div className="pause-banner" role="status"><Pause size={23} /><div><strong>Auction paused</strong><p>{room.pauseReason}</p></div>
      {host && <button className="button outline compact" onClick={() => void send('host:resume')}><Play size={16} /> Resume room</button>}</div>}

    <div inert={room.paused}>{room.phase === 'LOBBY' ? <Lobby {...props} /> : room.phase === 'UNSOLD_ROUND' && room.nominating ? <Recall key={room.round} {...props} /> :
      room.phase === 'TRADE' ? <TradeCentre {...props} /> : room.phase === 'LINEUP' ? <LineupBuilder {...props} /> : <Stage key={room.lot?.id ?? 'waiting'} {...props} />}</div>

    {squad && <Modal title={`${me.team} · Squad`} close={() => showSquad(false)}><p className="quiet">{money(me.purse)} left · {me.squad.length} players</p>
      <SquadList member={me} players={players} /></Modal>}
    {terminate && <Modal title="End this auction?" close={() => showTerminate(false)}><p>This closes the room permanently. You can publish standings for eligible squads or end without showing results.</p>
      <div className="modal-actions"><button className="button primary" onClick={async () => { if (await send('host:terminate', { showResults: true })) showTerminate(false); }}>End and publish results</button>
        <button className="button outline" onClick={async () => { if (await send('host:terminate', { showResults: false })) showTerminate(false); }}>End without results</button></div></Modal>}
    {transfer && <Modal title="Transfer host" close={() => showTransfer(false)}><p>Choose another team to run the auction.</p><div className="modal-actions">
      {room.members.filter(member => member.online && !member.cpu && member.id !== me.id).map(member => <button key={member.id} className="button outline"
        onClick={async () => { if (await send('host:transfer', { memberId: member.id })) showTransfer(false); }}>{member.team}</button>)}</div></Modal>}
    {leave && <Modal title="Leave the table view?" close={() => showLeave(false)}><p>This device will forget the saved seat. Your team stays in the room.</p>
      <div className="modal-actions"><button className="button primary" onClick={leaveRoom}>Return home</button><button className="button outline" onClick={() => showLeave(false)}>Stay at the table</button></div></Modal>}
  </main>;
}
