import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { setPreference, useLive } from './live';

/** One compositor update per frame. No React rerenders on pointer/scroll events. */
export function StadiumBackdrop() {
  const reduce = useLive(state => state.reduce);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element || reduce || !matchMedia('(pointer: fine)').matches) return;
    let frame = 0;
    const move = (event: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        element.style.setProperty('--pan-x', `${(event.clientX / innerWidth - .5) * -18}px`);
        element.style.setProperty('--pan-y', `${(event.clientY / innerHeight - .5) * -12}px`);
      });
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => { cancelAnimationFrame(frame); window.removeEventListener('pointermove', move); element.style.removeProperty('--pan-x'); element.style.removeProperty('--pan-y'); };
  }, [reduce]);
  return <div className="stadium-backdrop" ref={ref} aria-hidden="true"><picture>
    <source media="(max-width: 700px)" srcSet="/stadium-mobile.jpg" />
    <img src="/stadium-4k.jpg" width="3840" height="2160" alt="" fetchPriority="high" />
  </picture></div>;
}

export function MotionToggle() {
  const reduce = useLive(state => state.reduce);
  return <button className="motion-toggle" onClick={() => setPreference('reduce', !reduce)} aria-label={reduce ? 'Play page animations' : 'Pause page animations'}>
    {reduce ? <Play size={15} /> : <Pause size={15} />}<span>{reduce ? 'Motion off' : 'Motion on'}</span>
  </button>;
}

export function useReveals() {
  const ref = useRef<HTMLElement>(null);
  const reduce = useLive(state => state.reduce);
  useEffect(() => {
    if (!ref.current || reduce) return;
    const observer = new IntersectionObserver(entries => entries.forEach(entry => {
      if (entry.isIntersecting) { entry.target.classList.add('revealed'); observer.unobserve(entry.target); }
    }), { threshold: .12 });
    const nodes = ref.current.querySelectorAll('[data-reveal]');
    nodes.forEach(node => { node.classList.add('reveal-ready'); observer.observe(node); });
    return () => { observer.disconnect(); nodes.forEach(node => node.classList.remove('reveal-ready')); };
  }, [reduce]);
  return ref;
}

export function RollingHeadline() {
  const reduce = useLive(state => state.reduce);
  const [word, setWord] = useState(0);
  useEffect(() => {
    if (reduce) return;
    const interval = window.setInterval(() => { if (!document.hidden) setWord(value => (value + 1) % 3); }, 3400);
    return () => clearInterval(interval);
  }, [reduce]);
  return <h1 className="kinetic-title" aria-label="Own the auction. Own the rivalry. Own the moment.">
    <span aria-hidden="true" className="title-line">OWN THE</span>
    <span aria-hidden="true" className="word-window"><em key={word}>{['AUCTION.', 'RIVALRY.', 'MOMENT.'][word]}</em></span>
  </h1>;
}
