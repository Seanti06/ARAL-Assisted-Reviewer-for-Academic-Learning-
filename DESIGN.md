# Design System — ARAL

## Look & Feel
- **Theme:** Physical paper-and-notebook study workspace (warm, tactile pen-and-paper feel).
- **Color Palette:**
  - Desk background: Muted Taupe (`#E6E2D8`)
  - Main paper sheet: Crisp Notepad (`#FDFBF7` with a subtle `24px` `#C8C3B8` dot-grid)
  - Secondary surfaces: Natural Unbleached (`#F5F1E6`)
  - Primary text (ink): Charcoal (`#2D2D2B`)
  - Secondary text: Muted Graphite (`#5C5952`)
  - Primary accent (buttons, active choices, focus rings): Ballpoint Blue (`#1F497D`, hover `#16365E`)
- **Ruled Paper & Highlights:**
  - Ruled index cards (`.flashcard-face`, `.mini-fc-face`): `#CBD7E2` horizontal lines every `32px` with a `#E48F8F` vertical margin line.
  - Highlighter accents: Yellow (`rgba(253, 235, 113, 0.55)`), Mint (`rgba(167, 243, 208, 0.50)`), Peach (`rgba(253, 186, 186, 0.50)`).
  - Status colors: Success (`#1F6B3B`), Warning (`#8F530B`), Danger (`#B83A3A`).

## Typography & Browser Details
- **Font:** `Kalam` (`400`, `700`) with `Patrick Hand` fallback across headings, body text, buttons, cards, and navigator tiles (`0.02em` letter-spacing).
- **Aligned Numbers:** `.tabular-nums` keeps timers, scores, question counters, file size gauges, and navigator tiles aligned cleanly.
- **Browser Polish:** Text selection (`::selection`), text cursor (`caret-color`), scrollbars, keyboard focus rings (`:focus-visible`), and link underlines all use the paper-and-ink color tokens.

## Layout & Responsive Breakpoints
- Single dot-grid sheet container (`max-width: 1140px`, `border-radius: 2px 6px 6px 2px` with subtle spine shadow) and a 6-step top progress bar (`Method → Upload → Customize → Generate → Study → Results`).
- **Desktop (`> 960px`):** Two-column Customize and Quiz layouts (with a sticky Question Navigator and mode legend), plus a centered `740px` Upload sheet.
- **Tablet (`<= 960px`):** Single-column stacked layout with a 2-column summary strip.
- **Mobile (`<= 640px`):** Single-column controls, compact 6-step bar fitting within `390px`, `44px`-friendly tap targets, and tighter notebook padding.
- **Print (`@media print`):** Hides navigation and buttons and formats results cleanly on white (`#FFFFFF`) for Save-as-PDF.

## Key UI Components
- **Logo (`public/favicon.svg`):** Ballpoint Blue (`#1F497D`) tile with a handwritten cream (`#FDFBF7`) `A` and yellow highlighter (`#FDEB71`) crossbar.
- **3D Flipping Flashcards:** Ruled index cards with a flip animation (falls back to a simple fade when `prefers-reduced-motion` is enabled).
- **Difficulty & Skill Tags:** Questions are tagged by thinking skill (`Remember` through `Create`) and knowledge type (`Factual` through `Metacognitive`).
