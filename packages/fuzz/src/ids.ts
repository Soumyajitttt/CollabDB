/** Deterministic replacement for nanoid, so a failing run replays exactly. */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let rng = mulberry32(1);
export const resetIds = (seed: number) => { rng = mulberry32(seed); };
export const fakeNanoid = (size = 21) =>
  Array.from({ length: size }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[Math.floor(rng() * 36)]).join("");
