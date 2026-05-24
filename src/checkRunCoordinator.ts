import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';

const CHECK_LOCK_TTL_MS = 15 * 60_000;
const CHECK_LOCK_DIR = 'check.lock';
const CHECK_LOCK_META = 'owner.json';

interface CheckLockMeta {
  owner: string;
  operation: string;
  createdAt: number;
  expiresAt: number;
}

export type ExclusiveRunResult<T> =
  | { ran: true; value: T }
  | { ran: false };

export class CheckRunCoordinator implements vscode.Disposable {
  private readonly owner = randomUUID();
  private readonly lockDir: string;
  private running = false;
  private disposed = false;

  constructor(
    storagePath: string,
    private readonly output: vscode.OutputChannel,
  ) {
    this.lockDir = path.join(storagePath, CHECK_LOCK_DIR);
  }

  async run<T>(
    operation: string,
    task: () => Promise<T>,
    options: { notifyIfBusy?: boolean } = {},
  ): Promise<ExclusiveRunResult<T>> {
    if (this.disposed) return { ran: false };

    if (this.running) {
      this.reportBusy(operation, 'another check is already running in this window', options);
      return { ran: false };
    }

    this.running = true;
    let locked = false;

    try {
      try {
        locked = await this.acquire(operation);
      } catch (err) {
        this.output.appendLine(
          `[check] lock unavailable; continuing without cross-window lock: ${err instanceof Error ? err.message : String(err)}`,
        );
        return { ran: true, value: await task() };
      }

      if (!locked) {
        this.reportBusy(operation, 'another window is already running a check', options);
        return { ran: false };
      }

      return { ran: true, value: await task() };
    } finally {
      if (locked) {
        await this.release();
      }
      this.running = false;
    }
  }

  dispose(): void {
    this.disposed = true;
  }

  private async acquire(operation: string): Promise<boolean> {
    await fs.mkdir(path.dirname(this.lockDir), { recursive: true });

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await fs.mkdir(this.lockDir);
        await this.writeMeta(operation);
        return true;
      } catch (err) {
        if (!isAlreadyExists(err)) throw err;
        if (!(await this.removeIfStale())) return false;
      }
    }

    return false;
  }

  private async writeMeta(operation: string): Promise<void> {
    const now = Date.now();
    const meta: CheckLockMeta = {
      owner: this.owner,
      operation,
      createdAt: now,
      expiresAt: now + CHECK_LOCK_TTL_MS,
    };
    await fs.writeFile(
      path.join(this.lockDir, CHECK_LOCK_META),
      JSON.stringify(meta),
      'utf8',
    );
  }

  private async removeIfStale(): Promise<boolean> {
    const now = Date.now();
    const meta = await this.readMeta();
    if (meta && meta.expiresAt > now) return false;

    if (!meta) {
      const stats = await fs.stat(this.lockDir).catch(() => undefined);
      if (stats && now - stats.mtimeMs < CHECK_LOCK_TTL_MS) return false;
    }

    await fs.rm(this.lockDir, { recursive: true, force: true });
    this.output.appendLine('[check] removed stale check lock');
    return true;
  }

  private async readMeta(): Promise<CheckLockMeta | undefined> {
    try {
      const raw = await fs.readFile(path.join(this.lockDir, CHECK_LOCK_META), 'utf8');
      const parsed = JSON.parse(raw) as Partial<CheckLockMeta>;
      if (
        typeof parsed.owner === 'string' &&
        typeof parsed.operation === 'string' &&
        typeof parsed.createdAt === 'number' &&
        typeof parsed.expiresAt === 'number'
      ) {
        return parsed as CheckLockMeta;
      }
    } catch {
      return undefined;
    }
    return undefined;
  }

  private async release(): Promise<void> {
    const meta = await this.readMeta();
    if (meta && meta.owner !== this.owner) return;
    await fs.rm(this.lockDir, { recursive: true, force: true });
  }

  private reportBusy(
    operation: string,
    reason: string,
    options: { notifyIfBusy?: boolean },
  ): void {
    this.output.appendLine(`[check] skipped ${operation}: ${reason}`);
    if (options.notifyIfBusy) {
      void vscode.window.showInformationMessage(
        'Extension Cooldown: another update check is already running.',
      );
    }
  }
}

function isAlreadyExists(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === 'EEXIST'
  );
}
