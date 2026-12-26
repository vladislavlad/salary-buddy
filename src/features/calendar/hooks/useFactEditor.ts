import { useCallback, useMemo, useRef, useState } from "react";
import type { LocalDate, Payment } from "@/shared/types";
import { PaymentDateSchema } from "@/shared/types/payment";
import type { PaymentsContextValue } from "@/features/payments/model/PaymentsContext";
import {
  factGrossFromNet,
  FactNetSchema,
  getFactCalculationContext,
} from "@/features/payments/model/factCalculation";
import { runWithErrorToast } from "@/shared/ui/runWithErrorToast";

export function useFactEditor(
  payments: Payment[],
  setFact: (
    id: string,
    value: number | undefined,
    date?: LocalDate,
  ) => void | Promise<void>,
  previewDate?: PaymentsContextValue["previewDate"],
  onMoved?: (date: LocalDate) => void,
) {
  const [editing, setEditing] = useState<Payment | null>(null);
  const [amount, setAmount] = useState<string | null>(null);
  const [selectedDate, setDate] = useState<string | null>(null);
  const editRevision = useRef(0);
  const saving = useRef(false);
  const setEditValue = useCallback((value: string) => {
    editRevision.current++;
    setAmount(value);
  }, []);
  const setEditDate = useCallback((value: string) => {
    editRevision.current++;
    setDate(value);
  }, []);

  // При переносе индекс выплаты внутри дня может перейти к другому источнику.
  const target =
    editing &&
    payments.find(
      (p) =>
        p.id === editing.id &&
        p.sourceId === editing.sourceId &&
        p.type === editing.type,
    );
  const editingId = target?.id ?? null;
  const editDate = selectedDate ?? target?.date.toString() ?? "";
  const dateChanged =
    !!target &&
    selectedDate !== null &&
    (editDate !== target.date.toString() ||
      target.scheduledDate?.equals(target.date) === true);
  const datePreview = useMemo(() => {
    if (!target) return null;
    if (!dateChanged) return { payment: target, date: target.date };
    const parsed = PaymentDateSchema.safeParse(editDate);
    if (!parsed.success) return null;
    try {
      return { payment: previewDate?.(target, parsed.data), date: parsed.data };
    } catch {
      return { payment: undefined, date: parsed.data };
    }
  }, [target, dateChanged, editDate, previewDate]);

  // Пока пользователь не менял сумму, сохраняем точный gross и показываем
  // сумму на руки с учётом НДФЛ на выбранную дату.
  const editValue =
    amount ??
    (target?.fact != null
      ? String((datePreview?.payment ?? target).net / 100)
      : "");
  const editingContext = useMemo(() => {
    const payment = datePreview?.payment;
    if (!payment) return null;
    const net = FactNetSchema.safeParse(editValue);
    return {
      payment,
      validNet: net.success,
      roundedNetKop: net.success ? net.data : 0,
      ...getFactCalculationContext(payment),
    };
  }, [datePreview, editValue]);
  const keepAmount = amount === null || (dateChanged && amount === "");
  const canConfirm =
    !!editingContext &&
    (editingContext.validNet || (dateChanged && keepAmount));

  const editPreviewGrossKop = useMemo(() => {
    if (!editingContext || !editingContext.validNet || editingContext.noNdfl)
      return null;
    if (keepAmount && target?.fact != null) return target.fact;
    try {
      return factGrossFromNet(
        editingContext.payment,
        editingContext.roundedNetKop,
      );
    } catch {
      return null;
    }
  }, [editingContext, keepAmount, target]);

  const startEdit = useCallback((payment: Payment) => {
    editRevision.current++;
    setEditing(payment);
    setDate(null);
    setAmount(null);
  }, []);

  const cancelEdit = useCallback(() => {
    editRevision.current++;
    setEditing(null);
    setDate(null);
    setAmount(null);
  }, []);

  const confirmFact = useCallback(() => {
    if (
      saving.current ||
      !target ||
      !canConfirm ||
      !editingContext ||
      !datePreview
    )
      return Promise.resolve();
    const revision = editRevision.current;
    saving.current = true;
    return runWithErrorToast(async () => {
      const gross = keepAmount
        ? target.fact
        : factGrossFromNet(
            editingContext.payment,
            editingContext.roundedNetKop,
          );
      if (dateChanged) await setFact(target.id, gross, datePreview.date);
      else await setFact(target.id, gross);
      if (revision === editRevision.current) {
        cancelEdit();
        if (dateChanged) onMoved?.(datePreview.date);
      }
    }).finally(() => {
      saving.current = false;
    });
  }, [
    target,
    canConfirm,
    editingContext,
    datePreview,
    keepAmount,
    dateChanged,
    setFact,
    cancelEdit,
    onMoved,
  ]);

  const confirmWithPlan = useCallback(
    (payment: Payment) =>
      runWithErrorToast(async () => {
        await setFact(payment.id, payment.gross);
      }),
    [setFact],
  );

  const removeFact = useCallback(
    (paymentId: string) =>
      runWithErrorToast(async () => {
        await setFact(paymentId, undefined);
      }),
    [setFact],
  );

  return {
    editingId,
    editValue,
    setEditValue,
    editDate,
    setEditDate,
    dateChanged,
    invalidDate: !!target && !datePreview,
    previewFailed: !!datePreview && !datePreview.payment,
    canConfirm,
    editingContext,
    editPreviewGrossKop,
    startEdit,
    confirmFact,
    confirmWithPlan,
    cancelEdit,
    removeFact,
  };
}
