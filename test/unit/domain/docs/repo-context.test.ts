import { describe, expect, it } from 'vitest';

import {
  planRepoContextDocument,
  renderRepoContextBody,
  repoContextPolicyOf,
  WORKSPACE_CONTEXT_REGION,
} from '../../../../src/domain/docs/repo-context.js';
import { lintManifest } from '../../../../src/domain/manifest/lint.js';
import { loadWorkspace } from '../../../../src/domain/manifest/loader.js';
import type { Workspace } from '../../../../src/domain/manifest/types.js';

const cli = { cliVersion: '1.0.0' };

function workspaceOf(yaml: string): Workspace {
  return loadWorkspace(yaml, cli).doc;
}

describe('workspace context schema and policy', () => {
  it('resolves hub defaults, tag profiles, repo overrides and exclusions', () => {
    const ws = workspaceOf(
      [
        'schema_version: 2',
        'defaults: { branch: main }',
        'context:',
        '  hub:',
        '    name: example-hub',
        '    url: https://github.com/example/example-hub',
        '    docs: [AGENTS.md, docs/standards.md]',
        '  invariants:',
        '    - Keep maintained prose in English.',
        '  profiles:',
        '    cli:',
        '      role: CLI member of the example family',
        '      carrier:',
        '        name: example-kit',
        '        locate: "go list -m -f \'{{.Dir}}\' example.com/kit"',
        '        doc: docs/cli-contract.md',
        '      invariants:',
        '        - Fix shared packages in example-kit.',
        '    tool:',
        '      covered: false',
        'repos:',
        '  - { name: alpha-cli, upstream: https://github.com/example/alpha-cli.git, tags: [cli] }',
        '  - { name: custom-cli, upstream: https://github.com/example/custom-cli.git, tags: [cli], context: { role: special CLI, docs: [AGENTS.md] } }',
        '  - { name: helper-tool, upstream: https://github.com/example/helper-tool.git, tags: [cli, tool] }',
        '  - { name: external-lib, upstream: https://github.com/example/external-lib.git, context: { covered: false } }',
        '',
      ].join('\n'),
    );

    const alpha = repoContextPolicyOf(ws, 'alpha-cli');
    expect(alpha.covered).toBe(true);
    if (alpha.covered) {
      expect(alpha.profile).toBe('cli');
      expect(alpha.docs).toEqual(['AGENTS.md', 'docs/standards.md']);
      expect(alpha.carrier?.name).toBe('example-kit');
      expect(alpha.invariants).toEqual([
        'Keep maintained prose in English.',
        'Fix shared packages in example-kit.',
      ]);
      const body = renderRepoContextBody(alpha);
      expect(body).toContain('[example-hub](https://github.com/example/example-hub)');
      expect(body).toContain('**Sibling hub checkout**');
      expect(body).toContain('**Bundled dependency contract**');
      expect(body).toContain('`docs/cli-contract.md`');
      expect(body).toContain('- Keep maintained prose in English.');
    }

    const custom = repoContextPolicyOf(ws, 'custom-cli');
    expect(custom.covered).toBe(true);
    if (custom.covered) {
      expect(custom.role).toBe('special CLI');
      expect(custom.docs).toEqual(['AGENTS.md']);
    }

    expect(repoContextPolicyOf(ws, 'helper-tool')).toEqual({
      covered: false,
      reason: 'excluded',
      profile: 'tool',
    });
    expect(repoContextPolicyOf(ws, 'external-lib')).toEqual({
      covered: false,
      reason: 'excluded',
      profile: undefined,
    });
  });

  it('omits the dependency step when no carrier is declared', () => {
    const ws = workspaceOf(
      [
        'schema_version: 2',
        'defaults: { branch: main }',
        'context:',
        '  hub:',
        '    name: example-hub',
        '    url: https://github.com/example/example-hub',
        'repos:',
        '  - { name: web-app, upstream: https://github.com/example/web-app.git }',
        '',
      ].join('\n'),
    );
    const policy = repoContextPolicyOf(ws, 'web-app');
    expect(policy.covered).toBe(true);
    if (policy.covered) {
      const body = renderRepoContextBody(policy);
      expect(body).not.toContain('Bundled dependency contract');
      expect(body).toContain('1. **Sibling hub checkout**');
      expect(body).toContain('2. **Remote hub or standalone guardrail**');
    }
  });

  it('rejects local hub paths, traversal doc paths and embedded secrets', () => {
    const invalidCases = [
      [
        'schema_version: 2',
        'defaults: { branch: main }',
        'context: { hub: { name: hub, url: /Users/me/.fx/source } }',
        'repos: [{ name: a, upstream: https://github.com/example/a.git }]',
      ].join('\n'),
      [
        'schema_version: 2',
        'defaults: { branch: main }',
        'context: { hub: { name: hub, url: https://github.com/example/hub, docs: ["../secret.md"] } }',
        'repos: [{ name: a, upstream: https://github.com/example/a.git }]',
      ].join('\n'),
      [
        'schema_version: 2',
        'defaults: { branch: main }',
        'context: { hub: { name: hub, url: "https://user:pass@github.com/example/hub" } }',
        'repos: [{ name: a, upstream: https://github.com/example/a.git }]',
      ].join('\n'),
    ];
    for (const url of [
      'https://identity@example.com/org/hub',
      'https://example.com/org/hub?key=value',
      'git@example.com:org/hub',
    ]) {
      invalidCases.push(invalidCases[0]!.replace('/Users/me/.fx/source', url));
    }
    for (const yaml of invalidCases) {
      const loaded = loadWorkspace(yaml, { ...cli, allowInvalid: true });
      expect(loaded.valid).toBe(false);
    }
  });

  it('lints unused and ambiguous context profiles', () => {
    const ws = workspaceOf(
      [
        'schema_version: 2',
        'defaults: { branch: main }',
        'context:',
        '  hub: { name: hub, url: https://github.com/example/hub }',
        '  profiles:',
        '    cli: { role: CLI }',
        '    extra: { role: Extra }',
        '    unused: { role: Unused }',
        'repos:',
        '  - { name: a, upstream: https://github.com/example/a.git, tags: [cli, extra] }',
        '',
      ].join('\n'),
    );
    const findings = lintManifest({ workspace: ws, providers: [] });
    expect(findings.map((f) => f.code)).toEqual([
      'CONTEXT_PROFILE_AMBIGUOUS',
      'CONTEXT_PROFILE_UNUSED',
    ]);
  });
});

describe('planRepoContextDocument', () => {
  const ws = workspaceOf(
    [
      'schema_version: 2',
      'defaults: { branch: main }',
      'context:',
      '  hub: { name: example-hub, url: https://github.com/example/example-hub }',
      'repos:',
      '  - { name: svc, upstream: https://github.com/example/svc.git }',
      '',
    ].join('\n'),
  );
  const policy = repoContextPolicyOf(ws, 'svc');
  if (!policy.covered) throw new Error('expected covered policy');

  it('creates a guide when absent, inserts after the H1 title, updates in place, and stays idempotent', () => {
    const created = planRepoContextDocument(undefined, policy);
    expect(created.status).toBe('missing_file');
    expect(created.nextText).toContain(`<!-- fx:begin ${WORKSPACE_CONTEXT_REGION} -->`);
    expect(planRepoContextDocument(created.nextText ?? undefined, policy).status).toBe('current');

    const existing = '# Agent Guide\n\nRepo-specific instructions.\n';
    const inserted = planRepoContextDocument(existing, policy);
    expect(inserted.status).toBe('missing_region');
    expect(inserted.nextText).toMatch(/^# Agent Guide\n\n<!-- fx:begin workspace-context -->/);
    expect(inserted.nextText).toContain('Repo-specific instructions.\n');
    expect(planRepoContextDocument(inserted.nextText ?? undefined, policy).status).toBe('current');

    const outdated = inserted.nextText!.replace('example-hub', 'stale-hub');
    const updated = planRepoContextDocument(outdated, policy);
    expect(updated.status).toBe('outdated');
    expect(updated.nextText).toBe(inserted.nextText);
  });

  it('reports malformed markers without proposing a rewrite', () => {
    const broken = '# Agent Guide\n\n<!-- fx:begin workspace-context -->\nunclosed\n';
    const plan = planRepoContextDocument(broken, policy);
    expect(plan.status).toBe('malformed');
    expect(plan.nextText).toBeNull();
    expect(plan.error?.code).toBe('DOCS_REGIONS_INVALID');
  });
});
