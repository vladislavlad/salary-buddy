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
