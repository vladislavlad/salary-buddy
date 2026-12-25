// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, render, screen, fireEvent, act, cleanup } from "@testing-library/react";
import { DatePicker } from "@/shared/ui/datepicker";
import { localDate } from "@/shared/types/local-date";
import type { Payment } from "@/shared/types";
import { useFactEditor } from "@/features/calendar/hooks/useFactEditor";
import { toast } from "@/shared/ui/use-toast";
import { grossFromNet } from "@/features/payments/model/calculation-engine";
import { PaymentsContext } from "@/features/payments/model/PaymentsContext";
import { PaymentDetailsPanel } from "@/features/calendar/ui/PaymentDetailsPanel";

vi.mock("@/shared/ui/use-toast", () => ({ toast: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function makePayment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: "pay:2025:06:27:00",
    sourceId: "sal:2025:06:a",
    date: localDate(2025, 6, 27),
    type: "salary",
    salaryAmount: 100_000,
    gross: 100_000,
    ndfls: [],
    ndfl: 0,
    net: 100_000,
    yearToDateGross: 0,
    month: 6,
    ...overrides,
  };
}

function renderFactEditor(payments: Payment[]) {
  const setFact = vi.fn();
  const { result } = renderHook(() => useFactEditor(payments, setFact));
  return { result, setFact };
}

it("показывает статус загрузки и блокирует изменение факта, включая Enter", () => {
  const payment = makePayment();
  const setFact = vi.fn().mockResolvedValue(undefined);
  const panel = (canEditFacts: boolean) => (
    <PaymentsContext.Provider value={{ payments: [payment], canEditFacts, setFact }}>
      <PaymentDetailsPanel payments={[payment]} anchorRef={null} onClose={() => {}} />
    </PaymentsContext.Provider>
  );
  const { rerender } = render(panel(false));
  expect(screen.getByRole("status").textContent).toContain("после загрузки данных");
  expect(screen.getByRole("button", { name: "Изменить" }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("button", { name: "Подтвердить" }).hasAttribute("disabled")).toBe(true);

  rerender(panel(true));
  fireEvent.click(screen.getByRole("button", { name: "Изменить" }));
  const input = screen.getByRole("textbox");
  fireEvent.change(input, { target: { value: "900" } });
  rerender(panel(false));
  fireEvent.keyDown(input, { key: "Enter" });
  expect(setFact).not.toHaveBeenCalled();
});

describe("useFactEditor: накопленный доход до выплаты", () => {
  it("при установленном факте вычитает эффективный gross (net + ndfl), а не плановый", () => {
    // Доход до выплаты 2 395 000 ₽, факт 10 000 ₽ (план 1 000 ₽).
    // yearToDateGross уже посчитан от факта – как в buildPaymentsWithNdfl.
    const priorKop = 239_500_000;
    const factKop = 1_000_000;
    const ndflKop = 72_500;
    const payment = makePayment({
      gross: 100_000,
      fact: factKop,
      ndfls: [
        { rate: 13, amount: 65_000 },
        { rate: 15, amount: 7_500 },
      ],
      ndfl: ndflKop,
      net: factKop - ndflKop,
      yearToDateGross: priorKop + factKop,
    });

    const { result } = renderFactEditor([payment]);
    act(() => result.current.startEdit(payment));

    const ctx = result.current.editingContext;
    expect(ctx).not.toBeNull();
    if (!ctx || ctx.noNdfl) throw new Error("Ожидалась ветка с НДФЛ");
    expect(ctx.priorYtdGrossKop).toBe(priorKop);
    // Регрессия: старая формула yearToDateGross - gross давала завышенный доход
    expect(payment.yearToDateGross - payment.gross).not.toBe(priorKop);
  });

  it("без факта доход до выплаты = yearToDateGross - gross", () => {
    const priorKop = 500_000;
    const payment = makePayment({
      gross: 100_000,
      ndfls: [{ rate: 13, amount: 13_000 }],
      ndfl: 13_000,
      net: 87_000,
      yearToDateGross: priorKop + 100_000,
    });

    const { result } = renderFactEditor([payment]);
    act(() => result.current.startEdit(payment));

    const ctx = result.current.editingContext;
    expect(ctx).not.toBeNull();
    if (!ctx || ctx.noNdfl) throw new Error("Ожидалась ветка с НДФЛ");
    expect(ctx.priorYtdGrossKop).toBe(priorKop);
  });

  it("подтверждение считает gross от правильного накопленного дохода (переход порога 2,4 млн)", async () => {
    // Правильный prior ниже порога 13/15%, завышенный (по старой формуле) – выше.
    const priorKop = 239_500_000;
    const factKop = 1_000_000;
    const ndflKop = 72_500;
    const payment = makePayment({
      gross: 100_000,
      fact: factKop,
      ndfls: [
        { rate: 13, amount: 65_000 },
        { rate: 15, amount: 7_500 },
      ],
      ndfl: ndflKop,
      net: factKop - ndflKop,
      yearToDateGross: priorKop + factKop,
    });

    const { result, setFact } = renderFactEditor([payment]);
    act(() => result.current.startEdit(payment));
    act(() => result.current.setEditValue("900")); // 900 ₽ на руки
    await act(async () => {
      await result.current.confirmFact();
    });

    const expectedGross = grossFromNet(90_000, priorKop, 2025);
    const buggyGross = grossFromNet(
      90_000,
      priorKop + (factKop - payment.gross),
      2025,
    );
    // Тест чувствителен к багу: неверный prior даёт другой gross
    expect(expectedGross).not.toBe(buggyGross);
    expect(setFact).toHaveBeenCalledWith(payment.id, expectedGross);
  });
});

describe("useFactEditor: выплаты без НДФЛ", () => {
  it("СФР-часть больничного: на руки = gross, обратный расчёт не выполняется", async () => {
    const payment = makePayment({
      id: "pay:2025:06:30:00",
      sourceId: "sick:2025:01",
      type: "sick-leave-sfr",
      salaryAmount: 0,
      gross: 45_000,
      ndfl: 0,
      net: 45_000,
      yearToDateGross: 100_000,
    });

    const { result, setFact } = renderFactEditor([payment]);
    act(() => result.current.startEdit(payment));
    expect(result.current.editingContext?.noNdfl).toBe(true);

    act(() => result.current.setEditValue("40"));
    await act(async () => {
      await result.current.confirmFact();
    });
    expect(setFact).toHaveBeenCalledWith(payment.id, 4_000);
  });

  it("доплата: на руки = gross, обратный расчёт не выполняется", async () => {
    const payment = makePayment({
      id: "pay:2025:06:30:01",
      sourceId: "sur:2025:06",
      type: "surcharge",
      salaryAmount: 0,
      gross: 20_000,
      ndfl: 0,
      net: 20_000,
      yearToDateGross: 100_000,
    });

    const { result, setFact } = renderFactEditor([payment]);
    act(() => result.current.startEdit(payment));
    expect(result.current.editingContext?.noNdfl).toBe(true);

    act(() => result.current.setEditValue("25"));
    await act(async () => {
      await result.current.confirmFact();
    });
    expect(setFact).toHaveBeenCalledWith(payment.id, 2_500);
  });
});

describe("useFactEditor: ошибки сохранения", () => {
  it("оставляет введённую сумму и показывает ошибку; повторное сохранение возможно", async () => {
    const payment = makePayment({
      net: 87_000,
      ndfl: 13_000,
      yearToDateGross: 100_000,
    });
    const setFact = vi
      .fn()
      .mockRejectedValueOnce(new Error("Не удалось сохранить выплату"))
      .mockResolvedValue(undefined);
    const { result } = renderHook(() => useFactEditor([payment], setFact));
    act(() => result.current.startEdit(payment));
    act(() => result.current.setEditValue("765,43"));
    await act(async () => {
      await result.current.confirmFact();
    });
    expect(result.current.editingId).toBe(payment.id);
    expect(result.current.editValue).toBe("765,43");
    expect(toast).toHaveBeenCalledWith({
      variant: "destructive",
      description: "Не удалось сохранить выплату",
    });
    await act(async () => {
      await result.current.confirmFact();
    });
    expect(result.current.editingId).toBeNull();
    expect(setFact).toHaveBeenCalledTimes(2);
  });

  it("ожидает запись, прежде чем закрыть редактор", async () => {
    let finish = () => {};
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const payment = makePayment();
    const { result } = renderHook(() =>
      useFactEditor([payment], () => pending),
    );
    act(() => result.current.startEdit(payment));
    act(() => result.current.setEditValue("100"));
    let confirmation = Promise.resolve();
    act(() => {
      confirmation = result.current.confirmFact();
    });
    expect(result.current.editingId).toBe(payment.id);
    await act(async () => {
      finish();
      await confirmation;
    });
    expect(result.current.editingId).toBeNull();
  });

  it("при повторном редактировании сохраняет копейки", () => {
    const payment = makePayment({ fact: 100_000, net: 87_001, ndfl: 12_999 });
    const { result } = renderFactEditor([payment]);
    act(() => result.current.startEdit(payment));
    expect(result.current.editValue).toBe("870.01");
  });
});

it("завершение прежней записи не закрывает новый редактор и не запускает повторную запись", async () => {
  let finish = () => {};
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const first = makePayment();
  const second = makePayment({ id: "another" });
  const save = vi.fn(() => pending);
  const { result } = renderHook(() => useFactEditor([first, second], save));
  act(() => result.current.startEdit(first));
  act(() => result.current.setEditValue("100"));
  let confirmation = Promise.resolve();
  act(() => {
    confirmation = result.current.confirmFact();
  });
  await act(async () => {
    await result.current.confirmFact();
  });
  expect(save).toHaveBeenCalledTimes(1);
  act(() => result.current.startEdit(second));
  act(() => result.current.setEditValue("200"));
  await act(async () => {
    finish();
    await confirmation;
  });
  expect(result.current.editingId).toBe(second.id);
  expect(result.current.editValue).toBe("200");
});

it("слишком большая сумма не ломает превью и сохраняет ввод после отказа", async () => {
  const payment = makePayment();
  const { result, setFact } = renderFactEditor([payment]);
  act(() => result.current.startEdit(payment));
  act(() => result.current.setEditValue("80000000000000"));
  expect(result.current.editPreviewGrossKop).toBeNull();
  await act(async () => {
    await result.current.confirmFact();
  });
  expect(setFact).not.toHaveBeenCalled();
  expect(result.current.editValue).toBe("80000000000000");
  expect(toast).toHaveBeenCalledWith({
    variant: "destructive",
    description: "Сумма выплаты слишком велика",
  });
});

it("отклоняет искажённые суммы и принимает рубли с копейками и группировкой", async () => {
  const payment = makePayment({ type: "surcharge" });
  const setFact = vi.fn();
  render(
    <PaymentsContext.Provider value={{ payments: [payment], canEditFacts: true, setFact }}>
      <PaymentDetailsPanel payments={[payment]} anchorRef={null} onClose={() => {}} />
    </PaymentsContext.Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Изменить" }));
  const field = screen.getByRole("textbox");
  const confirm = screen.getByRole("button", { name: "Подтвердить" });
  for (const value of ["-500", "1,2,3", "1e5", "1.234", "1 23", "0", "500р"]) {
    fireEvent.change(field, { target: { value } });
    expect(confirm).toHaveProperty("disabled", true);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.click(confirm);
    expect(setFact).not.toHaveBeenCalled();
    expect(field).toHaveProperty("value", value);
  }
  fireEvent.change(field, { target: { value: "1 234,56" } });
  await act(async () => { fireEvent.click(confirm); });
  expect(setFact).toHaveBeenCalledWith(payment.id, 123456);
});

it("DatePicker и заголовок выплаты сохраняют первое марта в локальной зоне", () => {
  const payment = makePayment({ date: localDate(2026, 3, 1) });
  render(
    <PaymentsContext.Provider value={{ payments: [payment], canEditFacts: true, setFact: vi.fn() }}>
      <DatePicker value={payment.date} onChange={vi.fn()} />
      <PaymentDetailsPanel payments={[payment]} anchorRef={null} onClose={vi.fn()} />
    </PaymentsContext.Provider>,
  );
  expect(screen.getAllByText(/1 марта 2026/)).toHaveLength(2);
});
