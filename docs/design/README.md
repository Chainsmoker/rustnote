# Design reference

- `diseno.png` — product concept used as the sidebar and search reference for spacing, borders
  and both palettes, and as a visual-hierarchy reference for the board and inspector.
  AGENTS.md refers to it as `workspace-concept.png`.
- Tokens: `packages/ui/src/tokens.css` (semantic CSS variables, light/dark), mapped to Tailwind in
  `packages/ui/src/tailwind.css`. Sidebar colors specific to the concept live in `Sidebar.css`.
- The main canvas uses `#F9F9FD` in light mode and `#1F212B` in dark mode, sampled from the
  open areas of the concept.
- Contrast: `packages/ui/src/tokens.test.ts` enforces WCAG 2.2 AA — 4.5:1 for text on every
  surface, 3:1 for control borders and the focus ring. Phase 0 adjustments from the starting
  palette: dark `primary-hover` `#6944C8` and `border-strong` `#7A7E8C` (the first candidates failed).
- Typography: system sans (Inter if installed), 13–14px UI, 22px view headings.
- Layout: 240px sidebar by default, with a 240px minimum and up to 480px on wider screens.
  Drag the right edge or focus it and use the arrow keys. The width persists on the device.
  Below 768px, use the navigation drawer. The top bar is 56px high.
- The sidebar progress card uses the board preview's sample tasks. The footer links to Settings
  and identifies the local workspace.
- Calendar uses Monday-start weeks, month and week navigation and a temporary task inspector.
  Compact layouts show task markers on dates and an agenda below the grid.
- Boards use a centered modal dialog for creating and editing tasks (title, optional description,
  status, priority, due date, tags and delete action) instead of a right-edge drawer.
- Notes support four view modes over portable Markdown (`Blocks`, `Markdown`, `Split`, `Preview`)
  rendered safely with `react-markdown` + `remark-gfm`, a collapsible Outline panel, and clickable
  linked-project badges.
- Projects provide a portfolio view (`/projects`, grid/list with KPIs and centered create modal)
  and a per-project hub (`/projects/:projectId` with `Overview`, `Board`, `Notes`, `Files`).
  Project–note linking follows [ADR 0006](../adr/0006-projects-and-notes-linking.md): notes stay
  single-source in the Notes library, link many-to-many to projects, and notes created from a
  project default into `Notes / Projects / <Project Name>`.
- Files groups folders and preview cards in grid view. List view combines folders and files in a
  table. Clicking a file opens a fullscreen type-aware reader (image zoom/rotate, rendered Markdown
  preview/source, document zoom, filterable spreadsheet table, prev/next browsing, download) with a
  toggleable Details & Notes sidebar supporting linked workspace notes and `.md`/`.txt` notes
  (Markdown notes display their final rendered preview).
- Scrollbars use subtle, theme-aware custom styling globally via `packages/ui/src/tailwind.css`.
- The Files sample image at `apps/web/public/files-preview/alpine-lake.webp` was generated with
  the built-in ImageGen tool. Prompt follows.

  > Use case: photorealistic-natural. Asset type: sample landscape photograph displayed in a file
  > explorer. Wide 3:2 framing. A small dark timber cabin beside a still alpine lake at early dawn,
  > backed by fog-softened conifers and a rocky ridge. Muted blue-green tones, soft overcast light,
  > subtle film grain. No people, text, logos, or borders.
