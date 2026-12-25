import { withCalendarDates } from "@/features/vacation/model/vacationRules";
import { absenceConflict } from "@/shared/lib/absenceConflict";
import type { Vacation } from "@/shared/types";
import {
  serializeRepositoryUpdate,
  serializeRepositoryUpdates,
} from "@/shared/repository/serializeRepositoryUpdate";
import type { Repository } from "@/shared/repository/Repository";
import type { CalendarData } from "@/shared/types";
import type {
  SickLeave,
  SickLeaveCreateRequest,
  SickLeaveUpdateRequest,
} from "@/shared/types/sick-leave";
import { createSickLeave, updateSickLeave } from "./sickLeaveRules";
import type { Result } from "@/shared/result";
import type { SickLeaveService } from "./SickLeaveService";

export class SickLeaveApplicationService implements SickLeaveService {
  constructor(
    private readonly repository: Repository<SickLeave>,
    private readonly calendars: ReadonlyMap<number, CalendarData>,
    private readonly vacationRepository?: Repository<Vacation>,
  ) {}

  private get repositories() {
    return this.vacationRepository
      ? [this.repository, this.vacationRepository]
      : [this.repository];
  }

  async findAll(): Promise<SickLeave[]> {
    return this.repository.findAll();
  }

  async add(req: SickLeaveCreateRequest): Promise<Result<SickLeave>> {
    return serializeRepositoryUpdates(this.repositories, async () => {
      const sickLeaves = await this.repository.findAll();
      const result = createSickLeave(sickLeaves, req, this.calendars);
      if (!result.ok) return result;

      return this.saveIfValid(result.value, sickLeaves);
    });
  }

  async update(req: SickLeaveUpdateRequest): Promise<Result<SickLeave>> {
    return serializeRepositoryUpdates(this.repositories, async () => {
      const sickLeaves = await this.repository.findAll();
      const existing = sickLeaves.find((item) => item.id === req.sickLeaveId);
      if (!existing) {
        return { ok: false, error: "Больничный не найден" };
      }

      const result = updateSickLeave(existing, req, this.calendars);
      if (!result.ok) return result;

      return this.saveIfValid(
        result.value,
        sickLeaves.filter((item) => item.id !== existing.id),
      );
    });
  }

  private async saveIfValid(
    item: SickLeave,
    others: SickLeave[],
  ): Promise<Result<SickLeave>> {
    const conflict = absenceConflict(
      ((await this.vacationRepository?.findAll()) ?? []).map((v) =>
        withCalendarDates(v, this.calendars),
      ),
      others,
      item,
    );
    if (conflict) return { ok: false, error: conflict };
    await this.repository.save(item);
    return { ok: true, value: item };
  }

  async remove(sickLeaveId: string): Promise<void> {
    return serializeRepositoryUpdate(this.repository, async () => {
      const sickLeaves = await this.repository.findAll();
      await this.repository.saveAll(
        sickLeaves.filter((sickLeave) => sickLeave.id !== sickLeaveId),
      );
    });
  }
}
