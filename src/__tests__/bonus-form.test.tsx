import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BonusForm } from "@/features/bonus/ui/BonusForm";
import { localDate } from "@/shared/types/local-date";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([
  ["custom", 3_000_000, "В окладах"],
  ["salaries", 2, "Своя сумма"],
] as const)(
  "при смене типа %s требует заново задать премию",
  (type, amount, label) => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const save = vi.fn();
    render(
      <BonusForm
        initial={{ id: "b", date: localDate(2026, 3, 10), type, amount }}
        onSave={save}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("option", { name: label }));
    const button = screen.getByRole("button", { name: "Сохранить" });
    expect(button).toHaveProperty("disabled", true);
    fireEvent.click(button);
    expect(save).not.toHaveBeenCalled();
  },
);
