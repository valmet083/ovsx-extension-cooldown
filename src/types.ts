export type RegistryKind = 'visualstudio' | 'openvsx';

export interface RegistryVersion {
  version: string;
  lastUpdated: string;
  isPreRelease: boolean;
}

export interface RegistryExtension {
  extensionId: string;
  latest: RegistryVersion;
}

export interface CooldownConfig {
  days: number;
  autoInstallAfterCooldown: boolean;
  includePreRelease: boolean;
  perExtensionOverride: Record<string, number>;
  ignored: string[];
  registry: RegistryKind;
  visualStudioMarketplaceUrl: string;
  openVsxUrl: string;
}

export interface PendingUpdate {
  extensionId: string;
  currentVersion: string;
  latestVersion: string;
  ageDays: number;
  requiredDays: number;
  registry: RegistryKind;
  installTargets: SerializedInstallTarget[];
}

export interface CheckResult {
  ready: PendingUpdate[];
  waiting: PendingUpdate[];
  lastCheck: number;
  lastError?: string;
}

export interface SerializedInstallTarget {
  kind: 'id' | 'uri';
  value: string;
}
