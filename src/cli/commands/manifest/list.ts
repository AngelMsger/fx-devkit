import { listManifests, MANIFEST_COLUMNS } from '../../../application/manifest/discover.js';
import { FxCommand } from '../../base.js';

export default class ManifestList extends FxCommand {
  static override description =
    'List manifest bindings for every registered workspace in this FX_HOME, including unavailable sources';
  static override examples = ['<%= config.bin %> manifest list'];
  static override flags = {};

  async run(): Promise<void> {
    await this.parse(ManifestList);
    const {
      items,
      has_more: _hasMore,
      ...trailer
    } = await listManifests({
      ...this.resolveInput(),
      bundledTools: this.container.bundledTools,
      providers: this.container.providers,
      cliVersion: this.config.version,
    });
    this.renderer.list(items, { columns: MANIFEST_COLUMNS, trailer });
  }
}
