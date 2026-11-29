import { Flags } from '@oclif/core';

import { RepoContext } from '../../../application/repo/context.js';
import { FxCommand } from '../../base.js';
import { argument, dryRunFlag, listFlag, writeIntent } from '../../flags.js';
import type { WriteScopeDeclaration } from '../../workspace-write-policy.js';

export default class RepoContextCommand extends FxCommand {
  static override description =
    'Check or update the managed workspace-context region in member repositories AGENTS.md guides';
  static override examples = [
    '<%= config.bin %> repo context --check',
    '<%= config.bin %> repo context --dry-run',
    '<%= config.bin %> repo context --tag cli',
    '<%= config.bin %> repo context example-api --include-dirty',
  ];
  static override strict = false;
  static override args = {
    repo: argument('repository name(s); default: every shared repository in this workspace'),
  };
  static override flags = {
    tag: listFlag('only repositories carrying these tags'),
    check: Flags.boolean({
      default: false,
      description: 'write nothing; fail when any covered repository guide is missing or outdated',
    }),
    'include-dirty': Flags.boolean({
      default: false,
      description: 'also update repositories that have uncommitted changes',
    }),
    'dry-run': dryRunFlag,
  };
  static override writeScope: WriteScopeDeclaration = (flags) =>
    flags['check'] ? null : 'workspace';

  async run(): Promise<void> {
    const { argv, flags } = await this.parse(RepoContextCommand);
    const out = await new RepoContext(await this.workspaceDeps()).execute({
      repos: argv.length === 0 ? undefined : (argv as string[]),
      tags: flags.tag,
      check: flags.check,
      includeDirty: flags['include-dirty'],
      ...writeIntent(flags, this.posture),
    });
    this.renderer.list(out.items, {
      columns: ['repo', 'profile', 'status', 'action', 'result', 'dirty'],
      trailer: { enabled: out.enabled, hub: out.hub, summary: out.summary },
    });
  }
}
