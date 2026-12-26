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
    <PaymentsContext.Provider value={{ payments: [payment], previewDate: vi.fn(), canEditFacts, setFact }}>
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
    <PaymentsContext.Provider value={{ payments: [payment], previewDate: vi.fn(), canEditFacts: true, setFact }}>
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
    <PaymentsContext.Provider
      value={{
        payments: [payment],
        previewDate: vi.fn(),
        canEditFacts: true,
        setFact: vi.fn(),
      }}
    >
      <DatePicker value={payment.date} onChange={vi.fn()} />
      <PaymentDetailsPanel
        payments={[payment]}
        anchorRef={null}
        onClose={vi.fn()}
      />
    </PaymentsContext.Provider>,
  );
  expect(screen.getAllByText(/1 марта 2026/)).toHaveLength(2);
});

it("сворачивает три соседние выплаты, не меняет их суммы и раскрывает после отмены или записи", async () => {
  const payments = (["salary", "bonus", "overtime", "surcharge"] as const).map(
    (type, index) =>
      makePayment({
        id: String(index),
        sourceId: type,
        type,
        fact: 100_000,
        net: (index + 1) * 10_000,
      }),
  );
  const setFact = vi.fn();
  render(
    <PaymentsContext.Provider
      value={{ payments, previewDate: vi.fn(), canEditFacts: true, setFact }}
    >
      <PaymentDetailsPanel
        payments={payments}
        anchorRef={null}
        onClose={vi.fn()}
      />
    </PaymentsContext.Provider>,
  );
  const edit = () =>
    fireEvent.click(screen.getAllByRole("button", { name: "Изменить" })[2]!);
  expect(screen.getAllByText("План:")).toHaveLength(4);
  edit();
  expect(screen.getAllByText("План:")).toHaveLength(1);
  expect(screen.getAllByText("Факт:")).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Отменить факт" })).toBeNull();
  for (const label of ["Зарплата", "Премия", "Доплата"]) {
    expect(screen.getByTitle(label).parentElement?.textContent).toMatch(
      /На руки.*₽/,
    );
  }
  fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
  expect(setFact).not.toHaveBeenCalled();
  expect(screen.getAllByText("План:")).toHaveLength(4);
  edit();
  fireEvent.change(screen.getByLabelText("Сумма на руки, ₽"), {
    target: { value: "145,23" },
  });
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Подтвердить" })),
  );
  expect(setFact).toHaveBeenCalledTimes(1);
  expect(setFact).toHaveBeenCalledWith("2", expect.any(Number));
  expect(screen.getAllByRole("button", { name: "Изменить" })).toHaveLength(4);
});

it("переносит переработку без факта и оставляет редактор открытым при ошибке записи", async () => {
  const payment = makePayment({ sourceId: "ot:1", type: "overtime" });
  const setFact = vi
    .fn()
    .mockRejectedValueOnce(new Error("Нет места"))
    .mockResolvedValue(undefined);
  const close = vi.fn();
  render(
    <PaymentsContext.Provider
      value={{
        payments: [payment],
        canEditFacts: true,
        setFact,
        previewDate: (p, date) => ({ ...p, date }),
      }}
    >
      <PaymentDetailsPanel
        payments={[payment]}
        anchorRef={null}
        onClose={close}
        overtime={[
          { id: "ot:1", date: localDate(2025, 6, 4), hours: 2, multiplier: 1 },
        ]}
      />
    </PaymentsContext.Provider>,
  );
  expect(screen.getByText("Переработка за 04.06.2025")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Изменить" }));
  const date = screen.getByLabelText("Дата выплаты");
  expect(date).toHaveProperty("value", "2025-06-27");
  for (const bad of ["", "2019-12-30", "2028-01-01"]) {
    fireEvent.change(date, { target: { value: bad } });
    expect(date.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("button", { name: "Сохранить" })).toHaveProperty(
      "disabled",
      true,
    );
  }
  fireEvent.change(date, { target: { value: "2025-06-20" } });
  const save = screen.getByRole("button", { name: "Сохранить" });
  expect(save).toHaveProperty("disabled", false);
  await act(async () => fireEvent.click(save));
  expect(close).not.toHaveBeenCalled();
  expect(date).toHaveProperty("value", "2025-06-20");
  expect(setFact).toHaveBeenCalledWith(
    payment.id,
    undefined,
    localDate(2025, 6, 20),
  );
  await act(async () => fireEvent.click(save));
  expect(close).toHaveBeenCalledOnce();
});

it("возврат к плану без изменения суммы сохраняет точный gross даже при смене ставки", async () => {
  const payment = makePayment({
    fact: 100001,
    net: 87001,
    scheduledDate: localDate(2026, 1, 12),
  });
  const setFact = vi.fn();
  render(
    <PaymentsContext.Provider
      value={{
        payments: [payment],
        canEditFacts: true,
        setFact,
        previewDate: (p, date) => ({ ...p, date, net: 85001, ndfl: 15000 }),
      }}
    >
      <PaymentDetailsPanel
        payments={[payment]}
        anchorRef={null}
        onClose={vi.fn()}
      />
    </PaymentsContext.Provider>,
  );
  expect(screen.getByText("Дата по плану")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Изменить" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Вернуть дату по плану" }),
  );
  expect(screen.getByLabelText("Дата выплаты")).toHaveProperty(
    "value",
    "2026-01-12",
  );
  expect(screen.getByLabelText("Сумма на руки, ₽")).toHaveProperty(
    "value",
    "850.01",
  );
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" })),
  );
  expect(setFact).toHaveBeenCalledWith(
    payment.id,
    payment.fact,
    payment.scheduledDate,
  );
});

it("для суммы на новой дате использует превью новой налоговой базы и исходный ID при записи", async () => {
  const payment = makePayment({
    net: 87000,
    ndfl: 13000,
    yearToDateGross: 100000,
  });
  const setFact = vi.fn();
  const { result } = renderHook(() =>
    useFactEditor([payment], setFact, (p, date) => ({
      ...p,
      id: "new",
      date,
      yearToDateGross: 300_100_000,
      net: 85_000,
      ndfl: 15_000,
    })),
  );
  act(() => {
    result.current.startEdit(payment);
    result.current.setEditDate("2025-12-15");
    result.current.setEditValue("850");
  });
  expect(result.current.editPreviewGrossKop).toBe(100000);
  await act(async () => {
    await result.current.confirmFact();
  });
  expect(setFact).toHaveBeenCalledWith(
    payment.id,
    100000,
    localDate(2025, 12, 15),
  );
});
