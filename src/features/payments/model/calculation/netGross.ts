import { calculateNdflForPayment } from "../ndfl";
import { effectiveRcGross } from "./rcTax";

// Максимальная ставка НДФЛ в шкале: нижняя граница коэффициента net/gross.
const MAX_NDFL_RATE = 22;
const NET_RATE_FLOOR = 100 - MAX_NDFL_RATE; // 78
// Итераций бинарного поиска более чем достаточно для диапазона в копейках.
const BINARY_SEARCH_ITERATIONS = 100;
// Линейный добор вокруг найденного интервала: НДФЛ дискретен, точного
// совпадения net может не быть.
const LINEAR_SCAN_MARGIN = 5;
export interface GrossFromNetRcOptions {
  plannedGrossKop: number;
  plannedRcKop: number;
  previousRcAccumulatedKop: number;
  separateRcBase: boolean;
}

/** Обратный расчёт: по сумме «на руки» в копейках и накопленному доходу находит сумму до НДФЛ. */
export function grossFromNet(
  netKop: number,
  priorYtdGrossKop: number,
  year: number,
  rc?: GrossFromNetRcOptions,
): number {
  if (!Number.isSafeInteger(netKop) || netKop < 0) {
    throw new Error("Укажите корректную сумму на руки");
  }
  const netForGross = (gross: number) =>
    gross -
    calculateNdflForPayment(
      gross,
      priorYtdGrossKop,
      year,
      rc && {
        rcKop: effectiveRcGross(gross, rc.plannedGrossKop, rc.plannedRcKop),
        previousRcAccumulatedKop: rc.previousRcAccumulatedKop,
        separateRcBase: rc.separateRcBase,
      },
    ).ndfl;
  let lo = netKop;
  let hi = Math.ceil((netKop * 100) / NET_RATE_FLOOR) + LINEAR_SCAN_MARGIN;
  if (!Number.isSafeInteger(hi))
    throw new Error("Сумма выплаты слишком велика");
  let bestGross = lo;
  let bestDifference = Infinity;

  const checkGross = (gross: number) => {
    const net = netForGross(gross);
    const difference = Math.abs(net - netKop);
    if (difference < bestDifference) {
      bestDifference = difference;
      bestGross = gross;
    }
    return net;
  };

  for (let i = 0; i < BINARY_SEARCH_ITERATIONS && lo <= hi; i++) {
    const mid = Math.round((lo + hi) / 2);
    const net = checkGross(mid);
    if (net === netKop) return mid;
    if (net < netKop) lo = mid + 1;
    else hi = mid - 1;
  }

  for (
    let g = Math.max(netKop, lo - LINEAR_SCAN_MARGIN);
    g <= lo + LINEAR_SCAN_MARGIN;
    g++
  ) {
    if (checkGross(g) === netKop) return g;
  }

  return bestGross;
}
