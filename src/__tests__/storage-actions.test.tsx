import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SalaryManager } from "@/features/salary/ui/SalaryManager";
import { DEFAULT_SALARY_PAYMENT_SETTINGS } from "@/features/salary-payment-settings/model/defaultSalaryPaymentSettings";
import { useAppToast } from "@/shared/ui/useAppToast";
import { toast } from "@/shared/ui/use-toast";

vi.mock("@/shared/ui/use-toast", () => {
  const toast = vi.fn();
  return { toast, useToast: () => ({ toast }) };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("форма оклада остаётся с введённой суммой после ошибки и закрывается после успешной записи", async () => {
  const save = vi
    .fn()
    .mockRejectedValueOnce(new Error("Нет места в браузере"))
    .mockResolvedValue(undefined);
  render(
    <SalaryManager
      salaries={[]}
      paymentSettings={DEFAULT_SALARY_PAYMENT_SETTINGS}
      onSalariesChange={save}
      onPaymentSettingsChange={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
  fireEvent.change(screen.getByPlaceholderText("0"), {
    target: { value: "120000" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith({
      variant: "destructive",
      description: "Нет места в браузере",
    }),
  );
  expect(
    (screen.getByPlaceholderText("0") as HTMLInputElement).value.replace(
      /\s/g,
      "",
    ),
  ).toBe("120000");
  fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
  await waitFor(() => expect(screen.queryByPlaceholderText("0")).toBeNull());
  expect(save).toHaveBeenCalledTimes(2);
});

it("недоступное sessionStorage не прерывает запуск уведомлений приложения", () => {
  const getItem = vi.fn(() => {
    throw new Error("Хранилище запрещено");
  });
  vi.stubGlobal("sessionStorage", { getItem });
  expect(() => renderHook(() => useAppToast())).not.toThrow();
  expect(getItem).toHaveBeenCalledOnce();
});
