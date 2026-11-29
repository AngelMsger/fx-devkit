// Inspect and project workspace-context guide regions into member repositories.
// Dirty checkouts are skipped by default so user work is never mixed with
// generated pointer updates unless explicitly requested.

import path from 'node:path';

import {
  planRepoContextDocument,
  REPO_GUIDE,
  repoContextPolicyOf,
  type CoveredRepoContextPolicy,
  type RepoContextStatus,
} from '../../domain/docs/repo-context.js';
import {
  asDevkitError,
  DevkitError,
  toEnvelope,
  withPartialResult,
  type ErrorEnvelope,
} from '../../domain/errors.js';
import type { ResolvedRepo } from '../../domain/manifest/local.js';
import type { EffectOutcome } from '../../domain/outcome.js';
import { isLostWrite } from '../../domain/projection.js';
import type { ProjectionSnapshot } from '../../ports/projection.js';
import { documentConflict } from '../docs/rendered.js';
import { assertWritable, type WritePosture } from '../safety/posture.js';
import type { WorkspaceDeps } from '../workspace/deps.js';
import { workspaceCommand } from '../workspace/guidance.js';
import { findRepo, inspectDisk, urlsFor } from '../workspace/inspect.js';

export type RepoContextRowStatus =
  RepoContextStatus | 'uncloned' | 'excluded' | 'disabled' | 'unverified';

export interface RepoContextRow {
  readonly repo: string;
  readonly path: string;
  readonly profile: string | null;
  readonly status: RepoContextRowStatus;
  readonly action: 'created' | 'updated' | 'unchanged' | 'skipped_dirty' | 'skipped';
  readonly result: EffectOutcome;
  readonly dirty: boolean | null;
  readonly failure?: ErrorEnvelope['error'];
}

export interface RepoContextSummary {
  readonly current: number;
  readonly created: number;
  readonly updated: number;
  readonly skipped_dirty: number;
  readonly uncloned: number;
  readonly excluded: number;
  readonly malformed: number;
  readonly stale: number;
}

export interface RepoContextOutput {
  readonly enabled: boolean;
  readonly hub: { readonly name: string; readonly url: string } | null;
  readonly items: readonly RepoContextRow[];
  readonly summary: RepoContextSummary;
}

export interface RepoContextInput {
  readonly repos?: readonly string[] | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly check: boolean;
  readonly dryRun: boolean;
  readonly includeDirty: boolean;
  readonly posture: WritePosture;
}

interface PlannedRepoContext {
  readonly row: RepoContextRow;
  readonly before?: ProjectionSnapshot;
  readonly nextText?: string;
}

const STALE_STATUSES: ReadonlySet<RepoContextRowStatus> = new Set([
  'missing_file',
  'missing_region',
  'outdated',
  'malformed',
  'unverified',
]);

export class RepoContext {
  constructor(private readonly deps: WorkspaceDeps) {}

  async execute(input: RepoContextInput): Promise<RepoContextOutput> {
    if (!input.check && !input.dryRun) assertWritable(input.posture, 'repo context');
    const context = this.deps.ctx.manifest.workspace.result.doc.context;
    if (context === undefined || !context.enabled) return this.disabledOutput();

    const hub = { name: context.hub.name, url: context.hub.url };
    const targets = this.selectRepos(input.repos, input.tags);
    const planned = await Promise.all(
      targets.map((repo) => this.planOne(repo, input.includeDirty)),
    );
    const items = planned.map((entry) => entry.row);
    const output = outputOf(hub, items);

    if (input.check) return this.verifyClean(output);
    this.reportSkippedDirty(items);
    if (input.dryRun) return output;

    return this.applyPlanned(hub, planned, items);
  }

  private disabledOutput(): RepoContextOutput {
    this.deps.reporter.notice({
      code: 'REPO_CONTEXT_DISABLED',
      message: 'manifest/workspace.yaml does not enable repository context projection',
      nextSteps: ['Add a `context:` block to manifest/workspace.yaml, then retry.'],
    });
    return { enabled: false, hub: null, items: [], summary: summarize([]) };
  }

  private verifyClean(output: RepoContextOutput): RepoContextOutput {
    const stale = output.items.filter((row) => STALE_STATUSES.has(row.status));
    if (stale.length === 0) return output;
    throw withPartialResult(
      new DevkitError(
        'conflict',
        'REPO_CONTEXT_STALE',
        `${stale.map((row) => row.repo).join(', ')} workspace-context guide${stale.length === 1 ? ' differs' : 's differ'} from the manifest`,
        {
          hint: 'Repository AGENTS.md workspace-context regions are missing, outdated or malformed.',
          nextSteps: [
            workspaceCommand(this.deps, 'repo', 'context', '--dry-run'),
            workspaceCommand(this.deps, 'repo', 'context'),
          ],
        },
      ),
      output,
    );
  }

  private reportSkippedDirty(items: readonly RepoContextRow[]): void {
    const dirtySkipped = items.filter((row) => row.action === 'skipped_dirty');
    if (dirtySkipped.length === 0) return;
    this.deps.reporter.notice({
      code: 'REPO_CONTEXT_DIRTY_SKIPPED',
      message: `Skipped uncommitted repositories: ${dirtySkipped.map((row) => row.repo).join(', ')}`,
      nextSteps: [workspaceCommand(this.deps, 'repo', 'context', '--include-dirty', '--dry-run')],
    });
  }

  private async applyPlanned(
    hub: { readonly name: string; readonly url: string },
    planned: readonly PlannedRepoContext[],
    items: readonly RepoContextRow[],
  ): Promise<RepoContextOutput> {
    const malformed = items.filter((row) => row.status === 'malformed');
    const unverified = items.filter((row) => row.status === 'unverified');
    if (unverified.length > 0) {
      throw withPartialResult(
        new DevkitError(
          'conflict',
          'REPO_CONTEXT_UNVERIFIED',
          'Cannot verify checkout identity or read the guide for ' +
            unverified.map((row) => row.repo).join(', '),
          {
            nextSteps: [
              'Inspect the listed checkout paths, upstream remotes and permissions, then retry.',
            ],
          },
        ),
        outputOf(hub, items),
      );
    }
    const writable = planned.filter(
      (entry) =>
        (entry.row.action === 'created' || entry.row.action === 'updated') &&
        entry.nextText !== undefined &&
        entry.before !== undefined,
    );
    if (writable.length === 0 && malformed.length === 0) return outputOf(hub, items);

    if (malformed.length > 0 && writable.length === 0) {
      throw withPartialResult(malformedError(malformed), outputOf(hub, items));
    }

    const applied = [...items];
    for (const entry of writable) {
      const index = planned.indexOf(entry);
      try {
        const result = await this.deps.projections.write({
          root: this.deps.ctx.root,
          relative: path.relative(this.deps.ctx.root, entry.row.path),
          before: entry.before!,
          text: entry.nextText!,
        });
        if (isLostWrite(result)) throw documentConflict(entry.row.path);
        applied[index] = {
          ...entry.row,
          status: 'current',
          result: result === 'written' ? 'done' : 'skipped',
        };
      } catch (error) {
        markFailed(applied, index, error);
        throw withPartialResult(error, outputOf(hub, applied));
      }
    }

    const finalOutput = outputOf(hub, applied);
    if (malformed.length > 0) throw withPartialResult(malformedError(malformed), finalOutput);
    return finalOutput;
  }

  private selectRepos(
    names: readonly string[] | undefined,
    tags: readonly string[] | undefined,
  ): readonly ResolvedRepo[] {
    const base =
      names !== undefined && names.length > 0
        ? Array.from(new Set(names), (name) => findRepo(this.deps, name))
        : this.deps.ctx.workspace.repos.filter((repo) => repo.origin === 'shared');
    if (tags === undefined || tags.length === 0) return base;
    const wanted = new Set(tags);
    return base.filter((repo) => repo.tags.some((tag) => wanted.has(tag)));
  }

  private async planOne(repo: ResolvedRepo, includeDirty: boolean): Promise<PlannedRepoContext> {
    const workspace = this.deps.ctx.manifest.workspace.result.doc;
    const repoDir = path.resolve(this.deps.ctx.root, repo.path);
    const guidePath = path.join(repoDir, REPO_GUIDE);
    const policy = repoContextPolicyOf(workspace, repo.name);
    if (repo.origin !== 'shared') return skippedEntry(repo.name, guidePath, undefined, 'excluded');
    if (!policy.covered) return skippedEntry(repo.name, guidePath, policy.profile, policy.reason);
    try {
      const disk = await inspectDisk(this.deps, repo);
      if (disk.kind === 'absent')
        return skippedEntry(repo.name, guidePath, policy.profile, 'uncloned');
      const expected = urlsFor(this.deps, repo, undefined).upstream;
      if (
        disk.kind !== 'checkout' ||
        !expected ||
        (disk.remotes['upstream'] ?? disk.remotes['origin']) !== expected
      ) {
        return skippedEntry(repo.name, guidePath, policy.profile, 'unverified');
      }
      const before = await this.deps.projections.read({
        root: this.deps.ctx.root,
        relative: path.relative(this.deps.ctx.root, guidePath),
      });
      return this.planGuide(
        repo.name,
        guidePath,
        policy,
        includeDirty,
        disk.state.dirty || disk.state.untracked > 0,
        before,
      );
    } catch (error) {
      const entry = skippedEntry(repo.name, guidePath, policy.profile, 'unverified');
      return { row: { ...entry.row, failure: toEnvelope(asDevkitError(error)).error } };
    }
  }

  private planGuide(
    repoName: string,
    guidePath: string,
    policy: CoveredRepoContextPolicy,
    includeDirty: boolean,
    dirty: boolean,
    before: ProjectionSnapshot,
  ): PlannedRepoContext {
    const profile = policy.profile ?? null;
    if (before.kind === 'foreign') {
      return {
        row: {
          repo: repoName,
          path: guidePath,
          profile,
          status: 'malformed',
          action: 'skipped',
          result: 'skipped',
          dirty,
          failure: toEnvelope(documentConflict(guidePath)).error,
        },
      };
    }
    return buildPlanRow({ repoName, guidePath, profile, dirty, includeDirty, before, policy });
  }
}

function skippedEntry(
  repo: string,
  guidePath: string,
  profile: string | undefined,
  status: 'excluded' | 'disabled' | 'uncloned' | 'unverified',
): PlannedRepoContext {
  return {
    row: {
      repo,
      path: guidePath,
      profile: profile ?? null,
      status,
      action: 'skipped',
      result: 'skipped',
      dirty: null,
    },
  };
}

function buildPlanRow(input: {
  readonly repoName: string;
  readonly guidePath: string;
  readonly profile: string | null;
  readonly dirty: boolean | null;
  readonly includeDirty: boolean;
  readonly before: ProjectionSnapshot;
  readonly policy: CoveredRepoContextPolicy;
}): PlannedRepoContext {
  const { repoName, guidePath, profile, dirty, includeDirty, before, policy } = input;
  const plan = planRepoContextDocument(before.text ?? undefined, policy);
  const base = { repo: repoName, path: guidePath, profile, dirty };
  if (plan.status === 'current') {
    return { row: { ...base, status: 'current', action: 'unchanged', result: 'skipped' } };
  }
  if (plan.status === 'malformed') {
    const failure = plan.error === undefined ? undefined : toEnvelope(plan.error).error;
    return {
      row: {
        ...base,
        status: 'malformed',
        action: 'skipped',
        result: 'skipped',
        ...(failure === undefined ? {} : { failure }),
      },
    };
  }
  if (dirty === true && !includeDirty) {
    return { row: { ...base, status: plan.status, action: 'skipped_dirty', result: 'skipped' } };
  }
  return {
    row: {
      ...base,
      status: plan.status,
      action: plan.status === 'missing_file' ? 'created' : 'updated',
      result: 'planned',
    },
    before,
    ...(plan.nextText === null ? {} : { nextText: plan.nextText }),
  };
}

function markFailed(applied: RepoContextRow[], index: number, error: unknown): void {
  const failure = toEnvelope(asDevkitError(error)).error;
  applied[index] = { ...applied[index]!, result: 'failed', failure };
  for (let i = index + 1; i < applied.length; i++) {
    const pendingRow = applied[i]!;
    if (pendingRow.result === 'planned') applied[i] = { ...pendingRow, result: 'not_started' };
  }
}

function outputOf(
  hub: { readonly name: string; readonly url: string },
  items: readonly RepoContextRow[],
): RepoContextOutput {
  return { enabled: true, hub, items, summary: summarize(items) };
}

function malformedError(rows: readonly RepoContextRow[]): DevkitError {
  return new DevkitError(
    'conflict',
    'DOCS_REGIONS_INVALID',
    `Ambiguous or unsafe workspace-context guide in ${rows.map((row) => row.repo).join(', ')}`,
    {
      hint: 'Nested, duplicate, unclosed markers or non-regular guide paths are preserved rather than rewritten.',
      nextSteps: ['Repair the markers in the reported AGENTS.md files, then retry.'],
    },
  );
}

function summarize(items: readonly RepoContextRow[]): RepoContextSummary {
  return {
    current: items.filter((row) => row.status === 'current').length,
    created: items.filter((row) => row.action === 'created' && row.result === 'done').length,
    updated: items.filter((row) => row.action === 'updated' && row.result === 'done').length,
    skipped_dirty: items.filter((row) => row.action === 'skipped_dirty').length,
    uncloned: items.filter((row) => row.status === 'uncloned').length,
    excluded: items.filter((row) => row.status === 'excluded').length,
    malformed: items.filter((row) => row.status === 'malformed').length,
    stale: items.filter((row) => STALE_STATUSES.has(row.status)).length,
  };
}
