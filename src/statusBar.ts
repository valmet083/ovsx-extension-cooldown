import * as vscode from 'vscode';
import { isBuiltInAutoUpdateActive } from './autoUpdateGuard';

export class CooldownStatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private readonly disposables: vscode.Disposable[] = [];

  constructor() {
    this.item = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Right,
      100,
    );
    this.item.name = 'Extension Cooldown';
    this.item.command = 'extensionCooldownView.focus';

    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('extensions.autoUpdate')) {
          this.update();
        }
      }),
    );

    this.update();
  }

  update(): void {
    if (isBuiltInAutoUpdateActive()) {
      this.item.text = '$(warning) Cooldown bypassed';
      this.item.tooltip =
        'Built-in extension auto-update is on. Extension Cooldown is bypassed.\nClick to open the Extension Cooldown panel.';
      this.item.backgroundColor = new vscode.ThemeColor(
        'statusBarItem.warningBackground',
      );
      this.item.show();
    } else {
      this.item.hide();
    }
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.item.dispose();
  }
}
