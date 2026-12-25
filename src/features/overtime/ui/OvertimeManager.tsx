import { useState } from "react";
import { Temporal } from "@js-temporal/polyfill";
import { format } from "date-fns";
import { ru } from "date-fns/locale";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { usePaymentsStore } from "@/features/payments/hooks/usePaymentsHooks";
import { localToDate, type LocalDate } from "@/shared/types/local-date";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";
import { acceptResult } from "@/shared/ui/runWithErrorToast";
import { toast } from "@/shared/ui/use-toast";
import { useOvertime } from "../hooks/useOvertime";
import { useCalendar } from "@/features/calendar/hooks/useCalendar";
import { overtimeRates, type OvertimeInput } from "../model/overtime";
import { OvertimeForm } from "./OvertimeForm";

function formatDate(date: LocalDate) {
  return format(localToDate(date), "d MMMM yyyy", { locale: ru });
}

export function OvertimeManager() {
  const { overtime, saveOvertime, removeOvertime, ready, saving } =
    useOvertime();
  const { payments } = usePaymentsStore();
  const { calendars } = useCalendar();
  const rates = overtimeRates(overtime, calendars);
  const [form, setForm] = useState<"new" | { id: string } | null>(null);
  const entries = [...overtime].sort((a, b) =>
    Temporal.PlainDate.compare(b.date, a.date),
  );
  const paymentsBySource = new Map(
    payments
      .filter((payment) => payment.type === "overtime")
      .map((payment) => [payment.sourceId, payment]),
  );

  async function save(input: OvertimeInput, id?: string) {
    try {
      const result = await saveOvertime({ input, id });
      if (acceptResult(result)) setForm(null);
    } catch {
      toast({
        variant: "destructive",
        description: "Не удалось сохранить переработку",
      });
    }
  }

  async function remove(id: string) {
    try {
      await removeOvertime(id);
    } catch {
      toast({
        variant: "destructive",
        description: "Не удалось удалить переработку",
      });
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        Оплата сверх нормы без отгула — с зарплатой за месяц работы. В расчёт
        входят оклад, доплата, премии месяца и районный коэффициент. С 1
        сентября 2026 года начиная со 121-го сверхурочного часа за год — от ×2.
      </p>
      {entries.map((entry) => {
        const payment = paymentsBySource.get(entry.id);
        const label = formatDate(entry.date);
        const rate = rates.get(entry.id);
        const parts =
          rate &&
          ([
            [rate.atOneAndHalf, "1,5"],
            [rate.atDouble, "2"],
            [rate.atTriple, "3"],
          ] as const);
        return (
          <div
            key={entry.id}
            className="rounded-lg border bg-card-secondary p-3"
          >
            {typeof form === "object" && form?.id === entry.id ? (
              <OvertimeForm
                initial={entry}
                saving={saving}
                onSave={(input) => save(input, entry.id)}
                onCancel={() => setForm(null)}
              />
            ) : (
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-0.5">
                  <p className="font-medium">{label}</p>
                  <p className="text-sm text-muted-foreground">
                    {parts
                      ? parts
                          .filter(([hours]) => hours > 0)
                          .map(
                            ([hours, factor]) =>
                              `${hours.toLocaleString("ru-RU")} ч ×${factor}`,
                          )
                          .join(" + ")
                      : `${entry.hours} ч`}
                  </p>
                  {rate && !rate.dayOff && rate.dayHours > 4 && (
                    <p className="text-xs text-destructive">
                      Свыше 4 ч за день. Проверьте ограничения по ст. 99 ТК РФ.
                    </p>
                  )}
                  {rate && !rate.dayOff && rate.yearHours > 120 && (
                    <p className="text-xs text-destructive">
                      Превышены 120 ч за год. Проверьте условия допуска по ст.
                      99 ТК РФ.
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {payment ? (
                      <>
                        {formatDate(payment.date)} ·{" "}
                        <Money amount={payment.gross} /> до НДФЛ
                      </>
                    ) : (
                      "Выплата пока не рассчитана"
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    aria-label={`Изменить переработку за ${label}`}
                    disabled={saving}
                    onClick={() => setForm({ id: entry.id })}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-destructive"
                    aria-label={`Удалить переработку за ${label}`}
                    disabled={saving}
                    onClick={() => void remove(entry.id)}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        );
      })}
      {form === "new" ? (
        <div className="rounded-lg border bg-card-secondary p-3">
          <OvertimeForm
            saving={saving}
            onSave={save}
            onCancel={() => setForm(null)}
          />
        </div>
      ) : (
        form === null && (
          <Button
            type="button"
            className="w-full"
            disabled={!ready || saving}
            onClick={() => setForm("new")}
          >
            <Plus className="w-4 h-4" />
            Добавить переработку
          </Button>
        )
      )}
    </div>
  );
}
