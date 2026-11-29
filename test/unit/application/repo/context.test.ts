import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { checkRepoContext } from '../../../../src/application/doctor/context.js';
import { RepoContext } from '../../../../src/application/repo/context.js';
import type { WritePosture } from '../../../../src/application/safety/posture.js';
import { harness, ROOT } from '../../../fakes/workspace.js';

const writable: WritePosture = { readOnly: false, source: 'default' };
const locked: WritePosture = { readOnly: true, source: 'env' };

const WORKSPACE_WITH_CONTEXT = [
  'schema_version: 2',
  'defaults: { branch: main }',
  'context:',
  '  hub:',
  '    name: example-hub',
  '    url: https://github.com/example/example-hub',
  '    docs: [AGENTS.md]',
  '  profiles:',
  '    cli:',
  '      role: CLI member',
  '    excluded:',
  '      covered: false',
  'repos:',
  '  - { name: clean-cli, path: src/clean-cli, upstream: https://github.com/example/clean-cli.git, tags: [cli] }',
  '  - { name: dirty-cli, path: src/dirty-cli, upstream: https://github.com/example/dirty-cli.git, tags: [cli] }',
  '  - { name: skip-tool, path: src/skip-tool, upstream: https://github.com/example/skip-tool.git, tags: [excluded] }',
  '  - { name: absent-cli, path: src/absent-cli, upstream: https://github.com/example/absent-cli.git, tags: [cli] }',
  '',
].join('\n');

describe('RepoContext', () => {
  it('returns disabled with a notice when workspace.yaml declares no context', async () => {
    const h = await harness();
    const out = await new RepoContext(h.deps).execute({
      check: false,
      dryRun: false,
      includeDirty: false,
      posture: writable,
    });
    expect(out.enabled).toBe(false);
    expect(out.items).toEqual([]);
    expect(h.reporter.notices.some((n) => n.code === 'REPO_CONTEXT_DISABLED')).toBe(true);
    expect(await checkRepoContext(h.deps)).toEqual([]);
  });

  it('skips dirty checkouts by default, enforces read-only posture, and checks drift for doctor', async () => {
    const h = await harness({ workspace: WORKSPACE_WITH_CONTEXT });
    const cleanDir = path.join(ROOT, 'src/clean-cli');
    const dirtyDir = path.join(ROOT, 'src/dirty-cli');
    const skipDir = path.join(ROOT, 'src/skip-tool');
    h.git.add(cleanDir, { remotes: { upstream: 'https://github.com/example/clean-cli.git' } });
    h.git.add(dirtyDir, {
      remotes: { origin: 'https://github.com/example/dirty-cli.git' },
      state: { branch: 'main', dirty: true, untracked: 0, ahead: 0, behind: 0 },
    });
    h.git.add(skipDir, {});
    await h.fs.writeText(path.join(cleanDir, 'AGENTS.md'), '# Clean CLI\n\nLocal rules.\n');
    await h.fs.writeText(path.join(dirtyDir, 'AGENTS.md'), '# Dirty CLI\n\nLocal rules.\n');

    await expect(
      new RepoContext(h.deps).execute({
        check: true,
        dryRun: false,
        includeDirty: false,
        posture: locked,
      }),
    ).rejects.toMatchObject({ code: 'REPO_CONTEXT_STALE' });

    const foreign = path.join(ROOT, 'src/absent-cli');
    await h.fs.ensureDir(foreign);
    const explicit = {
      repos: ['absent-cli'],
      check: false,
      dryRun: false,
      includeDirty: true,
      posture: writable,
    };
    await expect(new RepoContext(h.deps).execute(explicit)).rejects.toMatchObject({
      code: 'REPO_CONTEXT_UNVERIFIED',
    });
    h.git.add(foreign, { remotes: { upstream: 'https://github.com/example/unrelated.git' } });
    await expect(new RepoContext(h.deps).execute(explicit)).rejects.toMatchObject({
      code: 'REPO_CONTEXT_UNVERIFIED',
    });
    expect(await h.fs.exists(path.join(foreign, 'AGENTS.md'))).toBe(false);
    await h.fs.remove(foreign);

    const beforeDoctor = await checkRepoContext(h.deps);
    expect(beforeDoctor.map((f) => [f.group, f.id, f.level, f.required])).toEqual([
      ['context', 'clean-cli', 'warn', false],
      ['context', 'dirty-cli', 'warn', false],
    ]);

    await expect(
      new RepoContext(h.deps).execute({
        check: false,
        dryRun: false,
        includeDirty: false,
        posture: locked,
      }),
    ).rejects.toMatchObject({ code: 'READONLY_BLOCKED' });

    const preview = await new RepoContext(h.deps).execute({
      check: false,
      dryRun: true,
      includeDirty: false,
      posture: writable,
    });
    expect(preview.items.map((row) => [row.repo, row.status, row.action, row.result])).toEqual([
      ['clean-cli', 'missing_region', 'updated', 'planned'],
      ['dirty-cli', 'missing_region', 'skipped_dirty', 'skipped'],
      ['skip-tool', 'excluded', 'skipped', 'skipped'],
      ['absent-cli', 'uncloned', 'skipped', 'skipped'],
    ]);

    const applied = await new RepoContext(h.deps).execute({
      check: false,
      dryRun: false,
      includeDirty: false,
      posture: writable,
    });
    expect(applied.items.find((r) => r.repo === 'clean-cli')).toMatchObject({
      action: 'updated',
      result: 'done',
    });
    expect(applied.items.find((r) => r.repo === 'dirty-cli')).toMatchObject({
      action: 'skipped_dirty',
      result: 'skipped',
    });
    expect(await h.fs.readText(path.join(cleanDir, 'AGENTS.md'))).toContain(
      '<!-- fx:begin workspace-context -->',
    );
    expect(await h.fs.readText(path.join(dirtyDir, 'AGENTS.md'))).not.toContain(
      'workspace-context',
    );

    const includeDirty = await new RepoContext(h.deps).execute({
      repos: ['dirty-cli'],
      check: false,
      dryRun: false,
      includeDirty: true,
      posture: writable,
    });
    expect(includeDirty.items).toEqual([
      expect.objectContaining({ repo: 'dirty-cli', action: 'updated', result: 'done' }),
    ]);

    const checked = await new RepoContext(h.deps).execute({
      check: true,
      dryRun: false,
      includeDirty: false,
      posture: locked,
    });
    expect(checked.summary.stale).toBe(0);
    expect(await checkRepoContext(h.deps)).toEqual([
      expect.objectContaining({ group: 'context', id: 'guides', level: 'ok' }),
    ]);
  });
});
