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

- **Read `src/styles.css` as text in the token test** (`readFileSync`), because Vitest stubs
  stylesheet imports. [waiting] The test takes `:root` for light, and `.dark` over it for dark.
- **List `styles.css` in `forceRerunTriggers`** in `vitest.config.ts`. [check: stylesheet-rerun] A token change then
  reruns the token test under a related-files run.
- **Use `@axe-core/playwright` for the browser check**, with
  `.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'])`. [check: accessibility-check, accessibility-axe] Run it
  from an `AfterStep` hook in the shared steps file, when the step's `keywordType` is
  `'Outcome'` or the step is the scenario's last.
- **Track every page the scenario opens with an auto fixture.** [check: accessibility-opened-pages; waiting] It wraps
  `browser.newContext` to see the contexts a step opens, and to mark one opened with
  `javaScriptEnabled: false`. The check skips that context's pages with a
  `test.info().annotations` entry.
- **In each check:** [check: accessibility-page-state; waiting]
  - switch the theme the way the app's toggle does (the theme cookie and the `.dark` class)
  - hold transitions still with a constructed stylesheet, so no color is read mid-fade
  - set the viewport to 390×844 for a wider page
  - put the theme, the viewport, and the focus back
- **Skip a page whose browser context has scripts turned off**, and have the test record the skip. [check: accessibility-no-script] The
  checker runs inside the page. Another scenario checks the same page with scripts on.

## 2. Worker databases in Vitest

- **Migrate the worker databases once, in Vitest's `globalSetup`.** [check: migrate-once] It creates and
  migrates the databases for worker ids 1 to `maxWorkers`. It hands the list to the
  workers with `project.provide`, and they read it with `inject`.
- **A setup file (`setupFiles`) loads only the database driver and the per-file work.** [waiting] It
  migrates a database only when the list lacks it. Vitest 4 starts a process for every test
  file, so a setup file runs once per file.

## 3. Playwright workers

- **Give each Playwright worker its own database and app server.** [waiting] `workers` can then be
  raised without scenarios sharing state. The config:
  - derives each worker's database name from the worktree and the worker's parallel index
  - takes the worker's port, at the same index, from the run of ports the worktree
    recorded ([§1 of the `test-harness`
    reference](CODING_STANDARDS.test-harness.md#1-ports))
  - provisions the databases before the run
  - starts one server per worker
- **`workers: 1` against one shared server is acceptable only while the full suite takes
  under five minutes.** [waiting]
