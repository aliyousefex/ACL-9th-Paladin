/**
 * Real-time physically-motivated GPU particle and surface effects for the 3D F1 scene:
 *  - Custom GLSL InstancedBufferGeometry velocity-stretched billboard titanium skid-block sparks
 *    with inherited car velocity, quadratic aerodynamic drag, track-surface bouncing, mixed fine/ember
 *    populations, physical blackbody cooling ramp, lighting-adaptive HDR intensity, and underfloor glow
 *  - Tyre lockup smoke, gravel kick-up dust, and wet-weather roostertail spray
 *  - Camera-anchored falling rain streaks in wet weather
 *  - Persistent ring-buffered asphalt skid marks laid under locking or spinning tyres
 *
 * Pre-allocates every TypedArray up front so per-frame updates perform zero allocations.
 */
import * as THREE from "three";
import type { Track, TrackPoint } from "./track.ts";
import type { Race } from "./traffic.ts";
import type { Quality } from "./textures.ts";
import type { TimeOfDay } from "./vehicle.ts";
import type { ReplayFrame } from "./replayBuffer.ts";

export interface Effects {
  group: THREE.Group;
  setTrack(nextTrack: Track): void;
  update(
    race: Race,
    camWorld: THREE.Vector3,
    dt: number,
    timeOfDay: TimeOfDay,
    rainIntensity: number,
    wetness: number,
    replayFrame: ReplayFrame | null,
  ): void;
  clear(): void;
  dispose(): void;
}

const TOD_LIGHTING_GAIN: Record<TimeOfDay, number> = {
  day: 1.65,
  golden_hour: 3.05,
  night: 4.5,
};

function softPuffTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 3, 32, 32, 31);
  grad.addColorStop(0, "rgba(255,255,255,0.85)");
  grad.addColorStop(0.42, "rgba(240,242,248,0.42)");
  grad.addColorStop(1, "rgba(220,225,235,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function underglowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0, "rgba(255,230,175,0.95)");
  grad.addColorStop(0.32, "rgba(255,138,38,0.55)");
  grad.addColorStop(0.7, "rgba(220,62,10,0.16)");
  grad.addColorStop(1, "rgba(180,30,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const SPARK_VERT = /* glsl */ `
  attribute vec3 aHead;
  attribute vec3 aTail;
  attribute vec4 aMeta; // x = heat (0..1), y = width (m), z = emberFlag (0|1), w = alpha (0..1)

  varying vec2 vUv;
  varying float vHeat;
  varying float vEmber;
  varying float vAlpha;

  void main() {
    vUv = uv;
    vHeat = aMeta.x;
    vEmber = aMeta.z;
    vAlpha = aMeta.w;

    if (aMeta.w <= 0.001) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    vec3 seg = aTail - aHead;
    float segLen = length(seg);
    vec3 dir = segLen > 0.0005 ? seg / segLen : vec3(0.0, 1.0, 0.0);
    // Ensure a hot glowing bead even at low speed or slow-motion playback
    float minLen = aMeta.y * (2.6 + aMeta.z * 1.4);
    vec3 worldCenter = mix(aHead, aHead + dir * max(segLen, minLen), uv.y);

    vec3 toCam = normalize(cameraPosition - worldCenter);
    vec3 side = cross(toCam, dir);
    float sideLen = length(side);
    if (sideLen < 0.001) {
      side = normalize(cross(vec3(0.0, 1.0, 0.0), dir + vec3(0.001, 0.0, 0.0)));
    } else {
      side /= sideLen;
    }

    // Slightly wider molten head tapering smoothly along the streak tail
    float taper = mix(1.15, 0.24, uv.y);
    vec3 worldPos = worldCenter + side * (position.x * aMeta.y * taper);
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const SPARK_FRAG = /* glsl */ `
  uniform float uLightingGain;

  varying vec2 vUv;
  varying float vHeat;
  varying float vEmber;
  varying float vAlpha;

  // Physical titanium blackbody cooling ramp: near-white -> bright gold -> molten orange -> dark ember
  vec3 blackbody(float t) {
    vec3 dark = vec3(0.45, 0.04, 0.008);
    vec3 orange = vec3(1.0, 0.34, 0.04);
    vec3 gold = vec3(1.0, 0.78, 0.28);
    vec3 whiteHot = vec3(1.0, 0.97, 0.88);
    vec3 c = mix(dark, orange, smoothstep(0.0, 0.32, t));
    c = mix(c, gold, smoothstep(0.28, 0.68, t));
    c = mix(c, whiteHot, smoothstep(0.65, 0.96, t));
    return c;
  }

  void main() {
    // Soft transverse glow across streak width
    float dx = abs(vUv.x - 0.5) * 2.0;
    float core = exp(-dx * dx * 7.0);
    float halo = exp(-dx * dx * 2.0) * 0.42;

    // Hot leading head fading along the tail
    float headCap = smoothstep(0.0, 0.09, vUv.y);
    float tailFade = pow(max(0.0, 1.0 - vUv.y), mix(1.45, 1.1, vEmber));
    float headHotspot = exp(-vUv.y * 8.5) * (0.65 + 0.55 * vEmber);

    float intensity = (core + halo) * headCap * (tailFade + headHotspot);
    // Tail cools noticeably relative to the incandescent leading head
    float localTemp = clamp(vHeat * mix(1.08, 0.42, vUv.y) + headHotspot * 0.22, 0.0, 1.0);
    vec3 rgb = blackbody(localTemp);

    float hdr = uLightingGain * (0.85 + 0.55 * vEmber) * vAlpha * intensity;
    gl_FragColor = vec4(rgb * hdr, clamp(hdr, 0.0, 1.0));
  }
`;

export function createEffects(initialTrack: Track, quality: Quality): Effects {
  let track = initialTrack;
  const group = new THREE.Group();
  const low = quality === "low";
  const med = quality === "medium";

  // ---- 1. GPU Instanced Stretched-Billboard Titanium Skid-Block Sparks (1 draw call)
  const MAX_SPARKS = low ? 110 : med ? 240 : 420;
  const spHeadArr = new Float32Array(MAX_SPARKS * 3);
  const spTailArr = new Float32Array(MAX_SPARKS * 3);
  const spMetaArr = new Float32Array(MAX_SPARKS * 4);
  const spPos = new Float32Array(MAX_SPARKS * 3);
  const spVel = new Float32Array(MAX_SPARKS * 3);
  const spLife = new Float32Array(MAX_SPARKS);
  const spMax = new Float32Array(MAX_SPARKS);
  const spFloor = new Float32Array(MAX_SPARKS);
  const spDrag = new Float32Array(MAX_SPARKS);
  const spWidth = new Float32Array(MAX_SPARKS);
  const spEmber = new Float32Array(MAX_SPARKS);
  const spRestitution = new Float32Array(MAX_SPARKS);
  let spWrite = 0;

  const baseQuad = new THREE.BufferGeometry();
  const quadVerts = new Float32Array([
    -0.5, 0, 0,
     0.5, 0, 0,
     0.5, 1, 0,
    -0.5, 0, 0,
     0.5, 1, 0,
    -0.5, 1, 0,
  ]);
  const quadUvs = new Float32Array([
    0, 0,
    1, 0,
    1, 1,
    0, 0,
    1, 1,
    0, 1,
  ]);
  baseQuad.setAttribute("position", new THREE.BufferAttribute(quadVerts, 3));
  baseQuad.setAttribute("uv", new THREE.BufferAttribute(quadUvs, 2));

  const sparkGeo = new THREE.InstancedBufferGeometry();
  sparkGeo.setAttribute("position", baseQuad.attributes.position);
  sparkGeo.setAttribute("uv", baseQuad.attributes.uv);
  sparkGeo.instanceCount = MAX_SPARKS;

  const aHeadAttr = new THREE.InstancedBufferAttribute(spHeadArr, 3);
  const aTailAttr = new THREE.InstancedBufferAttribute(spTailArr, 3);
  const aMetaAttr = new THREE.InstancedBufferAttribute(spMetaArr, 4);
  aHeadAttr.setUsage(THREE.DynamicDrawUsage);
  aTailAttr.setUsage(THREE.DynamicDrawUsage);
  aMetaAttr.setUsage(THREE.DynamicDrawUsage);
  sparkGeo.setAttribute("aHead", aHeadAttr);
  sparkGeo.setAttribute("aTail", aTailAttr);
  sparkGeo.setAttribute("aMeta", aMetaAttr);

  const sparkMat = new THREE.ShaderMaterial({
    uniforms: {
      uLightingGain: { value: TOD_LIGHTING_GAIN.day },
    },
    vertexShader: SPARK_VERT,
    fragmentShader: SPARK_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const sparkMesh = new THREE.Mesh(sparkGeo, sparkMat);
  sparkMesh.frustumCulled = false;
  sparkMesh.renderOrder = 4;
  group.add(sparkMesh);

  // Underfloor warm trailing glow plane + subtle dynamic asphalt bounce point light
  const glowTex = underglowTexture();
  const glowGeo = new THREE.PlaneGeometry(1.75, 2.8).rotateX(-Math.PI / 2);
  const glowMat = new THREE.MeshBasicMaterial({
    map: glowTex,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const underGlow = new THREE.Mesh(glowGeo, glowMat);
  underGlow.frustumCulled = false;
  underGlow.renderOrder = 3;
  group.add(underGlow);

  const sparkLight = new THREE.PointLight(0xff842e, 0, 9.5, 2);
  group.add(sparkLight);

  // ---- 2. Smoke, dust & wet spray puffs (Points with radial soft puff sprite)
  const MAX_PUFFS = low ? 90 : med ? 200 : 320;
  const pfPos = new Float32Array(MAX_PUFFS * 3);
  const pfCol = new Float32Array(MAX_PUFFS * 3);
  const pfVel = new Float32Array(MAX_PUFFS * 3);
  const pfLife = new Float32Array(MAX_PUFFS);
  const pfMax = new Float32Array(MAX_PUFFS);
  let pfHead = 0;

  const puffGeo = new THREE.BufferGeometry();
  const puffPosAttr = new THREE.BufferAttribute(pfPos, 3);
  const puffColAttr = new THREE.BufferAttribute(pfCol, 3);
  puffPosAttr.setUsage(THREE.DynamicDrawUsage);
  puffColAttr.setUsage(THREE.DynamicDrawUsage);
  puffGeo.setAttribute("position", puffPosAttr);
  puffGeo.setAttribute("color", puffColAttr);
  const puffTex = softPuffTexture();
  const puffMat = new THREE.PointsMaterial({
    size: low ? 1.5 : 2.0,
    map: puffTex,
    vertexColors: true,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const puffPoints = new THREE.Points(puffGeo, puffMat);
  puffPoints.frustumCulled = false;
  group.add(puffPoints);

  // ---- 3. Falling rain streaks around the camera (active in wet mode only)
  const MAX_RAIN = low ? 160 : med ? 300 : 480;
  const rnPos = new Float32Array(MAX_RAIN * 6);
  const rnLocal = new Float32Array(MAX_RAIN * 3);
  let seed = 9031;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  for (let i = 0; i < MAX_RAIN; i++) {
    rnLocal[i * 3] = (rand() - 0.5) * 44;
    rnLocal[i * 3 + 1] = rand() * 20;
    rnLocal[i * 3 + 2] = (rand() - 0.5) * 44;
  }
  const rainGeo = new THREE.BufferGeometry();
  const rainPosAttr = new THREE.BufferAttribute(rnPos, 3);
  rainPosAttr.setUsage(THREE.DynamicDrawUsage);
  rainGeo.setAttribute("position", rainPosAttr);
  const rainMat = new THREE.LineBasicMaterial({
    color: 0xd0dce8,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainLines.frustumCulled = false;
  rainLines.visible = false;
  group.add(rainLines);

  // ---- 4. Dynamic asphalt skid marks (ring buffer of quad pairs = 6 vertices per mark)
  const MAX_SKIDS = low ? 80 : 200;
  const skPos = new Float32Array(MAX_SKIDS * 18);
  let skHead = 0;
  const skidGeo = new THREE.BufferGeometry();
  const skidPosAttr = new THREE.BufferAttribute(skPos, 3);
  skidPosAttr.setUsage(THREE.DynamicDrawUsage);
  skidGeo.setAttribute("position", skidPosAttr);
  const skidMat = new THREE.MeshBasicMaterial({
    color: 0x090a0d,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    side: THREE.DoubleSide,
  });
  const skidMesh = new THREE.Mesh(skidGeo, skidMat);
  skidMesh.frustumCulled = false;
  group.add(skidMesh);

  // Pre-allocated scratch for track queries
  const tp: TrackPoint = { s: 0, x: 0, y: 0, z: 0, tx: 0, tz: 0, rx: 0, rz: 0, curv: 0 };
  let playerSparkCarry = 0;
  let oppSparkCarry = 0;

  /**
   * Spawn a titanium spark particle inheriting a physical share of the car's world velocity,
   * ejected from the floor skid block / diffuser with mixed fine-shaving and molten-ember characteristics.
   */
  const emitSpark = (
    x: number,
    y: number,
    z: number,
    carVx: number,
    carVz: number,
    tx: number,
    tz: number,
    rx: number,
    rz: number,
    floorY: number,
    energy: number,
    isContact: boolean,
  ) => {
    const i = spWrite;
    spWrite = (spWrite + 1) % MAX_SPARKS;
    const ember = rand() < (isContact ? 0.34 : 0.19) ? 1 : 0;

    // Inherit car velocity minus shear deceleration at the road contact patch (streams behind car in car frame)
    const shearKeep = ember ? 0.44 + rand() * 0.22 : 0.24 + rand() * 0.26;
    const lateralSpread = (rand() - 0.5) * (isContact ? 12.5 : ember ? 6.2 : 8.8) * (0.75 + 0.55 * energy);
    const upKick = (isContact ? 2.6 + rand() * 5.0 : ember ? 1.5 + rand() * 3.1 : 1.1 + rand() * 3.5) * (0.7 + 0.45 * energy);
    const backJet = (3.2 + rand() * 5.8) * (0.65 + 0.5 * energy);

    spPos[i * 3] = x;
    spPos[i * 3 + 1] = y;
    spPos[i * 3 + 2] = z;
    spVel[i * 3] = carVx * shearKeep - tx * backJet + rx * lateralSpread;
    spVel[i * 3 + 1] = upKick;
    spVel[i * 3 + 2] = carVz * shearKeep - tz * backJet + rz * lateralSpread;
    spFloor[i] = floorY;
    spEmber[i] = ember;
    spDrag[i] = ember ? 0.016 + rand() * 0.01 : 0.036 + rand() * 0.028;
    spWidth[i] = ember ? 0.034 + rand() * 0.022 : 0.016 + rand() * 0.012;
    spRestitution[i] = ember ? 0.5 + rand() * 0.16 : 0.36 + rand() * 0.16;
    spMax[i] = ember ? 0.34 + rand() * 0.32 : 0.14 + rand() * 0.18;
    spLife[i] = spMax[i];
  };

  const emitPuff = (x: number, y: number, z: number, vx: number, vy: number, vz: number, r: number, g: number, b: number, maxLife: number) => {
    const i = pfHead;
    pfHead = (pfHead + 1) % MAX_PUFFS;
    pfPos[i * 3] = x;
    pfPos[i * 3 + 1] = y;
    pfPos[i * 3 + 2] = z;
    pfVel[i * 3] = vx;
    pfVel[i * 3 + 1] = vy;
    pfVel[i * 3 + 2] = vz;
    pfCol[i * 3] = r;
    pfCol[i * 3 + 1] = g;
    pfCol[i * 3 + 2] = b;
    pfMax[i] = maxLife;
    pfLife[i] = maxLife;
  };

  const emitSkid = (x: number, y: number, z: number, tx: number, tz: number, rx: number, rz: number, len: number, width: number) => {
    const base = skHead * 18;
    skHead = (skHead + 1) % MAX_SKIDS;
    const hw = width * 0.5;
    const x0 = x - rx * hw;
    const z0 = z - rz * hw;
    const x1 = x + rx * hw;
    const z1 = z + rz * hw;
    const x2 = x0 - tx * len;
    const z2 = z0 - tz * len;
    const x3 = x1 - tx * len;
    const z3 = z1 - tz * len;
    const yy = y + 0.025;
    skPos[base + 0] = x0; skPos[base + 1] = yy; skPos[base + 2] = z0;
    skPos[base + 3] = x1; skPos[base + 4] = yy; skPos[base + 5] = z1;
    skPos[base + 6] = x2; skPos[base + 7] = yy; skPos[base + 8] = z2;
    skPos[base + 9] = x2; skPos[base + 10] = yy; skPos[base + 11] = z2;
    skPos[base + 12] = x1; skPos[base + 13] = yy; skPos[base + 14] = z1;
    skPos[base + 15] = x3; skPos[base + 16] = yy; skPos[base + 17] = z3;
  };

  const clear = () => {
    spLife.fill(0);
    spMetaArr.fill(0);
    pfLife.fill(0);
    pfPos.fill(0);
    skPos.fill(0);
    playerSparkCarry = 0;
    oppSparkCarry = 0;
    glowMat.opacity = 0;
    sparkLight.intensity = 0;
    aMetaAttr.needsUpdate = true;
    puffPosAttr.needsUpdate = true;
    skidPosAttr.needsUpdate = true;
  };

  const update = (
    race: Race,
    camWorld: THREE.Vector3,
    dt: number,
    timeOfDay: TimeOfDay,
    rainIntensity: number,
    wetness: number,
    replayFrame: ReplayFrame | null,
  ) => {
    const wet = wetness > 0.25;
    const raining = rainIntensity > 0.04;
    const lightGain = TOD_LIGHTING_GAIN[timeOfDay] * (1 - rainIntensity * 0.14);
    sparkMat.uniforms.uLightingGain.value = lightGain;

    const p = race.player;
    const v = race.vehicle;
    const ps = replayFrame ? replayFrame.s : p.s;
    const pd = replayFrame ? replayFrame.d : p.d;
    const pv = replayFrame ? replayFrame.v : p.v;
    const pSparks = replayFrame ? replayFrame.sparks : v.sparks;
    const pImpact = replayFrame ? replayFrame.impactEnergy : v.impactEnergy;
    const pKerb = replayFrame ? replayFrame.kerb : p.kerb;

    // ---- 1. Spawn player titanium skid-block & impact sparks (physically driven by ride height, load & contact)
    track.into(ps, tp);
    const px = tp.x + tp.rx * pd;
    const py = tp.y;
    const pz = tp.z + tp.rz * pd;
    const pVx = tp.tx * pv;
    const pVz = tp.tz * pv;

    if (race.released && dt > 0 && (pSparks > 0.08 || pImpact > 0.12)) {
      const rateScale = low ? 0.45 : med ? 0.72 : 1.0;
      const isContact = pImpact > 0.2;
      const emitRate = (pSparks * 360 + pImpact * 380) * rateScale;
      playerSparkCarry += emitRate * dt;
      const count = Math.min(low ? 8 : 22, Math.floor(playerSparkCarry));
      playerSparkCarry -= count;
      for (let k = 0; k < count; k++) {
        // Emit from central titanium plank skid block under rear floor (or outer edge on barrier contact)
        const lateralOrigin = isContact ? Math.sign(pd || 1) * 0.85 : (rand() - 0.5) * 0.42;
        const longOrigin = isContact ? (rand() - 0.5) * 2.2 : -1.55 - rand() * 0.85;
        emitSpark(
          px + tp.tx * longOrigin + tp.rx * lateralOrigin,
          py + (isContact ? 0.25 + rand() * 0.2 : 0.055),
          pz + tp.tz * longOrigin + tp.rz * lateralOrigin,
          pVx,
          pVz,
          tp.tx,
          tp.tz,
          tp.rx,
          tp.rz,
          py,
          Math.max(pSparks, pImpact),
          isContact,
        );
      }
    } else {
      playerSparkCarry = 0;
    }

    // Update trailing underfloor glow and warm asphalt bounce PointLight
    const glowStrength = race.released ? Math.min(1, pSparks * 1.15 + pImpact * 0.9) : 0;
    underGlow.position.set(px - tp.tx * 2.1, py + 0.045, pz - tp.tz * 2.1);
    underGlow.rotation.y = Math.atan2(tp.tx, tp.tz);
    glowMat.opacity = glowStrength * (timeOfDay === "night" ? 0.64 : timeOfDay === "golden_hour" ? 0.48 : 0.24);
    sparkLight.position.set(px - tp.tx * 2.0, py + 0.32, pz - tp.tz * 2.0);
    sparkLight.intensity = low ? 0 : glowStrength * (timeOfDay === "night" ? 9.5 : timeOfDay === "golden_hour" ? 5.0 : 1.4);

    // ---- 2. Player lockup smoke, wheelspin smoke, gravel dust, wet roostertails & skid marks
    if (!replayFrame && race.released && pv > 8 && dt > 0) {
      if (v.lockupFront > 0.22 && !wet) {
        for (const side of [-0.8, 0.8]) {
          const wx = px + tp.tx * 1.75 + tp.rx * side;
          const wz = pz + tp.tz * 1.75 + tp.rz * side;
          emitPuff(wx, py + 0.22, wz, pVx * 0.2 + (rand() - 0.5) * 1.5, 1.4 + rand() * 1.2, pVz * 0.2 + (rand() - 0.5) * 1.5, 0.88, 0.9, 0.95, 0.55);
          emitSkid(wx, py, wz, tp.tx, tp.tz, tp.rx, tp.rz, Math.min(3.5, pv * dt * 1.6 + 0.6), 0.3);
        }
      }
      if ((v.wheelspin > 0.28 || v.lockupRear > 0.28) && !wet) {
        for (const side of [-0.78, 0.78]) {
          const wx = px - tp.tx * 1.8 + tp.rx * side;
          const wz = pz - tp.tz * 1.8 + tp.rz * side;
          emitPuff(wx, py + 0.2, wz, pVx * 0.18 + (rand() - 0.5) * 1.4, 1.1 + rand() * 1.0, pVz * 0.18 + (rand() - 0.5) * 1.4, 0.85, 0.87, 0.92, 0.45);
          emitSkid(wx, py, wz, tp.tx, tp.tz, tp.rx, tp.rz, Math.min(3.0, pv * dt * 1.4 + 0.5), 0.36);
        }
      }
      if (v.surface === "gravel" || pKerb > 0.85) {
        const isGravel = v.surface === "gravel";
        emitPuff(
          px - tp.tx * 1.6 + tp.rx * (rand() - 0.5) * 1.5,
          py + 0.28,
          pz - tp.tz * 1.6 + tp.rz * (rand() - 0.5) * 1.5,
          pVx * 0.18 + (rand() - 0.5) * 2.4,
          1.8 + rand() * 1.6,
          pVz * 0.18 + (rand() - 0.5) * 2.4,
          isGravel ? 0.76 : 0.52,
          isGravel ? 0.66 : 0.55,
          isGravel ? 0.52 : 0.44,
          0.65,
        );
      }
      if (wet && pv > 20) {
        for (const side of [-0.88, 0.88]) {
          if (pv < 50 && side > 0) continue;
          emitPuff(
            px - tp.tx * 2.55 + tp.rx * (side + (rand() - 0.5) * 0.28),
            py + 0.34 + rand() * 0.35,
            pz - tp.tz * 2.55 + tp.rz * (side + (rand() - 0.5) * 0.28),
            pVx * 0.25 + (rand() - 0.5) * 1.6,
            1.5 + rand() * 1.9,
            pVz * 0.25 + (rand() - 0.5) * 1.6,
            0.78,
            0.84,
            0.9,
            0.46,
          );
        }
      }
    }

    // ---- 3. Opponent physically-driven plank sparks & wet roostertail spray
    if (race.released && dt > 0) {
      const rateScale = low ? 0.4 : med ? 0.7 : 1.0;
      const carCount = replayFrame ? replayFrame.cars.length : race.cars.length;
      for (let ci = 0; ci < carCount; ci++) {
        const active = replayFrame ? replayFrame.cars[ci].active : race.cars[ci].active;
        if (!active) continue;
        const cs = replayFrame ? replayFrame.cars[ci].s : race.cars[ci].s;
        const cd = replayFrame ? replayFrame.cars[ci].d : race.cars[ci].d;
        const cv = replayFrame ? replayFrame.cars[ci].v : race.cars[ci].v;
        const cSparks = replayFrame ? replayFrame.cars[ci].plankSparks : race.cars[ci].plankSparks;
        if (cv < 22) continue;

        track.into(cs, tp);
        const cx = tp.x + tp.rx * cd;
        const cy = tp.y;
        const cz = tp.z + tp.rz * cd;
        const distSq = (cx - camWorld.x) * (cx - camWorld.x) + (cz - camWorld.z) * (cz - camWorld.z);
        if (distSq > 26000) continue;

        if (cSparks > 0.14) {
          oppSparkCarry += cSparks * 95 * rateScale * dt;
          const cnt = Math.min(low ? 3 : 7, Math.floor(oppSparkCarry));
          oppSparkCarry -= cnt;
          for (let k = 0; k < cnt; k++) {
            emitSpark(
              cx - tp.tx * (1.7 + rand() * 0.7) + tp.rx * (rand() - 0.5) * 0.4,
              cy + 0.055,
              cz - tp.tz * (1.7 + rand() * 0.7) + tp.rz * (rand() - 0.5) * 0.4,
              tp.tx * cv,
              tp.tz * cv,
              tp.tx,
              tp.tz,
              tp.rx,
              tp.rz,
              cy,
              cSparks,
              false,
            );
          }
        }
        if (wet && !replayFrame && rand() < 0.78) {
          for (const side of [-0.85, 0.85]) {
            if (cv < 55 && side > 0) continue;
            emitPuff(
              cx - tp.tx * 2.7 + tp.rx * (side + (rand() - 0.5) * 0.35),
              cy + 0.4 + rand() * 0.42,
              cz - tp.tz * 2.7 + tp.rz * (side + (rand() - 0.5) * 0.35),
              tp.tx * (cv * 0.2) + (rand() - 0.5) * 1.9,
              1.8 + rand() * 2.2,
              tp.tz * (cv * 0.2) + (rand() - 0.5) * 1.9,
              0.76,
              0.82,
              0.88,
              0.52,
            );
          }
        }
      }
    }

    // ---- 4. Step ballistic titanium sparks (gravity + quadratic drag + tarmac bounce + shutter streak)
    const shutter = Math.max(dt * 1.55, 0.022);
    const refVx = pVx * 0.45;
    const refVz = pVz * 0.45;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const life = spLife[i];
      const o4 = i * 4;
      if (life <= 0) {
        spMetaArr[o4 + 3] = 0;
        continue;
      }
      const next = life - dt;
      spLife[i] = next;
      if (next <= 0) {
        spMetaArr[o4 + 3] = 0;
        continue;
      }
      const o3 = i * 3;
      let vx = spVel[o3];
      let vy = spVel[o3 + 1];
      let vz = spVel[o3 + 2];

      // Gravity + subtle upward wake turbulence + quadratic aerodynamic drag
      const speedMag = Math.hypot(vx, vy, vz);
      const dragDecel = spDrag[i] * speedMag;
      const damp = Math.max(0.2, 1 - dragDecel * dt);
      vx *= damp;
      vz *= damp;
      vy = (vy - 11.4 * dt) * (1 - spDrag[i] * 0.35 * speedMag * dt);

      let nx = spPos[o3] + vx * dt;
      let ny = spPos[o3 + 1] + vy * dt;
      let nz = spPos[o3 + 2] + vz * dt;

      // Track-surface bounce with restitution, tangential friction, and micro-scatter
      const floor = spFloor[i] + 0.025;
      if (ny < floor) {
        ny = floor;
        if (vy < -0.4) {
          vy = -vy * spRestitution[i];
          vx *= 0.78;
          vz *= 0.78;
          // Small bounce deflection off asphalt aggregate
          const deflect = (rand() - 0.5) * 1.4;
          vx += deflect;
          vz -= deflect * 0.7;
        } else {
          vy = 0;
          vx *= 0.65;
          vz *= 0.65;
        }
      }

      spPos[o3] = nx;
      spPos[o3 + 1] = ny;
      spPos[o3 + 2] = nz;
      spVel[o3] = vx;
      spVel[o3 + 1] = vy;
      spVel[o3 + 2] = vz;

      const frac = next / spMax[i];
      const streakMul = spEmber[i] > 0.5 ? 1.35 : 1.05;
      const svx = vx - refVx;
      const svz = vz - refVz;
      spHeadArr[o3] = nx;
      spHeadArr[o3 + 1] = ny;
      spHeadArr[o3 + 2] = nz;
      spTailArr[o3] = nx - svx * shutter * streakMul;
      spTailArr[o3 + 1] = Math.max(floor, ny - vy * shutter * streakMul);
      spTailArr[o3 + 2] = nz - svz * shutter * streakMul;

      // Heat cools nonlinearly (rapid initial drop from white-hot to molten gold-orange)
      spMetaArr[o4] = Math.pow(frac, 0.72);
      spMetaArr[o4 + 1] = spWidth[i] * (0.65 + 0.35 * frac);
      spMetaArr[o4 + 2] = spEmber[i];
      spMetaArr[o4 + 3] = Math.min(1, frac * 2.2);
    }
    aHeadAttr.needsUpdate = true;
    aTailAttr.needsUpdate = true;
    aMetaAttr.needsUpdate = true;

    // ---- 5. Step smoke / dust / spray puffs
    for (let i = 0; i < MAX_PUFFS; i++) {
      const life = pfLife[i];
      const o3 = i * 3;
      if (life <= 0) {
        pfPos[o3] = 0;
        pfPos[o3 + 1] = -999;
        pfPos[o3 + 2] = 0;
        continue;
      }
      pfLife[i] = life - dt;
      pfPos[o3] += pfVel[o3] * dt;
      pfPos[o3 + 1] += pfVel[o3 + 1] * dt;
      pfPos[o3 + 2] += pfVel[o3 + 2] * dt;
      pfVel[o3] *= 1 - Math.min(1, 2.2 * dt);
      pfVel[o3 + 1] *= 1 - Math.min(1, 1.8 * dt);
      pfVel[o3 + 2] *= 1 - Math.min(1, 2.2 * dt);
    }
    puffPosAttr.needsUpdate = true;
    puffColAttr.needsUpdate = true;
    skidPosAttr.needsUpdate = true;

    // ---- 6. Step falling rain streaks (wrapped around camera box, density scaled by rainIntensity)
    rainLines.visible = raining;
    if (raining) {
      const activeRain = Math.max(24, Math.round(MAX_RAIN * Math.min(1, rainIntensity)));
      rainGeo.setDrawRange(0, activeRain * 2);
      rainMat.opacity = 0.18 + 0.26 * Math.min(1, rainIntensity);
      const fall = (22 + 10 * rainIntensity) * dt;
      const stretchY = 0.72 + 0.32 * rainIntensity;
      const stretchX = -tp.tx * (pv * 0.014);
      const stretchZ = -tp.tz * (pv * 0.014);
      for (let i = 0; i < activeRain; i++) {
        const o3 = i * 3;
        rnLocal[o3 + 1] -= fall;
        if (rnLocal[o3 + 1] < -2) rnLocal[o3 + 1] += 20;
        const wx = camWorld.x + rnLocal[o3];
        const wy = camWorld.y + rnLocal[o3 + 1];
        const wz = camWorld.z + rnLocal[o3 + 2];
        const o6 = i * 6;
        rnPos[o6] = wx;
        rnPos[o6 + 1] = wy;
        rnPos[o6 + 2] = wz;
        rnPos[o6 + 3] = wx + stretchX;
        rnPos[o6 + 4] = wy + stretchY;
        rnPos[o6 + 5] = wz + stretchZ;
      }
      rainPosAttr.needsUpdate = true;
    }
  };

  return {
    group,
    setTrack(nextTrack) {
      track = nextTrack;
      clear();
    },
    update,
    clear,
    dispose() {
      baseQuad.dispose();
      sparkGeo.dispose();
      sparkMat.dispose();
      glowGeo.dispose();
      glowMat.dispose();
      glowTex.dispose();
      puffGeo.dispose();
      puffMat.dispose();
      puffTex.dispose();
      rainGeo.dispose();
      rainMat.dispose();
      skidGeo.dispose();
      skidMat.dispose();
    },
  };
}
