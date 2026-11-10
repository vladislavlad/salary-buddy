const pendingUpdates = new WeakMap<object, Promise<void>>();

/** Сериализует обновления одного репозитория, в том числе из разных сервисов. */
export function serializeRepositoryUpdate<T>(
  repository: object,
  update: () => Promise<T>,
): Promise<T> {
  return serializeRepositoryUpdates([repository], update);
}

/** Резервирует все репозитории сразу, исключая взаимные блокировки пакетов. */
export function serializeRepositoryUpdates<T>(
  repositories: readonly object[],
  update: () => Promise<T>,
): Promise<T> {
  const uniqueRepositories = [...new Set(repositories)];
  const previous = Promise.all(
    uniqueRepositories.map((repository) => pendingUpdates.get(repository)),
  );
  const result = previous.then(update);
  const settled = result.then(
    () => undefined,
    () => undefined,
  );
  for (const repository of uniqueRepositories) {
    pendingUpdates.set(repository, settled);
  }
  void settled.then(() => {
    for (const repository of uniqueRepositories) {
      if (pendingUpdates.get(repository) === settled) {
        pendingUpdates.delete(repository);
      }
    }
  });
  return result;
}
