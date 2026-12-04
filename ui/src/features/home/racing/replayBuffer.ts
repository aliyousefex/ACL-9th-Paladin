/**
 * Zero-allocation circular instant-replay buffer for the 3D F1 simulation.
 * Records 18 seconds at 30 Hz (540 snapshots) of the player and up to 8 opponent cars,
 * enabling smooth slow-motion / normal playback and scrubbing from any camera angle.
 */

export const REPLAY_HZ = 30;
export const REPLAY_SECONDS = 18;
export const REPLAY_CAPACITY = REPLAY_HZ * REPLAY_SECONDS;
export const REPLAY_MAX_CARS = 8;

export interface ReplayCarSnap {
  active: boolean;
  livery: number;
  number: number;
  s: number;
  d: number;
  v: number;
  a: number;
  yaw: number;
  steer: number;
  wheelSpin: number;
  brakeGlow: number;
  drs: number;
  plankSparks: number;
  inPit: boolean;
}

export interface ReplayFrame {
  t: number;
  lap: number;
  position: number;
  s: number;
  d: number;
  v: number;
  a: number;
  yaw: number;
  steer: number;
  pitch: number;
  roll: number;
  kerb: number;
  throttle: number;
  brake: number;
  drsOpen: number;
  wheelSpinF: number;
  wheelSpinR: number;
  susp0: number;
  susp1: number;
  susp2: number;
  susp3: number;
  brakeGlowF: number;
  brakeGlowR: number;
  sparks: number;
  impactEnergy: number;
  cars: ReplayCarSnap[];
}

function emptyFrame(): ReplayFrame {
  return {
    t: 0,
    lap: 1,
    position: 6,
    s: 0,
    d: 0,
    v: 0,
    a: 0,
    yaw: 0,
    steer: 0,
    pitch: 0,
    roll: 0,
    kerb: 0,
    throttle: 0,
    brake: 0,
    drsOpen: 0,
    wheelSpinF: 0,
    wheelSpinR: 0,
    susp0: 0,
    susp1: 0,
    susp2: 0,
    susp3: 0,
    brakeGlowF: 0,
    brakeGlowR: 0,
    sparks: 0,
    impactEnergy: 0,
    cars: Array.from({ length: REPLAY_MAX_CARS }, () => ({
      active: false,
      livery: 0,
      number: 1,
      s: 0,
      d: 0,
      v: 0,
      a: 0,
      yaw: 0,
      steer: 0,
      wheelSpin: 0,
      brakeGlow: 0,
      drs: 0,
      plankSparks: 0,
      inPit: false,
    })),
  };
}

export interface ReplayBuffer {
  readonly count: number;
  readonly capacity: number;
  /** Advance write head and return the pre-allocated slot to populate in place. */
  nextSlot(): ReplayFrame;
  /** Read chronological frame index [0 .. count - 1], where 0 is oldest and count - 1 is newest. */
  at(index: number): ReplayFrame | null;
  clear(): void;
}

export function createReplayBuffer(capacity = REPLAY_CAPACITY): ReplayBuffer {
  const ring: ReplayFrame[] = Array.from({ length: capacity }, emptyFrame);
  let head = 0;
  let count = 0;

  return {
    get count() {
      return count;
    },
    get capacity() {
      return capacity;
    },
    nextSlot() {
      const slot = ring[head];
      head = (head + 1) % capacity;
      if (count < capacity) count++;
      return slot;
    },
    at(index: number) {
      if (count === 0) return null;
      const clamped = Math.max(0, Math.min(count - 1, Math.floor(index)));
      const start = (head - count + capacity) % capacity;
      return ring[(start + clamped) % capacity];
    },
    clear() {
      head = 0;
      count = 0;
    },
  };
}
