export interface RepositoryReplacement {
  prepare(): Promise<{
    apply(): Promise<void>;
    restore(): Promise<void>;
  }>;
}

export class RepositoryRestoreError extends Error {
  constructor(
    readonly cause: unknown,
    readonly restoreErrors: unknown[],
  ) {
    super(
      "Операция не завершена. Не удалось полностью восстановить прежние данные. Проверьте данные и сохраните резервную копию.",
    );
    this.name = "RepositoryRestoreError";
  }
}

/** Все снимки готовы до записи; после сбоя восстанавливаются затронутые разделы. */
export async function replaceRepositoryData(
  replacements: readonly RepositoryReplacement[],
): Promise<void> {
  const prepared = await Promise.all(
    replacements.map((item) => item.prepare()),
  );
  const attempted: typeof prepared = [];
  try {
    for (const replacement of prepared) {
      attempted.push(replacement);
      await replacement.apply();
    }
  } catch (cause) {
    const restoreErrors: unknown[] = [];
    for (const replacement of attempted.reverse()) {
      try {
        await replacement.restore();
      } catch (error) {
        restoreErrors.push(error);
      }
    }
    if (restoreErrors.length > 0) {
      throw new RepositoryRestoreError(cause, restoreErrors);
    }
    throw cause;
  }
}
