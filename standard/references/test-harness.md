---
name: test-harness
title: Test ports and test databases
summary: Which ports a test may bind on Linux, what to do when a worktree's derived port is taken, how the port is recorded, and which test databases the prune and the host reaper remove. Read it when a change touches a test port, a test database, or the script that creates, records, or prunes one.
---

# Test ports and test databases

The mechanics behind the isolation rules of the core's [§11
Testing](CODING_STANDARDS.md#11-testing), for projects that run many worktrees on one
machine.

## 1. Ports

- **On a Linux runner, keep every port a test binds below 32768**, or reserve the band
  before anything boots (`sysctl net.ipv4.ip_local_reserved_ports`). [waiting] The kernel uses 32768
  to 60999 for outgoing connections, so an outgoing connection can already hold a port in that range.
- **When the derived port is taken, claim the next free one in the project's block**, the
  range of ports the project reserves. [waiting]
  - Taken means recorded by another live worktree or bound by another process.
  - Where each test worker has its own server, claim a run of ports, one per worker.
  - Why: two worktree names can hash to the same port.
- **Record the port on the worktree's first start, derived or claimed, and read the record
  on every later start.** [waiting]
  - Choose it under a lock in the shared git directory, so two worktrees starting at once
    cannot take the same port.
  - Record it in the worktree's own git directory, which `git worktree remove` deletes.
  - Why: a worktree keeps its port while it is stopped.
- **When another process holds the recorded port, the start fails and names the port.** [waiting]
  Why: when a server moves by itself, tests and open pages still point at whatever holds the
  old port.

## 2. Pruning test databases

- **The test setup prunes (deletes) every database family whose worktree is gone or stale.** [waiting]
  - Gone means no longer registered with git.
  - Stale means registered but clean, with its work merged into the trunk. The work is merged
    when HEAD is reachable from the trunk or when its pull request is merged, since a squash
    merge leaves HEAD unreachable.
  - Registration alone does not make a worktree live. A finished agent worktree stays
    registered indefinitely, and its unused databases stay with it.
- **Never drop a database with live connections.** [check: drop-live-database]
- **On a shared development host, also run a host-level reaper that reads the same naming
  scheme.** [judgment: people] The in-repo prune runs only when that repository's tests run. The reaper covers
  repositories nobody is testing, and does not replace the prune.
