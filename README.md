# Extension Cooldown

Extension Cooldown delays VS Code extension updates until the newest available version has aged past a configurable cooldown period.

This is useful when you want to avoid installing extension updates immediately after release, while still keeping a visible list of updates that are ready or waiting.

## Features

- Checks installed user extensions against the Visual Studio Marketplace or Open VSX.
- Separates updates into "Ready to update" and "In cooldown".
- Lets you install one ready update, install all ready updates, or skip a specific version.
- Supports a global cooldown, per-extension overrides, ignored extensions, and optional pre-release handling.
- Warns when VS Code built-in extension auto-update is enabled, because that can bypass the cooldown.

## Important setup

VS Code's built-in `extensions.autoUpdate` setting can install extension updates before this extension has a chance to apply the cooldown.

Use the `Extension Cooldown: Disable VS Code Built-in Auto-Update` command, or set this manually:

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
- `Extension Cooldown: Disable VS Code Built-in Auto-Update`

The Extension Cooldown activity bar view also includes refresh, install, skip, and update-all actions.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `extensionCooldown.registry` | `visualstudio` | Registry used to check for updates: `visualstudio` or `openvsx`. |
| `extensionCooldown.days` | `3` | Number of days an update must age before it is offered. |
| `extensionCooldown.autoInstallAfterCooldown` | `false` | Automatically install ready updates instead of prompting. |
| `extensionCooldown.includePreRelease` | `false` | Include pre-release extension versions in cooldown checks. |
| `extensionCooldown.perExtensionOverride` | `{}` | Per-extension cooldown days keyed by extension id, such as `ms-python.python`. |
| `extensionCooldown.ignored` | `[]` | Extension ids to exclude from cooldown management. |
| `extensionCooldown.visualStudioMarketplaceUrl` | Visual Studio Marketplace endpoint | Advanced user setting: override the Visual Studio Marketplace extensionquery endpoint. |
| `extensionCooldown.openVsxUrl` | `https://open-vsx.org` | Advanced user setting: override the Open VSX Registry base URL. |
| `extensionCooldown.galleryUrl` | Visual Studio Marketplace endpoint | Deprecated legacy user setting. Use `extensionCooldown.visualStudioMarketplaceUrl`. |

## Registry support

By default, Extension Cooldown checks the Visual Studio Marketplace:

```json
{
  "extensionCooldown.registry": "visualstudio"
}
```

For editors that use Open VSX, switch the registry:

```json
{
  "extensionCooldown.registry": "openvsx"
}
```

## Limitations

- The extension needs network access to check the configured registry.
- The Visual Studio Marketplace and Open VSX can contain different versions of the same extension. The cooldown decision is based only on the selected registry.
- Registry URL settings are application-scoped so a workspace cannot silently redirect update checks to a custom host.
- If another tool updates extensions independently, those updates can bypass the cooldown.
