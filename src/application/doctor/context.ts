// Read-only drift check for repository-level workspace-context guides.
// Findings are advisory and never modify business checkouts or block preparation.

import { RepoContext } from '../repo/context.js';
import type { WorkspaceDeps } from '../workspace/deps.js';
import { workspaceCommand } from '../workspace/guidance.js';

import { finding, type Finding } from './types.js';

const DRIFT_MESSAGE: Readonly<Record<string, string>> = {
  unverified: 'Cannot verify the checkout identity or inspect its guide',
  missing_file: 'AGENTS.md is missing its workspace-context guide',
  missing_region: 'AGENTS.md has no workspace-context region',
  outdated: 'AGENTS.md workspace-context region differs from the manifest',
  malformed: 'AGENTS.md has ambiguous or unsafe workspace-context markers',
};

export async function checkRepoContext(deps: WorkspaceDeps): Promise<Finding[]> {
  const workspace = deps.ctx.manifest.workspace.result.doc;
  if (workspace.context === undefined || !workspace.context.enabled) return [];
  const out = await new RepoContext(deps).execute({
    check: false,
    dryRun: true,
    includeDirty: true,
    posture: { readOnly: true, source: 'default' },
  });
  const covered = out.items.filter(
    (row) => row.status !== 'excluded' && row.status !== 'disabled' && row.status !== 'uncloned',
  );
  if (covered.length === 0) return [];
  const drifted = covered.filter((row) => row.status !== 'current');
  if (drifted.length === 0) {
    return [
      finding('context', 'guides', 'ok', 'every covered repository AGENTS.md matches the manifest'),
    ];
  }
  return drifted.map((row) => {
    let fix = workspaceCommand(
      deps,
      'repo',
      'context',
      row.repo,
      ...(row.dirty ? ['--include-dirty', '--dry-run'] : []),
    );
    if (row.status === 'unverified') fix = workspaceCommand(deps, 'status');
    if (row.status === 'malformed')
      fix = `Inspect the guide path and markers in ${row.path}, then ${workspaceCommand(deps, 'repo', 'context', '--check', row.repo)}`;
    return finding(
      'context',
      row.repo,
      'warn',
      row.failure?.message ??
        DRIFT_MESSAGE[row.status] ??
        'Workspace context differs from the manifest',
      { required: false, fix },
    );
  });
}
