import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { LocalStorageRepository } from "@/shared/repository/LocalStorageRepository";
import { LocalStorageSingleRepository } from "@/shared/repository/LocalStorageSingleRepository";
import { StorageError } from "@/shared/repository/StorageError";

const list = new LocalStorageRepository(
  "test:list",
  z.array(z.object({ id: z.string() })),
);
const settings = new LocalStorageSingleRepository(
  "test:settings",
  z.object({ enabled: z.boolean() }),
);

beforeEach(() => {
  const values = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return values.size;
    },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
    clear: () => values.clear(),
  };
  vi.stubGlobal("localStorage", storage);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Ошибки localStorage", () => {
  it.each(["list", "settings"] as const)(
    "ошибка записи %s отклоняет операцию и сохраняет прежние данные",
    async (kind) => {
      await list.saveAll([{ id: "old" }]);
      await settings.save({ enabled: false });
      const oldList = localStorage.getItem("test:list");
      const oldSettings = localStorage.getItem("test:settings");
      vi.spyOn(localStorage, "setItem").mockImplementation(() => {
        throw new DOMException("Квота", "QuotaExceededError");
      });
      await expect(
        kind === "list"
          ? list.saveAll([{ id: "new" }])
          : settings.save({ enabled: true }),
      ).rejects.toBeInstanceOf(StorageError);
      expect(localStorage.getItem("test:list")).toBe(oldList);
      expect(localStorage.getItem("test:settings")).toBe(oldSettings);
    },
  );

  it.each([list, settings])(
    "ошибка очистки передаётся вызывающему коду",
    async (repository) => {
      vi.spyOn(localStorage, "removeItem").mockImplementation(() => {
        throw new DOMException("Запрещено", "SecurityError");
      });
      await expect(repository.clear()).rejects.toBeInstanceOf(StorageError);
    },
  );

  it("после отказа запись можно повторить", async () => {
    const save = vi
      .spyOn(localStorage, "setItem")
      .mockImplementationOnce(() => {
        throw new Error("Сбой");
      });
    await expect(list.save({ id: "one" })).rejects.toThrow("не сохранены");
    save.mockRestore();
    await list.save({ id: "two" });
    expect(await list.findAll()).toEqual([{ id: "two" }]);
  });

  it("не записывает данные, не прошедшие схему", async () => {
    const save = vi.spyOn(localStorage, "setItem");
    await expect(
      settings.save({ enabled: "не boolean" } as never),
    ).rejects.toBeInstanceOf(z.ZodError);
    expect(save).not.toHaveBeenCalled();
  });
});

it.each(["list", "settings"] as const)(
  "отказ чтения %s не маскируется под пустые данные",
  async (kind) => {
    const read = vi
      .spyOn(localStorage, "getItem")
      .mockImplementationOnce(() => {
        throw new DOMException("Запрещено", "SecurityError");
      });
    await expect(
      kind === "list" ? list.findAll() : settings.get(),
    ).rejects.toBeInstanceOf(StorageError);
    read.mockRestore();
    expect(await list.findAll()).toEqual([]);
    expect(await settings.get()).toBeNull();
  },
);

it.each(["{broken", '[{"id":42}]', ""])(
  "повреждённые данные %s остаются в хранилище и не заменяются пустым списком",
  async (raw) => {
    localStorage.setItem("test:list", raw);
    await expect(list.findAll()).rejects.toBeInstanceOf(StorageError);
    expect(localStorage.getItem("test:list")).toBe(raw);
  },
);
