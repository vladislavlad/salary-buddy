import type { UseQueryResult } from "@tanstack/react-query";

export const LOCAL_QUERY_KEY = ["local"] as const;
export const LOCAL_DATA_REPLACEMENT_KEY = ["local-data-replacement"] as const;

export const LOCAL_QUERY_OPTIONS = {
  networkMode: "always",
  retry: false,
} as const;

export interface LocalQueryState {
  loading: boolean;
  ready: boolean;
  error: string | null;
}

export function localQueryState(
  ...queries: Pick<UseQueryResult, "isFetching" | "isSuccess" | "error">[]
): LocalQueryState {
  const loading = queries.some((query) => query.isFetching);
  return {
    loading,
    ready: !loading && queries.every((query) => query.isSuccess),
    error: queries.find((query) => query.error)?.error?.message ?? null,
  };
}
