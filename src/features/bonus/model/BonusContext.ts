import type { LocalQueryState } from "@/shared/query/localQuery";
import { createContext } from "react";
import type {
  Bonus,
  BonusCreateRequest,
  BonusUpdateRequest,
} from "@/shared/types";
import type { Result } from "@/shared/result";

export interface BonusesContextValue extends LocalQueryState {
  bonuses: Bonus[];
  addBonus: (req: BonusCreateRequest) => Promise<Result<Bonus>>;
  updateBonus: (req: BonusUpdateRequest) => Promise<Result<Bonus>>;
  removeBonus: (bonusId: string) => Promise<void>;
}

export const BonusesContext = createContext<BonusesContextValue | null>(null);
