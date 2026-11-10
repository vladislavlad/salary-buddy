import { useCallback, useMemo, useRef, useState } from "react";
import type { Payment } from "@/shared/types";
import {
  factGrossFromNet,
  getFactCalculationContext,
} from "@/features/payments/model/factCalculation";
import { runWithErrorToast } from "@/shared/ui/runWithErrorToast";

export function useFactEditor(
  payments: Payment[],
  setFact: (id: string, value: number | undefined) => void | Promise<void>,
) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValueState] = useState("");
  const editRevision = useRef(0);
  const saving = useRef(false);
  const setEditValue = useCallback((value: string) => {
    editRevision.current++;
    setEditValueState(value);
  }, []);

  // Контекст редактируемой выплаты для обратного расчёта gross от net (копейки)
  const editingContext = useMemo(() => {
    if (!editingId) return null;
    const payment = payments.find((p) => p.id === editingId);
    if (!payment) return null;
    // Пользователь вводит рубли на руки → конвертируем в копейки
    const netValRub = parseFloat(
      editValue.replace(/[^0-9.,]/g, "").replace(",", "."),
    );
    const roundedNetKop = Math.round(netValRub * 100);
    const validNet = Number.isSafeInteger(roundedNetKop) && roundedNetKop > 0;
    return {
      payment,
      validNet,
      roundedNetKop,
      ...getFactCalculationContext(payment),
    };
  }, [editingId, payments, editValue]);

  // Превью gross при вводе net (для выплат без НДФЛ – нет превью, т.к. на руки = gross) – копейки
  const editPreviewGrossKop = useMemo(() => {
    if (!editingContext || !editingContext.validNet || editingContext.noNdfl)
      return null;
    try {
      return factGrossFromNet(
        editingContext.payment,
        editingContext.roundedNetKop,
      );
    } catch {
      return null;
    }
  }, [editingContext]);

  const startEdit = useCallback(
    (payment: Payment) => {
      setEditingId(payment.id);
      // При редактировании показываем текущую сумму на руки в рублях (net – копейки → рубли)
      setEditValue(payment.fact != null ? String(payment.net / 100) : "");
    },
    [setEditValue],
  );

  const confirmFact = useCallback(() => {
    if (saving.current) return Promise.resolve();
    const revision = editRevision.current;
    saving.current = true;
    return runWithErrorToast(async () => {
      if (!editingContext || !editingContext.validNet) return;
      const gross = factGrossFromNet(
        editingContext.payment,
        editingContext.roundedNetKop,
      );
      await setFact(editingContext.payment.id, gross);
      if (revision === editRevision.current) {
        setEditingId(null);
        setEditValue("");
      }
    }).finally(() => {
      saving.current = false;
    });
  }, [editingContext, setFact, setEditValue]);

  const confirmWithPlan = useCallback(
    (payment: Payment) =>
      runWithErrorToast(async () => {
        await setFact(payment.id, payment.gross);
      }),
    [setFact],
  );

  const cancelEdit = useCallback(() => {
    setEditingId(null);
    setEditValue("");
  }, [setEditValue]);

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
    editingContext,
    editPreviewGrossKop,
    startEdit,
    confirmFact,
    confirmWithPlan,
    cancelEdit,
    removeFact,
  };
}
