# Cline bootstrap kit

Portable, opt-in setup material for this fork's CLI and VS Code extension.
Checking out or building Cline does not install or activate anything here.

- [`rules/`](rules/README.md): six global supplements paired with Klynt's
  non-YOLO defaults, embedded in both clients and deployed automatically on
  first run (see "Bootstrap rule deployment" below). The rules README maps
  default coverage to its source files and explains which local policies
  remain. Environment guidance is portable across hosts, containers, virtual
  machines, subsystems and remote systems.
- [Optional `/goal` team cleanup rule](goal-team-example/rules/07-goal-team-basics.md)
  for hosts with limited memory. To enable it, copy just this file to
  `~/.klynt/rules/` on the host or container running Cline. It asks workers to
  close private services and coordinators to resolve any leftovers before
  the next assignment. Shared services stay running.
- [`consult-expert/`](consult-expert/): the working stdio MCP implementation,
  regression tests, installation instructions and configuration templates.
  No credentials, task records, local installation scripts or private reports
  are included. Authentication and runtime state live outside this repository.
- [`notifications/`](notifications/): CLI completion/error and waiting-for-answer hooks, plus a Home
  Assistant webhook automation example. No YOLO support; YOLO skips CLI hooks.
- [`goal-team-example/`](goal-team-example/README.md): a sanitized, complete
  `/goal` team setup (goal file, role guides and headless runner) using a
  simulated Funko Pop shop as the example project. No host names, private paths,
  credentials or shared-service details; copy it into a project and edit the
  goal for your own work.

## Bootstrap rule deployment

The numbered `0[1-6]-*.md` supplements are no longer installed by hand. Both
clients embed the pack — generated from these sources — and manage it at
startup:

- **First run.** If `~/.klynt/rules` is absent or empty, Klynt deploys the six
  files there and records each SHA-256 in `~/.klynt/data/rules-bootstrap.json`.
- **Later releases.** Unmodified files (checksum still matches the record) are
  upgraded automatically. Files you edited, deleted, or shadowed with your own
  file are left untouched and marked skipped in the state file.
- **External packs win.** A rules directory that already holds files without
  Klynt state — your own rules or a Homebrew tap (`repack`) rule pack — is
  never overwritten or taken over.
- **Reset.** To re-take ownership, delete the changed files (or the whole
  directory) together with `rules-bootstrap.json`; the next run deploys a
  fresh pack.

Deployment is per execution environment: separate hosts, containers or
subsystems bootstrap their own homes. Do not install `rules/README.md` as
instructions; the optional goal-team cleanup rule stays a deliberate manual
copy. Use a client build containing the matching Act-prompt changes, and
reload/restart the client after changing configuration.

### Maintaining the pack

Edit the `0[1-6]-*.md` sources, then run `bun run rules:generate` from the
repository root. It refreshes `rules/manifest.json` (the checksum manifest)
and the embedded module
`sdk/packages/shared/src/storage/bootstrap-rule-pack.ts`, formatting the
generated module on the way out. The unit test
`sdk/packages/shared/src/storage/bootstrap-rule-pack.test.ts` fails when the
manifest, the embedded module and the sources drift apart, so a stale pack
cannot pass `bun run check` or the release workflow.

Follow each component's README for its independent, optional setup. Put real
configuration and secrets outside the checkout; the example files contain
placeholders only. This kit does not include a user's model/provider settings.

## Verify without live services

From the repository root, with the expert package installed in a test venv:

```sh
python -m unittest discover -s bootstrap/consult-expert/tests -v
python -m unittest discover -s bootstrap/notifications/tests -v
```

The expert suite uses a fake Codex subprocess and temporary credentials/state;
the notifier suite uses a loopback HTTP fixture. Neither calls a model or a
Home Assistant server. No Cline client rebuild is needed for this opt-in kit.
