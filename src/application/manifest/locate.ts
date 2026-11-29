// Explicit workspace selection wins. Otherwise use the checkout around cwd
// for source maintenance, falling back to the registered workspace's source.

import path from 'node:path';

import { MANIFEST_FILES } from '../../domain/manifest/files.js';
import { samePath } from '../../domain/path.js';
import type { FileSystem } from '../../ports/fs.js';
import { resolveWorkspace, type Located, type ResolveInput } from '../workspace/resolve.js';

export { MANIFEST_DIR, MANIFEST_FILES } from '../../domain/manifest/files.js';

export interface ManifestLocation {
  readonly dir: string;
  readonly workspace: Located | null;
  readonly selection: 'explicit_workspace' | 'cwd_manifest' | 'cwd_workspace' | 'default_workspace';
}

export async function locateManifestDir(fs: FileSystem, cwd: string): Promise<string | undefined> {
  let dir = path.resolve(cwd);
  for (;;) {
    if (await fs.exists(path.join(dir, MANIFEST_FILES.workspace))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

export async function resolveManifestDir(input: ResolveInput): Promise<string> {
  return (await resolveManifestLocation(input)).dir;
}

export async function resolveManifestLocation(input: ResolveInput): Promise<ManifestLocation> {
  const dir = input.name === undefined ? await locateManifestDir(input.fs, input.cwd) : undefined;
  if (dir !== undefined)
    return { dir, workspace: await registeredSource(input, dir), selection: 'cwd_manifest' };
  const workspace = await resolveWorkspace(input);
  return {
    dir: workspace.manifestDir,
    workspace,
    selection: `${workspace.selection}_workspace`,
  };
}

async function registeredSource(input: ResolveInput, dir: string): Promise<Located | null> {
  const physical = await input.fs.realpath(dir);
  const registry = (await input.config.read()).workspaces ?? {};
  for (const [name, entry] of Object.entries(registry)) {
    if (samePath(physical, await input.fs.realpath(input.manifestDirFor(name))))
      return {
        name,
        root: await input.fs.realpath(path.resolve(entry.root)),
        manifestDir: dir,
        selection: 'cwd',
      };
  }
  return null;
}
