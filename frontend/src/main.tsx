import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BookOpen, CircleHelp, Settings2, Volume2, VolumeX, X } from 'lucide-react';
import '@fontsource-variable/barlow-condensed/600.css';
import '@fontsource-variable/barlow-condensed/700.css';
import '@fontsource-variable/barlow-condensed/800.css';
import '@fontsource-variable/dm-sans';
import './styles.css';
import './arena.css';
import './stadium.css';
import { StadiumBackdrop } from './motion';
import { connectLive, leaveRoom, notice, reclaimSeat, setPreference, useLive } from './live';
import { EntryForm, Guide, Landing, Register, type Overlay } from './landing';
import { InRoom } from './room';
import { Ended } from './phases';
import { PublicResults, Results } from './results';
import { Footer, Logo, Modal } from './ui';

function App() {
  const catalog = useLive(state => state.catalog);
  const players = useMemo(() => new Map((catalog?.players ?? []).map(player => [player.id, player])), [catalog]);
  const room = useLive(state => state.room);
  const session = useLive(state => state.session);
  const status = useLive(state => state.status);
  const message = useLive(state => state.notice);
  const sound = useLive(state => state.sound);
  const reduce = useLive(state => state.reduce);
  const [preferences, setPreferences] = useState(false);
  const [overlay, open] = useState<Overlay>(() => !session && new URLSearchParams(location.search).has('room') ? 'join' : null);
  const resultsCode = location.pathname.match(/^\/results\/([A-HJ-NP-Z2-9]{6})\/?$/i)?.[1].toUpperCase();
  const me = room?.members.find(member => member.id === session?.memberId);
  const close = () => open(null);

  useEffect(() => { connectLive(); }, []);
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }); }, [room?.code, room?.phase]);
  useEffect(() => {
    document.documentElement.dataset.motion = reduce ? 'reduce' : 'normal';
  }, [reduce]);
  useEffect(() => {
    if (!message || status === 'replaced') return;
    const timer = window.setTimeout(() => notice(''), 6200);
    return () => clearTimeout(timer);
  }, [message, status]);

  return <>
    <StadiumBackdrop />
    <header className="site-header"><div className="nav shell">
      <Logo />
      <nav aria-label="Main navigation">
        <button className="nav-link" aria-label="Player register" onClick={() => open('players')}><BookOpen size={17} /> <span>Player register</span></button>
        <button className="nav-link" aria-label="How to play" onClick={() => open('help')}><CircleHelp size={17} /> <span>How to play</span></button>
        <button className="icon-button nav-settings" aria-label="Display and sound settings" onClick={() => setPreferences(true)}><Settings2 size={19} /></button>
      </nav>
    </div></header>
    {status !== 'connected' && session && !resultsCode && <div className="connection-banner" role="status">
      {status === 'replaced' ? <><span>{message || 'This seat is open in another tab.'}</span>
        <button className="text-button" onClick={reclaimSeat}>Reclaim seat</button><button className="text-button" onClick={leaveRoom}>Return home</button></> :
        <span>{room ? 'Connection lost. Rejoining automatically…' : 'Connecting to your auction. The server may take about a minute to wake up.'}</span>}
    </div>}
    {resultsCode ? <PublicResults code={resultsCode} players={players} /> : room?.results ? <Results code={room.code} results={room.results} players={players} home={leaveRoom} /> :
      room?.phase === 'TERMINATED' ? <Ended home={leaveRoom} /> : room && me ? <InRoom room={room} me={me} players={players} host={room.hostId === me.id} /> :
        <Landing open={open} />}
    <Footer />
    {overlay === 'create' || overlay === 'join' || overlay === 'practice' ? <EntryForm kind={overlay} close={close} /> :
      overlay === 'players' ? <Register close={close} /> :
        overlay === 'scoring' || overlay === 'help' ? <Guide kind={overlay} close={close} open={open} /> : null}
    {preferences && <Modal title="Display and sound" close={() => setPreferences(false)}><div className="preferences">
      <label className="check">{sound ? <Volume2 size={19} /> : <VolumeX size={19} />} <input type="checkbox" checked={sound}
        onChange={event => setPreference('sound', event.target.checked)} /> Auction sounds</label>
      <label className="check"><input type="checkbox" checked={reduce} onChange={event => setPreference('reduce', event.target.checked)} /> Reduce motion</label>
    </div></Modal>}
    {message && status !== 'replaced' && <div className="toast" role="status">{message}
      <button className="icon-button" onClick={() => notice('')} aria-label="Dismiss message"><X size={17} /></button></div>}
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);
