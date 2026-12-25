import { SickLeavesContext } from "./SickLeavesContext";
import { useSickLeaves } from "@/features/sick-leave/hooks/useSickLeaves";
import type { SickLeave, Vacation } from "@/shared/types";
import type { Repository } from "@/shared/repository/Repository";
import type { SickLeaveSettingsRepository } from "../repository/SickLeaveSettingsRepository";

export function SickLeavesProvider({
  children,
  vacationRepository,
  repository,
  settingsRepository,
}: {
  children: React.ReactNode;
  vacationRepository?: Repository<Vacation>;
  repository: Repository<SickLeave, string>;
  settingsRepository: SickLeaveSettingsRepository;
}) {
  const service = useSickLeaves(repository, settingsRepository, vacationRepository);
  return (
    <SickLeavesContext.Provider value={service}>
      {children}
    </SickLeavesContext.Provider>
  );
}
