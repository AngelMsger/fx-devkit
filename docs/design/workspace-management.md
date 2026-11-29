# Workspace identity and recovery

The personal registry owns workspace names, roots and manifest sources. Discovery
uses it without requiring a healthy manifest. `workspace list` returns a collection
with `default_workspace` and `selection_error`; `workspace show [name]` returns one
record. Records include source, manifest location, default/current-directory/selected
markers, `selection` (`explicit`, `cwd`, `default`), `registration_status` and a
structured error. `registration_status` is `available`, `root_missing`, `unprepared`,
`missing` or `invalid`: it says whether the registration can be loaded and is not a
preparation verdict. An unfinished identity operation is reported as invalid with
`WORKSPACE_OPERATION_PENDING` and recovery guidance.

Resolution prefers an explicit name, the innermost physical root containing cwd,
then a valid default. Existing registrations without a selected identity are shown
as candidates rather than prompting another initialization. An invalid default
reference has its own diagnostic and cannot be saved through `config set`.
Physical-root aliases cannot be newly registered under different names; legacy
aliases remain discoverable but implicit selection is ambiguous. Explicit selection
continues to work.

Workspace commands reject missing roots before repository synchronization. A missing
source directory is unprepared; an existing source without required workspace YAML
is missing. Recovery carries the registered identity and source and quotes paths.
`self info` always returns its global facts when configuration is readable; its
workspace record carries the same `registration_status` and error, or
`workspace_error` explains why no identity could be selected.

## Manifest discovery

Workspace registrations are the only binding store. `manifest list` projects
`workspace`, `source`, `source_dir`, `registration_status` and `error` from the
same discovery used by `workspace list`, retaining its `default_workspace` and
`selection_error` context. It covers all registrations in this FX_HOME even with
an explicit workspace selector, and never deduplicates separate source checkouts
by origin. Existing workspace output keeps its `manifest` field unchanged.

`manifest show` uses the source resolver shared by manifest inspection, edits
and source-write identity locking. It reports the source directory, associated
workspace and registered origin (null for an unregistered source), selection
provenance and document paths/presence from the canonical manifest-file inventory.
It does not parse declarations, read document contents or require a healthy
workspace. Content validation stays in `manifest validate`.

Explicit workspace selection wins (`explicit_workspace`); otherwise a nearby
source wins (`cwd_manifest`), then the containing workspace (`cwd_workspace`),
then the default (`default_workspace`). A nearby source is associated with a
registration only when its physical directory matches that registration's
managed source, not merely its origin or containing business workspace.
The resolver supplies that same identity to the write lease rather than
maintaining another source-to-workspace lookup. Source-independent schema and
explicit-input commands retain their own contracts. Repository edit previews
keep their existing target `path` and diff; no separate preview resolver is used.

## Identity operations

All operations support read-only posture and a dry-run plan. Business checkouts,
branches, uncommitted files, global packages and global Skills are preserved.

- `workspace relocate <name> <dir>` rebinds a directory already moved by the user.
  The destination must exist and the previous distinct root must be absent. Identity,
  source, personal selections and preferences are retained. Old owned project
  resources at the moved root are retired, using original hook receipt owner IDs.
  Explicit `sync --workspace <name>` recreates them at the new root.
- `workspace rebind <name> --from <source>` validates a staging source before any
  cleanup, retains a complete backup of the previous source including Git history
  and uncommitted changes, retires old project resources, then installs the source
  under the same identity. Local selection is unchanged; a later sync reports
  unmatched selections and prepares new resources. Preview validates readable local
  and stdin sources; unavailable remote contents are `pending_apply`.
- `workspace unregister <name>` retires owned project resources, archives the
  workspace's personal metadata and source, removes registration and clears its
  default if selected. It does not select an arbitrary replacement default. A missing
  root is reported as `retained_unreachable`; archived ownership evidence remains
  available. Shared resources of legacy same-root registrations are preserved,
  shared Skill links are retargeted when a unique surviving source provides them,
  and source storage still referenced by shared guides is retained.

Project cleanup uses native hook and harness ownership protocols, exact derived
guide source markers, and exact team Skill link targets. Team Skill links use the
same bounded ancestor-path checks as text projections; redirected parent directories
block cleanup, and unlink/retarget recheck the path under a projection lease. Foreign files and unrelated
native entries are preserved. Conflicted receipted resources block identity changes;
registration and recovery metadata survive for a retry. Known shared harness entries
are retained when another same-root identity has matching ownership evidence.

## Serialization and interrupted operations

Public identity-dependent writes hold `workspace-operation:<name>` before taking
workspace, hook, projection or configuration leases. Init plans and applies within
that lease; CLI mutations pin their selected identity before reloading context.
Conditional writers include `status --fetch` and the `where --probe --record`
compatibility flow; ordinary status/where queries and `manifest render --check`
remain read-only.
Global agent cleanup takes the same lease per registration and rechecks it before
retiring resources. Write posture is enforced before effectful operation leases.
Dry-run, inspection and idempotent relocation do not acquire write leases. Background
refresh retains its workspace lease and never waits on an operation lease.

Lifecycle writes additionally hold the workspace projection lease. Their personal
`workspace-operation.json` records the previous and next identities and phase before
changing resources or sources. A retry of the same command resumes the operation;
a different identity operation is rejected until recovery completes. Ordinary
workspace commands refuse an unfinished identity operation. Pending recovery
verifies that the current registry still matches its recorded phase before
resource cleanup. Registry changes are committed only after resource cleanup and
source validation/backup, and compare the current identity before writing.
Recovery backups are never overwritten on retry.

An apply failure returns partial progress with `written` describing completed effects
and `phase` naming the last successfully persisted lifecycle checkpoint. A failed
later checkpoint does not advertise an unpersisted phase. Preflight and read-only
failures have no partial result because apply has not started.

`backup` identifies an existing retained directory, including on partial failures
and resumed operations. Initial previews expose a future location separately as
`planned_backup`; no prior source means both values are null. Successful rebinds
from an absent source do not claim that a backup was created.

Repository and environment recovery commands carry the resolved workspace identity,
including selection typos, ambiguous repository aliases and coordinate lookups. They
remain valid outside the root and override a different default or `FX_WORKSPACE`.
Generated commands use the invocation's configured command shell.

Rejected source diagnostics distinguish the requested candidate from the contents
actually inspected. Local Git inspection names its committed ref; a protected managed
worktree is identified separately. Recovery repeats the source-specific initialization
or rebind preview, with its explicit name and source, rather than validating the old
registered source after a failed rebind.

Readiness and setup recovery follows the same context rule: `can`/`where` missing
environment, unpicked environment, tool installation/version/trust and login handoffs
carry the selected workspace. Doctor's workspace/tool/setup findings do too. Tool
install/update/show errors preserve the toolchain source when it came from a
workspace; standalone bundled toolchain recovery remains global. Global tool
inventory/history and self-update commands retain their global scope.
