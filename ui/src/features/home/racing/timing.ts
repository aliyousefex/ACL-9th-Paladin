/**
 * Pure frame-timing, fixed-timestep accumulator, critically damped spring, and gamepad curve math.
 * Zero DOM or Three.js dependencies so every timing guarantee is unit-tested in Node.
 *
 * References:
 * - Glenn Fiedler, "Fix Your Timestep!" (fixed-dt accumulator + state interpolation)
 * - Thomas Lowe, "Critically Damped Ease-In/Ease-Out Smoothing", Game Programming Gems 4, Ch. 1.10
 */

export interface SpringStep {
  value: number;
  velocity: number;
}

/**
 * 2nd-order critically damped spring step (Thomas Lowe, Game Programming Gems 4).
 * Approaches `target` monotonically with zero overshoot and framerate-independent settling time.
 */
export function smoothDamp(
  current: number,
  target: number,
  velocity: number,
  smoothTime: number,
  dt: number,
  maxSpeed = Infinity,
): SpringStep {
  if (dt <= 0) return { value: current, velocity };
  const st = Math.max(0.0001, smoothTime);
  const omega = 2 / st;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);

  let change = current - target;
  const origTarget = target;
  const maxChange = maxSpeed * st;
  if (change > maxChange) change = maxChange;
  else if (change < -maxChange) change = -maxChange;

  const clampedTarget = current - change;
  const temp = (velocity + omega * change) * dt;
  let nextVel = (velocity - omega * temp) * exp;
  let nextVal = clampedTarget + (change + temp) * exp;

  // Prevent numerical overshoot past original target
  if ((origTarget - current > 0) === (nextVal > origTarget)) {
    nextVal = origTarget;
    nextVel = (nextVal - origTarget) / dt;
  }
  return { value: nextVal, velocity: nextVel };
}

/** Shortest signed angle difference from `a` to `b` in (-PI, PI]. */
export function shortestAngleDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  else if (d <= -Math.PI) d += Math.PI * 2;
  return d;
}

/** Critically damped angular spring on shortest circular arc. */
export function smoothDampAngle(
  current: number,
  target: number,
  velocity: number,
  smoothTime: number,
  dt: number,
  maxSpeed = Infinity,
): SpringStep {
  const delta = shortestAngleDelta(current, target);
  return smoothDamp(current, current + delta, velocity, smoothTime, dt, maxSpeed);
}

export interface AccumulatorResult {
  dt: number;
  steps: number;
  accum: number;
  alpha: number;
  reset: boolean;
}

/**
 * Advance a fixed-timestep accumulator safely.
 * Clamps long-frame spikes (`rawDt > maxDt`) to prevent spiral-of-death physics bursts,
 * and signals `reset` when a tab switch or extreme stall (> 0.15 s) occurs.
 */
export function stepFixedAccumulator(
  prevAccum: number,
  rawDt: number,
  fixedDt = 1 / 120,
  maxDt = 0.05,
  maxSubsteps = 6,
): AccumulatorResult {
  if (!Number.isFinite(rawDt) || rawDt <= 0) {
    return { dt: 0, steps: 0, accum: prevAccum, alpha: Math.min(1, Math.max(0, prevAccum / fixedDt)), reset: false };
  }
  const reset = rawDt > 0.15;
  const dt = reset ? fixedDt : Math.min(maxDt, rawDt);
  let accum = (reset ? 0 : prevAccum) + dt;
  let steps = 0;
  while (accum >= fixedDt && steps < maxSubsteps) {
    accum -= fixedDt;
    steps++;
  }
  if (steps >= maxSubsteps) accum = 0;
  const alpha = Math.min(1, Math.max(0, accum / fixedDt));
  return { dt, steps, accum, alpha, reset };
}

/**
 * Shape an analog gamepad or steering-wheel axis with a central dead zone and non-linear response curve.
 */
export function applyDeadzoneCurve(raw: number, deadzone = 0.08, exponent = 1.45): number {
  if (!Number.isFinite(raw)) return 0;
  const mag = Math.abs(raw);
  if (mag <= deadzone) return 0;
  const norm = Math.min(1, (mag - deadzone) / Math.max(1e-4, 1 - deadzone));
  return Math.sign(raw) * Math.pow(norm, exponent);
}

export type FpsCap = 0 | 30 | 60;

/** Minimum frame spacing in ms for an optional FPS cap (0 means uncapped display VSync). */
export function fpsCapIntervalMs(cap: FpsCap): number {
  if (cap === 30) return 1000 / 30;
  if (cap === 60) return 1000 / 60;
  return 0;
}
