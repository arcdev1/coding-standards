---
name: tanstack-testing
title: Test mechanics on TanStack Start
summary: How the contrast test reads the stylesheet, how the axe check hooks into playwright-bdd and switches theme and width, how Vitest migrates its worker databases once, and how each Playwright worker gets its own database and server. Read it when a change touches the contrast test, the browser accessibility check, `globalSetup`, or the Playwright config.
---

# Test mechanics on TanStack Start

The mechanics behind the `tanstack-start` rules of [§10.2
Accessibility](CODING_STANDARDS.md#102-accessibility), [§11
Testing](CODING_STANDARDS.md#11-testing), and [§11.1 End-to-end
coverage](CODING_STANDARDS.md#111-end-to-end-coverage).

## 1. Accessibility checks

- **The token test reads `src/styles.css` as text** (`readFileSync`): Vitest stubs
  stylesheet imports. It takes `:root` for light and `.dark` over it for dark, and
  `vitest.config.ts` lists `styles.css` in `forceRerunTriggers`, so a token change
  reruns it under a related-files run.
- **The browser check is `@axe-core/playwright`** with
  `.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'])`,
  run from an `AfterStep` hook in the shared steps file when the step's
  `keywordType` is `'Outcome'` or the step is the scenario's last. An auto fixture
  tracks every page the scenario opens, wrapping `browser.newContext` to see the
  contexts a step opens and to mark one opened with `javaScriptEnabled: false`, whose
  pages are skipped with a `test.info().annotations` entry. The check switches the
  theme the way the app's toggle does (the theme cookie and the `.dark` class), holds
  transitions still with a constructed stylesheet so no color is read mid-fade, sets
  the viewport to 390×844 for a wider page, and puts the theme, the viewport, and the
  focus back.
- **A page whose browser context has scripts turned off is skipped**, and the test
  records the skip. The checker runs inside the page; the same page is checked with
  scripts on in another scenario.

## 2. Worker databases in Vitest

- **Migrate the worker databases once, in Vitest's `globalSetup`.** It creates and
  migrates the databases for worker ids 1 to `maxWorkers` and hands the list to the
  workers with `project.provide`, read back with `inject`. Vitest 4 starts a process
  for every test file, so a setup file (`setupFiles`) runs once per file: it loads
  only the database driver and the per-file work, and migrates a database only when
  the list lacks it.

## 3. Playwright workers

- **One database and one app server per Playwright worker.** The config derives each
  worker's database name from the worktree and the worker's parallel index, takes its
  port from the run the worktree recorded ([§1 of the `test-harness`
  reference](CODING_STANDARDS.test-harness.md#1-ports)) at the same index, provisions
  the databases before the run, and starts one server per worker, so `workers` can be
  raised without scenarios sharing state. `workers: 1` against one shared server is
  acceptable only while the full suite takes under five minutes.
