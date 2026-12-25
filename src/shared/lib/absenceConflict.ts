import type { SickLeave, Vacation } from "@/shared/types";

// При правке проверяем только изменённую запись, чтобы старые конфликты
// можно было исправлять по одному.
export function absenceConflict(
  vacations: readonly Vacation[],
  sickLeaves: readonly SickLeave[],
  changed?: Vacation | SickLeave,
): string | null {
  const occupied = new Map<string, Vacation | SickLeave>();
  const entries = changed
    ? [changed, ...vacations, ...sickLeaves]
    : [...vacations, ...sickLeaves];
  for (const item of entries) {
    for (const date of item.dates) {
      const key = date.toString();
      const other = occupied.get(key);
      if (!other) {
        occupied.set(key, item);
        continue;
      }
      if (changed && other !== changed) continue;
      if ("type" in other && "type" in item) {
        return `Отпуска пересекаются ${key}. Уточните даты.`;
      }
      if ("reason" in other && "reason" in item) {
        return `Больничные пересекаются ${key}. Уточните даты.`;
      }
      const vacation = "type" in item ? item : other;
      const sick = "reason" in item ? item : other;
      const ownIllness =
        "reason" in sick &&
        (sick.reason === "illness" || sick.reason === "work-injury");
      const hint =
        "type" in vacation && vacation.type === "paid" && ownIllness
          ? "Укажите отпуск отдельными периодами с учётом продления или переноса по ст. 124 ТК РФ."
          : "Уточните периоды отпуска и оплачиваемые дни больничного.";
      return `Отпуск и больничный пересекаются ${key}. ${hint}`;
    }
  }
  return null;
}
