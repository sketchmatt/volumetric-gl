export const FULLSCREEN_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 a_position;
out vec2 v_uv;

void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

export const FOG_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 out_color;

uniform vec2 u_res;
uniform float u_time;
uniform vec3 u_camPos;
uniform vec3 u_camRight;
uniform vec3 u_camUp;
uniform vec3 u_camForward;
uniform float u_tanHalfFov;
uniform float u_maxDistance;
uniform int u_steps;

const vec3 SUN_DIR = normalize(vec3(0.65, 0.45, 0.35));
const vec3 SUN_COLOR = vec3(1.0, 0.86, 0.68);
const vec3 AMBIENT_COLOR = vec3(0.16, 0.22, 0.32);

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float valueNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);

  float n000 = hash13(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash13(i + vec3(1.0, 1.0, 1.0));

  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);
  float nxy0 = mix(nx00, nx10, u.y);
  float nxy1 = mix(nx01, nx11, u.y);
  return mix(nxy0, nxy1, u.z);
}

float fbm(vec3 p) {
  float sum = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 3; i++) {
    sum += amplitude * valueNoise(p);
    p = p * 2.03 + vec3(17.1, 3.7, 9.2);
    amplitude *= 0.5;
  }
  return sum;
}

float fogDensity(vec3 p) {
  float height = exp(-max(p.y + 1.5, 0.0) * 0.55);
  vec3 wind = vec3(0.12, 0.0, 0.08) * u_time;
  float n = fbm(p * 0.35 + wind);
  float detail = fbm(p * 1.1 - wind * 1.7);
  return max(0.0, height * (0.55 + 0.45 * n) * (0.75 + 0.25 * detail) - 0.02) * 0.9;
}

float interleavedGradientNoise(vec2 pixel) {
  return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
}

vec3 skyColor(vec3 dir) {
  float h = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 horizon = vec3(0.72, 0.78, 0.86);
  vec3 zenith = vec3(0.18, 0.31, 0.55);
  vec3 ground = vec3(0.07, 0.08, 0.10);
  vec3 col = mix(horizon, zenith, pow(h, 0.7));
  return mix(ground, col, smoothstep(0.42, 0.58, h));
}

void main() {
  vec2 ndc = v_uv * 2.0 - 1.0;
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec3 rayDir = normalize(
    u_camForward +
    u_camRight * ndc.x * aspect * u_tanHalfFov +
    u_camUp * ndc.y * u_tanHalfFov
  );

  float jitter = interleavedGradientNoise(gl_FragCoord.xy);
  float stepLen = u_maxDistance / float(max(u_steps, 1));
  float t = jitter * stepLen;

  vec3 scattered = vec3(0.0);
  float transmittance = 1.0;
  float weightedDepth = 0.0;
  float weightSum = 0.0;

  for (int i = 0; i < 128; i++) {
    if (i >= u_steps) {
      break;
    }
    vec3 p = u_camPos + rayDir * t;
    float density = fogDensity(p);
    float sigma = density * stepLen;
    float sampleTrans = exp(-sigma);
    float phase = 0.35 + 0.65 * pow(max(dot(rayDir, SUN_DIR), 0.0), 3.0);
    vec3 light = AMBIENT_COLOR + SUN_COLOR * phase * 1.6;
    vec3 inscatter = light * (1.0 - sampleTrans);

    scattered += transmittance * inscatter;
    float w = transmittance * density * stepLen;
    weightedDepth += t * w;
    weightSum += w;
    transmittance *= sampleTrans;

    t += stepLen;
    if (transmittance < 0.01) {
      break;
    }
  }

  float meanDepth = weightSum > 1e-4 ? weightedDepth / weightSum : u_maxDistance;
  vec3 color = scattered + transmittance * skyColor(rayDir);
  out_color = vec4(color, clamp(meanDepth / u_maxDistance, 0.0, 1.0));
}
`;

export const TEMPORAL_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 out_color;

uniform sampler2D u_current;
uniform sampler2D u_history;
uniform vec2 u_res;
uniform mat4 u_invViewProj;
uniform mat4 u_prevViewProj;
uniform vec3 u_camPos;
uniform float u_blend;
uniform float u_maxDistance;

vec3 reconstructWorld(vec2 uv, float normalizedDepth) {
  vec4 farClip = u_invViewProj * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
  vec3 farPoint = farClip.xyz / farClip.w;
  vec3 rayDir = normalize(farPoint - u_camPos);
  return u_camPos + rayDir * normalizedDepth * u_maxDistance;
}

void main() {
  vec4 current = texture(u_current, v_uv);

  vec3 worldPos = reconstructWorld(v_uv, current.a);
  vec4 prevClip = u_prevViewProj * vec4(worldPos, 1.0);
  vec2 prevUv = prevClip.w > 1e-5
    ? prevClip.xy / prevClip.w * 0.5 + 0.5
    : vec2(-1.0);
  bool valid = prevClip.w > 1e-5 &&
    prevUv.x > 0.0 && prevUv.x < 1.0 &&
    prevUv.y > 0.0 && prevUv.y < 1.0;

  vec3 history = current.rgb;
  if (valid) {
    vec3 minColor = current.rgb;
    vec3 maxColor = current.rgb;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 offset = vec2(float(x), float(y)) / u_res;
        vec3 neighbor = texture(u_current, clamp(v_uv + offset, vec2(0.0), vec2(1.0))).rgb;
        minColor = min(minColor, neighbor);
        maxColor = max(maxColor, neighbor);
      }
    }
    history = clamp(texture(u_history, prevUv).rgb, minColor, maxColor);
  }

  vec3 resolved = mix(history, current.rgb, u_blend);
  out_color = vec4(resolved, current.a);
}
`;

export const COPY_FRAG = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 out_color;

uniform sampler2D u_tex;

float interleavedGradientNoise(vec2 pixel) {
  return fract(52.9829189 * fract(dot(pixel, vec2(0.06711056, 0.00583715))));
}

void main() {
  vec3 color = texture(u_tex, v_uv).rgb;
  // Filmic curve plus a 1/255 dither to hide 8-bit banding in dark fog.
  color = color / (color + vec3(1.0));
  color = pow(color, vec3(1.0 / 2.2));
  float dither = (interleavedGradientNoise(gl_FragCoord.xy) - 0.5) / 255.0;
  out_color = vec4(color + dither, 1.0);
}
`;
