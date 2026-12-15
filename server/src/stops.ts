export function planEntry(price: number, structureStop: number, long: boolean, slippagePercent: number) {
  const sign = long ? 1 : -1;
  const entry = price * (1 + sign * slippagePercent / 100);
  const risk = Math.abs(entry - structureStop);
  const targets = [1, 2].map(multiple => entry + sign * risk * multiple);
  return { entry, stop: structureStop, risk, targets };
}

// After T1 the engine has taken 30% and moved the stop on the remainder to entry.
export function netAfterFirstTarget(entry: number, t1: number, long: boolean, feePercent: number, slippagePercent: number, firstFraction = 0.3) {
  const sign = long ? 1 : -1;
  const averageExit = (firstFraction * t1 + (1 - firstFraction) * entry) * (1 - sign * slippagePercent / 100);
  return sign * (averageExit - entry) - (entry + averageExit) * feePercent / 100;
}

export function reachedStop(price: number, level: number, long: boolean) {
  return long ? price <= level : price >= level;
}
