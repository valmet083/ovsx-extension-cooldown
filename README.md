# Extension Cooldown

[![Open VSX Downloads](https://img.shields.io/open-vsx/dt/valmet083/extension-cooldown)](https://open-vsx.org/extension/valmet083/extension-cooldown)

Extension Cooldown delays editor extension updates until the newest available version has aged past a configurable cooldown period.

This is useful when you want to avoid installing extension updates immediately after release, while still keeping a visible list of updates that are ready or waiting.

## Features

- Checks installed user extensions against Open VSX.
- Separates updates into "Ready to update" and "In cooldown".
- Lets you install one ready update, install all ready updates, or skip a specific version.
- Supports a global cooldown, per-extension overrides, ignored extensions, and optional pre-release handling.
- Warns when built-in extension auto-update is enabled, because that can bypass the cooldown.

## Important setup

The built-in `extensions.autoUpdate` setting can install extension updates before this extension has a chance to apply the cooldown.

Use the built-in auto-update disable command, or set this manually:

```json
{
  "extensions.autoUpdate": false
}
```

## Commands

- `Extension Cooldown: Check for Updates Now`
- `Extension Cooldown: Clear Skipped Versions`
- `Extension Cooldown: Set Cooldown Days`
- `Extension Cooldown: Toggle Auto-Install After Cooldown`
- `Extension Cooldown: Toggle Include Pre-Release`
- `Extension Cooldown: Disable Built-in Auto-Update`

The Extension Cooldown activity bar view also includes refresh, install, skip, and update-all actions.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `extensionCooldown.days` | `3` | Number of days an update must age before it is offered. |
| `extensionCooldown.autoInstallAfterCooldown` | `false` | Automatically install ready updates instead of prompting. |
| `extensionCooldown.includePreRelease` | `false` | Include pre-release extension versions in cooldown checks. |
| `extensionCooldown.perExtensionOverride` | `{}` | Per-extension cooldown days keyed by extension id, such as `ms-python.python`. |
| `extensionCooldown.ignored` | `[]` | Extension ids to exclude from cooldown management. |
| `extensionCooldown.openVsxUrl` | `https://open-vsx.org` | Advanced user setting: override the Open VSX Registry base URL. |

## Registry support

Extension Cooldown checks Open VSX by default. You can point it at a compatible Open VSX registry mirror:

```json
{
  "extensionCooldown.openVsxUrl": "https://open-vsx.org"
}
```

## Limitations

- Visual Studio Marketplace is not supported. This extension only queries Open VSX, so editors that use Visual Studio Marketplace by default (such as VSCode) will not find updates through this extension. See [Open VSX-compatible editors](https://www.eclipse.org/legal/open-vsx-registry-faq/) for the supported ecosystem.
- The extension needs network access to check Open VSX.
- Extensions that are not available on Open VSX are not managed.
- Registry URL settings are application-scoped so a workspace cannot silently redirect update checks to a custom host.
- If another tool updates extensions independently, those updates can bypass the cooldown.
