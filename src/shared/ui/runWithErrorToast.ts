import type { Result } from "@/shared/result";
import { toast } from "./use-toast";

export async function runWithErrorToast(
  action: () => void | Promise<void>,
): Promise<void> {
  try {
    await action();
  } catch (error) {
    toast({
      variant: "destructive",
      description:
        error instanceof Error
          ? error.message
          : "Не удалось сохранить изменения",
    });
  }
}

export function acceptResult(result: Result<unknown>): boolean {
  if (result.ok) return true;
  toast({ variant: "destructive", description: result.error });
  return false;
}
