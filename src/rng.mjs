// Deterministic RNG (seed via ?seed=) for reproducible screenshots.
// Layout is built with the fixed seed; behaviour is reseeded per page open
// (see the initial-scene section in room.mjs) unless ?seed= / ?act= is given.
const Q = new URLSearchParams(location.search);
let _s = (parseInt(Q.get('seed') || '7', 10) >>> 0) || 7;
export function rnd() { _s |= 0; _s = _s + 0x6D2B79F5 | 0; let t = Math.imul(_s ^ _s >>> 15, 1 | _s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }
export const rand = (a, b) => a + rnd() * (b - a);
export const pick = arr => arr[Math.floor(rnd() * arr.length)];
export function reseed(seed) { _s = seed >>> 0; }
