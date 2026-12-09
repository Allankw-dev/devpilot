# Design

How DevPilot should look, and why. The aim is a warm, editorial engineering tool that feels made on
purpose: paper-white by default, an ink sidebar for weight, one confident accent, and honesty about what
is verified. It deliberately avoids the stock "AI dashboard" look: no purple, no gradients, no glow.

Design file (Figma): <https://www.figma.com/design/m3furE0hl3ufuNAHWvJJ3I> (see "State" below: it shows
the earlier, monochrome direction and has not caught up with the palette on this page).

## Rules

1. **No decoration for its own sake.** No gradients, glow, blur, glass or purple. Depth comes from
   hairline borders and one soft 1px shadow under panels.
2. **Color has jobs.** Cobalt is for actions, links and "you are here". Green, amber and red are for
   status only (passed, needs a look, failed). Everything else is warm neutral. One more use: diff
   lines, faintly tinted green (added) and red (removed) at 10%, always with a `+` or `−` marker so
   color is never the only signal.
3. **Lists and tables, not card grids.** A set of key numbers is one bordered strip with hairline
   dividers, not separate cards.
4. **Three typefaces, each with a job.** Instrument Serif for page titles and landing headlines only.
   IBM Plex Sans for the interface and for big figures (light weight). IBM Plex Mono for anything a
   developer might copy: paths, line numbers, hashes, request ids, code.
5. **The sidebar is ink in both themes.** Text and icons, grouped (Workspace, Engineering, Admin); the
   current page is a filled row with a cobalt marker.
6. **Say exactly what was verified.** A finding's file and lines are checked against the real diff, so
   it gets a green *location verified* tag. That does not mean the AI's reasoning is verified, and the
   interface must never imply it does.
7. **One quiet piece of motion.** Page sections rise in over about half a second; the landing
   illustration draws its connecting line once. Both are off when the system asks for reduced motion.
8. **Art is drawn in code and true to the product.** The illustration shows a question linked to the
   lines that answer it. No stock photos, no invented logos, quotes or statistics.
9. **Plain language.** Sentence case, ordinary verbs, no sparkle icons, no "AI-powered" copy.

## Tokens

`apps/web/app/globals.css` is the source of truth. Light is the default; the dark theme is a `.dark`
class on `<html>` chosen with the toggle (saved in the browser). The sidebar re-themes itself to ink
through the `.sidebar-ink` class, which redefines the same variables for everything inside it.

| Token | Light | Dark | Use |
|---|---|---|---|
| `background` | `#F4F1EA` | `#151412` | page |
| `card` | `#FDFCF9` | `#1D1C19` | panels |
| `elevated`, `muted` | `#ECE8DF` | `#272521` | table headers, hover, selected |
| `sidebar` | `#1D1B18` | `#100F0D` | sidebar |
| `foreground` | `#1D1B18` | `#F0EDE5` | text |
| `muted-foreground` | `#6B665B` | `#A59F92` | secondary text |
| `border` | `#E0DACE` | `#34312B` | hairlines |
| `border-strong`, `chart-3` | `#8C8576` | `#726B5D` | control borders, third series |
| `primary` | `#2A4BD7` | `#7B9BFF` | actions, links, focus |
| `primary-foreground` | `#FFFFFF` | `#0D1224` | text on primary |
| `success` | `#167040` | `#5BC48E` | passed, verified |
| `warning` | `#94590A` | `#E3A949` | needs a look |
| `danger` | `#B3261E` | `#F27A72` | failed, critical, destructive |

Inside the sidebar: foreground `#EFEBE3`, muted `#A8A194`, border `#34312B`, hover and selected `#2A2824`,
primary `#8FA8FF`.

Status tags are a 12% tint of the status color behind full-color text (`components/ui/badge.tsx`).
Spacing is a 4px grid; corner radii are 4, 6 and 8px. Titles use Instrument Serif 36px; the interface
text size is 14px (13px in dense tables).

**Contrast was computed.** Every text pair used in the app (text on each surface, links, button text,
status text on its tint, in light, dark and the sidebar) is at least 4.5:1, and control borders and
accent marks are at least 3:1.

## State

Checked by eye in a real headless browser, with sample data, in the light theme unless noted: dashboard
(also dark and phone width), repositories, team and audit log, analytics, assistant, code review list and
review detail, sign-in, landing page. These are screenshots of sample data, not of your data.

| Part | Status |
|---|---|
| Tokens, fonts, light and dark themes, sidebar, page header, cards, tags, buttons, charts | in code |
| Sign-in page and landing page with illustration | in code |
| Dashboard, repositories, team, assistant, review pages | restyled through the shared tokens and components; looked at |
| CI analysis, code search, settings, integrations, analytics details | restyled through the tokens; **not looked at yet** |
| Form fields | **done**: `components/ui/input.tsx` (`Input`, `Select`, `Textarea`, `Checkbox`, `Field`) draws every field with `border-strong` (3:1), a red border when `aria-invalid`, and a drawn arrow on native selects. All 24 hand-styled controls now use it |
| Loading, error and empty states | **done**: `components/ui/states.tsx` (`LoadingState`, `ErrorState` with an optional Try again, `EmptyState`). Pages no longer hand-roll their own |
| Top bar and drawer | **done**: the top bar had a blur (against rule 1) and is now solid; the phone breadcrumb keeps the page title; the phone menu takes focus when it opens and returns it on Escape; nav group names are sentence case (rule 9) |
| Figma | foundations, components and three screens exist but show the **earlier monochrome direction** (no cobalt, no serif, no ink sidebar). Update it when the Figma tool allowance returns |

## Shared components

Use these instead of styling a control or a state by hand.

| Component | File | Use |
|---|---|---|
| `Input`, `Textarea`, `Select`, `Checkbox` | `components/ui/input.tsx` | every form control |
| `Field` | `components/ui/input.tsx` | label above a control, with optional hint |
| `LoadingState`, `ErrorState`, `EmptyState` | `components/ui/states.tsx` | a request running, a request failed, nothing here yet |
| `Button`, `Badge`, `Card`, `Pager`, `Segmented`, `SectionTabs` | `components/ui/` | as before |

## Working on a screen

Compare with the screenshot or the live page in both themes and at phone width, change layout and
classes through the shared components (`components/ui/`), keep behavior and tests, and check contrast
if you add a color.
