import * as vscode from 'vscode';
import {
  CHECK_INTERVAL_HOURS,
  getLastCheckResult,
  onCheckResult,
  readConfig,
} from './cooldown';
import { isBuiltInAutoUpdateActive } from './autoUpdateGuard';
import { CheckResult, PendingUpdate } from './types';

type SectionId = 'ready' | 'waiting' | 'setting' | 'status';

type Node = SectionNode | UpdateNode | StatusNode;

interface SectionNode {
  kind: 'section';
  id: SectionId;
  label: string;
  count?: number;
}

export interface UpdateNode {
  kind: 'update';
  bucket: 'ready' | 'waiting';
  update: PendingUpdate;
}

interface StatusNode {
  kind: 'status';
  id: string;
  label: string;
  description: string;
  iconId: string;
  commandId?: string;
  tooltip?: string;
}

export class CooldownTreeProvider
  implements vscode.TreeDataProvider<Node>, vscode.Disposable
{
  private readonly _emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._emitter.event;
  private readonly disposables: vscode.Disposable[] = [];

  constructor() {
    this.disposables.push(
      onCheckResult(() => this._emitter.fire()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (
          e.affectsConfiguration('extensionCooldown') ||
          e.affectsConfiguration('extensions.autoUpdate')
        ) {
          this._emitter.fire();
        }
      }),
    );
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this._emitter.dispose();
  }

  refresh(): void {
    this._emitter.fire();
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (node.kind === 'section') {
      const label =
        node.count !== undefined ? `${node.label} (${node.count})` : node.label;
      const item = new vscode.TreeItem(
        label,
        vscode.TreeItemCollapsibleState.Expanded,
      );
      item.iconPath = sectionIcon(node.id);
      item.contextValue = `extensionCooldown.section.${node.id}`;
      return item;
    }

    if (node.kind === 'update') {
      const u = node.update;
      const item = new vscode.TreeItem(
        u.extensionId,
        vscode.TreeItemCollapsibleState.None,
      );
      if (node.bucket === 'ready') {
        item.description = `${u.currentVersion} -> ${u.latestVersion}`;
        item.iconPath = new vscode.ThemeIcon('cloud-download');
        item.contextValue = 'extensionCooldown.ready';
        item.tooltip = `Released ${u.ageDays.toFixed(1)} days ago (cooldown ${u.requiredDays}d)`;
      } else {
        const remaining = Math.max(0, u.requiredDays - u.ageDays);
        item.description = `${u.currentVersion} -> ${u.latestVersion} - ${remaining.toFixed(1)}d left`;
        item.iconPath = new vscode.ThemeIcon('history');
        item.contextValue = 'extensionCooldown.waiting';
        item.tooltip = `${u.ageDays.toFixed(1)} / ${u.requiredDays} days elapsed`;
      }
      return item;
    }

    const item = new vscode.TreeItem(
      node.label,
      vscode.TreeItemCollapsibleState.None,
    );
    item.description = node.description;
    item.iconPath = new vscode.ThemeIcon(node.iconId);
    item.tooltip = node.tooltip;
    item.contextValue = `extensionCooldown.status.${node.id}`;
    if (node.commandId) {
      item.command = {
        command: node.commandId,
        title: node.label,
      };
    }
    return item;
  }

  getChildren(node?: Node): Node[] {
    if (!node) {
      return rootSections();
    }
    if (node.kind === 'section') {
      const result = getLastCheckResult();
      if (node.id === 'ready') return updateNodes(result?.ready, 'ready');
      if (node.id === 'waiting') return updateNodes(result?.waiting, 'waiting');
      if (node.id === 'setting') return settingNodes();
      return statusNodes(result);
    }
    return [];
  }
}

function rootSections(): SectionNode[] {
  const r = getLastCheckResult();
  return [
    { kind: 'section', id: 'ready', label: 'Ready to update', count: r?.ready.length ?? 0 },
    { kind: 'section', id: 'waiting', label: 'In cooldown', count: r?.waiting.length ?? 0 },
    { kind: 'section', id: 'setting', label: 'Setting' },
    { kind: 'section', id: 'status', label: 'Status' },
  ];
}

function updateNodes(
  list: PendingUpdate[] | undefined,
  bucket: 'ready' | 'waiting',
): UpdateNode[] {
  if (!list || list.length === 0) return [];
  return list.map((update) => ({ kind: 'update', bucket, update }));
}

function settingNodes(): StatusNode[] {
  const cfg = readConfig();
  return [
    {
      kind: 'status',
      id: 'days',
      label: 'Cooldown',
      description: `${cfg.days} day${cfg.days === 1 ? '' : 's'}`,
      iconId: 'calendar',
      commandId: 'extensionCooldown.setDays',
      tooltip: 'Click to change cooldown days',
    },
    {
      kind: 'status',
      id: 'autoInstall',
      label: 'Auto-install after cooldown',
      description: cfg.autoInstallAfterCooldown ? 'on' : 'off',
      iconId: cfg.autoInstallAfterCooldown ? 'check' : 'circle-slash',
      commandId: 'extensionCooldown.toggleAutoInstall',
      tooltip: 'Click to toggle auto-install',
    },
    {
      kind: 'status',
      id: 'includePreRelease',
      label: 'Pre-release',
      description: cfg.includePreRelease ? 'included' : 'stable only',
      iconId: cfg.includePreRelease ? 'beaker' : 'verified',
      commandId: 'extensionCooldown.toggleIncludePreRelease',
      tooltip: 'Click to toggle pre-release handling',
    },
  ];
}

function statusNodes(result: CheckResult | undefined): StatusNode[] {
  const autoUpdateOn = isBuiltInAutoUpdateActive();
  const nodes: StatusNode[] = [
    {
      kind: 'status',
      id: 'interval',
      label: 'Check interval',
      description: `${CHECK_INTERVAL_HOURS}h`,
      iconId: 'clock',
    },
    {
      kind: 'status',
      id: 'lastCheck',
      label: 'Last check',
      description: result?.lastCheck
        ? formatRelative(Date.now() - result.lastCheck)
        : 'never',
      iconId: 'history',
      commandId: 'extensionCooldown.view.refresh',
      tooltip: 'Click to check now',
    },
    {
      kind: 'status',
      id: 'autoUpdate',
      label: 'Built-in auto-update',
      description: autoUpdateOn ? 'on - bypasses cooldown' : 'off',
      iconId: autoUpdateOn ? 'warning' : 'shield',
      commandId: autoUpdateOn
        ? 'extensionCooldown.disableBuiltInAutoUpdate'
        : undefined,
      tooltip: autoUpdateOn
        ? 'Click to disable built-in auto-update'
        : 'Built-in auto-update is disabled. Cooldown is in effect.',
    },
  ];

  if (result?.lastError) {
    nodes.push({
      kind: 'status',
      id: 'lastError',
      label: 'Last error',
      description: truncate(result.lastError, 48),
      iconId: 'warning',
      commandId: 'extensionCooldown.view.refresh',
      tooltip: result.lastError,
    });
  }

  return nodes;
}

function sectionIcon(id: SectionId): vscode.ThemeIcon {
  switch (id) {
    case 'ready':
      return new vscode.ThemeIcon('cloud-download');
    case 'waiting':
      return new vscode.ThemeIcon('history');
    case 'setting':
      return new vscode.ThemeIcon('settings-gear');
    case 'status':
      return new vscode.ThemeIcon('info');
  }
}

function formatRelative(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function truncate(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(0, maxLength - 3))}...`;
}
