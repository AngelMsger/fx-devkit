// Pin a selected registry identity before a command can refresh or mutate its local resources.

import { DevkitError } from '../../domain/errors.js';
import { shellLine } from '../../domain/shell.js';
import type { Lease, Lock } from '../../ports/lock.js';
import { resolveManifestLocation } from '../manifest/locate.js';

import { assertNoWorkspaceOperation } from './health.js';
import { acquireWorkspaceOperation } from './operation.js';
import { resolveWorkspace, type Located, type ResolveInput } from './resolve.js';

// What a command writes to: the workspace it selects, or the manifest source it runs in,
// which stands for the workspace registered on that checkout.
export type WriteScope = 'workspace' | 'source';

export async function beginWorkspaceCommand(
  input: ResolveInput,
  lock: Lock,
  scope: WriteScope,
): Promise<{ lease: Lease; located: Located } | null> {
  const selected =
    scope === 'source'
      ? (await resolveManifestLocation(input)).workspace
      : await resolveWorkspace(input);
  if (!selected) return null;
  const before = (await input.config.read()).workspaces?.[selected.name];
  const lease = await acquireWorkspaceOperation(lock, selected.name);
  try {
    const after = (await input.config.read()).workspaces?.[selected.name];
    if (!after || JSON.stringify(before) !== JSON.stringify(after))
      throw new DevkitError(
        'conflict',
        'WORKSPACE_PLAN_CHANGED',
        'The workspace identity changed while waiting',
        {
          nextSteps: [
            shellLine(['fx', 'workspace', 'show', selected.name], input.commandShell),
            'Re-run the same command against the new registration.',
          ],
        },
      );
    await assertNoWorkspaceOperation(input, selected);
    return { lease, located: selected };
  } catch (error) {
    await lease.release();
    throw error;
  }
}
