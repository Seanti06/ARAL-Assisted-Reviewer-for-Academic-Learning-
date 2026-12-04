# Design System — ARAL

## Look & Feel
- **Theme:** Light paper-and-ink notebook workspace (`data-theme="light"`), designed to feel like studying on warm physical paper.
- **Color Palette (`public/css/app.css`):**
  - Primary page background: Crisp Notepad (`#FDFBF7` / `--surface`)
  - Header & secondary surfaces: Natural Unbleached (`#F5F1E6` / `--surface-alt`)
  - Scrollbar track / warm taupe accent: (`#E6E2D8` / `--bg`)
  - Primary text (ink): Charcoal (`#2D2D2B` / `--ink`)
  - Secondary text: Muted Graphite (`#5C5952` / `--ink-muted`) and `#6E6A61` (`--ink-subtle`)
  - Borders: `#D8D4C8` (`--border`) and `#B8B2A6` (`--border-strong`)
  - Primary accent (buttons, active tabs, focus rings): Ballpoint Blue (`#1F497D` / `--primary`, hover `#16365E`)
- **Notebook & Ruled Paper Details:**
  - **Spiral-bound cards (`.hero-preview`, `.binder-card`):** Punched binder holes (`::before`), spiral wire rings (`::after`), and a stacked-paper shadow effect.
  - **Ruled index cards (`.flashcard-face`, `.mini-fc-face`):** `#CBD7E2` horizontal lines on a `32px` grid with a `#E48F8F` vertical margin line.
  - **Highlighter & status colors:**
    - Yellow highlight: `rgba(253, 235, 113, 0.55)` (`--warning-soft`)
    - Success (mint): `#1F6B3B` text / `rgba(167, 243, 208, 0.5)` fill
    - Warning (amber): `#8F530B` text / `rgba(253, 235, 113, 0.55)` fill
    - Danger (red): `#B83A3A` text / `rgba(253, 186, 186, 0.5)` fill

## Typography
- **Font:** `Kalam` (`400`, `700`) with `Patrick Hand` fallback across headings, body copy, buttons, cards, and navigator tiles (`0.02em` letter-spacing, `17.5px` base size on desktop, `16px` on mobile).
- **Aligned Numbers:** `.tabular-nums` keeps timers, scores, question counters, file size gauges, and navigator tiles aligned.
- **Browser Polish:** Text selection, text cursor (`caret-color`), scrollbars, `:focus-visible` outlines, and link underlines all use the paper-and-ink color tokens.

## Layout & Responsive Breakpoints
- **Header & Navigation (`.app-header`):** Sticky `#F5F1E6` top bar (`64px` min-height) with the `ARAL` logo mark and 4 links (`How It Works`, `Reviewing Methods`, `FAQ`, `Feedback`), plus a collapsible 6-step progress bar (`#stepper-bar`: `1 Method → 2 Upload → 3 Customize → 4 Generate → 5 Study → 6 Results`) shown during active sessions.
- **Full-Width Page Container (`.container`):** Spans `100%` width with responsive horizontal padding (`clamp(1.25rem, 3.5vw, 3.5rem)`).
- **Desktop (`> 960px`):** Two-column landing hero (copy + interactive spiral-notebook preview), two-column FAQ & Anonymous Feedback section, two-column Customize and Quiz layouts (with a sticky Question Navigator), and a centered `740px` Upload sheet.
- **Tablet (`<= 960px`):** Single-column stacked layouts, 2-column method grid and summary metrics, and static (non-sticky) Question Navigator.
- **Small Tablet (`<= 720px`):** Stacks method catalog rows vertically.
- **Mobile (`<= 640px`):** `16px` base font, single-column controls, compact 6-step bar, full-width primary buttons, and tighter card padding.
- **Print (`@media print`):** Hides header, footer, buttons, and modals; renders `.print-study-sheet` cleanly on `#FFFFFF` with `#DCFCE7` / `#14532D` green highlighting for correct answers.

## Key UI Components
- **Brand Mark (`public/favicon.svg`):** Ballpoint Blue (`#1F497D`) tile with a handwritten cream (`#FDFBF7`) `A` and yellow highlighter (`#FDEB71`) crossbar.
- **Interactive Landing Preview (`.hero-preview`):** Lets visitors switch between all 7 reviewing formats right on the home page.
- **3D Flipping Flashcards:** Ruled index cards with a flip animation (falls back to a simple opacity swap when `prefers-reduced-motion` is enabled).
