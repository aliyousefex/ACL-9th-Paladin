/**
 * Authentic procedural Formula 1 hybrid audio engine, synthesised entirely in Web Audio
 * with zero external audio files and created only after explicit user consent.
 *
 * Layers:
 *  - 1.6L V6 Turbo-Hybrid ICE (0.5x, 1x, 1.5x, 2x firing orders, asymmetric exhaust saturation,
 *    throttle-linked formant filter, gear-shift ignition cut, and downshift overrun crackle)
 *  - Turbocharger spool whistle tracking lagged boost pressure + lift-off wastegate flutter
 *  - MGU-K electric hybrid whine on ERS deployment and regenerative braking
 *  - Pacejka-driven tyre scrub/lockup squeal and carbon-carbon brake chirp
 *  - Aerodynamic wind rush, kerb rumble, gravel rattle, wet-track rain spray, and pit-limiter stutter
 *  - Spatialized Doppler opponent voices + radio spotter callouts
 */
import { createSpotter, type Callout } from "./callouts.ts";
import { gripLat } from "./dynamics.ts";
import { gearFor, revFraction, type Race } from "./traffic.ts";
import type { TrackPoint } from "./track.ts";

export interface RaceAudio {
  /** Whether the sound is switched on. */
  readonly on: boolean;
  /** Switch it on. Must be called from a click or a key press. Returns false where the browser has no Web Audio. */
  enable(): boolean;
  disable(): void;
  /** The picture is running (true) or at rest (false): sound rests with it. */
  run(running: boolean): void;
  /** Adjust acoustic brightness between enclosed cockpit and exterior cameras. */
  setPerspective(exterior: boolean): void;
  /** Back to the grid. */
  reset(): void;
  /** Called once a frame with the race as it is, and the events not yet handed to the page. */
  update(race: Race, dt: number): void;
  dispose(): void;
}

const MAX_VOICES = 8;
const SPEED_OF_SOUND = 343;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Engine revs, rpm, from the gear and how far through it the car is. */
const revs = (gear: number, fraction: number) => (gear === 1 ? 4500 + 8000 * fraction : 8200 + 4800 * fraction);
/** A V6 fires three times a revolution (six strokes / 2 revs): rpm / 20 Hz. */
const firing = (rpm: number) => rpm / 20;

interface Voice {
  gain: GainNode;
  pan: StereoPannerNode;
  lowpass: BiquadFilterNode;
  a: OscillatorNode;
  b: OscillatorNode;
  whoosh: GainNode;
}

interface Graph {
  master: GainNode;
  perspective: BiquadFilterNode;
  shift: GainNode;
  engineA: OscillatorNode;
  engineB: OscillatorNode;
  engineC: OscillatorNode;
  engineD: OscillatorNode;
  engineLowpass: BiquadFilterNode;
  engineGain: GainNode;
  rasp: BiquadFilterNode;
  raspGain: GainNode;
  turboOsc: OscillatorNode;
  turboGain: GainNode;
  mgukOsc: OscillatorNode;
  mgukGain: GainNode;
  brakeSquealOsc: OscillatorNode;
  brakeSquealGain: GainNode;
  wind: BiquadFilterNode;
  windGain: GainNode;
  spray: BiquadFilterNode;
  sprayGain: GainNode;
  tyre: BiquadFilterNode;
  tyreGain: GainNode;
  rumble: OscillatorNode;
  rumbleGain: GainNode;
  scrape: BiquadFilterNode;
  scrapeGain: GainNode;
  pop: GainNode;
  voices: Voice[];
  sources: AudioScheduledSourceNode[];
}

export function createRaceAudio(): RaceAudio {
  let ctx: AudioContext | null = null;
  let graph: Graph | null = null;
  let on = false;
  let running = true;
  let exterior = false;
  let gear = 1;
  let previousThrottle = 0;
  let previousGear = 1;
  let sinceUpdate = 1;
  let speaking = false;
  let speakingPriority = 0;
  const spotter = createSpotter();
  const scratch: TrackPoint = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 0, rx: 0, rz: 0, curv: 0 };
  const synth = typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null;

  const noiseBuffer = (c: AudioContext) => {
    const buffer = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 12345;
    for (let i = 0; i < data.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = (seed / 0xffffffff) * 2 - 1;
    }
    return buffer;
  };

  const build = (c: AudioContext): Graph => {
    const sources: AudioScheduledSourceNode[] = [];
    const noise = noiseBuffer(c);
    const hiss = (offset: number) => {
      const n = c.createBufferSource();
      n.buffer = noise;
      n.loop = true;
      n.start(0, offset);
      sources.push(n);
      return n;
    };
    const osc = (type: OscillatorType, freq: number) => {
      const o = c.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      o.start();
      sources.push(o);
      return o;
    };
    const gain = (v: number) => {
      const g = c.createGain();
      g.gain.value = v;
      return g;
    };
    const filter = (type: BiquadFilterType, f: number, q = 0.7) => {
      const b = c.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q;
      return b;
    };

    const master = gain(0);
    const perspective = filter("lowpass", 6500, 0.5);
    const compressor = c.createDynamicsCompressor();
    compressor.threshold.value = -15;
    compressor.ratio.value = 4.5;
    master.connect(perspective).connect(compressor).connect(c.destination);

    // 1. V6 ICE core: four harmonic orders through asymmetric warm exhaust saturation
    const shape = c.createWaveShaper();
    const curve = new Float32Array(512);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh((x + 0.12 * x * x) * 2.8) / Math.tanh(2.8);
    }
    shape.curve = curve;
    const engineA = osc("sawtooth", 300);
    const engineB = osc("square", 600);
    const engineC = osc("sawtooth", 150);
    const engineD = osc("triangle", 450);
    const mix = gain(1);
    engineA.connect(gain(0.48)).connect(mix);
    engineB.connect(gain(0.15)).connect(mix);
    engineC.connect(gain(0.32)).connect(mix);
    engineD.connect(gain(0.22)).connect(mix);
    const engineLowpass = filter("lowpass", 1500, 1.0);
    const engineGain = gain(0);
    const shift = gain(1);
    mix.connect(shape).connect(engineLowpass).connect(engineGain).connect(shift).connect(master);

    // Exhaust rasp
    const rasp = filter("bandpass", 2400, 0.9);
    const raspGain = gain(0);
    hiss(0.1).connect(rasp).connect(raspGain).connect(shift);

    // 2. Turbocharger spool whistle (2.2 kHz to 7.2 kHz)
    const turboOsc = osc("sine", 2400);
    const turboBand = filter("bandpass", 4200, 2.5);
    const turboGain = gain(0);
    turboOsc.connect(turboBand).connect(turboGain).connect(master);

    // 3. MGU-K electric hybrid whine (accelerating deploy + braking regen)
    const mgukOsc = osc("triangle", 620);
    const mgukFilter = filter("bandpass", 1400, 1.6);
    const mgukGain = gain(0);
    mgukOsc.connect(mgukFilter).connect(mgukGain).connect(master);

    // 4. Carbon-carbon brake squeal under heavy braking
    const brakeSquealOsc = osc("sine", 4650);
    const brakeSquealGain = gain(0);
    brakeSquealOsc.connect(brakeSquealGain).connect(master);

    // 5. Wind, wet spray, tyre scrub, kerb/gravel rumble, exhaust pops
    const wind = filter("lowpass", 400, 0.6);
    const windGain = gain(0);
    hiss(0.7).connect(wind).connect(windGain).connect(master);

    const spray = filter("bandpass", 2100, 0.7);
    const sprayGain = gain(0);
    hiss(0.45).connect(spray).connect(sprayGain).connect(master);

    const tyre = filter("bandpass", 1550, 2.6);
    const tyreGain = gain(0);
    hiss(1.3).connect(tyre).connect(tyreGain).connect(master);

    const rumble = osc("square", 36);
    const rumbleFilter = filter("lowpass", 130, 0.8);
    const rumbleGain = gain(0);
    rumble.connect(rumbleFilter).connect(rumbleGain).connect(master);

    // Titanium skid-block floor scrape / spark crackle (high metallic bandpass noise)
    const scrape = filter("bandpass", 5200, 3.2);
    const scrapeGain = gain(0);
    hiss(0.95).connect(scrape).connect(scrapeGain).connect(master);

    const popFilter = filter("highpass", 900, 0.7);
    const pop = gain(0);
    hiss(1.7).connect(popFilter).connect(pop).connect(master);

    // 6. Opponent Doppler voices
    const voices: Voice[] = [];
    for (let i = 0; i < MAX_VOICES; i++) {
      const a = osc("sawtooth", 300);
      const b = osc("square", 600);
      const mixV = gain(1);
      a.connect(gain(0.55)).connect(mixV);
      b.connect(gain(0.14)).connect(mixV);
      const lowpass = filter("lowpass", 2000, 0.8);
      const g = gain(0);
      const pan = c.createStereoPanner();
      mixV.connect(lowpass).connect(g).connect(pan).connect(master);
      const rush = filter("bandpass", 1100, 0.6);
      const whoosh = gain(0);
      hiss(0.3 + i * 0.17).connect(rush).connect(whoosh).connect(pan);
      voices.push({ gain: g, pan, lowpass, a, b, whoosh });
    }
    return {
      master,
      perspective,
      shift,
      engineA,
      engineB,
      engineC,
      engineD,
      engineLowpass,
      engineGain,
      rasp,
      raspGain,
      turboOsc,
      turboGain,
      mgukOsc,
      mgukGain,
      brakeSquealOsc,
      brakeSquealGain,
      wind,
      windGain,
      spray,
      sprayGain,
      tyre,
      tyreGain,
      rumble,
      rumbleGain,
      scrape,
      scrapeGain,
      pop,
      voices,
      sources,
    };
  };

  const to = (param: AudioParam, value: number, tc = 0.045) => {
    if (ctx) param.setTargetAtTime(value, ctx.currentTime, tc);
  };

  const chirp = () => {
    if (!ctx || !graph) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(1450, t);
    o.frequency.setValueAtTime(1950, t + 0.085);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.085, t + 0.01);
    g.gain.setValueAtTime(0.085, t + 0.15);
    g.gain.linearRampToValueAtTime(0, t + 0.17);
    o.connect(g).connect(graph.master);
    o.start(t);
    o.stop(t + 0.2);
    o.onended = () => {
      o.disconnect();
      g.disconnect();
    };
  };

  const pickVoice = (): SpeechSynthesisVoice | null => {
    if (!synth) return null;
    const voices = synth.getVoices();
    if (voices.length === 0) return null;
    const english = voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
    const rank = (v: SpeechSynthesisVoice) =>
      (v.lang.toLowerCase().startsWith("en-gb") ? 4 : 0) +
      (/male|daniel|george|ryan|guy|david|arthur|oliver/i.test(v.name) && !/female/i.test(v.name) ? 3 : 0) +
      (v.localService ? 1 : 0);
    return english.sort((a, b) => rank(b) - rank(a))[0] ?? null;
  };

  const say = (line: Callout) => {
    if (!synth) {
      chirp();
      return;
    }
    const busy = speaking || synth.speaking;
    if (busy && line.priority <= speakingPriority) return;
    if (busy) synth.cancel();
    chirp();
    const u = new SpeechSynthesisUtterance(line.text);
    const v = pickVoice();
    if (v) {
      u.voice = v;
      u.lang = v.lang;
    } else u.lang = "en-GB";
    u.rate = 1.14;
    u.pitch = 0.85;
    u.volume = 1;
    speaking = true;
    speakingPriority = line.priority;
    const done = () => {
      speaking = false;
      speakingPriority = 0;
    };
    u.onend = done;
    u.onerror = done;
    synth.speak(u);
  };

  const silence = () => {
    if (synth) synth.cancel();
    speaking = false;
    speakingPriority = 0;
  };

  const crackle = (g: Graph, count: number) => {
    if (!ctx) return;
    const t = ctx.currentTime;
    for (let k = 0; k < count; k++) {
      const at = t + 0.03 + k * 0.072 + ((k * 37) % 5) * 0.01;
      g.pop.gain.setValueAtTime(0, at);
      g.pop.gain.linearRampToValueAtTime(0.2 - k * 0.025, at + 0.004);
      g.pop.gain.linearRampToValueAtTime(0, at + 0.028);
    }
  };

  const self: RaceAudio = {
    get on() {
      return on;
    },
    enable() {
      if (on) return true;
      const Context = typeof window === "undefined" ? undefined : (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
      if (!Context) return false;
      try {
        ctx ??= new Context();
        graph ??= build(ctx);
      } catch {
        return false;
      }
      on = true;
      sinceUpdate = 1;
      void ctx.resume();
      graph.master.gain.cancelScheduledValues(ctx.currentTime);
      graph.master.gain.setTargetAtTime(0.7, ctx.currentTime, 0.12);
      return true;
    },
    disable() {
      if (!on || !ctx || !graph) return;
      on = false;
      silence();
      spotter.reset();
      graph.master.gain.cancelScheduledValues(ctx.currentTime);
      graph.master.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
      const c = ctx;
      window.setTimeout(() => {
        if (!on && c.state === "running") void c.suspend();
      }, 400);
    },
    run(now) {
      running = now;
      if (!ctx || !on) return;
      if (now) void ctx.resume();
      else {
        silence();
        void ctx.suspend();
      }
    },
    setPerspective(ext) {
      exterior = ext;
    },
    reset() {
      spotter.reset();
      silence();
      gear = 1;
      previousGear = 1;
    },
    update(race, dt) {
      if (!on || !ctx || !graph || !running) return;
      sinceUpdate += dt;
      const lines = spotter.step(race, race.events);
      if (lines.length > 0) say(lines[0]);
      if (sinceUpdate < 0.033) return;
      sinceUpdate = 0;

      const g = graph;
      const p = race.player;
      const v = race.vehicle;
      const kmh = p.v * 3.6;
      gear = v.assists.manualShift ? v.gear : gearFor(kmh, gear);
      const fraction = revFraction(kmh, gear);
      const lit = race.released ? 0 : race.lights;
      const rpm = race.released ? revs(gear, fraction) : 5200 + 2800 * (lit / 5);
      const f = firing(rpm);
      const throttle = race.released ? p.throttle : 0.25 + 0.5 * (lit / 5);
      const pitLimiting = v.pitPhase === "entering" || v.pitPhase === "exiting";
      const pitPulse = pitLimiting && Math.floor(race.t * 14) % 2 === 0 ? 0.35 : 1;

      // Exterior cameras get a crisper, brighter exhaust presence; cockpit stays slightly enclosed
      to(g.perspective.frequency, exterior ? 11500 : 5800, 0.12);

      to(g.engineA.frequency, f, 0.028);
      to(g.engineB.frequency, f * 2.005, 0.028);
      to(g.engineC.frequency, f * 0.5, 0.028);
      to(g.engineD.frequency, f * 1.502, 0.028);
      to(g.engineLowpass.frequency, (650 + 3800 * throttle + 1600 * fraction + 950 * p.boost) * (exterior ? 1.2 : 1), 0.05);
      to(g.engineGain.gain, (0.1 + 0.29 * throttle + 0.06 * fraction) * pitPulse, 0.04);
      to(g.rasp.frequency, 1850 + rpm * 0.27, 0.05);
      to(g.raspGain.gain, (0.012 + 0.075 * throttle + 0.024 * p.boost) * pitPulse, 0.05);

      // Turbocharger spool whistle
      const turboFreq = 2100 + v.turbo * 4800 + fraction * 650;
      to(g.turboOsc.frequency, turboFreq, 0.06);
      to(g.turboGain.gain, race.released ? 0.008 + v.turbo * 0.048 : 0.006, 0.06);

      // MGU-K electric whine: ascends smoothly with speed on deploy or regen braking
      const electricLoad = v.ersDeploying ? 1 : v.ersHarvesting ? 0.65 : 0.12 * throttle;
      to(g.mgukOsc.frequency, 460 + kmh * 7.2, 0.05);
      to(g.mgukGain.gain, race.released && kmh > 15 ? 0.042 * electricLoad : 0, 0.06);

      // Carbon brake squeal under hard braking
      const brakeChirp = p.brake > 0.45 && kmh > 55 ? clamp((p.brake - 0.45) * 1.8, 0, 1) * clamp(kmh / 180, 0.3, 1) : 0;
      to(g.brakeSquealOsc.frequency, 4400 + kmh * 4.5, 0.06);
      to(g.brakeSquealGain.gain, 0.026 * brakeChirp, 0.05);

      // Gearshift ignition cut & downshift exhaust bark
      if (gear !== previousGear) {
        const t = ctx.currentTime;
        g.shift.gain.cancelScheduledValues(t);
        g.shift.gain.setValueAtTime(gear > previousGear ? 0.22 : 0.55, t);
        g.shift.gain.linearRampToValueAtTime(1, t + (gear > previousGear ? 0.09 : 0.065));
        if (gear < previousGear && kmh > 110) crackle(g, 2);
        previousGear = gear;
      }
      if (previousThrottle > 0.8 && throttle < 0.15 && kmh > 155) crackle(g, 3 + Math.round(kmh / 120));
      previousThrottle = throttle;

      // Air, wet rain spray, tyre slip squeal, kerbs & gravel rattle
      to(g.wind.frequency, 280 + kmh * 9.5, 0.08);
      to(g.windGain.gain, 0.014 + 0.28 * (kmh / 330) ** 2, 0.1);
      const wet = v.weather === "rain" ? 1 : 0;
      to(g.spray.frequency, 1500 + kmh * 6, 0.1);
      to(g.sprayGain.gain, wet * (0.04 + 0.18 * clamp(kmh / 240, 0, 1)), 0.1);

      const curv = race.track.into(p.s, scratch).curv;
      const ratio = (p.v * p.v * Math.abs(curv)) / gripLat(p.v);
      const slipPeak = Math.max(clamp((ratio - 0.72) / 0.5, 0, 1), v.lockup, v.wheelspin * 0.8);
      to(g.tyre.frequency, 1150 + 850 * slipPeak + 350 * v.lockup, 0.07);
      to(g.tyreGain.gain, (0.3 * slipPeak + 0.05 * p.brake * Math.min(1, kmh / 150)) * (1 - 0.45 * wet), 0.06);

      const gravelFactor = v.surface === "gravel" ? 1 : 0;
      const impactBump = v.impactEnergy > 0.15 ? v.impactEnergy * 0.45 : 0;
      to(g.rumble.frequency, gravelFactor ? 58 + kmh * 0.2 : impactBump > 0 ? 48 : 26 + kmh * 0.12, 0.06);
      to(g.rumbleGain.gain, Math.max(0.32 * p.kerb, 0.36 * gravelFactor * clamp(kmh / 90, 0, 1), impactBump), 0.05);

      // Titanium plank scrape & contact spark metallic crackle
      const scrapeLevel = race.released ? clamp(v.sparks * 0.7 + v.impactEnergy * 0.9, 0, 1) : 0;
      to(g.scrape.frequency, 4400 + kmh * 9 + v.impactEnergy * 1800, 0.05);
      to(g.scrapeGain.gain, 0.085 * scrapeLevel, 0.04);

      // Opponent Doppler voices
      for (let i = 0; i < g.voices.length; i++) {
        const vc = g.voices[i];
        const c = race.cars[i];
        if (!c || !c.active) {
          to(vc.gain.gain, 0, 0.05);
          to(vc.whoosh.gain, 0, 0.05);
          continue;
        }
        const across = c.d - p.d;
        const dist = Math.sqrt(c.g * c.g + across * across + 1.2);
        const approach = (c.g > 0 ? 1 : -1) * (p.v - c.v);
        const carKmh = c.v * 3.6;
        const carGear = gearFor(carKmh, 1);
        const base = firing(race.released ? revs(carGear, revFraction(carKmh, carGear)) : 6500);
        const doppler = clamp(SPEED_OF_SOUND / (SPEED_OF_SOUND - approach * 2.4), 0.8, 1.25);
        to(vc.a.frequency, base * doppler, 0.04);
        to(vc.b.frequency, base * 2.004 * doppler, 0.04);
        const near = 1 / (1 + (dist / 11) ** 2);
        const level = (race.released ? 0.3 : 0.12) * near * clamp(1 - dist / 220, 0, 1);
        to(vc.gain.gain, level, 0.05);
        to(vc.lowpass.frequency, 450 + 3800 / (1 + dist / 35), 0.06);
        to(vc.pan.pan, clamp(across / 6, -1, 1), 0.04);
        const rel = Math.abs(p.v - c.v);
        const rush = 1 / (1 + (dist / 4.5) ** 2);
        to(vc.whoosh.gain, 0.34 * rush * clamp(rel / 22, 0.1, 1), 0.035);
      }
    },
    dispose() {
      on = false;
      silence();
      if (graph) {
        for (const s of graph.sources) {
          try {
            s.stop();
          } catch {
            // already stopped
          }
        }
      }
      graph = null;
      if (ctx) void ctx.close();
      ctx = null;
    },
  };
  return self;
}
