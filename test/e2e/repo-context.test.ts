import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import { freshHome, fx, repository, tempDir } from './harness.js';

function initContextWorkspace() {
  const base = tempDir('fx-context-');
  const alpha = repository(base, 'alpha-cli', {
    'AGENTS.md': '# Alpha CLI\n\nProject-specific notes.\n',
  });
  const beta = repository(base, 'beta-cli', {
    'AGENTS.md': '# Beta CLI\n\nProject-specific notes.\n',
  });
  const tool = repository(base, 'helper-tool', {
    'AGENTS.md': '# Helper Tool\n\nIndependent rules.\n',
  });
  const source = path.join(base, 'source');
  mkdirSync(path.join(source, 'manifest'), { recursive: true });
  mkdirSync(path.join(source, 'docs'), { recursive: true });
  writeFileSync(path.join(source, 'AGENTS.md'), '# Hub Guide\n');
  writeFileSync(path.join(source, 'docs/standards.md'), '# Standards\n');
  writeFileSync(
    path.join(source, 'manifest/workspace.yaml'),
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
      '    tool:',
      '      covered: false',
      'repos:',
      `  - { name: alpha-cli, path: src/alpha-cli, upstream: '${pathToFileURL(alpha.bare).href}', tags: [cli] }`,
      `  - { name: beta-cli, path: src/beta-cli, upstream: '${pathToFileURL(beta.bare).href}', tags: [cli] }`,
      `  - { name: helper-tool, path: src/helper-tool, upstream: '${pathToFileURL(tool.bare).href}', tags: [tool] }`,
      '',
    ].join('\n'),
  );
  const env = { FX_HOME: freshHome(), FX_AGENTS: '', FX_HOOKS: '0' };
  const ws = path.join(base, 'ws');
  const run = (args: string[], cwd = base) => fx([...args, '--format', 'json'], env, cwd);
  const init = run(['init', ws, '--from', source, '--name', 'family']);
  expect(init.status, init.stderr).toBe(0);
  return { ws, source, run };
}

describe('fx repo context', () => {
  it('detects drift, preserves dirty checkouts, updates clean guides, and integrates with doctor and lint', () => {
    const { ws, source, run } = initContextWorkspace();

    const lint = run(['manifest', 'lint', '--workspace', 'family']);
    expect(lint.status, lint.stderr).toBe(0);
    expect(
      (lint.json() as { items: { code: string }[] }).items.filter((i) =>
        i.code.startsWith('CONTEXT_'),
      ),
    ).toEqual([]);

    // Dirty beta-cli before applying context updates.
    writeFileSync(path.join(ws, 'src/beta-cli/README.md'), 'uncommitted\n');

    const checkBefore = run(['repo', 'context', '--workspace', 'family', '--check']);
    expect(checkBefore.status).toBe(11);
    expect(checkBefore.error().code).toBe('REPO_CONTEXT_STALE');
    expect(checkBefore.json()).toMatchObject({
      enabled: true,
      summary: { stale: 2, excluded: 1 },
    });

    const doctorBefore = run(['doctor', '--workspace', 'family', '--details']);
    expect([0, 12], doctorBefore.stderr).toContain(doctorBefore.status);
    expect(
      (doctorBefore.json() as { findings: { group: string; id: string; level: string }[] }).findings
        .filter((f) => f.group === 'context')
        .map((f) => [f.id, f.level]),
    ).toEqual([
      ['alpha-cli', 'warn'],
      ['beta-cli', 'warn'],
    ]);

    const applyClean = run(['repo', 'context', '--workspace', 'family']);
    expect(applyClean.status, applyClean.stderr).toBe(0);
    expect(applyClean.json()).toMatchObject({
      summary: { current: 1, stale: 1, updated: 1, skipped_dirty: 1, excluded: 1 },
    });
    const alphaGuide = readFileSync(path.join(ws, 'src/alpha-cli/AGENTS.md'), 'utf8');
    expect(alphaGuide).toMatch(/^# Alpha CLI\n\n<!-- fx:begin workspace-context -->/);
    expect(alphaGuide).toContain('Project-specific notes.');
    expect(readFileSync(path.join(ws, 'src/helper-tool/AGENTS.md'), 'utf8')).toBe(
      '# Helper Tool\n\nIndependent rules.\n',
    );

    const applyDirty = run([
      'repo',
      'context',
      'beta-cli',
      '--workspace',
      'family',
      '--include-dirty',
    ]);
    expect(applyDirty.status, applyDirty.stderr).toBe(0);
    expect(applyDirty.json()).toMatchObject({ summary: { updated: 1 } });

    const checkAfter = run(['repo', 'context', '--workspace', 'family', '--check']);
    expect(checkAfter.status, checkAfter.stderr).toBe(0);
    expect(checkAfter.json()).toMatchObject({ summary: { current: 2, stale: 0, excluded: 1 } });

    const doctorAfter = run(['doctor', '--workspace', 'family', '--details']);
    expect([0, 12]).toContain(doctorAfter.status);
    expect(
      (doctorAfter.json() as { findings: { group: string; id: string; level: string }[] }).findings
        .filter((f) => f.group === 'context')
        .map((f) => [f.id, f.level]),
    ).toEqual([['guides', 'ok']]);

    // Missing context doc in manifest source is caught by manifest lint.
    writeFileSync(
      path.join(source, 'manifest/workspace.yaml'),
      readFileSync(path.join(source, 'manifest/workspace.yaml'), 'utf8').replace(
        'docs/standards.md',
        'docs/missing.md',
      ),
    );
    const lintMissing = run(['manifest', 'lint'], source);
    expect(lintMissing.status, lintMissing.stderr).toBe(0);
    expect((lintMissing.json() as { items: { code: string }[] }).items).toContainEqual(
      expect.objectContaining({ code: 'CONTEXT_DOC_MISSING', path: 'context.hub.docs[1]' }),
    );
  });
});
