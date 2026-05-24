import * as vscode from 'vscode';

const EXTENSIONS_SCOPE = 'extensions';
const AUTO_UPDATE_KEY = 'autoUpdate';

export function readBuiltInAutoUpdate(): boolean | 'onlyEnabledExtensions' {
  const v = vscode.workspace
    .getConfiguration(EXTENSIONS_SCOPE)
    .get<boolean | string>(AUTO_UPDATE_KEY);
  if (v === 'onlyEnabledExtensions') return 'onlyEnabledExtensions';
  return v === true;
}

export function isBuiltInAutoUpdateActive(): boolean {
  const v = readBuiltInAutoUpdate();
  return v === true || v === 'onlyEnabledExtensions';
}

export async function disableBuiltInAutoUpdate(
  output: vscode.OutputChannel,
): Promise<void> {
  const cfg = vscode.workspace.getConfiguration(EXTENSIONS_SCOPE);
  const inspected = cfg.inspect<boolean | string>(AUTO_UPDATE_KEY);

  await cfg.update(AUTO_UPDATE_KEY, false, vscode.ConfigurationTarget.Global);
  output.appendLine('[guard] extensions.autoUpdate set to false at user scope');

  if (inspected?.workspaceValue !== undefined) {
    await cfg.update(AUTO_UPDATE_KEY, false, vscode.ConfigurationTarget.Workspace);
    output.appendLine('[guard] extensions.autoUpdate set to false at workspace scope');
  }

  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    const folderCfg = vscode.workspace.getConfiguration(EXTENSIONS_SCOPE, folder.uri);
    const folderInspected = folderCfg.inspect<boolean | string>(AUTO_UPDATE_KEY);
    if (folderInspected?.workspaceFolderValue === undefined) continue;

    try {
      await folderCfg.update(
        AUTO_UPDATE_KEY,
        false,
        vscode.ConfigurationTarget.WorkspaceFolder,
      );
      output.appendLine(
        `[guard] extensions.autoUpdate set to false for workspace folder ${folder.name}`,
      );
    } catch (err) {
      output.appendLine(
        `[guard] failed to update extensions.autoUpdate for workspace folder ${folder.name}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
