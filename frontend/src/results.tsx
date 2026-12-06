import { useEffect, useState } from 'react';
import { ArrowUpRight, Clipboard, Medal, Trophy } from 'lucide-react';
import { money, type AuctionResult, type ResultsResponse } from '@arena/shared';
import { api, notice } from './live';
import type { PlayerMap } from './room';
import { AvatarMark, Empty } from './ui';

export function PublicResults({ code, players }: { code: string; players: PlayerMap }) {
  const [data, setData] = useState<ResultsResponse | null>(null);
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    void fetch(`${api}/rooms/${encodeURIComponent(code)}/results`, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error((await response.json()).message || 'Results are unavailable.');
        setData(await response.json());
      }).catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [code, attempt]);
  if (data) return <Results results={data.results} code={code} players={players} />;
  return <main className="shell room-main"><section className="panel phase-panel">
    <Empty title={error || 'Opening the scorecard…'}>{error ? <button className="button outline" onClick={() => retry(attempt + 1)}>Try again</button> :
      'The server can take about a minute to wake up.'}</Empty>
  </section></main>;
}

const confetti = Array.from({ length: 16 }, (_, index) => ({ left: ((index + 1) * 37) % 100,
  angle: index * 58 % 360, delay: index % 5 / 12, color: ['#bf4d32', '#ddaa4b', '#6e8865'][index % 3] }));

export function Results({ results, code, players, home }: { results: AuctionResult[]; code: string; players: PlayerMap; home?: () => void }) {
  const winner = results.find(result => result.score !== null);
  let rank = 0;
  async function share() {
    const url = `${location.origin}/results/${code}`;
    try { await navigator.clipboard.writeText(url); notice('Results link copied.'); }
    catch { notice(url); }
  }
  return <main className="shell room-main results-main">
    <section className="results-hero panel">
      {winner && <div className="confetti" aria-hidden="true">{confetti.map((piece, index) => <i key={index} style={{
        left: `${piece.left}%`, rotate: `${piece.angle}deg`, background: piece.color, animationDelay: `${piece.delay}s`,
      }} />)}</div>}
      <div><span className="eyebrow"><Trophy size={17} /> FINAL SCORECARD · {code}</span><h1>{winner ? `${winner.team} takes it.` : 'That’s stumps.'}</h1>
        <p>{winner ? `A team score of ${winner.score} out of 100 wins the table.` : 'No team had a squad that could field an eligible lineup.'}</p></div>
      <div className="bar-actions"><button className="button primary" onClick={() => void share()}><Clipboard size={17} /> Share results</button>
        {home ? <button className="button outline" onClick={home}>Back home</button> :
          <a href="/" className="button outline">Auction Arena <ArrowUpRight size={16} /></a>}</div>
    </section>
    <section className="panel leaders"><div className="panel-title"><Medal size={19} /><h2>Leaderboard</h2></div>
      {results.map(result => <details key={result.memberId}>
        <summary className="leader-row">
          <span className="leader-place">{result.score === null ? '–' : ++rank}</span><AvatarMark avatar={result.avatar} />
          <span><strong>{result.team}</strong><small>{result.squad.length} players · {money(result.spent)} spent at auction</small></span>
          <strong className="leader-score">{result.score ?? 'Unranked'}{result.score !== null && <small>/100</small>}</strong>
        </summary>
        <div className="leader-detail">
          {result.score !== null ? <div className="lobby-settings">
            <div><span>XI average</span><strong>{result.xiAverage}</strong></div><div><span>With impact sub</span><strong>{result.weightedAverage}</strong></div>
            <div><span>Pool reference</span><strong>{result.reference}</strong></div><div><span>Balance bonus</span><strong>+{result.balance}</strong></div>
          </div> : <p className="quiet">This squad didn’t have a valid XI and bench.</p>}
          <dl className="awards">{([['Best buy', result.best], ['Biggest steal', result.steal], ['Biggest bust', result.bust]] as const).map(([label, buy]) =>
            <div key={label}><dt>{label}</dt><dd>{buy ? `${players.get(buy.playerId)?.name ?? buy.playerId} · ${money(buy.price)}` : '–'}</dd></div>)}</dl>
          <h3>Squad · {money(result.purse)} remaining</h3>
          <div className="squad-list">{result.squad.map(buy => <div className="list-row" key={buy.playerId}><span className={`tier tier-${players.get(buy.playerId)?.tier ?? 'C'}`}>
            {players.get(buy.playerId)?.tier ?? '–'}</span><div><strong>{players.get(buy.playerId)?.name ?? buy.playerId}</strong>
              <small>{buy.playerId === result.lineup?.impact ? 'Impact substitute' : result.lineup?.xi.includes(buy.playerId) ? 'Playing XI' :
                result.lineup?.bench.includes(buy.playerId) ? 'Bench' : players.get(buy.playerId)?.role}</small></div>
            <strong>{money(buy.price)}</strong></div>)}</div>
        </div>
      </details>)}
    </section>
  </main>;
}