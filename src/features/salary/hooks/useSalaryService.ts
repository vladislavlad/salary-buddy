import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  LOCAL_QUERY_KEY,
  LOCAL_QUERY_OPTIONS,
  localQueryState,
} from "@/shared/query/localQuery";
import type { Salary } from "@/shared/types";
import type { SalaryInput } from "../model/SalaryService";
import type { SalaryContextValue } from "../model/SalaryContext";
import { SalaryApplicationService } from "../model/SalaryApplicationService";
import type { Repository } from "@/shared/repository/Repository";

export const SALARIES_QUERY_KEY = [...LOCAL_QUERY_KEY, "salaries"] as const;

export function useSalaryService(
  repository: Repository<Salary>,
): SalaryContextValue {
  const queryClient = useQueryClient();
  const service = useMemo(
    () => new SalaryApplicationService(repository),
    [repository],
  );
  const query = useQuery({
    ...LOCAL_QUERY_OPTIONS,
    queryKey: SALARIES_QUERY_KEY,
    queryFn: () => service.findAll(),
  });

  const invalidate = useCallback(
    () => queryClient.invalidateQueries({ queryKey: SALARIES_QUERY_KEY }),
    [queryClient],
  );
  const saveSalary = useCallback(
    async (input: SalaryInput) => {
      const result = await service.save(input);
      if (result.ok) await invalidate();
      return result;
    },
    [service, invalidate],
  );

  const removeSalary = useCallback(
    async (id: string) => {
      await service.remove(id);
      await invalidate();
    },
    [service, invalidate],
  );

  return {
    salaries: query.data ?? [],
    ...localQueryState(query),
    saveSalary,
    removeSalary,
  };
}
