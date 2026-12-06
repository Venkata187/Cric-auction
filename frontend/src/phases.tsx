import { useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeftRight, Check, Circle, Gavel, Lock, RotateCcw, Shield, Sparkles, TimerReset, X } from 'lucide-react';
import { lineupChecks, money, type Lineup, type Player, type TradeSide } from '@arena/shared';
import { send, useLive } from './live';
import type { PhaseProps, PlayerMap } from './room';
import { Countdown, Empty, Modal } from './ui';

function FinishControls({ host, done, onSkip, children }: {
  host: boolean; done?: boolean; onSkip?: () => void; children?: ReactNode;
}) {
  return <div className="bar-actions">
    {children}{!done && onSkip && <button className="button outline" onClick={onSkip}>Skip for my team</button>}
    {host && <button className="button outline" onClick={() => void send('host:advance')}>Close phase for everyone</button>}
  </div>;
}

export function Recall({ room, me, players, host }: PhaseProps) {
  const [selected, select] = useState<string[]>([]);
  const done = room.done.includes(me.id);
  return <section className="panel phase-panel">
    <span className="eyebrow"><RotateCcw size={16} /> RECALL ROUND {room.round} / {room.settings.unsoldRounds}</span>
    <h1>One more shot.</h1>
    <p>Nominate up to {room.settings.nominations} unsold players to go back on the block. {room.done.length} of {room.members.length} teams have responded.</p>
    {done ? <p className="validation-success"><Check size={18} /> {room.nominations[me.id]?.length ? 'Your nominations are in.' : 'You skipped this round.'}</p> :
      <div className="recall-grid">{room.unsold.map(id => {
        const player = players.get(id);
        if (!player) return null;
        const checked = selected.includes(id);
        return <label className={`pick-row ${checked ? 'selected' : ''}`} key={id}>
          <input type="checkbox" checked={checked} disabled={!checked && selected.length >= room.settings.nominations}
            onChange={() => select(checked ? selected.filter(item => item !== id) : [...selected, id])} />
          <span className={`tier tier-${player.tier}`}>{player.tier}</span>
          <span><strong>{player.name}</strong><small>{player.role}</small></span>
          <b>{money(room.settings.discountUnsold ? Math.max(10, Math.floor(player.base * 0.75)) : player.base)}</b></label>;
      })}</div>}
    <FinishControls host={host} done={done} onSkip={() => void send('unsold:skip')}>
      {!done && <button className="button primary" disabled={!selected.length}
        onClick={() => void send('unsold:nominate', { playerIds: selected })}>Submit {selected.length} nomination{selected.length !== 1 ? 's' : ''}</button>}
    </FinishControls>
  </section>;
}

function TradeForm({ room, me, players, close }: PhaseProps & { close: () => void }) {
  const partners = room.members.filter(member => member.id !== me.id && !room.done.includes(member.id));
  const [target, setTarget] = useState(partners[0]?.id ?? '');
  const other = partners.find(member => member.id === target);
  const [give, setGive] = useState<TradeSide>({ cash: 0, players: [] });
  const [take, setTake] = useState<TradeSide>({ cash: 0, players: [] });
  const [working, setWorking] = useState(false);
  async function propose(event: FormEvent) {
    event.preventDefault();
    setWorking(true);
    if (await send('trade:propose', { to: target, give, take })) close();
    setWorking(false);
  }
  return <Modal title="Propose a trade" close={close} wide><form className="trade-form" onSubmit={propose}>
    <label>Trade with<select value={target} onChange={event => { setTarget(event.target.value); setTake({ players: [], cash: 0 }); }}>
      {partners.map(member => <option key={member.id} value={member.id}>{member.team}</option>)}</select></label>
    {other ? <div className="trade-columns">
      {[{ team: me, side: give, set: setGive, label: 'You offer' }, { team: other, side: take, set: setTake, label: 'You request' }].map(({ team, side, set, label }) =>
        <fieldset key={team.id}><legend>{label}</legend>
          <div className="trade-options">{team.squad.map(buy => <label className="check" key={buy.playerId}>
            <input type="checkbox" checked={side.players.includes(buy.playerId)} onChange={event => set({ ...side, players: event.target.checked ?
              [...side.players, buy.playerId] : side.players.filter(id => id !== buy.playerId) })} /> {players.get(buy.playerId)?.name}</label>)}</div>
          <label>Cash (lakh)<input type="number" min={0} max={team.purse} value={side.cash} onChange={event => set({ ...side, cash: Number(event.target.value) })} /></label>
        </fieldset>)}
    </div> : <p>No other team is trading.</p>}
    <button className="button primary" disabled={working || !give.players.length || !take.players.length || !other}>Send offer</button>
  </form></Modal>;
}

function bundle(side: TradeSide, players: PlayerMap) {
  return [...side.players.map(id => players.get(id)?.name ?? 'Player'), ...(side.cash ? [money(side.cash)] : [])].join(' + ');
}

export function TradeCentre(props: PhaseProps) {
  const { room, me, players, host } = props;
  const [open, setOpen] = useState(false);
  const done = room.done.includes(me.id);
  const trades = room.trades.filter(trade => trade.to === me.id || trade.from === me.id);
  const canTrade = !done && room.members.some(member => member.id !== me.id && !room.done.includes(member.id));
  return <section className="panel phase-panel">
    <div className="phase-hero"><div><span className="eyebrow"><ArrowLeftRight size={18} /> TRADE WINDOW</span>
      <h1>Make a deal.</h1><p>Swap players and cash with another team before the trade window closes.</p></div>
      <Countdown deadline={room.deadlineAt} remaining={room.remainingMs} total={room.settings.tradeSeconds} paused={room.paused} /></div>
    <div className="trade-list">{trades.map(trade => <article className="trade-offer" key={trade.id}>
      <div className="trade-offer-top"><strong>{room.members.find(member => member.id === trade.from)?.team} <ArrowLeftRight size={15} />
        {room.members.find(member => member.id === trade.to)?.team}</strong><span className={`trade-status ${trade.status}`}>{trade.status}</span></div>
      <div className="trade-columns"><p><small>OFFER</small>{bundle(trade.give, players)}</p><p><small>REQUEST</small>{bundle(trade.take, players)}</p></div>
      {trade.status === 'pending' && trade.to === me.id && <div className="bar-actions">
        <button className="button primary compact" onClick={() => void send('trade:respond', { tradeId: trade.id, accept: true })}>Accept</button>
        <button className="button outline compact" onClick={() => void send('trade:respond', { tradeId: trade.id, accept: false })}>Reject</button>
      </div>}
    </article>)}</div>
    {!trades.length && <Empty title="Your trade desk is clear">Offers you send or receive appear here.</Empty>}
    {done && <p className="validation-success"><Check size={18} /> Your team is done trading.</p>}
    <FinishControls host={host} done={done} onSkip={() => void send('trade:skip')}>
      {canTrade && <button className="button primary" onClick={() => setOpen(true)}><ArrowLeftRight size={17} /> Propose a trade</button>}
    </FinishControls>
    {open && <TradeForm {...props} close={() => setOpen(false)} />}
  </section>;
}

type Slot = 'xi' | 'bench' | 'squad';
const emptyLineup: Lineup = { xi: [], bench: [], impact: null };

function LineupDraft({ room, me, players, host }: PhaseProps) {
  const [draft, setDraft] = useState<Lineup>(me.lineup ?? emptyLineup);
  const [working, setWorking] = useState(false);
  const checks = lineupChecks(draft, players, room.settings);
  const own = me.squad.map(buy => players.get(buy.playerId)).filter((player): player is Player => !!player);
  const remaining = own.filter(player => !draft.xi.includes(player.id) && !draft.bench.includes(player.id));

  function move(id: string, slot: Slot) {
    if (me.locked || !own.some(player => player.id === id) || slot !== 'squad' && draft[slot].includes(id)) return;
    const xi = draft.xi.filter(player => player !== id);
    const bench = draft.bench.filter(player => player !== id);
    if (slot === 'xi') { if (xi.length >= 11) return; xi.push(id); }
    if (slot === 'bench') { if (bench.length >= room.settings.substitutes) return; bench.push(id); }
    setDraft({ xi, bench, impact: draft.impact && bench.includes(draft.impact) ? draft.impact : null });
  }

  async function action(kind: 'save' | 'lock' | 'autoPick') {
    setWorking(true);
    await send(`lineup:${kind}`, kind === 'autoPick' ? {} : { lineup: draft });
    if (kind === 'autoPick') {
      const saved = readSavedLineup();
      if (saved) setDraft(saved);
    }
    setWorking(false);
  }

  function row(player: Player, slot: Slot) {
    return <div key={player.id} className="lineup-player" draggable={!me.locked}
      onDragStart={event => event.dataTransfer.setData('text/plain', player.id)}>
      <div><strong>{player.name}</strong><small>{player.keeper ? 'Keeper · ' : ''}{player.role}{player.overseas ? ' · Overseas' : ''}</small></div>
      {!me.locked && <div className="lineup-actions">
        {slot !== 'xi' && <button className="text-button small" disabled={draft.xi.length >= 11} onClick={() => move(player.id, 'xi')}>XI</button>}
        {slot !== 'bench' && <button className="text-button small" disabled={draft.bench.length >= room.settings.substitutes} onClick={() => move(player.id, 'bench')}>Bench</button>}
        {slot === 'bench' && <button className={`text-button small ${draft.impact === player.id ? 'chosen' : ''}`}
          aria-pressed={draft.impact === player.id} onClick={() => setDraft({ ...draft, impact: player.id })}>Impact</button>}
        {slot !== 'squad' && <button className="icon-button" aria-label={`Remove ${player.name} from ${slot}`} onClick={() => move(player.id, 'squad')}><X size={15} /></button>}
      </div>}
      {me.locked && draft.impact === player.id && <span className="count-pill">Impact</span>}
    </div>;
  }

  const group = (slot: Slot, title: string, list: Player[]) => <section className="lineup-group"
    onDragOver={event => { if (!me.locked) event.preventDefault(); }} onDrop={event => {
      event.preventDefault(); move(event.dataTransfer.getData('text/plain'), slot);
    }}><h3>{title}</h3>{list.length ? list.map(player => row(player, slot)) : <p className="quiet">No players here yet.</p>}</section>;

  return <section className="panel phase-panel">
    <div className="phase-hero"><div><span className="eyebrow"><Shield size={17} /> LINEUP BUILDER</span>
      <h1>Name your XI.</h1><p>Drag players into slots or use the buttons. Pick an impact player from your bench.</p></div>
      <Countdown deadline={room.deadlineAt} remaining={room.remainingMs} total={room.settings.lineupSeconds} paused={room.paused} /></div>
    <div className="lineup-grid">
      <div className="lineup-lists">{group('xi', `Playing XI · ${draft.xi.length}/11`, own.filter(player => draft.xi.includes(player.id)))}
        {group('bench', `Bench · ${draft.bench.length}/${room.settings.substitutes}`, own.filter(player => draft.bench.includes(player.id)))}
        {group('squad', 'Available players', remaining)}</div>
      <aside className="lineup-checks"><h3>Lineup checklist</h3><ul>{checks.map(check =>
        <li key={check.text} className={check.ok ? 'passed' : ''}>{check.ok ? <Check size={17} /> : <Circle size={15} />} {check.text}</li>)}</ul>
        {own.length < 11 + room.settings.substitutes && <p className="quiet">Your squad is too small to field a full XI and bench.</p>}
        {me.locked ? <p className="validation-success"><Lock size={17} /> XI locked</p> : <div className="lineup-controls">
          <button className="button outline" disabled={working} onClick={() => void action('autoPick')}><Sparkles size={17} /> Auto-pick best XI</button>
          <button className="button outline" disabled={working} onClick={() => void action('save')}>Save draft</button>
          <button className="button primary" disabled={working || checks.some(check => !check.ok)}
            onClick={() => void action('lock')}><Lock size={17} /> Lock my XI</button></div>}
      </aside>
    </div>
    {host && <FinishControls host><span className="quiet"><TimerReset size={16} /> {room.members.filter(member => member.locked).length} / {room.members.length} teams locked</span></FinishControls>}
  </section>;
}


function readSavedLineup() {
  const { room, session } = useLive.getState();
  return room?.members.find(member => member.id === session?.memberId)?.lineup;
}

export function LineupBuilder(props: PhaseProps) {
  return <LineupDraft key={props.me.id} {...props} />;
}

export function Ended({ home }: { home: () => void }) {
  return <main className="shell room-main"><section className="panel phase-panel"><Gavel size={35} /><h1>This auction has ended.</h1>
    <p>The host closed the room without publishing results.</p><button className="button primary" onClick={home}>Back to the pavilion</button></section></main>;
}