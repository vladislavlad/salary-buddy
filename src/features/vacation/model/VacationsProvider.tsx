import { VacationsContext } from "./VacationContext";
import { useVacations } from "@/features/vacation/hooks/useVacations";
import type { Vacation, SickLeave } from "@/shared/types";
import type { Repository } from "@/shared/repository/Repository";

export function VacationsProvider({
  children,
  sickLeaveRepository,
  repository,
}: {
  children: React.ReactNode;
  sickLeaveRepository?: Repository<SickLeave>;
  repository: Repository<Vacation, string>;
}) {
  const service = useVacations(repository, sickLeaveRepository);
  return (
    <VacationsContext.Provider value={service}>
      {children}
    </VacationsContext.Provider>
  );
}
