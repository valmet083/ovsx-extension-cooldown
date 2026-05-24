import { CooldownConfig } from '../types';
import { ExtensionRegistry, InstallTarget } from './types';
import { OpenVsxRegistry } from './openVsx';
import { VisualStudioMarketplaceRegistry } from './visualStudioMarketplace';

export function createRegistry(cfg: CooldownConfig): ExtensionRegistry {
  if (cfg.registry === 'openvsx') {
    return new OpenVsxRegistry(cfg.openVsxUrl);
  }

  return new VisualStudioMarketplaceRegistry(cfg.visualStudioMarketplaceUrl);
}

export function formatInstallTarget(target: InstallTarget): string {
  return typeof target === 'string' ? target : target.toString(true);
}
