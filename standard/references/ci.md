---
name: ci
title: CI lanes and jobs
summary: How the push lane fits in one job, how the required check is named so a skipped job cannot pass for it, what an unrelated label does, the areas a change can skip, and how shards share a build and a dependency cache. Read it when a change adds, splits, names, or reorders a CI job, or touches a label, an area, a shard, or a cache.
---

# CI lanes and jobs

The mechanics behind the core's [§12.1 Continuous integration and
deploys](CODING_STANDARDS.md#121-continuous-integration-and-deploys). The core states
the lanes, the merge rules, and the rules for secrets and deploys. This file states how
to build the workflow.

## 1. The push lane is one job by default

This section describes the one-job lane. [note] The trial that gives the browser step a job of its
own, and the last job that reports the required check for it, are in
[§12.1](CODING_STANDARDS.md#121-continuous-integration-and-deploys).

One job costs less than several: [note]

- **On GitHub**, each job is billed rounded up to a whole minute, and every job repeats the
  runner start, checkout, and install. Split push lanes billed 7 to 8 minutes for 2 to 3
  minutes of checks. The same lanes in one job billed 4.
- **On a self-hosted pool**, each job also takes a runner slot and waits in the queue again.
- **On a CI service with a single runner**, every pipeline, the deploy included, is one job.

The push lane's job: [waiting]

- runs each check as a named step that a failed earlier check does not stop
- starts slow setup, such as a browser install, in the background while the fast checks run
- reports the required check itself, named by an expression from the first job, with no gate
  job after it

Add a job to a run only for work that runs beside it, such as a shard of the full suite. [waiting]

## 2. The names of the checks

- **On a push run of a code change, report the same last job under another name** (such as
  `push-ok`). [check: ci-ready-mark; waiting] It is green when the push jobs passed. The pull request then waits for the
  required check without a failure on every push, and a red check always means something
  failed.
- **Where the lane is one job, name it by an expression. Do not split it in two.** [waiting] A required
  job that is skipped counts as passing.
- **Check a push run's check names again after changing them.** [judgment: outside] GitHub shows a skipped job
  under its raw `name:` expression, which is not the required check's name. This is
  undocumented.
- **The full run may skip the checks that a passed push run ran on the same merge tree.** [waiting]

## 3. Labels

GitHub cannot filter the `labeled` trigger by label name, so any label starts a run. [note] The pull
request's cancel-in-progress concurrency group then cancels the run in progress.

For any label other than the ready-to-merge mark, the run must: [waiting]

- skip every job, by a condition on the first job that reads the label's name
- run in a concurrency group of its own (keyed by its run id)

It then holds no runner, and the pull request keeps the checks of the run before. [note]

## 4. Areas a change can skip

The first job outputs the areas the change touches. [waiting] Each later job runs when its area is
touched. A repository may list further areas in its CI notes, each with its paths and the
reason the app suite cannot see a change to them:

| The change touches only                                  | Runs                                                                                     | Skips                                    |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------- |
| infrastructure as code (`infra/`, the deploy pipeline)    | the secret scan and that infrastructure's build or lint                                  | the app gate, builds, `@smoke`, `test:e2e` |
| the pull-request CI's own configuration                   | the secret scan and a workflow lint on a push; every lane once, on the mark              | the app gate and `@smoke` on a push      |
| a separately built service (its own folder and build)     | the secret scan, the service's own build and tests, and `@smoke` on a push; every lane on the mark | nothing on the mark                      |
| test files alone                                          | the secret scan, format, lint, typecheck, and the tier the changed tests belong to       | production builds that tier does not need |

## 5. Shards and caches

- **Share one build between the shards only when the build costs more than a job's own setup
  plus the artifact upload and download.** [judgment: outside] Otherwise each shard builds what it serves while
  its browser installs.
- **Fill the caches from a trunk workflow where the CI service scopes caches by branch**, as
  GitHub does. [waiting] There, a cache that a pull-request run saves serves only that pull request, and
  every pull request can restore the trunk's.
  - Run the workflow whenever what the cache keys hash changes (the lockfile, the build files,
    the workflow).
  - Run it on the same runner labels and architecture as the pull-request jobs, so the keys
    match.
  - A pull request's first push then restores the caches. It does not download every dependency
    and save a copy no other pull request can read.
