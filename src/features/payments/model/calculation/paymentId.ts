import type { LocalDate, Payment, PaymentType } from "@/shared/types";

export type PaymentSourceKey = `${PaymentType}:${string}`;

export function paymentSourceKey(
  source: Pick<Payment, "type" | "sourceId">,
): PaymentSourceKey {
  return `${source.type}:${source.sourceId}`;
}

export function indexFacts(
  payments: readonly Pick<Payment, "type" | "sourceId" | "fact">[],
) {
  const facts = new Map<PaymentSourceKey, number>();
  for (const payment of payments) {
    if (payment.fact !== undefined)
      facts.set(paymentSourceKey(payment), payment.fact);
  }
  return facts;
}

export function generatePaymentId(
  date: LocalDate,
  counter: Map<string, number>,
): string {
  const key = `${date.year}:${String(date.month).padStart(2, "0")}:${String(date.day).padStart(2, "0")}`;
  const inc = counter.get(key) ?? 0;
  counter.set(key, inc + 1);
  return `pay:${key}:${inc}`;
}
