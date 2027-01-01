# Design

How DevPilot should look, and why. The aim is a precise engineering instrument that feels made on
purpose, like a drawing on drafting paper:

- a cool, faintly blue-grey sheet by default;
- graphite ink for text and the sidebar;
- one confident cobalt accent;
- serif page titles;
- honesty about what is verified.

It deliberately avoids the stock "AI dashboard" look (no purple, no gradients, no glow). It also avoids
the warm-cream-and-serif look that much generated design now shares; DevPilot used that look until
December 2026.

Design file (Figma): <https://www.figma.com/design/m3furE0hl3ufuNAHWvJJ3I>. Its color variables carry
this palette. The three screens use the light values with ink sidebars, and page titles are in the serif.
See "State" below.

## Rules

1. **No decoration for its own sake.** No gradients, glow, blur, glass or purple. Depth comes from
   hairline borders and one soft shadow under panels.
2. **Color has jobs.** Cobalt is for actions, links and "you are here". Green, amber and red are for
   status only (passed, needs a look, failed). Everything else is warm neutral. One more use: diff
   lines, faintly tinted green (added) and red (removed) at 10%, always with a `+` or `−` marker so
   color is never the only signal.
3. **Lists and tables, not card grids.** A set of key numbers is one bordered strip with hairline
   dividers, not separate cards.
4. **Three typefaces, each with a job.** Instrument Serif for page titles (40–44px, tracked in slightly)
   and landing headlines and figures only.
   IBM Plex Sans for the interface and for big figures (light weight). IBM Plex Mono for anything a
   developer might copy: paths, line numbers, hashes, request ids, code.
5. **The frame is ink in both themes, and the work lies on it as a sheet** with rounded corners. The sidebar is part of the frame. Text and icons, grouped (Workspace, Engineering, Admin); the
   current page is a filled row that slides to the page you choose.
6. **Say exactly what was verified.** A finding's file and lines are checked against the real diff, so
   it gets a green *location verified* tag. That does not mean the AI's reasoning is verified, and the
   interface must never imply it does.
7. **Motion explains or answers, like a precise instrument settling.** Be bold in one place: the home page's hero. See "Motion" below. Nothing moves by
   itself for long, and every movement is off when the system asks for reduced motion.
8. **Art is drawn in code and true to the product.** The illustration shows one changed line, the files that
   import it, and what a review says about it. No stock photos, no invented logos, quotes or statistics.
9. **Plain language.** Sentence case, ordinary verbs, no sparkle icons, no "AI-powered" copy.

## Tokens

`apps/web/app/globals.css` is the source of truth. Light is the default; the dark theme is a `.dark`
class on `<html>` chosen with the toggle (saved in the browser). The sidebar re-themes itself to ink
through the `.sidebar-ink` class, which redefines the same variables for everything inside it.

| Token | Light | Dark | Use |
|---|---|---|---|
| `background` | `#EEF1F4` | `#0E1115` | page (drafting paper / graphite) |
| `card` | `#FBFCFD` | `#151A1F` | panels |
| `elevated`, `muted` | `#E2E7EC` | `#1D232A` | table headers, hover, selected |
| `sidebar` | `#13171C` | `#090C0F` | sidebar |
| `foreground` | `#13171C` | `#E7EBEF` | text |
| `muted-foreground` | `#56606B` | `#97A2AE` | secondary text |
| `border` | `#D2D9E0` | `#2A323B` | hairlines |
| `border-strong` | `#778290` | `#66727F` | control borders |
| `chart-3` | `#9AA4AF` | `#66727F` | third chart series |
| `primary` | `#2A4BD7` | `#7B9BFF` | actions, links, focus |
| `primary-foreground` | `#FFFFFF` | `#0D1224` | text on primary |
| `success` | `#12693C` | `#5BC48E` | passed, verified |
| `warning` | `#8A5207` | `#E3A949` | needs a look |
| `danger` | `#B3261E` | `#F27A72` | failed, critical, destructive |

Inside the sidebar: foreground `#E7EBEF`, muted `#96A1AD`, border `#252C34`, hover and selected `#1E242B`,
primary `#8FA8FF`.

Status tags are a 12% tint of the status color behind full-color text (`components/ui/badge.tsx`).
Spacing is a 4px grid. Corner radii are 5px (tags), 8px (buttons, fields, icon squares), 12px (panels) and 16px (the sheet, the search window).
Shadows are `--shadow-panel` (panels) and `--shadow-menu` (what floats: menus, the search window).

## Screens of the app

- **The dashboard opens with what to read first.** One ink slab holds the most pressing thing with the finding itself, and a list beside it holds what
  comes next. `lib/attention.ts` decides the order by fixed rules, never a model: open serious findings, a failing default branch, a failed review,
  a change after its review, then what nobody reviewed. An empty list says that this doesn't make the changes safe to merge. One slab per screen.
- **A list is made of rows** (`components/ui/row.tsx`): a square that shows how it stands, the title, one quiet line about where it is, its status
  in a column, and what you can do. The whole row leads to its page. Buttons in rows are outlined; solid cobalt is for a page's one main action.
- **Risk is a gauge of one to three bars** (`components/risk-mark.tsx`) beside the words. Low risk is neutral, never green: a review doesn't say a change
  is safe.
- **A page about one thing has a column beside it** (`WithAside`): how it stands in big words, a few facts, and on a review the way around the page. It
  follows along on a wide window and comes first on a small one.
- **A review reads from the top down**: what to look at first (the merge brief, in ink), the findings with the most serious first, the impact, the diff.
  Each part leads to the next: a file in the brief to its worst finding, a finding to its lines in the diff, and back.
- **A tick stands for a file** (`code-reviews/reach.tsx`): one for each file that depends on the changed one, tall for tests. Past 36 the last ones fade. The
  words beside it always say the number.
- **Severity is a sign, a word and a color** (`components/severity-badge.tsx`). Critical is red, high is amber, the rest is neutral.
- **A repository opens with what the rest of its code leans on**: the files most others import, in ink. Without a map yet, the block of ink offers to make one.
- **A file's map** (`repositories/file-map.tsx`): what it uses on the left, what imports it on the right, a thread for each. Picking a neighbour draws its map.
  On a phone the sides stand under the file. Every neighbour is also in the lists below, so nothing depends on seeing the drawing.
- **A thing made in steps shows its steps** (`index-cell.tsx`): a bar and a line of words for each. An older result that is still in use is said to be older.
- **What AI drafted has one frame** (`repositories/draft-parts.tsx`) for a plan, tests and docs: the model's own confidence (never green), what to check first, the text, its
  sources, and what was not done with it.
- **An answer has its sources in the margin** (`assistant/cited-text.tsx`). Pointing at a [n], or tabbing to it, draws a thread to the lines it names, and pointing at a source
  leads back to the text. On a narrow window the sources stand below and only light up. Each [n] and each source is a link, so nothing depends on seeing the thread.
- **The question box is ink and always the same one**: large on the assistant's first page, one row at the foot of a conversation, and it travels between the two. The latest
  question goes to the top of the window with room for its answer below.
- **Search shows distance, not a score** (`code-search.tsx`): one tick for each result between the closest and the furthest, so a gap shows where the good answers end. How alike
  two texts are is no percentage of anything, so no number is shown. The code of the chosen result stands beside the list, or under its row on a small window, with its true line
  numbers and the words of the question marked. Up and down move through the list.
- **Analytics is one strip of days** (`analytics/recorder.tsx`), like the paper of a chart recorder: CI runs, AI work, AI calls and tokens above each other, one line through all
  of them, and every large figure follows the day it stands on. In each track one thing goes up from the line and the other goes down, on one scale, so nothing hangs on telling
  green from red. Weekends are shaded. The arrow keys move the line, and the same days are in a table below. Three days that stand out can be picked.
- **Roles are stairs with people on them** (`team/stairs.tsx`). Each role is a slab lying on the ones it includes, so what someone may do is everything from their step down, and
  those steps light up. Whoever is being invited is a dashed disc on the step chosen for them. What a step says comes from `ROLE_ADDS` in `lib/roles.ts` and has to match the
  checks in the API. On a small window the steps lie under each other, each a little longer.
- **A team is a row of people to press** (`team/teams.tsx`): on or off, saved at once. The audit log is grouped by day.
- **Settings show a choice before it is made.** The workspace's key carries its first letter, and the name being typed stands where people will see it: sidebar, page path,
  invitation (`settings/workspace-name.tsx`). Light and dark are two small windows of the app, drawn with each theme's own colors (`.paper`, `.dark`). Looking at a plan moves the
  marker on each gauge to that plan's limit; every gauge ends at the largest plan. The name to type before deleting turns red letter by letter.
- **Connections are cables with plugs** (`integrations/wiring.tsx`, `cable.tsx`): GitHub on one side of DevPilot, the AI providers on the other. What is missing hangs loose in
  front of its socket, beside the button that connects it. A solid cord carries the work, a dashed one waits until the first provider can't answer. On a small window the cables hang
  down instead of lying across. The blocks say everything in words, so the cables are decoration for a screen reader.
- **Every task is a slip of paper on a rail, and the chosen one a receipt** (`tasks/slips.tsx`, `receipt.tsx`). The longer a run took, the longer its slip, by the square root, so
  that one timeout doesn't flatten the rest. The rail is for the mouse: the list below has the same runs for the keyboard and screen readers. Torn edges come from `torn()`.
- **The public example is the product itself** (`components/example`): the review page's own parts, with their answers already filled in. Don't copy them for a public page. The
  question which finding is wrong shows the code right under it, so nobody has to leave the question to answer it.
- **What can't be undone asks in place** (`ConfirmButton`): the first press asks, the second does it. Escape, or moving on, takes the question back. Making someone an admin or
  owner asks too, and says what they will be able to do.
- **A failed CI run opens with its likely cause** and the log lines it rests on, in the same block of ink.
- **Ctrl+K (or ⌘K) goes anywhere** (`components/shell/command-palette.tsx`): pages, repositories and open pull requests, by typing parts of a name.
- **Loading has the shape of what comes** (`Skeleton`, `SkeletonRows`). It breathes slowly and says in words, for screen readers, what is loading.

## Motion

The idea: parts settle into place with one small overshoot, and lines connect files the way DevPilot does.

| Where | What moves |
|---|---|
| Buttons | give 3% when pressed and spring back (`.press`) |
| Pages in the app | the old page fades out, the new one rises in; the sidebar and top bar stay (`app/(app)/template.tsx`) |
| Phone menu | slides in |
| Search window | drops in by 12px |
| Risk bars, reach ticks, the ticks of a search | grow once from their foot, one after the other (`.grow-up`) |
| A part a link leads to | answers with one short tint of cobalt (`.landing-spot`) |
| What was just asked for | rises into place (`.arrive`); arrows of lists that open turn (`.opens`, `.turns`) |
| Threads of a file's map | draw themselves outwards, then one pulse follows each the way a change travels (`.map-thread`, `.map-pulse`) |
| From a [n] to its source | one thread draws itself in under 300 ms (`.cite-thread`); it goes when the page scrolls |
| The question box | travels from the first page to its place in the conversation (`composer`) |
| Sidebar marker, the line under tabs, switches (`Segmented`, `Switch`) | slide to the new choice |
| Loading shapes | breathe slowly until the content is there; the only endless loop |
| Charts | grow once, from the first day to the last; bars in a list grow from the left (`.grow-across`) |
| People on the stairs | hop to their new step when their role changes, and the others close up; a new one pops in (`useWalk`). The steps light from the lowest up |
| Plugs | go in once when the page opens, and again when something is connected (`.cable-plug`) |
| A dot along a cable | runs for as long as a sync or a test does, and once back with the answer (`.cable-flow`) |
| A provider put first | hops to the top, in the list and among the cables (`useWalk`) |
| A task's receipt | comes out line by line, then gets its stamp (`.prints`, `.stamp`) |
| The slip that is chosen | slides out of its rail (`.slip-out`) |
| Light and dark | the new theme opens as a circle from the button that was pressed (`turnTheme`); on the settings page the chosen sheet comes to the top of the pile |
| A workspace's key | its new first letter drops in (`.key-letter`) |
| The marker of a plan's limit | glides to the plan being looked at (`.limit`) |
| The line through the days | stays under the mouse; glides when a key or a button sends it somewhere |
| Home page only | the hero scene shows in 3D what one changed line touches (below); the merge brief is explained in a pinned section that scrolling plays; four worked examples turn to face you, joined by a thread that draws itself; the review score's keys drop into place; main actions lean towards the mouse; wheel scrolling is smoothed; the illustration travels to the sign-in page |

- Times and curves are variables in `globals.css` (`--time-press` 80 ms, `--time-quick` 150 ms, `--time-settle` 400 ms, `--ease-out`,
  `--ease-spring`). Use those, not new numbers.
- Animate `transform`, `scale`, `translate` and `opacity`. The exceptions use `clip-path`: the thread to a source, a receipt coming out, and the change of theme. No blur, no glow, and no endless loops except loading.
- **The page is complete without scripts and without motion.** The server sends the finished picture and all its text; scripts only take it back
  to the first step. Search engines and people with motion turned off get everything.
- Scroll effects belong on the home page. Dashboards, lists and forms stay quick and still.
- The home page uses `motion` (springs, scroll position) and `lenis` (wheel scrolling, loaded only for a mouse). Together about 12 KB more
  on the first load.
- **The hero scene** (`components/landing/hero-3d.ts`, Three.js, about 138 KB) is downloaded only once the page is quiet, and plays when it is in view:
  one line changes in `session.ts`, threads run to the four files that import it, a pulse lights each import, and the finding lands in front.
  It then rests, turns with the mouse or a finger, sends its pulses again when someone comes to it, and fans out on scroll. It draws only while
  something moves.
- **It tells what the product does, in real code.** The story is in `hero-story.ts` and its timing in `hero-timeline.ts`; tests keep the code, the
  finding and the text for screen readers in step. Matte panels, one light from the side, real shadows. No glow, haze or floating particles.
- The flat picture tells the same story. It shows first, and stays for people who turn motion off or save data, on weak devices, and when the
  graphics card can't draw 3D. A device that can't keep up gets fewer pixels.

- **One example runs through the whole home page**: the hero's change to `session.ts` (`hero-story.ts`). A new section shows it again from its own side
  instead of inventing another. Example code is said to be made up; numbers are real and come from `docs/REVIEW_SCORE.md`.
- **Solid things look alike:** ink slabs and keys have a thick lower edge, like the hero's panels. Pressing one pushes it in.
- **Demos play once when they are seen** (`landing/demo.tsx`, `.play` in `globals.css`). The server sends them finished. New ones only need `--at` and `--from`.

**Type sizes**

- Page titles: Instrument Serif at 40px (44px from small screens up), line height 1.05, tracking −1.2%.
- Landing headline: 52–72px, tracking −2%.
- Big figures: IBM Plex Sans Light at 30–40px with tabular numerals.
- Interface text: 14px (13px in dense tables); page descriptions 15px.

**Details**

- Tables and figures use tabular numerals so columns line up.
- Headings balance their lines, and paragraphs avoid a single word on the last line.
- Scrollbars are thin and drawn in the border color.
- Panels have a hairline border with a soft shadow under it.
- The primary button has a faint inner bottom edge for depth. There is no gradient.

**Contrast was computed from the values in `globals.css`.** Every text pair used in the app is at least
4.5:1: text on each surface, links, button text, and status text on its tint, in light, dark and the
sidebar. The lowest is 4.56:1 (amber on its tint, on the page). Control borders and accent marks are at least 3:1.

## State

**The app's new frame (31 December 2026).** Looked at in a headless browser with sample data, light and dark, at 1440, 1024, 390 and 360px: dashboard,
repositories, code reviews and CI lists, and the search window (also by keyboard). A single review was looked at in the same way at 1440, 1024, 390 and 360px, with
stand-in answers for the parts that come from GitHub: finished, low risk, running, not reviewed, and with the impact, the diff and the comment to post
open. A single CI run was looked at at the same widths, and so was a repository with all its tabs, with stand-in answers for its files, plans and drafts (they come from
GitHub and the AI). The other pages have the new frame, panels and buttons but keep their old layout. Not checked: a
real phone, Safari, Firefox.

**Drafting-paper palette (December 2026).** Checked by eye in the app's browser pane against a real
workspace's data:

- the landing and sign-in pages;
- the dashboard, in light and dark;
- the repositories list;
- a repository's page and its Files tab, which showed the API's "GitHub App not configured" error on that
  machine, so the file list itself was not seen.

The phone-width check was cut short because the pane itself was narrower than a phone. A script confirmed
that nothing on the dashboard is wider than the screen.

Not looked at in this palette: analytics, assistant, team, code reviews, CI, code search, settings and
integrations. They use the shared tokens and components, so they changed with them.

The earlier warm palette was checked in a headless browser with sample data: dashboard (also dark and
phone width), repositories, team and audit log, analytics, assistant, code review list and review
detail, sign-in, landing page.

| Part | Status |
|---|---|
| Tokens, fonts, light and dark themes, sidebar, page header, cards, tags, buttons, charts | in code |
| Sign-in page and landing page with illustration | in code |
| Dashboard, repositories, team, assistant, review pages | restyled through the shared tokens and components; looked at |
| CI analysis, code search, settings, integrations | restyled through the tokens; **not looked at yet** |
| Form fields | **done**: `components/ui/input.tsx` (`Input`, `Select`, `Textarea`, `Checkbox`, `Field`) draws every field with `border-strong` (3:1), a red border when `aria-invalid`, and a drawn arrow on native selects. All 24 hand-styled controls now use it |
| Loading, error and empty states | **done**: `components/ui/states.tsx` (`LoadingState`, `ErrorState` with an optional Try again, `EmptyState`). Pages no longer hand-roll their own |
| Top bar and drawer | **done**: the top bar had a blur (against rule 1) and is now solid; the phone breadcrumb keeps the page title; the phone menu takes focus when it opens and returns it on Escape; nav group names are sentence case (rule 9) |
| Figma | color variables carry the drafting-paper values: the `Color` collection holds dark, and `Color (Light)` holds light, because the plan allows one mode per collection. The dashboard, repositories and team screens use the light variables with ink sidebars. `Page title` is Instrument Serif 40/44, and `Figure` is Plex Sans Light 30/36. Still the earlier layout: no cobalt marker on the current nav row |

## Shared components

Use these instead of styling a control or a state by hand.

| Component | File | Use |
|---|---|---|
| `Input`, `Textarea`, `Select`, `Checkbox` | `components/ui/input.tsx` | every form control |
| `Field` | `components/ui/input.tsx` | label above a control, with optional hint |
| `LoadingState`, `ErrorState`, `EmptyState` | `components/ui/states.tsx` | a request running, a request failed, nothing here yet |
| `Row`, `RowLink`, `RowStatus`, `RowAction`, `IconTile` | `components/ui/row.tsx` | one line of a list |
| `Skeleton`, `SkeletonRows` | `components/ui/skeleton.tsx` | content on its way whose shape is known |
| `Avatar` | `components/ui/avatar.tsx` | initials beside a name; a small robot for bots |
| `WithAside`, `Facts`, `PageSkeleton` | `components/ui/` | a page about one thing: its layout, its small facts, its loading shape |
| `Slab` | `components/ui/slab.tsx` | the ink block; one per screen |
| `Switch` | `components/ui/switch.tsx` | something on or off that is saved at once; say On or Off beside it |
| `Suggestions` | `components/suggestions.tsx` | things to ask or search with one press, on a page that is still empty |
| `ConfirmButton` | `components/ui/confirm-button.tsx` | something that can't be undone: asks in place before doing it. `label` says what it is about when many stand in a list |
| `CopyButton` | `components/ui/copy-button.tsx` | copying a text, and saying whether it worked |
| `DraftFrame`, `CodeBox`, `TextList` | `components/repositories/draft-parts.tsx` | something AI drafted, with its sources and cautions |
| `FilePath`, `SeverityBadge` | `components/` | a path with a clear file name; how serious a finding is |
| `RiskMark` | `components/risk-mark.tsx` | a review's risk or state at a glance |
| `Button`, `Badge`, `Card`, `Pager`, `Segmented`, `SectionTabs` | `components/ui/` | as before |

## Working on a screen

Compare with the screenshot or the live page in both themes and at phone width, change layout and
classes through the shared components (`components/ui/`), keep behavior and tests, and check contrast
if you add a color.
