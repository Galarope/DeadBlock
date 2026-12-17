// Final look: film-style grade applied after tone mapping (display space).
// Split-toning (teal shadows / warm highlights), gentle S-curve, vignette, animated grain
// and a touch of chromatic aberration toward the screen edges.
export const GradingShader = {
  name: 'GradingShader',
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uGrain: { value: 0.045 },
    uVignette: { value: 0.42 },
    uCA: { value: 0.0018 },
    uShadow: { value: [0.86, 1.0, 1.08] },
    uHigh: { value: [1.06, 1.0, 0.9] },
    uSat: { value: 1.08 },
    uRedMood: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime, uGrain, uVignette, uCA, uSat, uRedMood;
    uniform vec3 uShadow, uHigh;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 d = vUv - 0.5;
      float r2 = dot(d, d);
      // chromatic aberration grows toward the corners
      vec2 off = d * uCA * (0.5 + r2 * 4.0);
      vec3 c;
      c.r = texture2D(tDiffuse, vUv + off).r;
      c.g = texture2D(tDiffuse, vUv).g;
      c.b = texture2D(tDiffuse, vUv - off).b;
      // split tone by luminance
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      vec3 tone = mix(uShadow, uHigh, smoothstep(0.08, 0.65, l));
      c *= tone;
      // saturation + soft S-curve
      l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, uSat);
      c = mix(c, c * c * (3.0 - 2.0 * c), 0.22);
      // blood-moon wash
      c = mix(c, c * vec3(1.25, 0.75, 0.72), uRedMood);
      // vignette
      float v = smoothstep(0.85, 0.18, sqrt(r2) * (1.0 + uVignette * 0.6));
      c *= mix(1.0 - uVignette, 1.0, v);
      // grain (stronger in the darks, like film)
      float g = hash(vUv * vec2(1920.0, 1080.0) + fract(uTime * 7.31) * 100.0) - 0.5;
      c += g * uGrain * (1.0 - l * 0.6);
      gl_FragColor = vec4(max(c, 0.0), 1.0);
    }`,
};
