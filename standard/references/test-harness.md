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

- On a Linux runner, keep every port a test binds below 32768, out of the kernel's range
  for outgoing connections (32768 to 60999), or reserve the band before anything boots
  (`sysctl net.ipv4.ip_local_reserved_ports`); a port in that range can already be taken
  by an outgoing connection.
- **When the derived port is taken, claim the next free one in the project's block**,
  the range of ports the project reserves. Taken means recorded by another live
  worktree or bound by another process. Where each test worker has its own server,
  claim a run of ports, one per worker. Why: two worktree names can hash to the same
  port.
- **Record the port on the worktree's first start, derived or claimed, and read the
  record on every later start.** Choose it under a lock in the shared git directory,
  so two worktrees starting at once cannot take the same port, and record it in the
  worktree's own git directory, which `git worktree remove` deletes. Why: a worktree
  keeps its port while it is stopped.
- **When another process holds the recorded port, the start fails and names the
  port.** Why: a server that moves by itself leaves tests and open pages pointing at
  whatever holds the old port.

## 2. Pruning test databases

- The test setup prunes every family whose worktree is gone **or stale**: no longer
  registered with git, or registered but clean with its work merged into the trunk (HEAD
  reachable from the trunk, or its pull request merged, since a squash merge leaves HEAD
  unreachable). Registered alone is not alive: a finished agent worktree stays
  registered indefinitely, and its databases leak with it. A database with live
  connections is never dropped.
- The in-repo prune runs only when that repository's tests run, so a shared
  development host also runs a host-level reaper keyed on the same scheme. It is a
  backstop for repositories nobody is testing, not a substitute for the prune.
