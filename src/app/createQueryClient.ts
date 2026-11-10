import { QueryCache, QueryClient } from "@tanstack/react-query";
import { StorageError } from "@/shared/repository/StorageError";
import { toast } from "@/shared/ui/use-toast";

export function createQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({
      onError(error) {
        if (error instanceof StorageError) {
          toast({ variant: "destructive", description: error.message });
        }
      },
    }),
  });
}
