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
