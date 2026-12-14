export function initialExitStop(entry: number, warning: number, long: boolean) {
  const gap = Math.abs(entry - warning) / 2;
  return long ? warning - Math.min(gap, warning / 2) : warning + gap;
}

export function planEntry(price: number, warning: number, long: boolean, slippagePercent: number) {
  const sign = long ? 1 : -1;
  const entry = price * (1 + sign * slippagePercent / 100);
  const stop2 = initialExitStop(entry, warning, long);
  const risk = Math.abs(entry - stop2);
  const targets = [1, 2, 3].map(multiple => entry + sign * risk * multiple);
  return { entry, stop2, risk, targets };
}

// After T1 the engine has taken 30% and moved the stop on the remainder to entry.
export function netAfterFirstTarget(entry: number, t1: number, long: boolean, feePercent: number, slippagePercent: number) {
  const sign = long ? 1 : -1;
  const averageExit = (0.3 * t1 + 0.7 * entry) * (1 - sign * slippagePercent / 100);
  return sign * (averageExit - entry) - (entry + averageExit) * feePercent / 100;
}

export function trailingStops(entry: number, firstTarget: number, targetsHit: number) {
  const step = firstTarget - entry;
  const stop2 = targetsHit >= 2 ? firstTarget : entry;
  return { stop: stop2 + step / 2, stop2 };
}

export function reachedStop(price: number, level: number, long: boolean) {
  return long ? price <= level : price >= level;
}
