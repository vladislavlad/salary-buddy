import type { SickLeavesContextValue } from "../model/SickLeavesContext";
import type { Vacation } from "@/shared/types";
import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  LOCAL_QUERY_KEY,
  LOCAL_QUERY_OPTIONS,
  localQueryState,
} from "@/shared/query/localQuery";
import type {
  SickLeave,
  SickLeaveCreateRequest,
  SickLeaveUpdateRequest,
  SickLeaveSettings,
} from "@/shared/types/sick-leave";
import type { Result } from "@/shared/result";
import { SickLeaveApplicationService } from "../model/SickLeaveApplicationService";
import {
  DEFAULT_SICK_LEAVE_SETTINGS,
  SickLeaveSettingsApplicationService,
} from "../model/SickLeaveSettingsApplicationService";
import type { SickLeaveSettingsRepository } from "../repository/SickLeaveSettingsRepository";
import type { Repository } from "@/shared/repository/Repository";
import { useCalendar } from "@/features/calendar/hooks/useCalendar";

export const SICK_LEAVES_QUERY_KEY = [
  ...LOCAL_QUERY_KEY,
  "sick-leaves",
] as const;
export const SICK_LEAVE_SETTINGS_QUERY_KEY = [
  ...LOCAL_QUERY_KEY,
  "sick-leave-settings",
] as const;

export function useSickLeaves(
  repository: Repository<SickLeave, string>,
  settingsRepository: SickLeaveSettingsRepository,
  vacationRepository?: Repository<Vacation>,
): SickLeavesContextValue {
  const { calendars } = useCalendar();
  const queryClient = useQueryClient();

  // Сервис пересоздаётся при смене календарей: валидация дат зависит от выходных
  const service = useMemo(
    () => new SickLeaveApplicationService(repository, calendars, vacationRepository),
    [repository, calendars, vacationRepository],
  );

  const settingsService = useMemo(
    () => new SickLeaveSettingsApplicationService(settingsRepository),
    [settingsRepository],
  );

  const query = useQuery({
    ...LOCAL_QUERY_OPTIONS,
    queryKey: SICK_LEAVES_QUERY_KEY,
    queryFn: () => service.findAll(),
  });

  const settingsQuery = useQuery({
    ...LOCAL_QUERY_OPTIONS,
    queryKey: SICK_LEAVE_SETTINGS_QUERY_KEY,
    queryFn: () => settingsService.getSettings(),
  });

  const invalidate = useCallback(
    () => queryClient.invalidateQueries({ queryKey: SICK_LEAVES_QUERY_KEY }),
    [queryClient],
  );

  const reload = useCallback(async () => {
    await invalidate();
  }, [invalidate]);

  const addSickLeave = useCallback(
    async (req: SickLeaveCreateRequest): Promise<Result<SickLeave>> => {
      const result = await service.add(req);
      if (result.ok) await invalidate();
      return result;
    },
    [service, invalidate],
  );

  const updateSickLeave = useCallback(
    async (req: SickLeaveUpdateRequest): Promise<Result<SickLeave>> => {
      const result = await service.update(req);
      if (result.ok) await invalidate();
      return result;
    },
    [service, invalidate],
  );

  const removeSickLeave = useCallback(
    async (sickLeaveId: string): Promise<void> => {
      await service.remove(sickLeaveId);
      await invalidate();
    },
    [service, invalidate],
  );

  const updateSettings = useCallback(
    async (partial: Partial<SickLeaveSettings>): Promise<void> => {
      await settingsService.updateSettings(partial);
      await queryClient.invalidateQueries({
        queryKey: SICK_LEAVE_SETTINGS_QUERY_KEY,
      });
    },
    [settingsService, queryClient],
  );

  // loading покрывает и список, и настройки: PaymentsProvider стартует
  // пересчёт только когда все источники загружены
  return {
    sickLeaves: query.data ?? [],
    settings: settingsQuery.data ?? DEFAULT_SICK_LEAVE_SETTINGS,
    ...localQueryState(query, settingsQuery),
    reload,
    addSickLeave,
    updateSickLeave,
    removeSickLeave,
    updateSettings,
  };
}
