# Design System — ARAL

## Surface Mode & Visual World
- **Mode:** Operate (high-clarity academic study workspace).
- **Color Strategy:** Black & Blue high-contrast palette — deep obsidian black ground (`#05070B` dark / `#F8FAFC` light) paired with Cobalt Blue (`#2563EB` / `#60A5FA` dark, `#1D4ED8` light) strictly reserved for primary actions, active selections, and interactive focus states.
- **Themes:**
  - Dark (`[data-theme="dark"]`, default): Ground `#05070B`, Elevated Surface `#0B1018`, Rail `#111827`, Ink `#F8FAFC`, Muted Ink `#94A3B8`, Borders `#1E293B` / `#334155`.
  - Light (`:root` / `[data-theme="light"]`): Ground `#F8FAFC`, Elevated Surface `#FFFFFF`, Rail `#F1F5F9`, Ink `#05070B`, Muted Ink `#475569`, Borders `#E2E8F0` / `#CBD5E1`.
  - Semantic Feedback: Success (`#16A34A` / `#4ADE80`), Warning (`#D97706` / `#FBBF24`), Danger (`#DC2626` / `#F87171`).

## Typography & Browser Surfaces
- **Font Stack:** `Space Grotesk` (`400`, `500`, `600`, `700`) with system UI sans fallbacks (`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`) applied consistently across headings, body copy, controls, and cards.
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
