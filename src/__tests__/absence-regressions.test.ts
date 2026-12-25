import { expect, it } from "vitest";
import { SickLeaveApplicationService } from "@/features/sick-leave/model/SickLeaveApplicationService";
import { VacationApplicationService } from "@/features/vacation/model/VacationApplicationService";
import { generateFallbackCalendar } from "@/features/calendar/model/calendar-fallback";
import { localDate as ld } from "@/shared/types/local-date";
import { makeImportExportRepositories } from "./fixtures/importExportRepositories";
import { loadCalendars } from "./fixtures/calendars";

const startDate = ld(2026, 3, 2);
const sick = {
  startDate,
  calendarDays: 3,
  reason: "illness",
  experience: "8plus",
} as const;
const leave = { startDate, calendarDays: 3, type: "paid" } as const;

function setup() {
  const repos = makeImportExportRepositories();
  const calendars = loadCalendars(2026);
  calendars.set(2027, generateFallbackCalendar(2027));
  return {
    vacations: new VacationApplicationService(
      repos.vacation,
      calendars,
      repos.sickLeave,
    ),
    sickLeaves: new SickLeaveApplicationService(
      repos.sickLeave,
      calendars,
      repos.vacation,
    ),
  };
}

it("для создания и правки больничного нужен календарь каждого года до конца периода", async () => {
  const { sickLeaves } = setup();
  const request = { ...sick, startDate: ld(2027, 12, 31) };
  const error = { ok: false, error: "Календарь за 2028 год не загружен" };
  expect(await sickLeaves.add(request)).toEqual(error);
  const added = await sickLeaves.add({ ...request, calendarDays: 1 });
  if (!added.ok) throw new Error(added.error);
  expect(
    await sickLeaves.update({ sickLeaveId: added.value.id, calendarDays: 5 }),
  ).toEqual(error);
  for (const calendarDays of [1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    expect((await sickLeaves.add({ ...request, calendarDays })).ok).toBe(false);
    expect(
      (await sickLeaves.update({ sickLeaveId: added.value.id, calendarDays }))
        .ok,
    ).toBe(false);
  }
  expect(await sickLeaves.findAll()).toEqual([added.value]);
});

it("проверяет совпадение дат при добавлении и правке отпуска и больничного в обе стороны", async () => {
  const { vacations, sickLeaves } = setup();
  const v = await vacations.add(leave);
  if (!v.ok) throw new Error(v.error);
  expect((await vacations.add(leave)).ok).toBe(false);
  expect(await sickLeaves.add(sick)).toMatchObject({
    ok: false,
    error: expect.stringContaining("ст. 124"),
  });
  expect(
    await sickLeaves.add({ ...sick, reason: "child-care-under7" }),
  ).toMatchObject({
    ok: false,
    error: expect.not.stringContaining("ст. 124"),
  });
  const next = ld(2026, 3, 5);
  const s = await sickLeaves.add({ ...sick, startDate: next });
  if (!s.ok) throw new Error(s.error);
  expect((await sickLeaves.add({ ...sick, startDate: next })).ok).toBe(false);
  expect((await vacations.add({ ...leave, startDate: next })).ok).toBe(false);
  expect(
    (await vacations.update({ vacationId: v.value.id, calendarDays: 4 })).ok,
  ).toBe(false);
  expect(
    (
      await sickLeaves.update({
        sickLeaveId: s.value.id,
        startDate: ld(2026, 3, 4),
      })
    ).ok,
  ).toBe(false);
  expect(await vacations.findAll()).toEqual([v.value]);
  expect(await sickLeaves.findAll()).toEqual([s.value]);
  expect(
    (await vacations.update({ vacationId: v.value.id, calendarDays: 2 })).ok,
  ).toBe(true);
  expect(
    (await sickLeaves.update({ sickLeaveId: s.value.id, calendarDays: 2 })).ok,
  ).toBe(true);
});

it("при одновременном добавлении пересекающихся периодов сохраняет только первый", async () => {
  const { vacations, sickLeaves } = setup();
  const results = await Promise.all([
    sickLeaves.add(sick),
    vacations.add(leave),
  ]);
  expect(results.map((r) => r.ok)).toEqual([true, false]);
  expect(await vacations.findAll()).toEqual([]);
});
