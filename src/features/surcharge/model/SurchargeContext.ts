import type { LocalQueryState } from "@/shared/query/localQuery";
import { createContext } from "react";
import type {
  SurchargeChange,
  SurchargeCreateRequest,
  SurchargeUpdateRequest,
} from "@/shared/types";
import type { Result } from "@/shared/result";

export interface SurchargeContextValue extends LocalQueryState {
  surcharges: SurchargeChange[];
  addSurcharge: (
    req: SurchargeCreateRequest,
  ) => Promise<Result<SurchargeChange>>;
  updateSurcharge: (
    req: SurchargeUpdateRequest,
  ) => Promise<Result<SurchargeChange>>;
  removeSurcharge: (surchargeId: string) => Promise<void>;
}

export const SurchargeContext = createContext<SurchargeContextValue | null>(
  null,
);
