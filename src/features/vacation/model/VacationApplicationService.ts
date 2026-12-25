import { absenceConflict } from "@/shared/lib/absenceConflict";
import type { SickLeave } from "@/shared/types";
import {
  serializeRepositoryUpdate,
  serializeRepositoryUpdates,
} from "@/shared/repository/serializeRepositoryUpdate";
import type { Repository } from "@/shared/repository/Repository";
import type { CalendarData } from "@/shared/types";
import type {
  Vacation,
  VacationCreateRequest,
  VacationUpdateRequest,
} from "@/shared/types/vacation";
import {
  createVacation,
  updateVacation,
  withCalendarDates,
} from "./vacationRules";
import type { Result } from "@/shared/result";
import type { VacationService } from "./VacationService";

export class VacationApplicationService implements VacationService {
  constructor(
    private readonly repository: Repository<Vacation>,
    private readonly calendars: ReadonlyMap<number, CalendarData>,
    private readonly sickLeaveRepository?: Repository<SickLeave>,
  ) {}

  private get repositories() {
    return this.sickLeaveRepository
      ? [this.repository, this.sickLeaveRepository]
      : [this.repository];
  }

  async findAll(): Promise<Vacation[]> {
    return this.repository.findAll();
  }

  async add(req: VacationCreateRequest): Promise<Result<Vacation>> {
    return serializeRepositoryUpdates(this.repositories, async () => {
      const vacations = await this.repository.findAll();
      const result = createVacation(vacations, req, this.calendars);
      if (!result.ok) return result;

      return this.saveIfValid(result.value, vacations);
    });
  }

  async update(req: VacationUpdateRequest): Promise<Result<Vacation>> {
    return serializeRepositoryUpdates(this.repositories, async () => {
      const vacations = await this.repository.findAll();
      const existing = vacations.find((item) => item.id === req.vacationId);
      if (!existing) {
        return { ok: false, error: "Отпуск не найден" };
      }

      const result = updateVacation(existing, req, this.calendars);
      if (!result.ok) return result;

      return this.saveIfValid(
        result.value,
        vacations.filter((item) => item.id !== existing.id),
      );
    });
  }

  private async saveIfValid(
    item: Vacation,
    others: Vacation[],
  ): Promise<Result<Vacation>> {
    const conflict = absenceConflict(
      others.map((v) => withCalendarDates(v, this.calendars)),
      (await this.sickLeaveRepository?.findAll()) ?? [],
      item,
    );
    if (conflict) return { ok: false, error: conflict };
    await this.repository.save(item);
    return { ok: true, value: item };
  }

  async remove(vacationId: string): Promise<void> {
    return serializeRepositoryUpdate(this.repository, async () => {
      const vacations = await this.repository.findAll();
      await this.repository.saveAll(
        vacations.filter((vacation) => vacation.id !== vacationId),
      );
    });
  }
}
