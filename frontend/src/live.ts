import { create } from 'zustand';
import { io } from 'socket.io-client';
import type { Ack, PlayersResponse, Reaction, RoomView, Session } from '@arena/shared';

const backend = import.meta.env.VITE_API_URL?.trim().replace(/\/$/, '');
export const api = backend || '/api';
const sessionKey = 'auction-arena-seat';
const preferenceKey = 'auction-arena-preferences';
function readSaved<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T ?? fallback; }
  catch { return fallback; }
}
const saved = readSaved<Session | null>(sessionKey, null);
const invite = new URLSearchParams(location.search).get('room')?.toUpperCase();
const viewingResults = location.pathname.startsWith('/results/');
const firstSession = !viewingResults && (!invite || saved?.code === invite) ? saved : null;

interface LiveState {
  room: RoomView | null; session: Session | null; status: 'connecting' | 'connected' | 'offline' | 'replaced';
  catalog: PlayersResponse | null; catalogError: boolean; clockOffset: number; notice: string;
  sound: boolean; reduce: boolean; reaction: { memberId: string; reaction: Reaction; key: number } | null;
  targets: string[];
}
const prefs = readSaved(preferenceKey, { sound: false, reduce: matchMedia('(prefers-reduced-motion: reduce)').matches });
export const useLive = create<LiveState>(() => ({
  room: null, session: firstSession, status: 'connecting', catalog: null, catalogError: false,
  clockOffset: 0, notice: '', sound: prefs.sound, reduce: prefs.reduce, reaction: null,
  targets: readSaved<string[]>('auction-arena-targets', []),
}));
export function toggleTarget(id: string) {
  const { targets } = useLive.getState();
  const next = targets.includes(id) ? targets.filter(item => item !== id) : [...targets, id];
  localStorage.setItem('auction-arena-targets', JSON.stringify(next));
  useLive.setState({ targets: next });
}
const socket = io(backend || location.origin, { autoConnect: false, reconnectionDelayMax: 5000 });

export async function loadPlayers() {
  try {
    const response = await fetch(`${api}/players`);
    if (!response.ok) throw Error();
    useLive.setState({ catalog: await response.json(), catalogError: false });
  } catch {
    useLive.setState({ catalogError: true });
  }
}

export function notice(message: string) {
  useLive.setState({ notice: message });
}

export function setPreference(key: 'sound' | 'reduce', value: boolean) {
  useLive.setState({ [key]: value });
  const { sound, reduce } = useLive.getState();
  localStorage.setItem(preferenceKey, JSON.stringify({ sound, reduce }));
  if (key === 'sound' && value) playSound('tick');
}

let audio: AudioContext | undefined;
export function playSound(type: 'tick' | 'sold' | 'gavel') {
  if (!useLive.getState().sound) return;
  try {
    audio ??= new AudioContext();
    const ctx = audio;
    void ctx.resume();
    const notes = type === 'sold' ? [330, 440, 550] : type === 'gavel' ? [130] : [600];
    notes.forEach((frequency, i) => {
      const tone = ctx.createOscillator();
      const volume = ctx.createGain();
      const at = ctx.currentTime + i * 0.085;
      tone.type = type === 'gavel' ? 'triangle' : 'sine';
      tone.frequency.value = frequency;
      volume.gain.setValueAtTime(type === 'tick' ? 0.06 : 0.12, at);
      volume.gain.exponentialRampToValueAtTime(0.001, at + 0.13);
      tone.connect(volume).connect(ctx.destination);
      tone.start(at);
      tone.stop(at + 0.14);
    });
    if (type === 'sold') {
      const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.22), ctx.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let index = 0; index < samples.length; index++) samples[index] = (Math.random() * 2 - 1) * (1 - index / samples.length);
      const crowd = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      const volume = ctx.createGain();
      crowd.buffer = buffer;
      filter.type = 'bandpass';
      filter.frequency.value = 900;
      volume.gain.value = 0.09;
      crowd.connect(filter).connect(volume).connect(ctx.destination);
      crowd.start();
    }
  } catch { /* Sound is optional and can be blocked by browser policy. */ }
}

function updateRoom(room: RoomView) {
  useLive.setState({ room, status: 'connected', clockOffset: room.serverTime - Date.now() });
}

function failSession(message: string) {
  useLive.setState({ status: 'replaced', notice: message });
  socket.disconnect();
}

async function emit<T extends object>(event: string, payload: object) {
  const response = await socket.timeout(6500).emitWithAck(event, payload) as Ack<T>;
  if (!response.ok) throw new Error(response.message);
  return response;
}

export async function send(event: string, payload: object = {}) {
  if (!socket.connected || useLive.getState().status === 'replaced') {
    notice('You’re offline. Reconnect to take an action.');
    return false;
  }
  const request = { ...payload, commandId: crypto.randomUUID() };
  try {
    await emit(event, request);
    return true;
  } catch (error) {
    if (socket.connected && (error as Error).message === 'operation has timed out') {
      try { await emit(event, request); return true; }
      catch (retryError) { notice((retryError as Error).message); return false; }
    }
    notice((error as Error).message);
    return false;
  }
}

export async function enter(kind: 'create' | 'join', payload: object) {
  if (!socket.connected) throw new Error('The server is still connecting. Try again shortly.');
  const request = { ...payload, commandId: crypto.randomUUID() };
  let response;
  try {
    response = await emit<{ session: Session }>(`room:${kind}`, request);
  } catch (error) {
    if (!socket.connected || (error as Error).message !== 'operation has timed out') throw error;
    response = await emit<{ session: Session }>(`room:${kind}`, request);
  }
  localStorage.setItem(sessionKey, JSON.stringify(response.session));
  history.replaceState({}, '', `/?room=${response.session.code}`);
  useLive.setState({ session: response.session, status: 'connected', notice: '' });
}

export function leaveRoom() {
  const session = useLive.getState().session;
  if (session && readSaved<Session | null>(sessionKey, null)?.token === session.token) localStorage.removeItem(sessionKey);
  useLive.setState({ room: null, session: null, status: 'connecting', notice: '' });
  socket.disconnect();
  if (location.pathname === '/') history.replaceState({}, '', '/');
  socket.connect();
}

export function reclaimSeat() {
  useLive.setState({ status: 'connecting', notice: '' });
  socket.connect();
}

socket.on('connect', async () => {
  const { session } = useLive.getState();
  if (!session) { useLive.setState({ status: 'connected' }); return; }
  try {
    await emit('room:rejoin', { code: session.code, token: session.token });
  } catch (error) {
    if (socket.connected && (error as Error).message === 'operation has timed out') {
      useLive.setState({ status: 'offline' });
      socket.disconnect().connect();
    } else if (socket.connected) failSession((error as Error).message);
  }
});
socket.on('disconnect', () => {
  if (useLive.getState().status !== 'replaced') useLive.setState({ status: 'offline' });
});
socket.on('connect_error', () => useLive.setState(state => ({ status: state.room ? 'offline' : 'connecting' })));
socket.on('state:sync', updateRoom);
socket.on('state:patch', (patch: Partial<RoomView>) => {
  const room = useLive.getState().room;
  if (room && (patch.version ?? 0) > room.version) updateRoom({ ...room, ...patch });
});
socket.on('session:replaced', () => failSession('This seat moved to a newer tab.'));
socket.on('room:kicked', () => {
  leaveRoom();
  notice('The host removed your team from the lobby.');
});
socket.on('lot:sold', () => playSound('sold'));
socket.on('lot:unsold', () => playSound('gavel'));
socket.on('emote:received', (reaction: { memberId: string; reaction: Reaction }) =>
  useLive.setState({ reaction: { ...reaction, key: Date.now() } }));

export function connectLive() {
  if (viewingResults) { void loadPlayers(); return; }
  void fetch(`${api}/health`).catch(() => {});
  void loadPlayers();
  socket.on('connect', () => { if (!useLive.getState().catalog) void loadPlayers(); });
  socket.connect();
}
