import type { Config } from "tailwindcss";
const v = (n: string) => `var(--${n})`;
export default {
  content: ["./app/(app)/**/*.tsx", "./components/**/*.tsx"],
  theme: { extend: { colors: {
    bg: v("bg"), side: v("side"), surface: v("surface"), raised: v("surface-2"), ink: v("ink"), muted: v("muted"),
    line: v("line"), accent: v("accent"), soft: v("accent-soft"), danger: v("danger"), ok: v("ok"),
  }, fontFamily: { sans: ["Figtree", "system-ui", "sans-serif"] } } },
} satisfies Config;
