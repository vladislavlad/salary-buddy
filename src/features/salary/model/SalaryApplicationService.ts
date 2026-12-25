import { serializeRepositoryUpdate } from "@/shared/repository/serializeRepositoryUpdate";
import type { Repository } from "@/shared/repository/Repository";
import type { Result } from "@/shared/result";
import { SalarySchema, type Salary } from "@/shared/types/salary";
import type { SalaryInput, SalaryService } from "./SalaryService";
import { generateSalaryId } from "./salaryRules";

const salaryInput = SalarySchema.partial({ id: true }).extend({
  amount: SalarySchema.shape.amount.int().positive().safe(),
});

export class SalaryApplicationService implements SalaryService {
  constructor(private readonly repository: Repository<Salary>) {}

  findAll(): Promise<Salary[]> {
    return this.repository.findAll();
  }

  save(input: SalaryInput): Promise<Result<Salary>> {
    return serializeRepositoryUpdate(this.repository, async () => {
      const parsed = salaryInput.safeParse(input);
      if (!parsed.success) {
        return { ok: false, error: "Проверьте дату и сумму оклада" };
      }
      const current = await this.repository.findAll();
      const { id, effectiveDate, amount } = parsed.data;
      if (id !== undefined && !current.some((item) => item.id === id)) {
        return { ok: false, error: "Оклад не найден" };
      }

      const salary = {
        id: id ?? generateSalaryId(current, effectiveDate.year),
        effectiveDate,
        amount,
      };
      const next =
        id === undefined
          ? [...current, salary]
          : current.map((item) => (item.id === id ? salary : item));
      await this.repository.saveAll(next);
      return { ok: true, value: salary };
    });
  }

  remove(id: string): Promise<void> {
    return serializeRepositoryUpdate(this.repository, async () => {
      const current = await this.repository.findAll();
      const next = current.filter((item) => item.id !== id);
      if (next.length !== current.length) await this.repository.saveAll(next);
    });
  }
}
