# Design System — ARAL

## Surface Mode & Visual World
- **Mode:** Operate (high-clarity academic study workspace).
- **Color Strategy:** Restrained neutral surfaces paired with Academic Indigo (`#1D4ED8` light / `#60A5FA` dark) strictly reserved for primary actions, active selections, and interactive focus states.
- **Themes:**
  - Light (`[data-theme="light"]`): Ground `#F6F7F9`, Elevated Surface `#FFFFFF`, Rail `#EEF1F5`, Ink `#111827`, Muted Ink `#526071`, Borders `#D7DEE8` / `#B8C4D4`.
  - Dark (`[data-theme="dark"]`): Ground `#0D1117`, Elevated Surface `#161C24`, Rail `#1E2633`, Ink `#EDF2F7`, Muted Ink `#9AA6B8`, Borders `#2B3545` / `#415068`.
  - Semantic Feedback: Success (`#15803D` / `#4ADE80`), Warning (`#B45309` / `#FBBF24`), Danger (`#B91C1C` / `#F87171`).

## Typography & Browser Surfaces
- **Font Stack:** System UI sans (`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`) for instant zero-latency load and consistent cross-OS legibility.
- **Tabular Numerals:** Applied via `.tabular-nums` on timers, scores, item counters, byte gauges, and the 6×4 matrix.
- **Browser Surfaces:** Custom `::selection`, `caret-color`, custom scrollbars, `:focus-visible` outlines, and `text-underline-offset` all derive from palette tokens.

## Layout & Responsive Breakpoints
- Container max-width `1140px`, 6-stage top stepper (`Method → Upload → Configure → Generate → Study → Results`).
- Desktop (`> 960px`): Two-column upload, configure, and quiz workspaces (with sticky Question Navigator).
- Tablet (`<= 960px`): Single-column stacked panels, 2-column summary strip.
- Mobile (`<= 640px`): Single-column controls, `44px` minimum button targets, full-width segmented options.
- Print (`@media print`): Hides chrome/nav/buttons and formats results & review items cleanly for Save-as-PDF.

## Signature Patterns
- **3D Active-Recall Flashcard Flip** with `prefers-reduced-motion` opacity fallback.
- **6 × 4 Revised Bloom's Taxonomy (2001) Matrix** crossing Cognitive Process (`Remember`–`Create`) × Knowledge Dimension (`Factual`–`Metacognitive`).
