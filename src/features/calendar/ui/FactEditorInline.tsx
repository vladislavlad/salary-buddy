import { useId, useLayoutEffect, useRef } from "react";
import { Undo2 } from "lucide-react";
import type { LocalDate } from "@/shared/types";
import { MIN_DISPLAY_YEAR, MAX_DISPLAY_YEAR } from "@/shared/lib/yearSettings";
import { Money } from "@/shared/ui/money";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

interface FactEditorInlineProps {
  editValue: string;
  setEditValue: (v: string) => void;
  editDate: string;
  setEditDate: (date: string) => void;
  plannedDate: LocalDate;
  manualDate: boolean;
  dateChanged: boolean;
  invalidDate: boolean;
  previewFailed: boolean;
  editPreviewGrossKop: number | null;
  confirmDisabled: boolean;
  invalid: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function FactEditorInline({
  editValue,
  setEditValue,
  editDate,
  setEditDate,
  plannedDate,
  manualDate,
  dateChanged,
  invalidDate,
  previewFailed,
  editPreviewGrossKop,
  confirmDisabled,
  invalid,
  onConfirm,
  onCancel,
}: FactEditorInlineProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const dateId = useId();

  useLayoutEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  return (
    <form
      className="mt-2 space-y-2 border-t pt-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!confirmDisabled) onConfirm();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
    >
      <div className="space-y-1">
        <div className="flex min-h-6 items-center justify-between gap-1">
          <label htmlFor={dateId} className="text-xs font-medium">
            Дата выплаты
          </label>
          {(manualDate || editDate !== plannedDate.toString()) && (
            <Button
              variant="link"
              type="button"
              className="h-6 gap-1 p-0 text-xs text-blue-600 dark:text-blue-400"
              onClick={() => setEditDate(plannedDate.toString())}
              aria-label="Вернуть дату по плану"
            >
              <Undo2 aria-hidden="true" />
              По плану {plannedDate.toLocaleString("ru-RU")}
            </Button>
          )}
        </div>
        <Input
          type="date"
          id={dateId}
          className="min-w-0 bg-background tabular-nums dark:[color-scheme:dark]"
          min={`${MIN_DISPLAY_YEAR}-01-01`}
          max={`${MAX_DISPLAY_YEAR}-12-31`}
          value={editDate}
          aria-invalid={invalidDate}
          onChange={(e) => setEditDate(e.target.value)}
        />
        {invalidDate && (
          <p role="alert" className="text-xs text-destructive">
            Выберите дату с {MIN_DISPLAY_YEAR} по {MAX_DISPLAY_YEAR} год
          </p>
        )}
        {previewFailed && (
          <p role="alert" className="text-xs text-destructive">
            Не удалось пересчитать выплату. Откройте её заново.
          </p>
        )}
      </div>
      <label className="block space-y-1 text-xs font-medium">
        <span>Сумма на руки, ₽</span>
        <Input
          ref={inputRef}
          type="text"
          className="bg-background font-normal tabular-nums"
          inputMode="decimal"
          aria-invalid={invalid}
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          placeholder="Необязательно"
        />
      </label>
      {invalid && (
        <p role="alert" className="text-xs text-destructive">
          Введите сумму больше нуля, например 1 234,56
        </p>
      )}
      {!editValue && (
        <p className="text-xs text-muted-foreground">
          Без суммы изменится только дата.
        </p>
      )}
      {editPreviewGrossKop != null && (
        <p className="text-xs text-muted-foreground">
          До НДФЛ: <Money amount={editPreviewGrossKop} />
        </p>
      )}
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onCancel}
          className="flex-1"
        >
          Отмена
        </Button>
        <Button
          type="submit"
          size="sm"
          disabled={confirmDisabled}
          className="flex-1"
        >
          {dateChanged ? "Сохранить" : "Подтвердить"}
        </Button>
      </div>
    </form>
  );
}
