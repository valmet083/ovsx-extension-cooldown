import * as vscode from 'vscode';
import * as semver from 'semver';
import { PendingUpdate, RegistryExtension } from '../types';
import { ExtensionRegistry, InstallTarget } from './types';

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_CONCURRENT_QUERIES = 8;

interface QueryResponse {
  extensions?: RawExtension[];
}

interface RawExtension {
  files?: { download?: string };
  name: string;
  namespace: string;
  version: string;
  preRelease?: boolean;
  timestamp?: string;
  allVersions?: Record<string, string>;
}

interface ExtensionParts {
  namespace: string;
  name: string;
}

export class OpenVsxRegistry implements ExtensionRegistry {
  readonly label = 'Open VSX';
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
  }

  async queryLatest(
    extensionIds: string[],
    includePreRelease: boolean,
  ): Promise<Map<string, RegistryExtension>> {
    const out = new Map<string, RegistryExtension>();
    if (extensionIds.length === 0) return out;

    let rejected = 0;
    let firstError: unknown;

    for (let i = 0; i < extensionIds.length; i += MAX_CONCURRENT_QUERIES) {
      const batch = extensionIds.slice(i, i + MAX_CONCURRENT_QUERIES);
      const results = await Promise.allSettled(
        batch.map((id) => this.queryOne(id, includePreRelease)),
      );
      for (const result of results) {
        if (result.status === 'fulfilled' && result.value) {
          out.set(result.value.extensionId.toLowerCase(), result.value);
        } else if (result.status === 'rejected') {
          rejected++;
          firstError ??= result.reason;
        }
      }
    }

    if (rejected === extensionIds.length) {
      throw new Error(
        `all Open VSX queries failed: ${firstError instanceof Error ? firstError.message : String(firstError)}`,
      );
    }

    return out;
  }

  getInstallTargets(update: PendingUpdate): InstallTarget[] {
    const versionedVsix = this.buildVsixUri(update);
    const versionedId = `${update.extensionId}@${update.latestVersion}`;
    return versionedVsix ? [versionedVsix, versionedId] : [versionedId];
  }

  private async queryOne(
    extensionId: string,
    includePreRelease: boolean,
  ): Promise<RegistryExtension | undefined> {
    const parts = splitExtensionId(extensionId);
    if (!parts) return undefined;

    const normalizedId = `${parts.namespace}.${parts.name}`;
    const latest = await this.fetchQuery(normalizedId);
    if (!latest) return undefined;

    const candidates = versionCandidates(latest, includePreRelease);
    for (const version of candidates) {
      const meta =
        version === latest.version
          ? latest
          : await this.fetchVersion(parts, version);
      if (!meta) continue;

      const isPreRelease = Boolean(meta.preRelease) || semver.prerelease(meta.version) !== null;
      if (!includePreRelease && isPreRelease) continue;
      if (!meta.timestamp) continue;

      return {
        extensionId: `${parts.namespace}.${parts.name}`.toLowerCase(),
        latest: {
          version: meta.version,
          lastUpdated: meta.timestamp,
          isPreRelease,
        },
      };
    }

    return undefined;
  }

  private async fetchQuery(extensionId: string): Promise<RawExtension | undefined> {
    const url = new URL(`${this.baseUrl}/api/-/query`);
    url.searchParams.set('extensionId', extensionId);
    url.searchParams.set('includeAllVersions', 'true');
    url.searchParams.set('size', '1');

    const res = await fetchWithTimeout(url.toString());
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);

    const data = (await res.json()) as QueryResponse;
    return data.extensions?.[0];
  }

  private async fetchVersion(
    parts: ExtensionParts,
    version: string,
  ): Promise<RawExtension | undefined> {
    const url = `${this.baseUrl}/api/${encodeURIComponent(parts.namespace)}/${encodeURIComponent(parts.name)}/${encodeURIComponent(version)}`;
    const res = await fetchWithTimeout(url);
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    return (await res.json()) as RawExtension;
  }

  private buildVsixUri(update: PendingUpdate): vscode.Uri | undefined {
    const parts = splitExtensionId(update.extensionId);
    if (!parts) return undefined;

    const fileName = `${parts.namespace}.${parts.name}-${update.latestVersion}.vsix`;
    const url = `${this.baseUrl}/api/${encodeURIComponent(parts.namespace)}/${encodeURIComponent(parts.name)}/${encodeURIComponent(update.latestVersion)}/file/${encodeURIComponent(fileName)}`;
    return vscode.Uri.parse(url);
  }
}

function versionCandidates(
  latest: RawExtension,
  includePreRelease: boolean,
): string[] {
  const versions = Object.keys(latest.allVersions ?? {})
    .filter((v) => semver.valid(v))
    .filter((v) => includePreRelease || semver.prerelease(v) === null);

  if (semver.valid(latest.version)) {
    versions.push(latest.version);
  }

  return [...new Set(versions)].sort(semver.rcompare);
}

function splitExtensionId(extensionId: string): ExtensionParts | undefined {
  const separator = extensionId.indexOf('.');
  if (separator <= 0 || separator === extensionId.length - 1) {
    return undefined;
  }
  return {
    namespace: extensionId.slice(0, separator).toLowerCase(),
    name: extensionId.slice(separator + 1).toLowerCase(),
  };
}

function normalizeBaseUrl(url: string): string {
  return url.replace(/\/+$/, '') || 'https://open-vsx.org';
}

async function fetchWithTimeout(url: string): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}
