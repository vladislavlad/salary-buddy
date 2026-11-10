import { serializeRepositoryUpdate } from "@/shared/repository/serializeRepositoryUpdate";
import type { Repository } from "@/shared/repository/Repository";
import type {
  SurchargeChange,
  SurchargeCreateRequest,
  SurchargeUpdateRequest,
} from "@/shared/types";
import type { Result } from "@/shared/result";
import { createSurcharge, updateSurcharge } from "./surchargeRules";
import type { SurchargeService } from "./SurchargeService";

export class SurchargeApplicationService implements SurchargeService {
  constructor(private readonly repository: Repository<SurchargeChange>) {}

  findAll(): Promise<SurchargeChange[]> {
    return this.repository.findAll();
  }

  async add(req: SurchargeCreateRequest): Promise<Result<SurchargeChange>> {
    return serializeRepositoryUpdate(this.repository, async () => {
      const surcharges = await this.repository.findAll();
      const result = createSurcharge(surcharges, req);
      if (!result.ok) return result;

      await this.repository.save(result.value);
      return result;
    });
  }

  async update(req: SurchargeUpdateRequest): Promise<Result<SurchargeChange>> {
    return serializeRepositoryUpdate(this.repository, async () => {
      const existing = await this.repository.findById(req.surchargeId);
      if (!existing) return { ok: false, error: "Доплата не найдена" };

      const result = updateSurcharge(existing, req);
      if (!result.ok) return result;

      await this.repository.save(result.value);
      return result;
    });
  }

  async remove(surchargeId: string): Promise<void> {
    return serializeRepositoryUpdate(this.repository, async () => {
      const surcharges = await this.repository.findAll();
      await this.repository.saveAll(
        surcharges.filter((surcharge) => surcharge.id !== surchargeId),
      );
    });
  }
}
