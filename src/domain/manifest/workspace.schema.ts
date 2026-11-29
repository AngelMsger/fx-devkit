// manifest/workspace.yaml: projects, repositories, defaults and the workspace-scoped
// provider bindings. Schema 1 documents have no `providers` and carry the git host under
// `defaults.host`; both spellings are accepted so an existing manifest loads unchanged.

import * as z from 'zod';

import { scanBoundary } from '../boundary/scan.js';
import { isPlainRelativePath } from '../path.js';

import { coordinate, minCli, schemaVersion } from './common.schema.js';
import { serviceSchema } from './service.schema.js';

const safeContextText = z
  .string()
  .min(1)
  .refine(
    (text) => !/[\x00-\x1f\x7f\u2028\u2029]/u.test(text) && !/<!--|-->/.test(text),
    'must be single-line text without control characters or HTML comment markers',
  )
  .refine(
    (text) => scanBoundary({ text, policy: 'manifest' }).length === 0,
    'protected content is not allowed',
  );

function isRelativeDocPath(value: string): boolean {
  if (value.trim() !== value || !isPlainRelativePath(value) || /[<>`]/u.test(value)) return false;
  if (/[\x00\r\n\\]/.test(value)) return false;
  if (value.startsWith('/') || /^[a-zA-Z]:/.test(value)) return false;
  const segments = value.split('/');
  return segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

function isCanonicalHubUrl(value: string): boolean {
  if (/[\s()<>\\]/u.test(value)) return false;
  try {
    const parsed = new URL(value);
    return (
      ['https:', 'http:'].includes(parsed.protocol) &&
      !!parsed.hostname &&
      !parsed.username &&
      !parsed.password &&
      !parsed.search &&
      !parsed.hash
    );
  } catch {
    return false;
  }
}

const contextDocPath = z
  .string()
  .min(1)
  .refine(isRelativeDocPath, 'must be a clean relative POSIX path without parent traversal');

export const contextCarrierSchema = z
  .strictObject({
    name: safeContextText
      .refine((name) => !name.includes('`'), 'must not contain a backtick')
      .describe('shared package or module name carrying offline contracts'),
    locate: safeContextText.describe(
      'read-only command or path hint resolving the dependency directory on disk',
    ),
    doc: contextDocPath.describe('contract document path inside that dependency'),
  })
  .describe('optional offline contract carrier distributed through a shared dependency');

export const contextProfileSchema = z
  .strictObject({
    covered: z
      .boolean()
      .optional()
      .describe('false opts repositories matching this tag out of workspace-context projection'),
    role: safeContextText
      .optional()
      .describe('one-line role description for repositories matching this tag'),
    docs: z
      .array(contextDocPath)
      .min(1)
      .optional()
      .describe('hub-relative entry documents overriding context.hub.docs'),
    carrier: contextCarrierSchema
      .optional()
      .describe('optional offline dependency carrier for repositories matching this tag'),
    invariants: z
      .array(safeContextText)
      .optional()
      .describe('extra invariant lines appended for repositories matching this tag'),
  })
  .describe('tag-scoped defaults for repository workspace-context guides');

export const contextSchema = z
  .strictObject({
    enabled: z
      .boolean()
      .default(true)
      .describe('enable workspace-context guide projection into member repositories'),
    hub: z
      .strictObject({
        name: safeContextText
          .regex(/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/u)
          .describe('manifest repository directory name for sibling discovery'),
        url: safeContextText
          .refine(
            isCanonicalHubUrl,
            'must be a public HTTP(S) repository link without credentials, query or fragment',
          )
          .describe('canonical hub repository URL written into member AGENTS.md pointers'),
        docs: z
          .array(contextDocPath)
          .min(1)
          .optional()
          .describe('hub-relative entry documents agents should read; defaults to AGENTS.md'),
      })
      .describe('canonical workspace hub repository identity'),
    invariants: z
      .array(safeContextText)
      .optional()
      .describe('concise cross-repository invariants kept inline for standalone offline work'),
    profiles: z
      .record(z.string().min(1), contextProfileSchema)
      .optional()
      .describe('per-tag defaults matched against repository tags in declaration order'),
  })
  .describe(
    'repository-level workspace-context guide projection for standalone and cloud sessions',
  );

export const repoContextSchema = z
  .strictObject({
    covered: z
      .boolean()
      .optional()
      .describe('false excludes this repository from workspace-context projection'),
    role: safeContextText
      .optional()
      .describe('one-line role description overriding any matched tag profile'),
    docs: z
      .array(contextDocPath)
      .min(1)
      .optional()
      .describe('hub-relative entry documents overriding profile and hub defaults'),
    carrier: contextCarrierSchema
      .optional()
      .describe('offline dependency carrier overriding any matched tag profile'),
    invariants: z
      .array(safeContextText)
      .optional()
      .describe('extra invariant lines appended for this repository'),
  })
  .describe('how this repository deviates from the workspace-context projection policy');

export const providerBinding = z
  .strictObject({
    provider: z.string().min(1).describe('provider id, e.g. bitbucket-cli'),
    service: serviceSchema.optional(),
    vars: z
      .record(z.string(), z.string())
      .optional()
      .describe('variables the provider needs, e.g. host, web, space'),
  })
  .describe('which provider fulfils a capability, and with what variables');

export const repoObs = z
  .strictObject({
    svc: z
      .string()
      .optional()
      .describe(
        'service name substituted for {svc}; defaults to the repository name without its prefix',
      ),
    covered: z
      .boolean()
      .optional()
      .describe('false marks a service deliberately outside observability coverage'),
    note: z
      .string()
      .optional()
      .describe('why this repository deviates; carried into every rendering'),
    overrides: z
      .record(z.string(), z.record(z.string(), coordinate))
      .optional()
      .describe('per-platform, per-environment exceptions to the derived coordinates'),
  })
  .describe('deviations from the observability patterns declared in environments.yaml');

const releaseCi = z
  .strictObject({
    source_env: z
      .string()
      .min(1)
      .optional()
      .describe('environment whose ci coordinate is the job building the source branch'),
    target_env: z
      .string()
      .min(1)
      .optional()
      .describe('environment whose ci coordinate is the job building the target branch'),
  })
  .describe('which environments name the ci jobs of the source and target branches');

export const releaseSchema = z
  .strictObject({
    source: z
      .string()
      .min(1)
      .optional()
      .describe('branch a release is cut from; defaults to defaults.branch'),
    targets: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe(
        'candidate branches a release lands on, the first one a repository has wins; defaults to main, master',
      ),
    env: z
      .string()
      .min(1)
      .optional()
      .describe(
        'environment whose error tracker counts for the errors check; unset means errors are not checked',
      ),
    since: z
      .string()
      .optional()
      .describe('how far back a new unresolved error counts, e.g. 14d or 48h; defaults to 14d'),
    ci: releaseCi.optional(),
    bots: z
      .array(z.string())
      .optional()
      .describe('commit author names the merge check ignores, such as a CI account'),
  })
  .describe(
    'what a release is in this workspace: its branches, the environment whose errors count, and its ci jobs',
  );

export const repoRelease = z
  .strictObject({
    covered: z
      .boolean()
      .optional()
      .describe('false keeps this repository off the release checklist'),
    source: z.string().min(1).optional().describe('branch this repository releases from'),
    target: z.string().min(1).optional().describe('branch this repository releases to'),
    ci: releaseCi.optional(),
    note: z
      .string()
      .optional()
      .describe('why this repository deviates; carried into every rendering'),
  })
  .describe('how this repository deviates from the workspace release policy');

export const repoSchema = z
  .strictObject({
    name: z
      .string()
      .min(1)
      .describe('repository name; also the fork name under the personal namespace'),
    path: z
      .string()
      .optional()
      .describe('checkout path relative to the workspace root; defaults to the name'),
    desc: z.string().optional().describe('one-line description shown in listings'),
    aka: z
      .array(z.string().refine((value) => value.trim().length > 0, 'alias must not be blank'))
      .optional()
      .describe('exact aliases used for read-only repository discovery'),
    links: z
      .record(z.string().min(1), z.string().min(1))
      .optional()
      .describe('named reference strings shown by repo show; never fetched or executed'),
    tags: z
      .array(z.string())
      .optional()
      .describe('free-form labels for filtering; a repository may carry several'),
    branch: z.string().optional().describe('branch to track; defaults to defaults.branch'),
    project: z
      .string()
      .optional()
      .describe('code-host project holding this repository; defaults to defaults.upstream_project'),
    upstream: z
      .string()
      .optional()
      .describe('complete upstream URL, replacing the one derived from host, project and name'),
    obs: repoObs.optional(),
    release: repoRelease.optional(),
    context: repoContextSchema.optional(),
  })
  .describe('one repository of the workspace');

export const workspaceSchema = z
  .strictObject({
    schema_version: schemaVersion,
    min_cli: minCli,
    providers: z
      .record(z.string(), providerBinding)
      .optional()
      .describe('workspace-scoped capability bindings, keyed by capability'),
    defaults: z
      .strictObject({
        host: z
          .string()
          .optional()
          .describe(
            'git host prefix, e.g. ssh://git@git.example.com (schema 1; schema 2 puts it in providers.code-host.vars.host)',
          ),
        upstream_project: z
          .string()
          .optional()
          .describe('code-host project holding the official repositories'),
        origin_pattern: z
          .string()
          .optional()
          .describe(
            'legacy import hint for fork naming; actual fork URLs are owned by the code-host provider',
          ),
        branch: z.string().optional().describe('branch to track when a repository names none'),
      })
      .default({})
      .describe('values every repository inherits unless it overrides them'),
    projects: z
      .record(
        z.string(),
        z
          .strictObject({
            label: z.string().optional().describe('human-readable name'),
            contact: z
              .string()
              .optional()
              .describe("where to request access to this project's repositories"),
          })
          .describe('one code-host project'),
      )
      .optional()
      .describe('code-host projects this workspace draws on, and who grants access to each'),
    repos: z.array(repoSchema).describe('the repositories that make up the workspace'),
    go: z
      .strictObject({
        workspace: z
          .boolean()
          .optional()
          .describe(
            'true keeps a go.work at the workspace root over every Go module checked out there',
          ),
      })
      .optional()
      .describe('how fx treats the Go modules among the repositories'),
    release: releaseSchema.optional(),
    context: contextSchema.optional(),
    workflows: z
      .array(z.unknown())
      .optional()
      .describe('reserved for team workflows; parsed and ignored by this version'),
  })
  .describe('the workspace: which repositories exist, how they are reached, and who provides what');
