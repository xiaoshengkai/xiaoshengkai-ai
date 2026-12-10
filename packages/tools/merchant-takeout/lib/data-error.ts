export type PersistedDataIssue = { path: PropertyKey[]; message: string };

export class InvalidPersistedDataError extends Error {
  constructor(name: string, public readonly issues: PersistedDataIssue[]) {
    super(`${name}磁盘数据无效`);
    this.name = `Invalid${name}Error`;
  }
}

export function persistedDataIssues(error: unknown): PersistedDataIssue[] {
  if (error && typeof error === "object" && "issues" in error && Array.isArray(error.issues)) {
    return error.issues.map((issue: unknown) => {
      const value = issue && typeof issue === "object" ? issue as { path?: unknown; message?: unknown } : {};
      return {
        path: Array.isArray(value.path) ? value.path.filter((part): part is PropertyKey => ["string", "number", "symbol"].includes(typeof part)) : [],
        message: typeof value.message === "string" ? value.message : "数据无效",
      };
    });
  }
  return [{ path: [], message: "JSON 无效" }];
}
