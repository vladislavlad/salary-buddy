import { serializeRepositoryUpdate } from "@/shared/repository/serializeRepositoryUpdate";
import type { Repository } from "@/shared/repository/Repository";
import type {
  Bonus,
  BonusCreateRequest,
  BonusUpdateRequest,
} from "@/shared/types";
import { createBonus, updateBonus } from "./bonusRules";
import type { Result } from "@/shared/result";
import type { BonusService } from "./BonusService";

export class BonusApplicationService implements BonusService {
  constructor(private readonly repository: Repository<Bonus>) {}

  findAll(): Promise<Bonus[]> {
    return this.repository.findAll();
  }

  async add(req: BonusCreateRequest): Promise<Result<Bonus>> {
    return serializeRepositoryUpdate(this.repository, async () => {
      const bonuses = await this.repository.findAll();
      const result = createBonus(bonuses, req);
      if (!result.ok) return result;

      await this.repository.save(result.value);
      return result;
    });
  }

  async update(req: BonusUpdateRequest): Promise<Result<Bonus>> {
    return serializeRepositoryUpdate(this.repository, async () => {
      const existing = await this.repository.findById(req.bonusId);
      if (!existing) return { ok: false, error: "Премия не найдена" };

      const result = updateBonus(existing, req);
      if (!result.ok) return result;

      await this.repository.save(result.value);
      return result;
    });
  }

  async remove(bonusId: string): Promise<void> {
    return serializeRepositoryUpdate(this.repository, async () => {
      const bonuses = await this.repository.findAll();
      await this.repository.saveAll(
        bonuses.filter((bonus) => bonus.id !== bonusId),
      );
    });
  }
}
