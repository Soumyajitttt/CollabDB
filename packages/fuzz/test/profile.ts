/** `FUZZ_PROFILE=big` is the full run (1000+); the default is the small one for CI. */
export const BIG = process.env.FUZZ_PROFILE === "big";
export const runs = (small: number, big: number) => (BIG ? big : small);
export const SEED = Number(process.env.FUZZ_SEED ?? 20261224);
