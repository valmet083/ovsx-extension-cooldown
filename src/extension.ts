import * as vscode from 'vscode';
import {
  CHECK_INTERVAL_HOURS,
  collectUpdates,
  dismissUpdate,
  installAll,
  installSingle,
  promptReload,
  runCooldownCheck,
} from './cooldown';
import { State } from './state';
import { disableBuiltInAutoUpdate } from './autoUpdateGuard';
import { CooldownStatusBar } from './statusBar';
import { CooldownTreeProvider } from './treeView';
import type { UpdateNode } from './treeView';
import { CheckRunCoordinator } from './checkRunCoordinator';

const STARTUP_DELAY_MS = 5_000;
const CHECK_INTERVAL_MS = CHECK_INTERVAL_HOURS * 3_600_000;

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('Extension Cooldown');
  context.subscriptions.push(output);

  const state = new State(context.globalState);
  const checkRunner = new CheckRunCoordinator(context.globalStorageUri.fsPath, output);
  const scheduler = new Scheduler(state, output, checkRunner);
  const tree = new CooldownTreeProvider();

  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('extensionCooldownView', tree),
    tree,
    vscode.commands.registerCommand('extensionCooldown.checkNow', async () => {
      output.show(true);
      await checkRunner.run(
        'manual check',
        () => runCooldownCheck(state, output),
        { notifyIfBusy: true },
      );
    }),
    vscode.commands.registerCommand('extensionCooldown.clearDismissed', async () => {
      await state.clearAllDismissed();
      tree.refresh();
      void vscode.window.showInformationMessage(
        'Extension Cooldown: skipped versions cleared.',
      );
    }),
    vscode.commands.registerCommand('extensionCooldown.setDays', async () => {
      await promptForDays(output);
    }),
    vscode.commands.registerCommand('extensionCooldown.toggleAutoInstall', async () => {
      await pickAutoInstall(output);
    }),
    vscode.commands.registerCommand('extensionCooldown.toggleIncludePreRelease', async () => {
      await pickIncludePreRelease(output);
    }),
    vscode.commands.registerCommand('extensionCooldown.disableBuiltInAutoUpdate', async () => {
      await disableBuiltInAutoUpdate(output);
      void vscode.window.showInformationMessage(
        'Extension Cooldown: built-in extension auto-update disabled.',
      );
    }),
    vscode.commands.registerCommand('extensionCooldown.view.refresh', async () => {
      await checkRunner.run(
        'view refresh',
        () => runCooldownCheck(state, output),
        { notifyIfBusy: true },
      );
    }),
    vscode.commands.registerCommand('extensionCooldown.view.updateAll', async () => {
      await updateAllFromView(state, output, checkRunner);
    }),
    vscode.commands.registerCommand(
      'extensionCooldown.view.installUpdate',
      async (node?: UpdateNode) => {
        if (!node || node.kind !== 'update') return;
        const ok = await installSingle(node.update, output);
        if (ok) {
          promptReload(1);
          await checkRunner.run('post-install refresh', () =>
            runCooldownCheck(state, output),
          );
        }
      },
    ),
    vscode.commands.registerCommand(
      'extensionCooldown.view.skipUpdate',
      async (node?: UpdateNode) => {
        if (!node || node.kind !== 'update') return;
        await dismissUpdate(state, node.update, output);
        tree.refresh();
      },
    ),
    new CooldownStatusBar(),
    checkRunner,
    scheduler,
  );

  scheduler.start();
}

export function deactivate(): void {
  // Disposed via context.subscriptions.
}

async function updateAllFromView(
  state: State,
  output: vscode.OutputChannel,
  checkRunner: CheckRunCoordinator,
): Promise<void> {
  await checkRunner.run(
    'update all',
    async () => {
      const result = await collectUpdates(state, output);
      if (!result || result.ready.length === 0) {
        void vscode.window.showInformationMessage(
          'Extension Cooldown: no updates are past the cooldown.',
        );
        return;
      }
      const installed = await installAll(result.ready, output);
      if (installed > 0) promptReload(installed);
    },
    { notifyIfBusy: true },
  );
}

async function promptForDays(output: vscode.OutputChannel): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('extensionCooldown');
  const current = cfg.get<number>('days', 3);

  const input = await vscode.window.showInputBox({
    title: 'Extension Cooldown: Cooldown Days',
    prompt: 'How many days must an extension update age before it is offered?',
    value: String(current),
    validateInput: (v) => {
      const n = Number(v);
      if (!Number.isFinite(n)) return 'Enter a number.';
      if (n < 0) return 'Must be 0 or greater.';
      return undefined;
    },
  });
  if (input === undefined) return;

  const days = Number(input);
  const target = await pickConfigTarget('Apply cooldown days to which scope?');
  if (target === undefined) return;

  await cfg.update('days', days, target);
  output.appendLine(
    `[config] extensionCooldown.days set to ${days} at ${configTargetName(target)} scope`,
  );
  void vscode.window.showInformationMessage(
    `Extension Cooldown: cooldown set to ${days} day(s).`,
  );
}

async function pickIncludePreRelease(output: vscode.OutputChannel): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('extensionCooldown');
  const current = cfg.get<boolean>('includePreRelease', false);

  const pick = await vscode.window.showQuickPick(
    [
      {
        label: 'Stable only',
        description: 'Ignore pre-release versions (default)',
        value: false,
        picked: current === false,
      },
      {
        label: 'Included',
        description: 'Also consider pre-release versions as updates',
        value: true,
        picked: current === true,
      },
    ],
    { title: `Pre-release (currently: ${current ? 'included' : 'stable only'})` },
  );
  if (!pick) return;

  const target = await pickConfigTarget('Apply pre-release setting to which scope?');
  if (target === undefined) return;

  await cfg.update('includePreRelease', pick.value, target);
  output.appendLine(
    `[config] extensionCooldown.includePreRelease set to ${pick.value} at ${configTargetName(target)} scope`,
  );
  void vscode.window.showInformationMessage(
    `Extension Cooldown: pre-release ${pick.value ? 'included' : 'stable only'}.`,
  );
}

async function pickAutoInstall(output: vscode.OutputChannel): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('extensionCooldown');
  const current = cfg.get<boolean>('autoInstallAfterCooldown', false);

  const pick = await vscode.window.showQuickPick(
    [
      {
        label: 'On',
        description: 'Install updates automatically once they pass the cooldown',
        value: true,
        picked: current === true,
      },
      {
        label: 'Off',
        description: 'Prompt before installing (default)',
        value: false,
        picked: current === false,
      },
    ],
    { title: `Auto-install after cooldown (currently: ${current ? 'on' : 'off'})` },
  );
  if (!pick) return;

  const target = await pickConfigTarget('Apply auto-install setting to which scope?');
  if (target === undefined) return;

  await cfg.update('autoInstallAfterCooldown', pick.value, target);
  output.appendLine(
    `[config] extensionCooldown.autoInstallAfterCooldown set to ${pick.value} at ${configTargetName(target)} scope`,
  );
  void vscode.window.showInformationMessage(
    `Extension Cooldown: auto-install ${pick.value ? 'enabled' : 'disabled'}.`,
  );
}

async function pickConfigTarget(
  title: string,
): Promise<vscode.ConfigurationTarget | undefined> {
  if (!vscode.workspace.workspaceFolders || vscode.workspace.workspaceFolders.length === 0) {
    return vscode.ConfigurationTarget.Global;
  }
  const pick = await vscode.window.showQuickPick(
    [
      { label: 'User (global)', target: vscode.ConfigurationTarget.Global },
      { label: 'Workspace', target: vscode.ConfigurationTarget.Workspace },
    ],
    { title },
  );
  return pick?.target;
}

function configTargetName(target: vscode.ConfigurationTarget): string {
  switch (target) {
    case vscode.ConfigurationTarget.Global:
      return 'user';
    case vscode.ConfigurationTarget.Workspace:
      return 'workspace';
    case vscode.ConfigurationTarget.WorkspaceFolder:
      return 'workspace-folder';
    default:
      return 'unknown';
  }
}

class Scheduler implements vscode.Disposable {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private disposed = false;

  constructor(
    private readonly state: State,
    private readonly output: vscode.OutputChannel,
    private readonly checkRunner: CheckRunCoordinator,
  ) {}

  start(): void {
    if (this.disposed) return;
    this.scheduleNext(STARTUP_DELAY_MS);
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  private scheduleNext(delayMs: number): void {
    if (this.disposed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.tick();
    }, delayMs);
  }

  private async tick(): Promise<void> {
    if (this.disposed) return;
    if (this.running) return;
    this.running = true;
    try {
      await this.checkRunner.run('scheduled check', () =>
        runCooldownCheck(this.state, this.output),
      );
    } catch (err) {
      this.output.appendLine(
        `[scheduler] tick failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.running = false;
    }
    if (this.disposed) return;
    this.scheduleNext(CHECK_INTERVAL_MS);
  }
}
