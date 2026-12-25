import { acceptResult, runWithErrorToast } from "@/shared/ui/runWithErrorToast";
import { useState } from "react";
import { Temporal } from "@js-temporal/polyfill";
import { Plus } from "lucide-react";
import { Label } from "@/shared/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select";
import { Button } from "@/shared/ui/button";
import { PAYMENT_DAYS, validPaymentDays } from "@/shared/types/salary";
import type {
  Salary,
  SalaryPaymentSettings,
  PaymentDistribution,
} from "@/shared/types";
import type { SalaryInput, SalaryService } from "../model/SalaryService";
import { SalaryChangeForm } from "./SalaryChangeForm";
import { SalaryChangeCard } from "./SalaryChangeCard";

interface SalaryManagerProps {
  salaries: Salary[];
  paymentSettings: SalaryPaymentSettings;
  onSaveSalary: SalaryService["save"];
  onRemoveSalary: SalaryService["remove"];
  onPaymentSettingsChange: (updates: Partial<SalaryPaymentSettings>) => void;
}

export function SalaryManager({
  salaries,
  paymentSettings,
  onSaveSalary,
  onRemoveSalary,
  onPaymentSettingsChange,
}: SalaryManagerProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addingNew, setAddingNew] = useState(false);

  // Сортируем оклады по дате
  const sortedChanges = [...salaries].sort((a, b) =>
    Temporal.PlainDate.compare(a.effectiveDate, b.effectiveDate),
  );

  const handleSave = (data: SalaryInput) =>
    runWithErrorToast(async () => {
      if (!acceptResult(await onSaveSalary(data))) return;
      setEditingId(null);
      setAddingNew(false);
    });

  const handleDeleteChange = (id: string) =>
    runWithErrorToast(() => onRemoveSalary(id));

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Label htmlFor="payment-days">Аванс и зарплата</Label>
        <Select
          value={validPaymentDays(paymentSettings) ? String(paymentSettings.advancePaymentDay) : ""}
          onValueChange={(value) => {
            const pair = PAYMENT_DAYS.find((days) => days.advancePaymentDay === Number(value));
            if (pair) onPaymentSettingsChange(pair);
          }}
        >
          <SelectTrigger id="payment-days">
            <SelectValue placeholder="Выберите даты выплат" />
          </SelectTrigger>
          <SelectContent>
            {PAYMENT_DAYS.map(({ advancePaymentDay, salaryPaymentDay }) => (
              <SelectItem key={advancePaymentDay} value={String(advancePaymentDay)}>
                {advancePaymentDay}-го и {salaryPaymentDay}-го
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          Аванс в текущем месяце, зарплата в следующем. В выходной или праздник платим в предыдущий рабочий день.
        </p>
      </div>

      {/* Распределение */}
      <div className="space-y-2">
        <Label htmlFor="distribution">Распределение оплаты</Label>
        <Select
          value={paymentSettings.distribution}
          onValueChange={(value: PaymentDistribution) =>
            onPaymentSettingsChange({ distribution: value })
          }
        >
          <SelectTrigger id="distribution">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="fifty-fifty">50/50</SelectItem>
            <SelectItem value="by-worked-days">По отработанным дням</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Разделитель */}
      <div className="border-t" />

      {/* Список окладов */}
      <div className="space-y-3">
        {sortedChanges.length > 0 && (
          <Label className="text-sm font-medium">Оклады</Label>
        )}

        <div className="space-y-1.5">
          {sortedChanges.map((change) => (
            <SalaryChangeCard
              key={change.id}
              change={change}
              isEditing={editingId === change.id}
              onEdit={(c) => setEditingId(c.id)}
              onSave={handleSave}
              onDelete={handleDeleteChange}
              onCancelEdit={() => setEditingId(null)}
            />
          ))}
        </div>

        {sortedChanges.length === 0 && !addingNew && (
          <p className="text-xs text-muted-foreground text-center py-4">
            Добавьте первый оклад, чтобы начать расчёт
          </p>
        )}

        {sortedChanges.length > 0 && <hr />}

        {!addingNew ? (
          <Button onClick={() => setAddingNew(true)} className="w-full">
            <Plus className="w-4 h-4" />
            Добавить
          </Button>
        ) : (
          <div className="rounded-lg border bg-card-secondary p-3">
            <SalaryChangeForm
              onSave={handleSave}
              onCancel={() => setAddingNew(false)}
            />
          </div>
        )}
      </div>
    </div>
  );
}
