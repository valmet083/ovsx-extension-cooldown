import type * as vscode from 'vscode';
import type { PendingUpdate, RegistryExtension } from '../types';

export type InstallTarget = string | vscode.Uri;

export interface ExtensionRegistry {
  readonly label: string;
  queryLatest(
    extensionIds: string[],
    includePreRelease: boolean,
  ): Promise<Map<string, RegistryExtension>>;
  getInstallTargets(update: PendingUpdate): InstallTarget[];
}
