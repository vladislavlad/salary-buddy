import { z } from "zod";
import type { Repository } from "./Repository";
import { StorageError } from "./StorageError";

function jsonReplacer(_key: string, value: unknown): unknown {
  if (
    value &&
    typeof value === "object" &&
    "toString" in value &&
    value.constructor?.name === "PlainDate"
  ) {
    return String(value);
  }
  return value;
}

/**
 * Создаёт LocalStorageRepository для списка сущностей по схеме элемента.
 * Каст здесь нужен: LocalDateSchema – юнион string | PlainDate, поэтому
 * вычисляемый output-тип z.array(схема) шире, чем тип доменной сущности.
 */
export function createListRepository<T extends { id: string }>(
  storageKey: string,
  itemSchema: z.ZodTypeAny,
): LocalStorageRepository<T> {
  return new LocalStorageRepository<T>(
    storageKey,
    z.array(itemSchema) as z.ZodType<T[]>,
  );
}

/** Универсальный repository поверх localStorage. */
export class LocalStorageRepository<
  T extends { id: string },
> implements Repository<T, string> {
  constructor(
    private readonly storageKey: string,
    private readonly schema: z.ZodType<T[], z.ZodTypeDef, unknown>,
  ) {}

  async findAll(): Promise<T[]> {
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (raw === null) return [];
      return this.schema.parse(JSON.parse(raw));
    } catch (cause) {
      throw new StorageError(
        "Не удалось прочитать сохранённые данные. Данные в хранилище не изменены.",
        cause,
      );
    }
  }

  async findById(id: string): Promise<T | null> {
    const items = await this.findAll();
    return items.find((item) => item.id === id) ?? null;
  }

  async save(item: T): Promise<void> {
    const items = await this.findAll();
    const index = items.findIndex((existing) => existing.id === item.id);
    const next =
      index === -1
        ? [...items, item]
        : items.map((existing) => (existing.id === item.id ? item : existing));
    await this.saveAll(next);
  }

  async saveAll(items: T[]): Promise<void> {
    const serialized = JSON.stringify(this.schema.parse(items), jsonReplacer);
    try {
      localStorage.setItem(this.storageKey, serialized);
    } catch (cause) {
      throw new StorageError(
        "Не удалось сохранить данные в браузере. Изменения не сохранены.",
        cause,
      );
    }
  }

  async clear(): Promise<void> {
    try {
      localStorage.removeItem(this.storageKey);
    } catch (cause) {
      throw new StorageError(
        "Не удалось удалить данные из хранилища браузера.",
        cause,
      );
    }
  }
}
