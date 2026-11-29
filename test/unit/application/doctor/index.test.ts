import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { kubectlProvider } from '../../../../src/adapters/cluster/kubectl/provider.js';
import { DeriveDocs } from '../../../../src/application/docs/derive.js';
import { Doctor, type DoctorInput } from '../../../../src/application/doctor/index.js';
import type { HarnessSession } from '../../../../src/application/harness/session.js';
import type { LoginDeps } from '../../../../src/application/login/deps.js';
import { CachedProbe } from '../../../../src/application/update/check.js';
import { FxUpdateCheck } from '../../../../src/application/update/fx.js';
import { ManifestUpdateCheck } from '../../../../src/application/update/manifest.js';
import {
  createAgentHosts,
  mcpCodecFor,
  providerCatalog,
  rulesProjectorFor,
} from '../../../../src/composition/registry.js';
import { DevkitError } from '../../../../src/domain/errors.js';
import type { ProviderCatalog } from '../../../../src/domain/manifest/providers.js';
import type { LocalLayer } from '../../../../src/domain/manifest/types.js';
import type { SetupRecipe } from '../../../../src/domain/setup/types.js';
import type { ProviderDescriptor } from '../../../../src/ports/provider.js';
import { bundledTools } from '../../../bundled-tools.js';
import { FakeAgentHost } from '../../../fakes/fake-agent-host.js';
import { FakeCache } from '../../../fakes/fake-cache.js';
import { FakeClock } from '../../../fakes/fake-clock.js';
import { FakeConfigStore } from '../../../fakes/fake-config-store.js';
import { FakeFileProjection } from '../../../fakes/fake-file-projection.js';
import { FakeHarnessState } from '../../../fakes/fake-harness.js';
import { FakeLock } from '../../../fakes/fake-lock.js';
import { fakeLoginDeps } from '../../../fakes/fake-login-deps.js';
import type { FakePrompter } from '../../../fakes/fake-prompter.js';
import { FakeRegistry } from '../../../fakes/fake-registry.js';
import {
  MANIFEST_DIR,
  ROOT,
  harness,
  manifestDirFor,
  withTrust,
  type Harness,
} from '../../../fakes/workspace.js';

const HOME = path.resolve('/home/me');
const upstream = (name: string): string => `ssh://git@git.example.com:12345/fx/${name}.git`;

const environments = [
  'schema_version: 1',
  'platforms: { kube: {}, jenkins: {} }',
  'envs:',
  '  dev: { platforms: { kube: { vars: { kubeconfig: ~/.kube/dev, context: dev } } } }',
  '  test: { platforms: { kube: { vars: { kubeconfig: ~/.kube/test, context: test } } } }',
  '',
].join('\n');

const login: SetupRecipe = {
  id: 'login',
  tool: 'bitbucket-cli',
  perEnv: false,
  kind: 'run',
  phase: 'authenticate',
  title: 'Log in',
  run: ['auth', 'login'],
  verify: { command: ['auth', 'status'] },
};
const kubeconfig: SetupRecipe = {
  id: 'kubeconfig',
  tool: 'kubectl',
  perEnv: true,
  kind: 'file',
  title: 'Kubeconfig for {env}',
  verify: { file: '{kubeconfig}' },
};
const DESCRIPTORS: Record<string, ProviderDescriptor<unknown>> = {
  'bitbucket-cli': {
    id: 'bitbucket-cli',
    capability: 'code-host',
    tools: ['bitbucket-cli'],
    recipes: [login],
    vars: [],
    create: () => ({}),
  },
  kubectl: {
    id: 'kubectl',
    capability: 'cluster',
    tools: ['kubectl'],
    recipes: [kubeconfig],
    vars: [],
    create: () => ({}),
  },
};

const bundledSkill = {
  dir: path.resolve('/pkg/skills/fx-workspace'),
  files: {
    [path.resolve('/pkg/skills/fx-workspace/SKILL.md')]:
      '---\nname: fx-workspace\nversion: 1.0.0\n---\n',
  },
};
const agents = [new FakeAgentHost('claude-code', true)];

// One MCP resource for the host that takes MCP settings, and a guide for the one that takes rules.
const lifecycleSource = {
  [`${MANIFEST_DIR}/manifest/harness.yaml`]:
    'schema_version: 2\nmcp: [{name: knowledge, transport: stdio, command: [server]}]\n',
  [`${MANIFEST_DIR}/AGENTS.md`]: 'Workspace guide.\n',
};

interface Lifecycle {
  readonly session: HarnessSession;
  readonly state: FakeHarnessState;
  readonly files: FakeFileProjection;
}

function lifecycle(h: Harness, state = new FakeHarnessState()): Lifecycle {
  const files = new FakeFileProjection(h.fs);
  const config = new FakeConfigStore({
    agents: ['claude-code', 'gemini'],
    workspaces: { fx: { root: ROOT } },
  });
  const session: HarnessSession = {
    deps: {
      files,
      hosts: createAgentHosts({ fs: h.fs, process: h.process, home: HOME }),
      state,
      trust: h.deps.trust.gate,
      env: {},
      codec: mcpCodecFor,
      rules: rulesProjectorFor,
      lock: new FakeLock(),
    },
    config,
    process: h.process,
    resolve: { cwd: ROOT, config, fs: h.fs, reporter: h.reporter, manifestDirFor },
    env: {},
    cliVersion: '1.0.0',
    yes: true,
    posture: { readOnly: false, source: 'default' },
  };
  return { session, state, files };
}

interface Stage {
  readonly h: Harness;
  readonly doctor: Doctor;
  readonly prompter: FakePrompter;
  readonly registry: FakeRegistry;
  // Present when the case asked for the lifecycle groups.
  readonly lifecycle: Lifecycle | undefined;
  loggedIn: boolean;
}

async function stage(
  options: {
    local?: LocalLayer;
    healthy?: boolean;
    yes?: boolean;
    updates?: boolean;
    lifecycle?: FakeHarnessState | true;
    describeProvider?: LoginDeps['describeProvider'];
    providers?: ProviderCatalog;
    workspace?: string;
  } = {},
): Promise<Stage> {
  const h = await harness({
    ...(options.providers === undefined ? {} : { providers: options.providers }),
    ...(options.workspace === undefined ? {} : { workspace: options.workspace }),
    local: options.local ?? { scope: { envs: ['dev'] } },
    files: {
      [`${MANIFEST_DIR}/manifest/environments.yaml`]: environments,
      ...(options.lifecycle === undefined ? {} : lifecycleSource),
      ...bundledSkill.files,
      [path.join(MANIFEST_DIR, 'skills', 'review', 'SKILL.md')]: '---\nname: review\n---\n',
    },
  });
  const { prompter } = h;
  prompter.unavailable = false;
  const setup: LoginDeps = {
    ...fakeLoginDeps({}),
    describeProvider: options.describeProvider ?? ((id) => DESCRIPTORS[id]),
    prompter,
    home: HOME,
  };
  const registry = new FakeRegistry('1.0.0');
  const probe = new CachedProbe(new FakeCache(), new FakeClock());
  let sessions: Lifecycle | undefined;
  if (options.lifecycle !== undefined)
    sessions = lifecycle(h, options.lifecycle === true ? undefined : options.lifecycle);
  const s: Stage = {
    h,
    prompter,
    registry,
    lifecycle: sessions,
    loggedIn: options.healthy ?? false,
    doctor: new Doctor(withTrust(h.deps, { yes: options.yes ?? false }), {
      ...(sessions === undefined ? {} : { harness: sessions.session }),
      login: setup,
      skills: {
        hosts: agents,
        configured: undefined,
        bundledSkillDir: bundledSkill.dir,
        globalLock: new FakeLock(),
      },
      bundledTools,
      updates: {
        fx: new FxUpdateCheck(probe, () => registry),
        manifest: new ManifestUpdateCheck(probe, h.git),
        self: {
          current: '1.0.0',
          packageName: '@fx/devkit',
          registry: 'https://npm.example.com',
        },
        enabled: options.updates ?? true,
      },
    }),
  };
  h.process
    .when((v) => v[1] === 'auth' && v[2] === 'status' && s.loggedIn, {
      code: 0,
      stdout: '',
      stderr: '',
    })
    .when((v) => v[1] === 'auth' && v[2] === 'status', {
      code: 1,
      stdout: '',
      stderr: 'no credential stored',
    })
    .when(
      (v) => {
        if (v[2] !== 'login') return false;
        s.loggedIn = true;
        return true;
      },
      { code: 0, stdout: '', stderr: '' },
    )
    .when((v) => v[1] === '--version' || v[1] === 'version', {
      code: 0,
      stdout: 'tool v9.9.9',
      stderr: '',
    });
  if (options.healthy) {
    for (const name of ['fx-example-api', 'fx-example-auth', 'fx-example-docs'])
      h.git.add(path.join(ROOT, name), { remotes: { upstream: upstream(name) } });
    for (const binary of [
      'bitbucket-cli',
      'confluence-cli',
      'jenkins-cli',
      'openobserve-cli',
      'jira-cli',
      'sentry',
      'kubectl',
      'lark-cli',
      'meegle',
      'wecom-cli',
    ])
      h.process.binaries.add(binary);
    await h.fs.writeText(`${HOME}/.kube/dev`, 'k');
    await h.fs.link(path.join(MANIFEST_DIR, 'skills'), agents[0]!.skillsDir('project', ROOT));
    await h.fs.copyDir(bundledSkill.dir, path.join(agents[0]!.skillsDir('global'), 'fx-workspace'));
  }
  if (options.healthy)
    await new DeriveDocs(h.deps, setup).execute({
      check: false,
      dryRun: false,
      posture: { readOnly: false, source: 'default' },
    });
  return s;
}

// What the lifecycle repairs wrote: projected files and the receipts that own them.
function repaired(s: Stage): number {
  return (s.lifecycle?.files.writes ?? 0) + (s.lifecycle?.state.writes ?? 0);
}

const check: DoctorInput = {
  fix: false,
  dryRun: false,
  noInput: true,
  posture: { readOnly: false, source: 'default' },
};

describe('Doctor', () => {
  it('limits explicit tool checks and repairs to setup without changing host resources', async () => {
    const s = await stage({
      lifecycle: true,
      yes: true,
      workspace:
        readFileSync('test/fixtures/manifest/v1-minimal/workspace.yaml', 'utf8') +
        '\ncontext: {hub: {name: hub, url: https://example.com/hub}}\n',
    });
    s.h.git.add(path.join(ROOT, 'fx-example-api'), {
      remotes: { upstream: 'https://example.com/api.git' },
    });
    s.h.process.binaries.add('bitbucket-cli');
    const writes = s.h.fs.writes.length;
    const gitCalls = s.h.git.calls.length;
    const report = await s.doctor.execute({ ...check, tools: ['bitbucket-cli'], fix: true });
    expect(new Set(report.findings.map((f) => f.group))).toEqual(new Set(['tools', 'login']));
    expect(report.repairs.map((r) => r.group)).toEqual(['login']);
    expect(s.h.fs.writes).toHaveLength(writes);
    expect(s.h.git.calls).toHaveLength(gitCalls);
    expect(repaired(s)).toBe(0);
    expect(s.h.process.calls.some((call) => call.vector.includes('login'))).toBe(false);
  });

  it('keeps a broken executable as an Agent prerequisite instead of asking for credentials', async () => {
    const s = await stage({
      describeProvider: (id) =>
        id === 'bitbucket-cli'
          ? {
              ...DESCRIPTORS[id]!,
              recipes: [
                login,
                {
                  id: 'receipt',
                  tool: 'bitbucket-cli',
                  perEnv: false,
                  kind: 'manual',
                  title: 'Setup receipt',
                  verify: { file: 'prepared.marker' },
                  requires: ['login'],
                },
              ],
            }
          : DESCRIPTORS[id],
    });
    s.h.process.binaries.add('bitbucket-cli');
    s.h.process.override(['bitbucket-cli', '--version'], {
      code: 1,
      stdout: '',
      stderr: 'unable to open database file',
    });
    const report = await s.doctor.execute({ ...check, tools: ['bitbucket-cli'] });
    const loginFinding = report.findings.find((f) => f.id === 'bitbucket-cli.login');
    expect(loginFinding).toMatchObject({
      coverage: 'incomplete',
      evidence: { waits_on: 'tools:bitbucket-cli' },
    });
    expect(loginFinding).not.toHaveProperty('handoff');
    expect(s.h.process.calls.some((call) => call.vector.includes('auth'))).toBe(false);
    const receipt = report.findings.find((f) => f.id === 'bitbucket-cli.receipt');
    expect(receipt).toMatchObject({
      coverage: 'incomplete',
      message: 'Blocked by bitbucket-cli.login',
      actions: [],
    });
    expect(receipt).not.toHaveProperty('handoff');
    expect(
      report.preparation.blockers.find((b) => b.id === 'login:bitbucket-cli.login'),
    ).toMatchObject({
      owner: 'agent',
      waits_on: 'tools:bitbucket-cli',
      actions: [],
    });
  });

  it.each([
    { selection: { tools: ['bitbuckt-cli'] }, code: 'TOOL_UNKNOWN' },
    { selection: { envs: ['tset'] }, code: 'ENV_NOT_FOUND' },
  ])('rejects invalid selectors before any repair: $code', async ({ selection, code }) => {
    const s = await stage({ lifecycle: true });
    await expect(s.doctor.execute({ ...check, fix: true, ...selection })).rejects.toMatchObject({
      code,
    });
    expect(repaired(s)).toBe(0);
    expect(s.h.localStore.writes).toEqual([]);
    expect(s.h.process.calls).toEqual([]);
    expect(s.prompter.questions).toEqual([]);
  });

  it('retains unknown provider coverage failures in the overall diagnostic result', async () => {
    const s = await stage({
      describeProvider: () => undefined,
      workspace: `schema_version: 2\nproviders: {code-host: {provider: nonesuch, vars: {host: /host}}}\ndefaults: {branch: dev, upstream_project: fx}\nprojects: {fx: {label: Platform, contact: '#platform'}}\nrepos: [{name: fx-example-api}]\n`,
    });
    const report = await s.doctor.execute(check);
    expect(report).toMatchObject({ preparation: { state: 'incomplete' }, coverage: 'incomplete' });
    expect(report.findings).toContainEqual(
      expect.objectContaining({
        group: 'manifest',
        id: 'provider:code-host',
        level: 'fail',
        coverage: 'incomplete',
      }),
    );
  });

  it('reports an undeclared provider dependency without aborting the diagnostic report', async () => {
    const s = await stage({
      describeProvider: (id) => {
        const descriptor = DESCRIPTORS[id];
        return descriptor === undefined
          ? undefined
          : { ...descriptor, tools: ['unknown-companion'] };
      },
      // fx's own catalog is what names a provider's tools, so the mismatch starts there.
      providers: providerCatalog().map((facts) => ({ ...facts, tools: ['unknown-companion'] })),
    });
    const report = await s.doctor.execute(check);
    expect(report).toMatchObject({ preparation: { state: 'incomplete' }, coverage: 'incomplete' });
    expect(report.findings).toContainEqual(
      expect.objectContaining({
        group: 'tools',
        id: 'unknown-companion',
        level: 'fail',
        coverage: 'incomplete',
      }),
    );
  });

  it('includes a registered check and does not repair without --fix', async () => {
    const s = await stage({ lifecycle: true });
    const out = await s.doctor.execute({
      fix: false,
      dryRun: false,
      noInput: true,
      posture: { readOnly: false, source: 'default' },
    });
    expect(out.findings.find((f) => f.group === 'rules')?.message).toBe(
      'fx-rules: created; native activation unverified',
    );
    expect(repaired(s)).toBe(0);
  });
  it('reports the lifecycle groups after its own, MCP before rules', async () => {
    const s = await stage({ lifecycle: true });
    const out = await s.doctor.execute(check);
    expect(out.preparation.scope.stages).toEqual([
      'repos',
      'root',
      'context',
      'tools',
      'login',
      'agents',
      'manifest',
      'self',
      'mcp',
      'rules',
    ]);
  });

  it('retains a failed repair and still checks its resulting state and later repairs', async () => {
    // The first receipt the MCP repair records is refused; the rules repair records its own.
    const state = new FakeHarnessState();
    const record = state.write.bind(state);
    let refused = false;
    state.write = async (workspace, next) => {
      if (refused) return record(workspace, next);
      refused = true;
      throw new DevkitError('network', 'REPAIR_OFFLINE', 'offline');
    };
    const s = await stage({ lifecycle: state });
    const out = await s.doctor.execute({ ...check, fix: true });
    const laterRepaired = await s.h.fs.exists(path.join(ROOT, 'GEMINI.md'));
    expect(laterRepaired).toBe(true);
    expect(out.repairs.slice(0, 2)).toMatchObject([
      {
        group: 'mcp',
        status: 'failed',
        failure: { code: 'REPAIR_OFFLINE', category: 'network', retryable: true },
      },
      { group: 'rules', status: 'completed' },
    ]);
    expect(out.findings.find((item) => item.group === 'mcp')?.message).toBe(
      'fx-knowledge: created; native activation unverified',
    );
    expect(out.repairs[0]?.failure?.next_steps.length).toBeGreaterThan(0);
  });

  it('reports previews separately from completed repairs', async () => {
    const s = await stage({ lifecycle: true });
    const preview = await s.doctor.execute({ ...check, fix: true, dryRun: true });
    expect(preview.repairs[0]).toEqual({ group: 'mcp', status: 'planned' });
    expect((await s.doctor.execute(check)).repairs).toEqual([]);
  });

  it('reports every group, failing only on what breaks the workspace', async () => {
    const s = await stage();
    s.h.git.add(path.join(ROOT, 'fx-example-auth'), {
      remotes: { upstream: upstream('fx-example-auth') },
      state: { branch: 'main', dirty: true, untracked: 0, ahead: 0, behind: 0 },
    });
    const report = await s.doctor.execute(check);
    const by = (group: string) =>
      report.findings.filter((f) => f.group === group).map((f) => [f.id, f.level]);
    expect(by('repos')).toEqual([
      ['fx-example-api', 'fail'],
      ['fx-example-auth', 'warn'],
      ['fx-example-docs', 'fail'],
    ]);
    expect(by('tools')).toEqual([
      ['bitbucket-cli', 'fail'],
      ['kubectl', 'fail'],
    ]);
    expect(by('login')).toEqual([
      ['bitbucket-cli.login', 'warn'],
      ['kubectl.kubeconfig@dev', 'fail'],
    ]);
    expect(by('agents')).toEqual([
      ['claude-code:review', 'warn'],
      ['claude-code:fx-workspace', 'warn'],
    ]);
    expect(
      by('manifest')
        .filter(([id]) => id !== 'upstream')
        .every(([, l]) => l === 'warn'),
    ).toBe(true);
    expect(by('manifest')).toContainEqual(['upstream', 'ok']);
    expect(by('self')).toEqual([['version', 'ok']]);
    expect(report.preparation.state).toBe('incomplete');
    const login = report.findings.find((f) => f.id === 'bitbucket-cli.login');
    expect(login?.handoff).toBeUndefined();
    expect(login?.evidence).toEqual({ waits_on: 'tools:bitbucket-cli' });
    expect(report.findings.find((f) => f.id === 'fx-example-api')?.fix).toBe(
      'fx sync --workspace fx',
    );
  });

  it('asks the registry and the upstream live, and warns with the remedy when either is behind', async () => {
    const s = await stage({ healthy: true });
    s.registry.set('2.0.0');
    s.h.git.add(MANIFEST_DIR, {
      remotes: { upstream: upstream('fx-workspace') },
      remoteHeads: { upstream: 'main' },
      liveHeads: { upstream: { sha: 'b'.repeat(40), branch: 'main' } },
      shas: { 'upstream/main': 'a'.repeat(40) },
    });
    const report = await s.doctor.execute(check);
    expect(report.findings.find((f) => f.id === 'version')).toMatchObject({
      group: 'self',
      level: 'warn',
      message: '1.0.0 is behind 2.0.0',
      fix: 'fx self update --yes',
    });
    expect(report.findings.find((f) => f.id === 'upstream')).toMatchObject({
      group: 'manifest',
      level: 'warn',
      fix: 'fx sync --workspace fx',
    });
    expect(report.preparation.state).toBe('ready');
    s.registry.set(new Error('503'));
    const again = await s.doctor.execute(check);
    expect(again.findings.find((f) => f.id === 'version')).toMatchObject({
      level: 'warn',
      message: 'could not query the configured registry: 503',
    });
    expect(s.registry.calls).toBe(2);
  });

  it('does not probe at all when the update check is off, and says so', async () => {
    const s = await stage({ healthy: true, updates: false });
    s.registry.set('2.0.0');
    const report = await s.doctor.execute(check);
    expect(report.findings.find((f) => f.id === 'version')).toMatchObject({
      level: 'ok',
      message: expect.stringContaining('update_check is off'),
    });
    expect(report.findings.find((f) => f.id === 'upstream')).toMatchObject({ level: 'ok' });
    expect(s.registry.calls).toBe(0);
    expect(s.h.git.calls.filter((c) => c.startsWith('ls-remote'))).toEqual([]);
  });

  it('calls an acknowledged step that fails its check a failure, and says so', async () => {
    const s = await stage({
      local: {
        scope: { envs: ['dev'] },
        setup: { 'kubectl.kubeconfig@dev': { acknowledged: '2026-08-01' } },
      },
    });
    const report = await s.doctor.execute({ ...check, tools: ['kubectl'] });
    expect(report.findings.find((f) => f.id === 'kubectl.kubeconfig@dev')).toMatchObject({
      level: 'fail',
      message: expect.stringContaining('acknowledged on 2026-08-01 but the check fails'),
    });
  });

  it('tells a person what a failed check answered, in the finding and in the action it offers', async () => {
    const s = await stage({
      describeProvider: (id) => (id === 'kubectl' ? kubectlProvider : DESCRIPTORS[id]),
    });
    s.h.process.binaries.add('kubectl');
    s.h.process
      .override((vector) => vector.includes('get-contexts'), { code: 0, stdout: 'dev', stderr: '' })
      .override((vector) => vector.includes('can-i'), {
        code: 1,
        stdout: '',
        stderr: 'error: You must be logged in (Unauthorized)',
      });
    const report = await s.doctor.execute({ ...check, tools: ['kubectl'] });
    expect(report.findings.find((f) => f.id === 'kubectl.access@dev')).toMatchObject({
      message: 'error: You must be logged in (Unauthorized)',
      handoff: {
        user_steps: [
          {
            instructions: expect.stringContaining('Authentication was not established'),
            check: { result: 'failed', cause: 'credential' },
          },
        ],
      },
    });
    expect(
      report.preparation.blockers.find((c) => c.id === 'login:kubectl.access@dev')?.actions,
    ).toMatchObject([
      { description: expect.stringContaining('Authentication was not established') },
    ]);
  });

  it('names the file a step expects in the action it offers', async () => {
    const s = await stage({
      describeProvider: (id) => (id === 'kubectl' ? kubectlProvider : DESCRIPTORS[id]),
    });
    s.h.process.binaries.add('kubectl');
    s.h.process.override((vector) => vector.includes('get-contexts'), {
      code: 1,
      stdout: '',
      stderr: 'error: context dev not found\n',
    });
    const report = await s.doctor.execute({ ...check, tools: ['kubectl'] });
    expect(
      report.preparation.blockers.find((c) => c.id === 'login:kubectl.kubeconfig@dev')?.actions,
    ).toMatchObject([
      {
        description: expect.stringContaining(
          `Expected file: ${HOME}${path.sep}.kube${path.sep}dev.`,
        ),
      },
    ]);
  });

  it('hands nobody a step whose tool could not start, and offers the tool as what to fix', async () => {
    const s = await stage({
      describeProvider: (id) => (id === 'kubectl' ? kubectlProvider : DESCRIPTORS[id]),
    });
    s.h.process.binaries.add('kubectl');
    s.h.process.override((vector) => vector[0] === 'kubectl' && vector[1] !== 'version', {
      code: 127,
      stdout: '',
      stderr: 'command not found: kubectl\n',
      notStarted: true,
    });
    const report = await s.doctor.execute({ ...check, tools: ['kubectl'] });
    const finding = report.findings.find((f) => f.id === 'kubectl.kubeconfig@dev');
    expect(finding).toMatchObject({
      coverage: 'incomplete',
      message: 'kubectl is not installed or not on PATH',
      fix: 'fx tool install kubectl --workspace fx',
    });
    expect(finding).not.toHaveProperty('handoff');
    expect(s.h.process.calls.some((call) => call.vector.includes('can-i'))).toBe(false);

    const inspect = {
      actor: 'agent',
      argv: ['fx', 'tool', 'install', 'kubectl', '--workspace', 'fx', '--dry-run'],
      requires_approval: false,
    };
    const blockers = Object.fromEntries(report.preparation.blockers.map((c) => [c.id, c]));
    expect(blockers['login:kubectl.kubeconfig@dev']).toMatchObject({
      state: 'unknown',
      owner: 'agent',
      actions: [inspect],
    });
    expect(blockers['login:kubectl.access@dev']).toMatchObject({
      state: 'unknown',
      owner: 'agent',
      message: 'Blocked by kubectl.kubeconfig@dev',
      actions: [],
    });
    expect(report.preparation.next.kind).toBe('act');
    expect(report.preparation.next_actions).toContainEqual(expect.objectContaining(inspect));
    expect(
      report.preparation.next_actions.filter((action) => action.argv.includes('login')),
    ).toEqual([]);
  });

  it('hands nobody a step that waits on a failed check and an unanswered one', async () => {
    const manual = (id: string, needs: readonly string[] = []): SetupRecipe => ({
      id,
      tool: 'bitbucket-cli',
      perEnv: false,
      kind: 'manual',
      title: `Confirm ${id}`,
      verify: { command: ['check', id] },
      requires: needs,
    });
    // The failed check is listed first; the unanswered one still decides whose the step is.
    const recipes = [manual('role'), manual('token'), manual('quota', ['role', 'token'])];
    const s = await stage({
      describeProvider: (id) =>
        id === 'bitbucket-cli' ? { ...DESCRIPTORS[id]!, recipes } : DESCRIPTORS[id],
    });
    s.h.process.binaries.add('bitbucket-cli');
    // The later override is tried first: every check fails but the token's, which never ends.
    s.h.process
      .override(['bitbucket-cli', 'check'], { code: 1, stdout: '', stderr: 'role missing' })
      .override(
        ['bitbucket-cli', 'check', 'token'],
        new DevkitError('internal', 'PROCESS_TIMEOUT', 'bitbucket-cli did not finish'),
      );
    const report = await s.doctor.execute({ ...check, tools: ['bitbucket-cli'] });
    const blockers = Object.fromEntries(report.preparation.blockers.map((c) => [c.id, c]));
    // The failure that was established is still a person's; the step behind both is not.
    expect(blockers['login:bitbucket-cli.role']).toMatchObject({
      state: 'blocked',
      owner: 'user',
    });
    expect(blockers['login:bitbucket-cli.quota']).toMatchObject({
      state: 'unknown',
      actions: [],
    });
  });

  it('asks nobody to sign in for a check that could not finish', async () => {
    const s = await stage({ healthy: true });
    s.h.process.override(
      ['bitbucket-cli', 'auth'],
      new DevkitError(
        'internal',
        'PROCESS_TIMEOUT',
        'bitbucket-cli did not finish within 30000ms',
        { nextSteps: ['Retry.'] },
      ),
    );
    const report = await s.doctor.execute({ ...check, tools: ['bitbucket-cli'] });
    expect(report.findings.find((f) => f.id === 'bitbucket-cli.login')).toMatchObject({
      coverage: 'incomplete',
      fix: 'fx doctor --tool bitbucket-cli --workspace fx',
    });
    expect(
      report.preparation.blockers.find((c) => c.id === 'login:bitbucket-cli.login'),
    ).toMatchObject({
      state: 'unknown',
      actions: [
        {
          actor: 'agent',
          argv: ['fx', 'doctor', '--tool', 'bitbucket-cli', '--workspace', 'fx'],
          requires_approval: false,
        },
      ],
    });
  });

  it('offers its own repair for a Skill copy it can bring up to date', async () => {
    const report = await (await stage()).doctor.execute(check);
    const repair = expect.objectContaining({
      actor: 'agent',
      argv: ['fx', 'doctor', '--fix', '--workspace', 'fx'],
    });
    expect(
      report.preparation.blockers.find((c) => c.id === 'agents:claude-code:fx-workspace')?.actions,
    ).toEqual([repair]);
    expect(report.preparation.next_actions).toContainEqual(repair);
  });

  it('is all green on a healthy machine', async () => {
    const s = await stage({ healthy: true });
    const report = await s.doctor.execute(check);
    expect(report.findings.filter((f) => f.level === 'fail')).toEqual([]);
    expect(report.preparation.state).toBe('ready');
    expect(report.summary.ok).toBeGreaterThan(5);
  });

  it.each([
    ['on a healthy machine', { healthy: true }],
    ['when some fail or are withheld', {}],
  ])('counts every check for a watcher %s', async (_when, options) => {
    const s = await stage(options);
    const report = await s.doctor.execute(check);
    const counts = s.h.activity.of('checks');
    const last = counts.at(-1)!;
    expect(last.completed).toBe(last.total);
    expect(last.active).toEqual([]);
    // The groups that are one check each, then one per tool and per sign-in step.
    expect(last.total).toBeGreaterThan(report.findings.filter((f) => f.group === 'login').length);
    expect(s.h.activity.counts.at(-1)).toEqual({ id: 'checks', count: undefined });
  });

  // A repair that reaches a sign-in, an operator's file and the Skills fx owns, all missing.
  const repair: DoctorInput = {
    ...check,
    fix: true,
    tools: ['bitbucket-cli', 'kubectl'],
    envs: ['dev'],
  };

  it('with --fix, repairs the Skills it owns', async () => {
    const s = await stage({ yes: true });
    const report = await s.doctor.execute({ ...check, fix: true });
    expect(report.findings.find((f) => f.id === 'claude-code:review')?.level).toBe('ok');
  });

  it('with --fix, leaves personal authentication and operator files for the user', async () => {
    const s = await stage({ yes: true });
    s.h.process.binaries.add('bitbucket-cli');
    // Another environment's kubeconfig is in place; the one the repair covers is not.
    await s.h.fs.writeText(`${HOME}/.kube/test`, 'k');
    const report = await s.doctor.execute(repair);
    expect(report.findings.find((f) => f.id === 'bitbucket-cli.login')?.level).toBe('fail');
    expect(report.findings.find((f) => f.id === 'kubectl.kubeconfig@dev')?.level).toBe('fail');
    expect(s.h.process.calls.some((c) => c.vector[2] === 'login')).toBe(false);
    expect(s.prompter.questions).toEqual([]);
  });

  it('with --fix --dry-run, signs nobody in, records nothing and links no Skill', async () => {
    const s = await stage({ yes: true });
    await s.doctor.execute({ ...check, fix: true, dryRun: true, tools: ['bitbucket-cli'] });
    expect(s.h.process.calls.some((c) => c.vector[2] === 'login')).toBe(false);
    expect(s.h.localStore.writes).toEqual([]);
    expect(s.h.fs.links.size).toBe(0);
  });

  it('refuses --fix under read-only posture but still diagnoses without it', async () => {
    const s = await stage();
    await expect(
      s.doctor.execute({ ...check, fix: true, posture: { readOnly: true, source: 'env' } }),
    ).rejects.toMatchObject({ code: 'READONLY_BLOCKED' });
    const report = await s.doctor.execute({ ...check, posture: { readOnly: true, source: 'env' } });
    expect(report.findings.length).toBeGreaterThan(0);
  });
});
