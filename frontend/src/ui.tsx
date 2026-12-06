import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CircleHelp, Gavel, X } from 'lucide-react';
import type { Avatar } from '@arena/shared';
import { notice, playSound, useLive } from './live';

const emblems: Record<Avatar, string> = {
  tiger: 'M5 10 3 4l6 2a9 9 0 0 1 6 0l6-2-2 6c2 3 2 7-1 9-4 3-8 3-12 0-3-2-3-6-1-9ZM12 6v4M7 10l2 2m8-2-2 2m-5 3 2 2 2-2m-7 0H4m16 0h-3',
  heron: 'M21 5 15 7a4 4 0 0 0-5 2l-2 4-5 3 6 1 1 4m4-4 2 4m-4-4c4 1 7-2 5-5l-3-2 2-1 5-1M13 9h.1',
  bull: 'M7 9C4 8 3 6 3 3c2 2 4 3 6 3h6c2 0 4-1 6-3 0 3-1 5-4 6l-1 8c0 2-2 4-4 4s-4-2-4-4l-1-8Zm2 4h.1m5.9 0h.1M10 18h.1m3.9 0h.1',
  fox: 'M3 5 8 8h8l5-3-1 9-8 7-8-7-1-9ZM7 13l2 1m8-1-2 1m-4 3h2',
  owl: 'M5 8 4 4l5 2h6l5-2-1 4c2 2 2 6 0 9-4 5-10 5-14 0-2-3-2-7 0-9ZM8 11h.1m7.9 0h.1m-6 3 2 2 2-2m-7 4-1 2m10-2 1 2',
  cobra: 'M11 6c0-2 2-3 4-3s4 1 4 3l-2 3c3 2 4 5 3 8-1 3-4 4-8 4-5 0-8-2-8-4 0-2 2-3 4-2l3 2V6Zm1 2h5m-3-3h.1m-2.1 7h5',
  hare: 'M9 11C7 7 5 3 7 2c2-1 5 5 5 9 0-4 3-10 5-9 2 1 0 5-2 9 4 1 6 4 5 7-2 4-14 4-16 0-1-3 1-6 5-7Zm-1 5h.1m7.9 0h.1M11 18h2',
  elephant: 'M6 9c-2-2-4 0-4 3s2 5 5 4c1 2 2 3 4 3m7-10c2-2 4 0 4 3s-2 5-5 4c0 3-1 5-4 5h-2v-2c2 0 3 0 3-2v-3m-8-5c1-3 3-5 6-5s5 2 6 5m-9 3h.1m5.9 0h.1',
};
export function AvatarMark({ avatar, size = 23 }: { avatar: Avatar; size?: number }) {
  return <span className={`avatar avatar-${avatar}`} aria-label={avatar}>
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d={emblems[avatar]} />
    </svg>
  </span>;
}

export function Logo() {
  return <a className="logo" href="/" aria-label="Auction Arena home"><span className="logo-mark"><Gavel size={20} strokeWidth={2.4} /></span><span>Auction<span className="logo-second">Arena</span></span></a>;
}

export function Footer() {
  return <footer className="site-footer"><span>© {new Date().getFullYear()} Auction Arena</span><a href="https://cricsheet.org/" target="_blank" rel="noreferrer">Player data: <strong>Cricsheet</strong></a></footer>;
}

export function Modal({ title, close, children, wide = false }: { title: string; close: () => void; children: ReactNode; wide?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const message = useLive(state => state.notice);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  return <dialog className={wide ? 'modal wide' : 'modal'} ref={dialog} aria-labelledby="modal-title"
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === dialog.current) close(); }}>
    <div className="modal-body"><div className="modal-top"><h2 id="modal-title">{title}</h2>
      <button className="icon-button" type="button" aria-label="Close" onClick={close}><X size={20} /></button></div>{children}{message && <p className="form-error modal-notice" role="status">{message}<button className="icon-button" onClick={() => notice('')} aria-label="Dismiss message"><X size={15} /></button></p>}</div>
  </dialog>;
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <div className="empty"><CircleHelp size={26} /><h3>{title}</h3><p>{children}</p></div>;
}

export function Countdown({ deadline, remaining, total, paused, audible = false }: {
  deadline: number | null; remaining?: number | null; total: number; paused?: boolean; audible?: boolean;
}) {
  const offset = useLive(state => state.clockOffset);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 125);
    return () => clearInterval(timer);
  }, []);
  const ms = Math.max(0, paused ? (remaining ?? 0) : deadline === null ? 0 : deadline - now - offset);
  const seconds = Math.ceil(ms / 1000);
  const last = useRef<number | null>(null);
  useEffect(() => {
    if (audible && !paused && seconds > 0 && seconds <= 5 && seconds !== last.current) playSound('tick');
    last.current = seconds;
  }, [seconds, paused, audible]);
  const timer = seconds > 59 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : `${seconds}s`;
  return <div className={`countdown ${seconds <= 5 ? 'urgent' : ''}`} role="timer" aria-label={`${seconds} seconds left`}
    style={{ background: `conic-gradient(currentColor ${Math.min(1, ms / (total * 1000)) * 360}deg, #d8ded1 0deg)` }}>
    <span>{timer}</span>
  </div>;
}

export function Mascot({ speaking = false }: { speaking?: boolean }) {
  return <svg className={`mascot ${speaking ? 'speaking' : ''}`} viewBox="0 0 90 84" aria-label="The auctioneer mascot" role="img">
    <circle cx="43" cy="43" r="36" fill="#eadab3" />
    <path d="M16 78c2-18 17-24 28-24s27 9 30 24Z" fill="#244638" stroke="#203c31" strokeWidth="2.7" />
    <path d="m34 58 10 17 12-17-9-5Z" fill="#f9f3df" stroke="#203c31" strokeWidth="2" />
    <path d="m42 66 6 1 1 10-7-2Z" fill="#bc4a30" />
    <path d="M25 31c-2 18 5 27 17 29 13 2 21-7 23-22l-7-15-25-3Z" fill="#eabb82" stroke="#203c31" strokeWidth="2.5" />
    <path d="M22 30c0-14 8-24 23-24 13 0 20 9 21 20l10 4c-11 5-41 6-54 0Z" fill="#b74a31" stroke="#203c31" strokeWidth="2.6" />
    <path d="M25 26c11 1 28-1 34-4" stroke="#f7dfae" strokeWidth="2.7" strokeLinecap="round" />
    <circle cx="35" cy="38" r="2" fill="#203c31" /><circle cx="53" cy="39" r="2" fill="#203c31" />
    <path d="M42 44c-6-4-10-1-12 4 5 2 12 1 14-2 2 4 9 5 14 2-3-5-8-7-14-4Z" fill="#203c31" />
    <path className="mascot-mouth" d="M39 52q5 4 10 0" fill="none" stroke="#75462f" strokeWidth="2" strokeLinecap="round" />
    <path d="m71 56 9-19m-6-2 13 6-4 7-13-6Z" fill="#bc4a30" stroke="#203c31" strokeWidth="2.5" strokeLinecap="round" />
  </svg>;
}
