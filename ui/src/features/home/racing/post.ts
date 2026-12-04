/**
 * Cost-aware cinematic camera pass over the rendered world frame:
 *  - Subtle peripheral speed streaking (skips multi-tap loop near centre and at low speed)
 *  - Mild outer-edge lens chromatic aberration (never smears central vision or cockpit)
 *  - Distant tarmac heat-haze shimmer in warm dry conditions
 *  - Visor / lens raindrop refraction streaks in wet weather
 *  - Gentle optical vignette and micro grain
 *
 * In cockpit camera mode, the Halo, steering wheel, and driver hands render in a dedicated
 * native-MSAA foreground pass after this shader so they stay razor-sharp at every speed.
 */
export const speedFx = {
  name: "SpeedFx",
  uniforms: {
    tDiffuse: { value: null as unknown },
    uSpeed: { value: 0 },
    uTime: { value: 0 },
    uAspect: { value: 1 },
    uHeat: { value: 0 },
    uRain: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uSpeed;
    uniform float uTime;
    uniform float uAspect;
    uniform float uHeat;
    uniform float uRain;
    varying vec2 vUv;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

    void main() {
      vec2 uv = vUv;
      vec2 d = uv - 0.5;
      float r = length(vec2(d.x * uAspect, d.y));

      // Subtle rising heat-haze shimmer over distant tarmac horizon in warm dry weather
      if (uHeat > 0.01) {
        float horizonBand = smoothstep(0.42, 0.52, uv.y) * (1.0 - smoothstep(0.56, 0.68, uv.y));
        float centreMask = 1.0 - smoothstep(0.22, 0.52, abs(d.x));
        float wave = sin(uv.y * 88.0 - uTime * 10.0 + sin(uv.x * 34.0 + uTime * 4.0));
        uv.x += wave * 0.00085 * uHeat * horizonBand * centreMask;
        uv.y += cos(uv.x * 58.0 - uTime * 7.5) * 0.0004 * uHeat * horizonBand * centreMask;
      }

      // Raindrop refraction streaks in wet weather (heavier toward outer glass/visor)
      if (uRain > 0.01) {
        vec2 grid = vec2(uv.x * 16.0 * uAspect, uv.y * 10.0 - uTime * (1.4 + uSpeed * 1.8));
        vec2 cell = floor(grid);
        vec2 f = fract(grid) - 0.5;
        float h = hash(cell);
        if (h > 0.84) {
          vec2 dropPos = vec2((h - 0.92) * 3.0, 0.0);
          vec2 diff = f - dropPos;
          diff.y *= 0.42;
          float dist = length(diff);
          float drop = smoothstep(0.24, 0.04, dist) * uRain * smoothstep(0.18, 0.55, r);
          uv += diff * drop * 0.04;
        }
      }

      // Peripheral speed streaks (4-tap, skipped entirely in central safe zone for crispness and GPU speed)
      float keep = smoothstep(0.16, 0.46, uv.y);
      float k = uSpeed * 0.0135 * smoothstep(0.46, 1.08, r) * mix(0.2, 1.0, keep);
      vec3 col;
      if (k > 0.0005) {
        col = (
          texture2D(tDiffuse, uv).rgb +
          texture2D(tDiffuse, uv - d * k * 0.35).rgb +
          texture2D(tDiffuse, uv - d * k * 0.7).rgb +
          texture2D(tDiffuse, uv - d * k).rgb
        ) * 0.25;
      } else {
        col = texture2D(tDiffuse, uv).rgb;
      }

      // Subtle outer-corner chromatic aberration only beyond r > 0.56
      float ca = 0.0026 * smoothstep(0.56, 1.15, r);
      if (ca > 0.0002) {
        col.r = mix(col.r, texture2D(tDiffuse, uv - d * ca).r, 0.55);
        col.b = mix(col.b, texture2D(tDiffuse, uv + d * ca).b, 0.55);
      }

      // Gentle optical vignette and micro grain
      col *= 1.0 - 0.16 * smoothstep(0.54, 1.15, r * 1.06);
      col *= 1.0 + (hash(uv * 1013.0 + fract(uTime) * 61.0) - 0.5) * 0.022;
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};
