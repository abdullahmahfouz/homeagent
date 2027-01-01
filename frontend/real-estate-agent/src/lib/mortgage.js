// US conventional mortgage with PMI when LTV > 80% (mirrors backend logic).
// Returns null when the loan term isn't positive, since there is no payment to show.
export function calcMortgage(price, downPct, years, rate) {
  if (!(years > 0)) return null;
  const down = price * (downPct / 100);
  const principal = price - down;
  const pmiMonthly = downPct < 20 ? (principal * 0.008) / 12 : 0;
  const monthlyRate = (rate / 100) / 12;
  const n = years * 12;
  // Same as P * r(1+r)^n / ((1+r)^n - 1), but doesn't round to 0/0 at tiny rates.
  const pi = monthlyRate === 0
    ? principal / n
    : principal * monthlyRate / -Math.expm1(-n * Math.log1p(monthlyRate));
  return {
    down:      Math.round(down),
    principal: Math.round(principal),
    monthlyPI: Math.round(pi),
    pmi:       Math.round(pmiMonthly),
    monthly:   Math.round(pi + pmiMonthly),
  };
}
