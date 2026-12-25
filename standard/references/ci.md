---
name: ci
title: CI lanes and jobs
summary: How the push lane fits in one job, how the required check is named so a skipped job cannot pass for it, what an unrelated label does, the areas a change can skip, and how shards share a build and a dependency cache. Read it when a change adds, splits, names, or reorders a CI job, or touches a label, an area, a shard, or a cache.
---

# CI lanes and jobs

The mechanics behind the core's [§12.1 Continuous integration and
deploys](CODING_STANDARDS.md#121-continuous-integration-and-deploys). The core states
the lanes, the merge rules, and the rules for secrets and deploys; this file states how
the workflow is built.

## 1. The push lane is one job by default

This section describes the one-job lane. The trial that gives the browser step a job of its
own, and the last job that reports the required check for it, are in
[§12.1](CODING_STANDARDS.md#121-continuous-integration-and-deploys).

GitHub bills each job rounded up to a whole minute, and every job repeats the runner
start, checkout, and install: split push lanes billed 7 to 8 minutes for 2 to 3 minutes
of checks, and the same lanes folded into one job billed 4. On a self-hosted pool each
job also takes a runner slot and waits in the queue again, and on a CI service with a
single runner every pipeline, the deploy included, is one job.

The push lane's job runs each check as a named step that a failed earlier check does not
stop, starts slow setup such as a browser install in the background while the fast
checks run, and reports the required check itself, named by an expression from the first
job, with no gate job after it. A run adds a job only for work that runs beside it, such
as a shard of the full suite.

## 2. The names of the checks

A push run of a code change reports the same last job under another name (such as
`push-ok`), green when the push jobs passed, so the pull request waits for the required
check without a failure on every push, and a red check always means something failed.
Where the lane is one job, name it by an expression rather than splitting it in two: a required job that
is skipped counts as passing. GitHub shows a skipped job under its raw `name:`
expression, which is not the required check's name; this is undocumented, so check a
push run's check names again after changing them.

The full run may skip the checks that a passed push run ran on the same merge tree.

## 3. Labels

GitHub cannot filter the `labeled` trigger by label name, so any label starts a run, and
the pull request's cancel-in-progress concurrency group then cancels the run in flight.
A run for any other label skips every job, by a condition on the first job that reads
the label's name, and runs in a concurrency group of its own (keyed by its run id). It
holds no runner, and the pull request keeps the checks of the run before.

## 4. Areas a change can skip

The first job outputs the areas the change touches, and each later job runs when its
area is touched. A repository may list further areas in its CI notes, each with its
paths and the reason the app suite cannot see a change to them:

| The change touches only                                  | Runs                                                                                     | Skips                                    |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------- |
| infrastructure as code (`infra/`, the deploy pipeline)    | the secret scan and that infrastructure's build or lint                                  | the app gate, builds, `@smoke`, `test:e2e` |
| the pull-request CI's own configuration                   | the secret scan and a workflow lint on a push; every lane once, on the mark              | the app gate and `@smoke` on a push      |
| a separately built service (its own folder and build)     | the secret scan, the service's own build and tests, and `@smoke` on a push; every lane on the mark | nothing on the mark                      |
| test files alone                                          | the secret scan, format, lint, typecheck, and the tier the changed tests belong to       | production builds that tier does not need |

## 5. Shards and caches

Build what the shards serve once and share it only when the build costs more than a
job's own setup plus the artifact upload and download; otherwise each shard builds it
while its browser installs.

Where the CI service scopes caches by branch, as GitHub does, a cache that a
pull-request run saves serves only that pull request, and every pull request can restore
the trunk's. A trunk workflow fills the caches whenever what their keys hash changes
(the lockfile, the build files, the workflow), on the same runner labels and
architecture as the pull-request jobs so the keys match. A pull request's first push
then restores the caches instead of downloading every dependency and saving a copy no
other pull request can read.
