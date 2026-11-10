import { useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  LOCAL_QUERY_KEY,
  LOCAL_QUERY_OPTIONS,
  LOCAL_DATA_REPLACEMENT_KEY,
} from "@/shared/query/localQuery";
import { useExportImportRepositories } from "../model/ExportImportRepositoriesContext";
import {
  clearAll,
  collectExportData,
  importFromFile,
} from "../model/exportImport";

export function useImportExport() {
  const repositories = useExportImportRepositories();
  const queryClient = useQueryClient();

  const exportData = useCallback(
    () => collectExportData(repositories),
    [repositories],
  );

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: LOCAL_QUERY_KEY });
  const importing = useMutation({
    ...LOCAL_QUERY_OPTIONS,
    mutationKey: LOCAL_DATA_REPLACEMENT_KEY,
    mutationFn: (file: File) => importFromFile(file, repositories),
    onSettled: refresh,
  });
  const clearing = useMutation({
    ...LOCAL_QUERY_OPTIONS,
    mutationKey: LOCAL_DATA_REPLACEMENT_KEY,
    mutationFn: () => clearAll(repositories),
    onSettled: refresh,
  });

  return {
    exportData,
    importData: importing.mutateAsync,
    clearData: clearing.mutateAsync,
  };
}
