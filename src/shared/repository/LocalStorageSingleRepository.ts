import { z } from "zod";
import { StorageError } from "./StorageError";

/**
 * Универсальный repository для одиночного объекта в localStorage
 * (настройки фич: календаря, выплат, больничных).
 */
export class LocalStorageSingleRepository<T> {
  constructor(
    private readonly storageKey: string,
    // Input = unknown: схемы с .default() имеют input-тип уже с опциональными
    // полями, а ZodType<T> по умолчанию требует Input = T (инвариантность).
    private readonly schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  ) {}

  async get(): Promise<T | null> {
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (raw === null) return null;
      return this.schema.parse(JSON.parse(raw));
    } catch (cause) {
      throw new StorageError(
        "Не удалось прочитать сохранённые настройки. Данные в хранилище не изменены.",
        cause,
      );
    }
  }

  async save(value: T): Promise<void> {
    const serialized = JSON.stringify(this.schema.parse(value));
    try {
      localStorage.setItem(this.storageKey, serialized);
    } catch (cause) {
      throw new StorageError(
        "Не удалось сохранить настройки в браузере. Изменения не сохранены.",
        cause,
      );
    }
  }

  async clear(): Promise<void> {
    try {
      localStorage.removeItem(this.storageKey);
    } catch (cause) {
      throw new StorageError(
        "Не удалось удалить настройки из хранилища браузера.",
        cause,
      );
    }
  }
}
