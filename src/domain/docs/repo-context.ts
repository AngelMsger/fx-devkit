// Resolve and render repository-level workspace-context guide pointers.
// The managed region carries only stable discovery routes and high-level
// invariants so member repositories stay oriented in standalone and cloud
// multi-repo sessions without duplicating hub documentation.

import { DevkitError } from '../errors.js';
import type { Repo, Workspace } from '../manifest/types.js';

import { region, upsertRegion } from './regions.js';

export const REPO_GUIDE = 'AGENTS.md';
export const WORKSPACE_CONTEXT_REGION = 'workspace-context';

export interface ContextCarrier {
  readonly name: string;
  readonly locate: string;
  readonly doc: string;
}

export interface ContextHub {
  readonly name: string;
  readonly url: string;
}

export interface CoveredRepoContextPolicy {
  readonly covered: true;
  readonly profile: string | undefined;
  readonly hub: ContextHub;
  readonly role: string;
  readonly docs: readonly string[];
  readonly carrier: ContextCarrier | undefined;
  readonly invariants: readonly string[];
}

export interface UncoveredRepoContextPolicy {
  readonly covered: false;
  readonly reason: 'disabled' | 'excluded';
  readonly profile: string | undefined;
}

export type RepoContextPolicy = CoveredRepoContextPolicy | UncoveredRepoContextPolicy;

export type RepoContextStatus =
  'current' | 'missing_file' | 'missing_region' | 'outdated' | 'malformed';

export interface RepoContextPlan {
  readonly status: RepoContextStatus;
  readonly nextText: string | null;
  readonly error?: DevkitError;
}

export function repoContextPolicyOf(workspace: Workspace, name: string): RepoContextPolicy {
  const shared = workspace.context;
  if (shared === undefined || !shared.enabled) {
    return { covered: false, reason: 'disabled', profile: undefined };
  }
  const repo = workspace.repos.find((entry) => entry.name === name);
  if (repo === undefined) {
    return { covered: false, reason: 'excluded', profile: undefined };
  }
  const matchedTag = (repo.tags ?? []).find((tag) => shared.profiles?.[tag] !== undefined);
  const profile = matchedTag === undefined ? undefined : shared.profiles?.[matchedTag];
  const own: Repo['context'] = repo.context;
  const excludedTag = repo.tags?.find((tag) => shared.profiles?.[tag]?.covered === false);
  const covered = own?.covered ?? excludedTag === undefined;
  if (!covered) {
    return { covered: false, reason: 'excluded', profile: excludedTag ?? matchedTag };
  }
  const docs = unique(own?.docs ?? profile?.docs ?? shared.hub.docs ?? [REPO_GUIDE]);
  const invariants = unique([
    ...(shared.invariants ?? []),
    ...(profile?.invariants ?? []),
    ...(own?.invariants ?? []),
  ]);
  return {
    covered: true,
    profile: matchedTag,
    hub: { name: shared.hub.name, url: shared.hub.url },
    role: own?.role ?? profile?.role ?? `member of the \`${shared.hub.name}\` workspace`,
    docs,
    carrier: own?.carrier ?? profile?.carrier,
    invariants,
  };
}

function codeSpan(text: string): string {
  const runs = Array.from(text.matchAll(/`+/g), (run) => run[0].length);
  if (runs.length === 0) return '`' + text + '`';
  const fence = '`'.repeat(Math.max(...runs) + 1);
  return fence + ' ' + text + ' ' + fence;
}

export function renderRepoContextBody(policy: CoveredRepoContextPolicy): string {
  const docList = policy.docs.map((doc) => `\`${doc}\``).join(', ');
  const lines: string[] = [
    '## Workspace context',
    '',
    `This repository is a ${policy.role}.`,
    `Canonical workspace hub: [${policy.hub.name}](${policy.hub.url}).`,
    '',
    'If no parent workspace `AGENTS.md` (marked `fx:derived`) is active in this session, discover workspace rules in order:',
    '',
  ];
  let step = 1;
  lines.push(
    `${step}. **Sibling hub checkout** (cloud or multi-repo workspace): if \`${policy.hub.name}\` is mounted alongside this repository (for example \`../${policy.hub.name}\`), read ${docList} directly from it. If mounted under another name, identify the hub by its Git remote.`,
  );
  step += 1;
  if (policy.carrier !== undefined) {
    lines.push(
      `${step}. **Bundled dependency contract** (offline standalone fallback): resolve \`${policy.carrier.name}\` (${codeSpan(policy.carrier.locate)}) and read \`${policy.carrier.doc}\` if present. If the pinned version or local cache lacks that file, continue to the next step.`,
    );
    step += 1;
  }
  lines.push(
    `${step}. **Remote hub or standalone guardrail**: if the local rules are unavailable and network or code-host access is available, consult [${policy.hub.name}](${policy.hub.url}) (${docList}) before changing cross-repository contracts; when working offline without sibling repositories, report any unverified cross-repository alignment scope in the handoff.`,
  );
  if (policy.invariants.length > 0) {
    lines.push('', 'Standalone invariants:');
    for (const item of policy.invariants) lines.push(`- ${item}`);
  }
  return lines.join('\n');
}

export function planRepoContextDocument(
  current: string | undefined,
  policy: CoveredRepoContextPolicy,
): RepoContextPlan {
  const body = renderRepoContextBody(policy);
  if (current === undefined) {
    return {
      status: 'missing_file',
      nextText: `# Agent Guide\n\n${region(WORKSPACE_CONTEXT_REGION, body)}\n`,
    };
  }
  try {
    const result = upsertRegion(current, WORKSPACE_CONTEXT_REGION, body, 'after-title');
    if (result.state === 'unchanged') return { status: 'current', nextText: null };
    return {
      status: result.state === 'inserted' ? 'missing_region' : 'outdated',
      nextText: result.text,
    };
  } catch (error) {
    if (error instanceof DevkitError && error.code === 'DOCS_REGIONS_INVALID') {
      return { status: 'malformed', nextText: null, error };
    }
    throw error;
  }
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}
