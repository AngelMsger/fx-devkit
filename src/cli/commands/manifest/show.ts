import { showManifest } from '../../../application/manifest/discover.js';
import { FxCommand } from '../../base.js';

export default class ManifestShow extends FxCommand {
  static override description =
    'Show the manifest source directory, document paths and selection reason used by manifest operations; does not validate contents';
  static override examples = [
    '<%= config.bin %> manifest show',
    '<%= config.bin %> manifest show --workspace work',
    '<%= config.bin %> manifest show --fields source_dir --format json',
  ];
  static override flags = {};

  async run(): Promise<void> {
    await this.parse(ManifestShow);
    this.renderer.record(await showManifest(this.resolveInput()));
  }
}
