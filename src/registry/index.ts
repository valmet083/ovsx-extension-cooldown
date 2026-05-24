import { CooldownConfig } from '../types';
import { ExtensionRegistry, InstallTarget } from './types';
import { OpenVsxRegistry } from './openVsx';

export function createRegistry(cfg: CooldownConfig): ExtensionRegistry {
  return new OpenVsxRegistry(cfg.openVsxUrl);
}

export function formatInstallTarget(target: InstallTarget): string {
  return typeof target === 'string' ? target : target.toString(true);
}
