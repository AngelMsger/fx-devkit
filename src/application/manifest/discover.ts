// Manifest discovery projects workspace registrations and the operation's source
// selection. Document presence is location evidence, not content validation.

import path from 'node:path';

import { MANIFEST_FILES } from '../../domain/manifest/files.js';
import { discoverWorkspaces, type WorkspaceDiscovery } from '../workspace/discover.js';
import type { HealthInput, WorkspaceHealthResult } from '../workspace/health.js';
import type { ResolveInput } from '../workspace/resolve.js';

import { resolveManifestLocation, type ManifestLocation } from './locate.js';

interface ManifestBinding extends WorkspaceHealthResult {
  readonly workspace: string;
  readonly source: string | null;
  readonly source_dir: string;
}

interface ManifestDiscovery extends Omit<WorkspaceDiscovery, 'items'> {
  readonly items: readonly ManifestBinding[];
}

interface ManifestDetails {
  readonly workspace: string | null;
  readonly source: string | null;
  readonly source_dir: string;
  readonly selection: ManifestLocation['selection'];
  readonly documents: readonly {
    readonly kind: string;
    readonly path: string;
    readonly present: boolean;
  }[];
}

export const MANIFEST_COLUMNS = [
  'workspace',
  'source',
  'source_dir',
  'registration_status',
] as const;

export async function listManifests(input: ResolveInput & HealthInput): Promise<ManifestDiscovery> {
  const { items, ...context } = await discoverWorkspaces(input);
  return {
    ...context,
    items: items.map((record) => ({
      workspace: record.name,
      source: record.source,
      source_dir: record.manifest,
      registration_status: record.registration_status,
      error: record.error,
    })),
  };
}

export async function showManifest(input: ResolveInput): Promise<ManifestDetails> {
  const location = await resolveManifestLocation(input);
  const name = location.workspace?.name ?? null;
  const entry = name === null ? undefined : (await input.config.read()).workspaces?.[name];
  return {
    workspace: name,
    source: entry?.source ?? null,
    source_dir: location.dir,
    selection: location.selection,
    documents: await Promise.all(
      Object.entries(MANIFEST_FILES).map(async ([kind, relative]) => {
        const file = path.join(location.dir, relative);
        return { kind, path: file, present: await input.fs.exists(file) };
      }),
    ),
  };
}
