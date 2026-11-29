import { cpSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { freshHome, fx, manifestDirOf, tempDir } from './harness.js';

const fixtures = path.resolve('test/fixtures/manifest');

function workspaceFrom(kind: string): string {
  const root = tempDir('fx-ws-');
  cpSync(path.join(fixtures, kind), path.join(root, 'manifest'), { recursive: true });
  mkdirSync(path.join(root, 'fx-example-api', 'src'), { recursive: true });
  return root;
}

describe('fx manifest', () => {
  it('validates a clean workspace from a nested directory', () => {
    const root = workspaceFrom('v2-full');
    const shown = fx(
      ['manifest', 'show', '--format', 'json'],
      { FX_READ_ONLY: '1' },
      path.join(root, 'fx-example-api', 'src'),
    );
    expect(shown.status, shown.stderr).toBe(0);
    expect(shown.json()).toMatchObject({
      workspace: null,
      source: null,
      source_dir: realpathSync(root),
      selection: 'cwd_manifest',
      documents: expect.arrayContaining([
        {
          kind: 'workspace',
          path: path.join(realpathSync(root), 'manifest/workspace.yaml'),
          present: true,
        },
        {
          kind: 'harness',
          path: path.join(realpathSync(root), 'manifest/harness.yaml'),
          present: false,
        },
      ]),
    });
    const run = fx(
      ['manifest', 'validate', '--strict', '--format', 'json'],
      {},
      path.join(root, 'fx-example-api', 'src'),
    );
    expect(run.status).toBe(0);
    expect(run.json()).toMatchObject({ ok: true, dir: realpathSync(root) });
  });

  it('reports problems on stdout and exits 3', () => {
    const root = tempDir('fx-ws-');
    mkdirSync(path.join(root, 'manifest'));
    writeFileSync(
      path.join(root, 'manifest', 'workspace.yaml'),
      readFileSync(path.join(fixtures, 'broken', 'entry.yaml')),
    );
    const shown = fx(['manifest', 'show', '--fields', 'source_dir', '--format', 'json'], {}, root);
    expect(shown.status, shown.stderr).toBe(0);
    expect(shown.json()).toEqual({ source_dir: realpathSync(root) });
    const run = fx(['manifest', 'validate', '--format', 'json'], {}, root);
    expect(run.status).toBe(3);
    expect(run.error().code).toBe('MANIFEST_INVALID');
    const report = run.json() as {
      ok: boolean;
      documents: { kind: string; problems: { path: string }[] }[];
    };
    expect(report.ok).toBe(false);
    expect(report.documents[0]?.problems.map((p) => p.path)).toEqual([
      'repos[1].name',
      'repos[2].path',
    ]);
  });

  it('turns unknown keys into failures only under --strict', () => {
    const root = tempDir('fx-ws-');
    mkdirSync(path.join(root, 'manifest'));
    writeFileSync(
      path.join(root, 'manifest', 'workspace.yaml'),
      readFileSync(path.join(fixtures, 'broken', 'unknown-keys.yaml')),
    );
    expect(fx(['manifest', 'validate'], {}, root).status).toBe(0);
    expect(fx(['manifest', 'validate', '--strict'], {}, root).status).toBe(3);
  });

  it('validates the source of the registered workspace whose root holds cwd', () => {
    const home = freshHome();
    const root = tempDir('fx-root-');
    const source = manifestDirOf(home, 'w');
    cpSync(path.join(fixtures, 'v1-minimal'), path.join(source, 'manifest'), { recursive: true });
    writeFileSync(path.join(home, 'config.yaml'), `workspaces:\n  w: { root: ${root} }\n`);
    mkdirSync(path.join(root, 'fx-example-api', 'src'), { recursive: true });
    const run = fx(
      ['manifest', 'validate', '--format', 'json'],
      { FX_HOME: home },
      path.join(root, 'fx-example-api', 'src'),
    );
    expect(run.status, run.stderr).toBe(0);
    expect(run.json()).toMatchObject({ ok: true, dir: source });
    expect(
      fx(['manifest', 'show', '--format', 'json'], { FX_HOME: home }, root).json(),
    ).toMatchObject({ workspace: 'w', source_dir: source, selection: 'cwd_workspace' });
  });

  it('fails with a not_found error outside any workspace', () => {
    const run = fx(['manifest', 'validate'], {}, tempDir('fx-none-'));
    expect(run.status).toBe(6);
    expect(run.error().code).toBe('WORKSPACE_NOT_FOUND');
  });

  it('lints the documents and the team Skills without ever failing', () => {
    const root = workspaceFrom('v1-minimal');
    mkdirSync(path.join(root, 'skills', 'triage'), { recursive: true });
    writeFileSync(path.join(root, 'skills', 'triage', 'SKILL.md'), '---\nname: sort\n---\n');
    const run = fx(['manifest', 'lint', '--format', 'json'], {}, root);
    expect(run.status).toBe(0);
    expect((run.json() as { items: { code: string }[] }).items.map((i) => i.code)).toEqual([
      'PROVIDERS_MISSING',
      'SKILL_NAME_MISMATCH',
      'SKILL_WITHOUT_DESCRIPTION',
    ]);
  });

  it('prints the JSON Schema even in human format', () => {
    const run = fx(['manifest', 'schema', '--kind', 'tools']);
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout)).toMatchObject({ title: 'fx manifest: tools' });
  });

  it('explains a field and rejects an unknown one', () => {
    expect(fx(['manifest', 'explain', 'repos[].branch', '--format', 'json']).json()).toMatchObject({
      path: 'repos[].branch',
      type: 'string',
    });
    const bad = fx(['manifest', 'explain', 'repos[].brnch']);
    expect(bad.status).toBe(2);
    expect(bad.error().code).toBe('UNKNOWN_MANIFEST_FIELD');
  });

  it('sets a field: dry-run leaves the file alone, read-only blocks, a real run changes one line', () => {
    const root = workspaceFrom('v2-full');
    const file = path.join(root, 'manifest', 'workspace.yaml');
    const original = readFileSync(file, 'utf8');

    const preview = fx(
      ['manifest', 'set', 'fx-example-auth', 'branch', 'release', '--dry-run', '--format', 'json'],
      {},
      root,
    );
    expect(preview.status).toBe(0);
    expect(preview.json()).toMatchObject({
      path: path.join(realpathSync(root), 'manifest/workspace.yaml'),
      written: false,
      before: 'main',
      after: 'release',
    });
    expect(readFileSync(file, 'utf8')).toBe(original);

    expect(
      fx(['manifest', 'set', 'fx-example-auth', 'branch', 'release'], { FX_READ_ONLY: '1' }, root)
        .status,
    ).toBe(5);
    expect(readFileSync(file, 'utf8')).toBe(original);

    const applied = fx(
      ['manifest', 'set', 'fx-example-auth', 'branch', 'release', '--format', 'json'],
      {},
      root,
    );
    expect(applied.status).toBe(0);
    expect(applied.json()).toMatchObject({ written: true });
    const edited = readFileSync(file, 'utf8');
    const changed = edited.split('\n').filter((line, i) => line !== original.split('\n')[i]);
    expect(changed).toEqual(['    branch: release']);
  });

  it('lists provider bindings', () => {
    const root = workspaceFrom('v2-full');
    const run = fx(['manifest', 'providers', '--format', 'json'], {}, root);
    expect(run.status).toBe(0);
    expect(
      (run.json() as { items: { capability: string; source: string }[] }).items,
    ).toContainEqual(
      expect.objectContaining({ capability: 'im', provider: 'lark-cli', source: 'explicit' }),
    );
  });

  it('lists separate bindings to the same source even without a default or readable manifests', () => {
    const home = freshHome();
    const source = 'https://example.com/team/workspace.git';
    writeFileSync(
      path.join(home, 'config.yaml'),
      JSON.stringify({
        workspaces: {
          alpha: { root: freshHome(), source },
          beta: { root: freshHome(), source },
        },
      }),
    );
    const run = fx(['manifest', 'list', '--format', 'json'], { FX_HOME: home, FX_READ_ONLY: '1' });
    expect(run.status, run.stderr).toBe(0);
    expect(run.json()).toMatchObject({
      items: [
        {
          workspace: 'alpha',
          source,
          source_dir: manifestDirOf(home, 'alpha'),
          registration_status: 'unprepared',
        },
        {
          workspace: 'beta',
          source,
          source_dir: manifestDirOf(home, 'beta'),
          registration_status: 'unprepared',
        },
      ],
      has_more: false,
      default_workspace: null,
      selection_error: { code: 'WORKSPACE_NOT_FOUND' },
    });
    const human = fx(['manifest', 'list'], { FX_HOME: home });
    expect(human.status, human.stderr).toBe(0);
    expect(human.stdout).toContain(manifestDirOf(home, 'alpha'));
    const empty = fx(['manifest', 'list', '--format', 'json']);
    expect(empty.json()).toMatchObject({ items: [], has_more: false });
  });
});

it.each(['flag', 'environment'])(
  'selects manifest writes by %s before the checkout around cwd',
  (selector) => {
    const home = freshHome();
    const local = workspaceFrom('v2-full');
    const source = manifestDirOf(home, 'selected');
    cpSync(path.join(fixtures, 'v2-full'), path.join(source, 'manifest'), { recursive: true });
    writeFileSync(
      path.join(home, 'config.yaml'),
      JSON.stringify({ workspaces: { selected: { root: freshHome() } } }),
    );
    const localFile = path.join(local, 'manifest/workspace.yaml');
    const selectedFile = path.join(source, 'manifest/workspace.yaml');
    const original = readFileSync(localFile, 'utf8');
    const selectors = selector === 'flag' ? ['--workspace', 'selected'] : [];
    const env = { FX_HOME: home, FX_WORKSPACE: selector === 'flag' ? 'missing' : 'selected' };
    const shown = fx(['manifest', 'show', ...selectors, '--format', 'json'], env, local);
    expect(shown.status, shown.stderr).toBe(0);
    expect(shown.json()).toMatchObject({
      workspace: 'selected',
      source_dir: source,
      selection: 'explicit_workspace',
      documents: expect.arrayContaining([{ kind: 'workspace', path: selectedFile, present: true }]),
    });
    const preview = fx(
      [
        'manifest',
        'repo-set',
        'fx-example-auth',
        'branch',
        'release',
        ...selectors,
        '--dry-run',
        '--format',
        'json',
      ],
      env,
      local,
    );
    expect(preview.status, preview.stderr).toBe(0);
    expect(preview.json()).toMatchObject({ path: selectedFile, written: false });
    const result = fx(
      [
        'manifest',
        'repo-set',
        'fx-example-auth',
        'branch',
        'release',
        ...selectors,
        '--format',
        'json',
      ],
      env,
      local,
    );
    expect(result.status, result.stderr).toBe(0);
    expect(result.json()).toMatchObject({ written: true, before: 'main', after: 'release' });
    expect(readFileSync(localFile, 'utf8')).toBe(original);
    expect(readFileSync(selectedFile, 'utf8')).toContain('release');
    const unknown = fx(
      [
        'manifest',
        'repo-set',
        'fx-example-auth',
        'branch',
        'wrong',
        '--workspace',
        'missing',
        '--format',
        'json',
      ],
      env,
      local,
    );
    expect(unknown.error().code).toBe('WORKSPACE_UNKNOWN');
    expect(
      fx(['manifest', 'show', '--workspace', 'missing', '--format', 'json'], env, local).error()
        .code,
    ).toBe('WORKSPACE_UNKNOWN');
    expect(readFileSync(localFile, 'utf8')).toBe(original);
  },
);
