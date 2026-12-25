# Algojua brand basics

## The mark
An "a" whose stem carries on down into a "j", dotted with the sun. *Jua* is Swahili for both "to know" and
"the sun", so the dot is the one warm colour in the mark.

- Master file: `public/algojua-mark.svg` (64 × 64, rounded tile). The same drawing is `src/app/icon.svg`.
- In the app: `<LogoMark />`, `<Wordmark />` and `<Logo />` in `src/components/ui.tsx`. Use `light` on dark
  backgrounds; it lifts the tile to `#24504a` so it stays visible.
- Browser and phone icons: `src/app/favicon.ico` (16/32/48), `src/app/apple-icon.png` (180),
  `public/icons/icon-192.png`, `icon-512.png` and `maskable-512.png` (padded for Android's safe zone),
  listed in `src/app/manifest.ts`.
- Keep clear space of at least a quarter of the tile around the mark. Don't recolour, outline or rotate it.

## The wordmark
"algojua" in lower case, Manrope ExtraBold, letter spacing −0.045em. Manrope has no dotless j, so the j is
drawn (see `Wordmark`) and its dot is the sun colour.

## Colours
| Name | Hex | Use |
| --- | --- | --- |
| Ink | `#102b2b` | Text, dark surfaces, the tile |
| Lime | `#d5f07b` | The letterform, primary accents |
| Sun | `#f2a65a` | The j's dot, rare warm accents |
| Mint | `#a5e2be` | Secondary accents |
| Sage | `#e5eddf` | Soft fills |
| Cream / Paper | `#f6f5ed` / `#fffefa` | Backgrounds |
| Moss | `#4f784f` | Small labels and icons on light backgrounds |

## Type
Manrope (headings), DM Sans (body), Caveat (handwriting on the whiteboard only).

## Motion on the landing page
CSS only (`src/app/landing.css`) plus a small reveal script (`src/components/landing/ScrollReveal.tsx`).
Only transform and opacity animate. Everything stops when the device asks for reduced motion, and the page
reads fully without JavaScript.

## The "how it works" video
`public/media/how-it-works.mp4` (42 s, muted, loops, about 0.9 MB) is a screen recording of the real app: a lecturer
uploads notes, a student asks a question and opens the cited page, the canvas teacher gives a whiteboard lesson, and
the student takes a practice exam. The answers come from a scripted demo model (`scripts/demo/demo-llm.mjs`) because
no paid model key is used for recordings; the landing page says so under the video. To record it again:

1. `node scripts/demo/make-pdf.mjs /tmp/cell-respiration.pdf` (sample notes from `scripts/demo/notes.html`)
2. `node scripts/demo/demo-llm.mjs` (scripted model on port 4020)
3. `BASE=http://localhost:3100 node scripts/demo/record.mjs /tmp/demo-rec` (development database only)
4. `python3 scripts/demo/encode.py /tmp/demo-rec public/media`, then copy the printed step times into `videoSteps`
   in `src/app/page.tsx`.

The video only downloads once it scrolls into view, never autoplays with reduced motion or Save-Data (the poster
shows with a play button), and pauses when scrolled away.
