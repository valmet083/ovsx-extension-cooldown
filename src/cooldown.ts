import * as vscode from 'vscode';
import * as semver from 'semver';
import { createRegistry, formatInstallTarget } from './registry';
import { InstallTarget } from './registry/types';
import { State } from './state';
import {
  CheckResult,
  CooldownConfig,
  PendingUpdate,
  RegistryKind,
  SerializedInstallTarget,
} from './types';

const DAY_MS = 86_400_000;
const DEFAULT_VISUAL_STUDIO_MARKETPLACE_URL =
  'https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery';
const DEFAULT_OPEN_VSX_URL = 'https://open-vsx.org';

export const CHECK_INTERVAL_HOURS = 3;

const checkResultEmitter = new vscode.EventEmitter<CheckResult>();
export const onCheckResult = checkResultEmitter.event;
let lastResult: CheckResult | undefined;

export function getLastCheckResult(): CheckResult | undefined {
  return lastResult;
}

export function readConfig(): CooldownConfig {
  const c = vscode.workspace.getConfiguration('extensionCooldown');
  return {
    days: c.get<number>('days', 3),
    autoInstallAfterCooldown: c.get<boolean>('autoInstallAfterCooldown', false),
    includePreRelease: c.get<boolean>('includePreRelease', false),
    perExtensionOverride: c.get<Record<string, number>>('perExtensionOverride', {}),
    ignored: c.get<string[]>('ignored', []),
    registry: c.get<RegistryKind>('registry', 'visualstudio'),
    visualStudioMarketplaceUrl: readVisualStudioMarketplaceUrl(c),
    openVsxUrl: c.get<string>(
      'openVsxUrl',
      DEFAULT_OPEN_VSX_URL,
    ),
  };
}

export async function collectUpdates(
  state: State,
  output: vscode.OutputChannel,
): Promise<CheckResult | undefined> {
  const cfg = readConfig();
  const ignored = new Set(cfg.ignored.map((s) => s.toLowerCase()));
  const overrides = lowercaseKeys(cfg.perExtensionOverride);

  const installed = vscode.extensions.all.filter(
    (e) => !e.packageJSON.isBuiltin && !ignored.has(e.id.toLowerCase()),
  );
  if (installed.length === 0) {
    output.appendLine('[check] no user extensions to inspect');
    const empty: CheckResult = { ready: [], waiting: [], lastCheck: Date.now() };
    lastResult = empty;
    await state.setLastCheck(empty.lastCheck);
    checkResultEmitter.fire(empty);
    return empty;
  }

  const registry = createRegistry(cfg);
  output.appendLine(
    `[check] querying ${registry.label} for ${installed.length} extensions`,
  );
  let latest: Awaited<ReturnType<typeof registry.queryLatest>>;
  try {
    latest = await registry.queryLatest(
      installed.map((e) => e.id),
      cfg.includePreRelease,
    );
  } catch (err) {
    const message = `${registry.label} query failed: ${err instanceof Error ? err.message : String(err)}`;
    output.appendLine(`[check] ${message}`);
    await recordFailedCheck(state, message);
    return undefined;
  }
  const lastCheck = Date.now();
  await state.setLastCheck(lastCheck);

  const ready: PendingUpdate[] = [];
  const waiting: PendingUpdate[] = [];

  for (const ext of installed) {
    const meta = latest.get(ext.id.toLowerCase());
    if (!meta) {
      output.appendLine(`[skip] ${ext.id}: not returned by ${registry.label}`);
      continue;
    }

    const current = ext.packageJSON.version as string | undefined;
    if (!current) {
      output.appendLine(`[skip] ${ext.id}: no local version in packageJSON`);
      continue;
    }
    if (!semver.valid(current)) {
      output.appendLine(`[skip] ${ext.id}: local version "${current}" is not valid semver`);
      continue;
    }
    if (!semver.valid(meta.latest.version)) {
      output.appendLine(
        `[skip] ${ext.id}: registry version "${meta.latest.version}" is not valid semver`,
      );
      continue;
    }
    if (semver.gte(current, meta.latest.version)) {
      output.appendLine(
        `[skip] ${ext.id}: already up to date (local ${current} >= registry ${meta.latest.version}${meta.latest.isPreRelease ? ' [pre]' : ''})`,
      );
      continue;
    }
    if (state.isDismissed(ext.id, meta.latest.version)) {
      output.appendLine(
        `[skip] ${ext.id}: version ${meta.latest.version} previously dismissed`,
      );
      continue;
    }

    const ageDays = (lastCheck - new Date(meta.latest.lastUpdated).getTime()) / DAY_MS;
    const required = overrides[ext.id.toLowerCase()] ?? cfg.days;
    const entry: PendingUpdate = {
      extensionId: ext.id,
      currentVersion: current,
      latestVersion: meta.latest.version,
      ageDays,
      requiredDays: required,
      registry: cfg.registry,
      installTargets: [],
    };
    entry.installTargets = serializeInstallTargets(registry.getInstallTargets(entry));
    if (ageDays >= required) {
      ready.push(entry);
    } else {
      waiting.push(entry);
    }
  }

  for (const w of waiting) {
    output.appendLine(
      `[waiting] ${w.extensionId} ${w.currentVersion} -> ${w.latestVersion} (${w.ageDays.toFixed(1)}/${w.requiredDays} days)`,
    );
  }
  for (const r of ready) {
    output.appendLine(
      `[ready]   ${r.extensionId} ${r.currentVersion} -> ${r.latestVersion} (${r.ageDays.toFixed(1)} days old)`,
    );
  }

  const result: CheckResult = { ready, waiting, lastCheck };
  lastResult = result;
  checkResultEmitter.fire(result);
  return result;
}

export async function runCooldownCheck(
  state: State,
  output: vscode.OutputChannel,
): Promise<void> {
  const result = await collectUpdates(state, output);
  if (!result || result.ready.length === 0) return;

  const cfg = readConfig();
  if (cfg.autoInstallAfterCooldown) {
    const installed = await installAll(result.ready, output);
    if (installed > 0) promptReload(installed);
  } else {
    await promptUser(result.ready, state, output);
  }
}

export async function installSingle(
  update: PendingUpdate,
  output: vscode.OutputChannel,
  notifyOnFailure = true,
): Promise<boolean> {
  const cfg = readConfig();
  const registry = createRegistry(cfg);
  const targets =
    update.installTargets.length > 0
      ? deserializeInstallTargets(update.installTargets)
      : registry.getInstallTargets(update);
  let lastError: unknown;

  for (const target of targets) {
    try {
      output.appendLine(`[install] ${formatInstallTarget(target)}`);
      await vscode.commands.executeCommand(
        'workbench.extensions.installExtension',
        target,
      );
      return true;
    } catch (err) {
      lastError = err;
      output.appendLine(
        `[install] attempt failed for ${formatInstallTarget(target)}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  output.appendLine(
    `[install] failed for ${update.extensionId}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
  );
  if (notifyOnFailure) {
    notifyInstallFailure(
      `Extension Cooldown: failed to install ${update.extensionId} ${update.latestVersion}.`,
      output,
    );
  }
  return false;
}

export async function installAll(
  updates: PendingUpdate[],
  output: vscode.OutputChannel,
): Promise<number> {
  let ok = 0;
  let failed = 0;
  for (const u of updates) {
    if (await installSingle(u, output, false)) {
      ok++;
    } else {
      failed++;
    }
  }

  if (failed > 0) {
    notifyInstallFailure(
      `Extension Cooldown: failed to install ${failed} update(s). ${ok} installed.`,
      output,
    );
  }
  return ok;
}

export async function dismissUpdate(
  state: State,
  update: PendingUpdate,
  output: vscode.OutputChannel,
): Promise<void> {
  await state.dismiss(update.extensionId, update.latestVersion);
  output.appendLine(`[skip] ${update.extensionId} ${update.latestVersion}`);
  removeFromLastResult(update);
}

export function promptReload(count: number): void {
  void vscode.window
    .showInformationMessage(
      `Installed ${count} extension update(s). Reload the window to activate them.`,
      'Reload Window',
    )
    .then((choice) => {
      if (choice === 'Reload Window') {
        void vscode.commands.executeCommand('workbench.action.reloadWindow');
      }
    });
}

async function promptUser(
  ready: PendingUpdate[],
  state: State,
  output: vscode.OutputChannel,
): Promise<void> {
  const message =
    ready.length === 1
      ? `Extension update past cooldown: ${ready[0].extensionId} ${ready[0].currentVersion} -> ${ready[0].latestVersion}`
      : `${ready.length} extension updates are past their cooldown.`;

  const choice = await vscode.window.showInformationMessage(
    message,
    'Update All',
    'Show List',
    'Skip These Versions',
  );

  if (choice === 'Update All') {
    const installed = await installAll(ready, output);
    if (installed > 0) promptReload(installed);
  } else if (choice === 'Show List') {
    await vscode.commands.executeCommand('extensionCooldownView.focus');
    output.show(true);
  } else if (choice === 'Skip These Versions') {
    for (const u of ready) {
      await dismissUpdate(state, u, output);
    }
    output.appendLine(`[skip] dismissed ${ready.length} update(s)`);
  }
}

function lowercaseKeys(obj: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k.toLowerCase()] = v;
  }
  return out;
}

async function recordFailedCheck(
  state: State,
  lastError: string,
): Promise<void> {
  const lastCheck = Date.now();
  await state.setLastCheck(lastCheck);
  lastResult = { ready: [], waiting: [], lastCheck, lastError };
  checkResultEmitter.fire(lastResult);
}

function serializeInstallTargets(
  targets: InstallTarget[],
): SerializedInstallTarget[] {
  return targets.map((target) =>
    typeof target === 'string'
      ? { kind: 'id', value: target }
      : { kind: 'uri', value: target.toString() },
  );
}

function deserializeInstallTargets(
  targets: SerializedInstallTarget[],
): InstallTarget[] {
  return targets.map((target) =>
    target.kind === 'id' ? target.value : vscode.Uri.parse(target.value),
  );
}

function removeFromLastResult(update: PendingUpdate): void {
  if (!lastResult) return;

  const matches = (u: PendingUpdate) =>
    u.extensionId.toLowerCase() === update.extensionId.toLowerCase() &&
    u.latestVersion === update.latestVersion;

  lastResult = {
    ...lastResult,
    ready: lastResult.ready.filter((u) => !matches(u)),
    waiting: lastResult.waiting.filter((u) => !matches(u)),
  };
  checkResultEmitter.fire(lastResult);
}

function notifyInstallFailure(
  message: string,
  output: vscode.OutputChannel,
): void {
  void vscode.window
    .showErrorMessage(`${message} See the Extension Cooldown output for details.`, 'Open Output')
    .then((choice) => {
      if (choice === 'Open Output') {
        output.show(true);
      }
    });
}

function readVisualStudioMarketplaceUrl(
  cfg: vscode.WorkspaceConfiguration,
): string {
  const current = cfg.inspect<string>('visualStudioMarketplaceUrl');
  if (hasConfiguredValue(current)) {
    return cfg.get<string>(
      'visualStudioMarketplaceUrl',
      DEFAULT_VISUAL_STUDIO_MARKETPLACE_URL,
    );
  }

  const legacy = cfg.inspect<string>('galleryUrl');
  if (hasConfiguredValue(legacy)) {
    return cfg.get<string>('galleryUrl', DEFAULT_VISUAL_STUDIO_MARKETPLACE_URL);
  }

  return DEFAULT_VISUAL_STUDIO_MARKETPLACE_URL;
}

function hasConfiguredValue<T>(
  inspected:
    | {
        globalValue?: T;
        workspaceValue?: T;
        workspaceFolderValue?: T;
      }
    | undefined,
): boolean {
  return Boolean(
    inspected &&
      (inspected.globalValue !== undefined ||
        inspected.workspaceValue !== undefined ||
        inspected.workspaceFolderValue !== undefined),
  );
}
