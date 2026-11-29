# Elimora design system

Elimora's marketing page at the project root is the brand source of truth. The Open TutorAI CE clone lives in `open-tutor-ai-CE/` and keeps its SvelteKit and FastAPI architecture; the shared visual language is implemented in its Svelte UI rather than by replacing the landing page.

## Brand foundations

- **Voice:** clear, encouraging, practical, and grounded in work people need to do.
- **Display type:** Mona Sans, bundled with the app. Use for page titles and short display copy.
- **Interface type:** Inter, bundled with the app. Use for controls, navigation, body copy, and dense learning content.
- **Primary ink:** `--elimora-ink` (`#102b2b` in light mode).
- **Deep action text:** `--elimora-deep` (`#102b2b` in both modes), for text on lime actions.
- **Forest:** `--elimora-forest` (`#173d38`), for primary actions and branded surfaces.
- **Lime:** `--elimora-lime` (`#d5f07b`), for emphasis and high-visibility actions on dark surfaces.
- **Paper / canvas:** `--elimora-paper` (`#fffefa`) and `--elimora-canvas` (`#f6f5ed`).
- **Support colors:** sage, mint, muted text, divider, and warm accent are defined in `ui/src/app.css`.

## Usage

- Prefer semantic `elimora-*` Tailwind utilities or `--elimora-*` CSS variables over literal color values.
- Use forest for primary actions on light surfaces; use lime for prominent actions on forest surfaces.
- Keep content surfaces warm and quiet. Reserve lime for important actions, progress, or a small moment of emphasis.
- Use the bundled fonts so the interface works without a third-party font request.
- Preserve the existing light, dark, system, and OLED theme behavior. The Elimora tokens provide the shared palette; the app's existing controls and layouts remain responsible for interaction and density.
- Keep focus indicators visible, text contrast strong, and motion respectful of reduced-motion preferences.

## Current integration points

- `ui/src/app.css`: brand tokens, theme mappings, typography, and branded auth surface.
- `ui/tailwind.config.js`: reusable `elimora-*`, `font-brand`, and `font-body` utilities.
- `ui/static/brand/elimora-mark.svg`: the same mark used by the marketing page.
- `ui/src/app.html`, the root layout, auth, onboarding, and navigation chrome: app name and brand mark.

Keep the landing page in the parent folder as the marketing experience. The cloned app is a separate app directory so its `/` route and build tooling do not overwrite the landing page's `index.html`.

The landing page's sample planner and SQL guide are front-end demonstrations; the contact form also identifies itself as a preview and does not submit data. Open TutorAI CE supplies the real sign-in, tutoring, model, and learning workflows. Connect marketing calls to action to the deployed app URL when the hosting route or subdomain is chosen; do not imply that the current landing-page previews already persist or send learner data.
