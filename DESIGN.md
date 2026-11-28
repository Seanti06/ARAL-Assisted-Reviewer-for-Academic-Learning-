# Design System — ARAL

## Surface Mode & Visual World
- **Mode:** Paper / Notebook academic study workspace (tactile pen-and-paper aesthetic).
- **Color Strategy:** Warm physical paper and ink palette — Muted Taupe desk backdrop (`#E6E2D8`), Crisp Notepad primary sheet (`#FDFBF7` with subtle `24px` `#C8C3B8` dot-grid), Natural Unbleached secondary surfaces (`#F5F1E6`), Charcoal primary ink (`#2D2D2B`), Muted Graphite (`#5C5952`), and Ballpoint Blue (`#1F497D` / `#16365E` hover) reserved for primary actions, active selections, and focus outlines.
- **Ruled Paper & Highlights:**
  - College-ruled index cards (`.flashcard-face`, `.mini-fc-face`): `#CBD7E2` horizontal rules on a `32px` baseline + `#E48F8F` vertical margin line.
  - Translucent marker highlights: Yellow (`rgba(253, 235, 113, 0.55)`), Mint (`rgba(167, 243, 208, 0.50)`), Peach (`rgba(253, 186, 186, 0.50)`).
  - Semantic Feedback: Success (`#1F6B3B`), Warning (`#8F530B`), Danger (`#B83A3A`).

## Typography & Browser Surfaces
- **Primary Font Stack:** `Kalam` (`400`, `700`) with `Patrick Hand` fallback applied uniformly across headings, body copy, controls, buttons, cards, and navigator tiles, with `0.02em` base letter-spacing.
- **Tabular Numerals:** Applied via `.tabular-nums` on timers, scores, item counters, byte gauges, and navigator tiles.
- **Browser Surfaces:** Custom `::selection`, `caret-color`, custom scrollbars, `:focus-visible` outlines, and `text-underline-offset` all derive from paper/ink tokens.

## Layout & Responsive Breakpoints
- Single-sheet dot-grid container (`max-width: 1140px`, `border-radius: 2px 6px 6px 2px` with subtle spine inset shadow) + 6-stage top stepper (`Method → Upload → Customize → Generate → Study → Results`).
- Desktop (`> 960px`): Two-column Customize and Quiz workspaces (with sticky Question Navigator and pinned mode-aware legend), centered `740px` Upload sheet.
- Tablet (`<= 960px`): Single-column stacked layouts, 2-column summary strip.
- Mobile (`<= 640px`): Single-column controls, compact 6-step stepper fitting within `390px`, `44px`-friendly touch targets, reduced notebook margin padding.
- Print (`@media print`): Hides chrome/nav/buttons and formats results & review items cleanly on `#FFFFFF` for Save-as-PDF.

## Signature Patterns
- **Handwritten Brand Mark (`public/favicon.svg`):** Ballpoint Blue (`#1F497D`) tile with handwritten cream (`#FDFBF7`) `A` stroke and yellow highlighter (`#FDEB71`) crossbar.
- **3D Active-Recall Ruled Flashcard Flip** with `prefers-reduced-motion` opacity fallback.
- **6 × 4 Revised Bloom's Taxonomy (2001) Matrix** crossing Cognitive Process (`Remember`–`Create`) × Knowledge Dimension (`Factual`–`Metacognitive`).
