import type { StoredVersion, VersionStore } from './types';

export class InMemoryVersionStore implements VersionStore {
  private readonly byProject = new Map<string, StoredVersion[]>();

  nextVersionNumber(projectId: string): number {
    const list = this.byProject.get(projectId) ?? [];
    if (list.length === 0) return 1;
    return Math.max(...list.map((v) => v.versionNumber)) + 1;
  }

  record(version: StoredVersion): void {
    const list = this.byProject.get(version.projectId) ?? [];
    const next = list.map((row) =>
      version.isCurrent ? { ...row, isCurrent: false } : row,
    );
    next.push({ ...version });
    this.byProject.set(version.projectId, next);
  }

  list(projectId: string): StoredVersion[] {
    return [...(this.byProject.get(projectId) ?? [])].sort(
      (a, b) => a.versionNumber - b.versionNumber,
    );
  }

  get(projectId: string, versionNumber: number): StoredVersion | undefined {
    return this.list(projectId).find((v) => v.versionNumber === versionNumber);
  }

  getCurrent(projectId: string): StoredVersion | undefined {
    return this.list(projectId).find((v) => v.isCurrent);
  }

  setCurrent(projectId: string, versionNumber: number): StoredVersion {
    const list = this.byProject.get(projectId) ?? [];
    const target = list.find((v) => v.versionNumber === versionNumber);
    if (!target) {
      throw new Error(`Cannot roll back: version ${versionNumber} was not found.`);
    }
    const next = list.map((row) => ({
      ...row,
      isCurrent: row.versionNumber === versionNumber,
    }));
    this.byProject.set(projectId, next);
    return next.find((v) => v.versionNumber === versionNumber)!;
  }
}
