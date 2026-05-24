import * as vscode from 'vscode';

const DISMISSED_KEY = 'dismissedVersions';
const LAST_CHECK_KEY = 'lastCheckTime';

type StoredDismissedVersions = Record<string, string | string[]>;
type DismissedVersions = Record<string, string[]>;

export class State {
  constructor(private readonly memento: vscode.Memento) {}

  isDismissed(extensionId: string, version: string): boolean {
    const map = this.getDismissedVersions();
    return (map[extensionId.toLowerCase()] ?? []).includes(version);
  }

  async dismiss(extensionId: string, version: string): Promise<void> {
    const key = extensionId.toLowerCase();
    const map = this.getDismissedVersions();
    const versions = map[key] ?? [];
    if (!versions.includes(version)) {
      map[key] = [...versions, version];
    }
    await this.memento.update(DISMISSED_KEY, map);
  }

  async clearAllDismissed(): Promise<void> {
    await this.memento.update(DISMISSED_KEY, {});
  }

  getLastCheck(): number {
    return this.memento.get<number>(LAST_CHECK_KEY, 0);
  }

  async setLastCheck(timestamp: number): Promise<void> {
    await this.memento.update(LAST_CHECK_KEY, timestamp);
  }

  private getDismissedVersions(): DismissedVersions {
    const stored = this.memento.get<StoredDismissedVersions>(DISMISSED_KEY, {});
    const normalized: DismissedVersions = {};

    for (const [extensionId, value] of Object.entries(stored)) {
      normalized[extensionId.toLowerCase()] = Array.isArray(value)
        ? value
        : [value];
    }

    return normalized;
  }
}
