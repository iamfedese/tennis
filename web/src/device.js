// What this device can carry. Phones get smaller pictures and a lighter picture chain; ?q=hi / ?q=lo override.
const Q = new URLSearchParams(location.search);
export const touch = matchMedia('(pointer: coarse)').matches || Q.has('touch');
export const hi = Q.get('q') ? Q.get('q') === 'hi' : !touch;
export const file = (url) => (hi || /staff_|\/tex\//.test(url) ? url : url.replace(/^assets\//, 'assets/m/'));

// If the last visit never got past loading, or lost the graphics card, begin in the lightest mode.
const KEY = 'golden-set-start'; let was = null; try { was = localStorage.getItem(KEY); } catch { /* storage may be blocked */ }
export const safe = Q.has('safe') || (!hi && was === '1');
export function starting(on) { try { on ? localStorage.setItem(KEY, '1') : localStorage.removeItem(KEY); } catch { /* fine without */ } }
