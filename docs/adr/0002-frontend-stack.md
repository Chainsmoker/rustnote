# 0002 — Frontend stack

- Status: Accepted
- Date: 2026-12-16

## Decision

- React 19 + Vite 8 + TypeScript (strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`).
- **React Router 8** (data router: `createBrowserRouter`, route `handle` for breadcrumbs) rather
  than TanStack Router: smaller conceptual surface for a client-only SPA; no SSR.
- Tailwind CSS 4 via `@tailwindcss/vite`, mapped to semantic CSS variables (`packages/ui`).
  Feature code never uses theme hex values.
- Lucide icons. No shadcn/ui or Radix yet: the only overlays (command palette, mobile drawer) use
  the native `<dialog>` element, which provides modality, focus containment and Esc handling
  without a dependency. Adopt Radix primitives when menus/popovers/tooltips need them.
- No TanStack Query or Zustand yet: there is no asynchronous data layer beyond one runtime-info
  call. Add TanStack Query with Phase 1 persistence.
- Fonts: system stack with Inter if installed locally; no bundled or remote fonts.
- Testing: Vitest + Testing Library (jsdom), Playwright (desktop and mobile Chromium) with
  `@axe-core/playwright` for WCAG 2.2 AA checks in both themes.
- Lint/format: ESLint (typescript-eslint strict, react-hooks, jsx-a11y strict) and Prettier.
- Theme: `system` default, explicit `light`/`dark` persisted in `localStorage`; applied before first
  paint by an external `theme-init.js` so the CSP needs no `'unsafe-inline'`.
- Localization: English UI strings live in components for now; an i18n layer is introduced before
  the first translation (Spanish). Strings avoid concatenation to ease extraction.

## Consequences

- Main bundle ≈ 112 KB gzip (measured, Phase 0); Tauri glue is a separate lazy chunk.
- Native `<dialog>` requires a small jsdom polyfill in unit tests (`src/test/setup.ts`).
