import type { Result } from "@/shared/result";
import type { Salary } from "@/shared/types";

export type SalaryInput = Omit<Salary, "id"> & { id?: string };

export interface SalaryService {
  findAll(): Promise<Salary[]>;
  save(input: SalaryInput): Promise<Result<Salary>>;
  remove(id: string): Promise<void>;
}
