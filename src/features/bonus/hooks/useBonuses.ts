import type { BonusesContextValue } from "../model/BonusContext";
import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  LOCAL_QUERY_KEY,
  LOCAL_QUERY_OPTIONS,
  localQueryState,
} from "@/shared/query/localQuery";
import type {
  Bonus,
  BonusCreateRequest,
  BonusUpdateRequest,
} from "@/shared/types";
import type { Result } from "@/shared/result";
import { BonusApplicationService } from "@/features/bonus/model/BonusApplicationService";
import type { Repository } from "@/shared/repository/Repository";

export const BONUSES_QUERY_KEY = [...LOCAL_QUERY_KEY, "bonuses"] as const;

export function useBonusesService(
  repository: Repository<Bonus, string>,
): BonusesContextValue {
  const queryClient = useQueryClient();
  const service = useMemo(
    () => new BonusApplicationService(repository),
    [repository],
  );

  const query = useQuery({
    ...LOCAL_QUERY_OPTIONS,
    queryKey: BONUSES_QUERY_KEY,
    queryFn: () => service.findAll(),
  });

  const invalidate = useCallback(
    () => queryClient.invalidateQueries({ queryKey: BONUSES_QUERY_KEY }),
    [queryClient],
  );

  const addBonus = useCallback(
    async (req: BonusCreateRequest): Promise<Result<Bonus>> => {
      const result = await service.add(req);
      if (result.ok) await invalidate();
      return result;
    },
    [service, invalidate],
  );

  const updateBonus = useCallback(
    async (req: BonusUpdateRequest): Promise<Result<Bonus>> => {
      const result = await service.update(req);
      if (result.ok) await invalidate();
      return result;
    },
    [service, invalidate],
  );

  const removeBonus = useCallback(
    async (bonusId: string): Promise<void> => {
      await service.remove(bonusId);
      await invalidate();
    },
    [service, invalidate],
  );

  return {
    bonuses: query.data ?? [],
    ...localQueryState(query),
    addBonus,
    updateBonus,
    removeBonus,
  };
}
