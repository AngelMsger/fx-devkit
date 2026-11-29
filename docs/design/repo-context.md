# Repository context guides

Workspaces managed by `fx` derive a root `AGENTS.md` for local sessions. When a
coding agent opens one or more repositories directly—in a cloud multi-repo
environment, a single-repository checkout or a CI review—no derived root guide
exists. Optional repository context projection bridges that gap without copying
team documentation into every repository.

## Declaration and boundaries

Projection is opt-in through `context` in `manifest/workspace.yaml`. A manifest
without `context` (or with `context.enabled: false`) leaves every repository
guide untouched and adds no `doctor` findings.

`context.hub` declares the canonical manifest repository directory name (`name`),
its canonical HTTP(S) repository URL (`url`), and hub-relative entry documents (`docs`,
default `["AGENTS.md"]`). Local filesystem paths, parent-traversal doc paths,
and credentials or protected personnel content are rejected by schema validation.
Tag-scoped `context.profiles` and per-repository `repos[].context` overrides
refine `covered`, `role`, `docs`, an optional offline dependency `carrier`, and
concise standalone `invariants`. A repository whose matched profile or own
declaration sets `covered: false` is excluded, protecting public or third-party
repositories listed alongside a private manifest.

`manifest lint` reports unused profiles (`CONTEXT_PROFILE_UNUSED`), multi-tag
profile collisions (`CONTEXT_PROFILE_AMBIGUOUS`, exclusions take precedence, then the first matching tag supplies defaults), and declared
entry documents missing from the manifest source (`CONTEXT_DOC_MISSING`).

## Region ownership and discovery order

Each covered repository receives a single managed region delimited by
`<!-- fx:begin workspace-context -->` and `<!-- fx:end workspace-context -->` in
its `AGENTS.md`. Prose outside the markers is preserved verbatim. When the
region is absent from an existing `AGENTS.md`, it is inserted immediately after
the top-level `#` heading (or at the start of the file); when present, it is
replaced in place. Nested, duplicate or unclosed markers are refused with
`DOCS_REGIONS_INVALID` rather than rewritten.

The rendered region carries only stable discovery routes and high-level
invariants:

1. Sibling hub checkout (`../<hub.name>`) for cloud or local multi-repo sessions.
2. Optional bundled dependency carrier (when declared for the repository or its
   matched profile) for offline single-repository sandboxes.
3. Remote canonical hub URL and an explicit standalone alignment guardrail when
   neither local source is present.

Hub-side `ask-fx` guide templates also clarify that standalone and cloud
multi-repo sessions without `fx` read the hub guide and linked documents directly
when live environment coordinates, readiness checks or people queries are not
needed.

## Inspection and write safety

`fx sync`, `fx init`, `fx doctor --fix` and background hooks never modify files
inside business repositories.

- `fx doctor` inspects covered cloned repositories read-only under the `context`
  group. Drifted or malformed guides emit advisory warnings (`required: false`)
  and never block workspace `preparation.state`.
- `fx repo context --check` is read-only and exits 11 (`REPO_CONTEXT_STALE`)
  with the full per-repository report on stdout when any selected covered
  repository is missing, outdated or malformed.
- Projection verifies the selected checkout against the declared upstream (or a matching origin) and checks directory ancestry from the workspace root. An unreadable or unrelated checkout is reported as `unverified`, including when dirty checkouts are allowed.
- `fx repo context` previews under `--dry-run`, enforces `read_only` posture,
  skips repositories with uncommitted Git changes by default (`skipped_dirty`)
  unless `--include-dirty` is passed, and writes atomically through
  `ProjectionStore` with partial-result preservation on mid-batch failures.
