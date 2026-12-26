// The wasm build must produce exactly the hashes of the native build (build/hashrun).
import { readFileSync } from 'fs';
import { execFileSync } from 'child_process';
const { instance } = await WebAssembly.instantiate(readFileSync(new URL('../assets/tennis.wasm', import.meta.url)), {});
const w = instance.exports;
w._initialize?.();
w.tn_init(2024, 1, 3, 1, 1, 1, 0.7, 0.6);
const got = Array.from({ length: 10 }, () => (w.tn_step(120 * 30), w.tn_hash() >>> 0));
const want = execFileSync(process.argv[2] ?? 'build/hashrun').toString().trim().split('\n').map(Number);
const same = got.every((h, i) => h === want[i]);
console.log(same ? 'parity OK: native and wasm agree over 5 minutes of play' : `MISMATCH\n${got}\n${want}`);
process.exit(same ? 0 : 1);
