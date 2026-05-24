import * as vscode from 'vscode';
import * as semver from 'semver';
import { PendingUpdate, RegistryExtension } from '../types';
import { ExtensionRegistry, InstallTarget } from './types';

const FILTER_TYPE_EXTENSION_NAME = 7;
const FLAG_INCLUDE_VERSIONS = 0x1;
const FLAG_INCLUDE_VERSION_PROPERTIES = 0x10;
const FLAG_EXCLUDE_NON_VALIDATED = 0x20;
const PRE_RELEASE_PROPERTY_KEY = 'Microsoft.VisualStudio.Code.PreRelease';
const MAX_QUERY_BATCH_SIZE = 50;
const REQUEST_TIMEOUT_MS = 30_000;

interface RawVersion {
  version: string;
  lastUpdated: string;
  properties?: Array<{ key: string; value: string }>;
}

interface RawExtension {
  publisher: { publisherName: string };
  extensionName: string;
  versions: RawVersion[];
}

interface QueryResponse {
  results: Array<{ extensions: RawExtension[] }>;
}

export class VisualStudioMarketplaceRegistry implements ExtensionRegistry {
  readonly label = 'Visual Studio Marketplace';

  constructor(private readonly galleryUrl: string) {}

  async queryLatest(
    extensionIds: string[],
    includePreRelease: boolean,
  ): Promise<Map<string, RegistryExtension>> {
    const out = new Map<string, RegistryExtension>();
    if (extensionIds.length === 0) return out;

    for (const batch of chunks(extensionIds, MAX_QUERY_BATCH_SIZE)) {
      const result = await this.queryLatestBatch(batch, includePreRelease);
      for (const [key, value] of result) out.set(key, value);
    }

    return out;
  }

  getInstallTargets(update: PendingUpdate): InstallTarget[] {
    const versionedVsix = this.buildVsixUri(update);
    const versionedId = `${update.extensionId}@${update.latestVersion}`;
    return versionedVsix ? [versionedVsix, versionedId] : [versionedId];
  }

  private async queryLatestBatch(
    extensionIds: string[],
    includePreRelease: boolean,
  ): Promise<Map<string, RegistryExtension>> {
    const out = new Map<string, RegistryExtension>();
    const body = {
      filters: [
        {
          criteria: extensionIds.map((id) => ({
            filterType: FILTER_TYPE_EXTENSION_NAME,
            value: id,
          })),
          pageNumber: 1,
          pageSize: extensionIds.length,
        },
      ],
      flags:
        FLAG_INCLUDE_VERSIONS |
        FLAG_INCLUDE_VERSION_PROPERTIES |
        FLAG_EXCLUDE_NON_VALIDATED,
    };

    const res = await fetchWithTimeout(this.galleryUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json;api-version=3.0-preview.1',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }

    const data = (await res.json()) as QueryResponse;
    const extensions = data.results?.[0]?.extensions ?? [];

    for (const e of extensions) {
      const id = `${e.publisher.publisherName}.${e.extensionName}`.toLowerCase();
      const pick = pickVersion(e.versions ?? [], includePreRelease);
      if (!pick) continue;
      out.set(id, { extensionId: id, latest: pick });
    }

    return out;
  }

  private buildVsixUri(update: PendingUpdate): vscode.Uri | undefined {
    const separator = update.extensionId.indexOf('.');
    if (separator <= 0 || separator === update.extensionId.length - 1) {
      return undefined;
    }

    const publisher = update.extensionId.slice(0, separator);
    const extensionName = update.extensionId.slice(separator + 1);

    try {
      const url = new URL(this.galleryUrl);
      if (!/\/extensionquery\/?$/i.test(url.pathname)) return undefined;

      url.pathname = url.pathname.replace(
        /\/extensionquery\/?$/i,
        `/publishers/${encodeURIComponent(publisher)}/vsextensions/${encodeURIComponent(extensionName)}/${encodeURIComponent(update.latestVersion)}/vspackage`,
      );
      url.search = '';
      url.hash = '';
      return vscode.Uri.parse(url.toString());
    } catch {
      return undefined;
    }
  }
}

function pickVersion(
  versions: RawVersion[],
  includePreRelease: boolean,
): { version: string; lastUpdated: string; isPreRelease: boolean } | undefined {
  return versions
    .filter((v) => semver.valid(v.version))
    .map((v) => ({ ...v, isPreRelease: isPreRelease(v) }))
    .filter((v) => includePreRelease || !v.isPreRelease)
    .sort((a, b) => semver.rcompare(a.version, b.version))[0];
}

function isPreRelease(v: RawVersion): boolean {
  const hasMarketplaceFlag = v.properties?.some(
    (p) => p.key === PRE_RELEASE_PROPERTY_KEY && p.value === 'true',
  );
  return Boolean(hasMarketplaceFlag) || semver.prerelease(v.version) !== null;
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}
