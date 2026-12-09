// Shared offscreen WebGL2 liquid-glass lens for .phase-switch transitions.
// Reference architecture: bilalgursen/liquid-glass (MIT) and Dinggao SDF rim physics,
// reimplemented cleanly with zero dependencies and a local track-only 2D texture cache.

const PAD_X = 10;
const PAD_Y = 6;

const VERT_SRC = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  v_uv.y = 1.0 - v_uv.y;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform vec2 u_canvasSize;
uniform vec2 u_trackSize;
uniform vec2 u_pad;
uniform vec2 u_center;
uniform vec2 u_half;
uniform float u_radius;
uniform float u_lensOpen;
uniform float u_vx;
uniform vec3 u_tint;
uniform float u_isDark;

float sdRoundedBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

vec2 gradCapsule(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - (b - r);
  vec2 s = vec2(p.x < 0.0 ? -1.0 : 1.0, p.y < 0.0 ? -1.0 : 1.0);
  vec2 g = max(q.x, q.y) > 0.0
    ? normalize(max(q, 0.0))
    : (q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
  return s * g;
}

void main() {
  vec2 pos = v_uv * u_canvasSize;
  vec2 p = pos - u_center;
  float sd = sdRoundedBox(p, u_half, u_radius);

  // Quiet velocity-coupled underside shadow strictly near lens edge.
  float shadowShiftX = clamp(u_vx * 0.0016, -2.5, 2.5);
  float sdShadow = sdRoundedBox(p - vec2(shadowShiftX, 1.6), u_half, u_radius);
  float shadowAlpha = exp(-max(sdShadow, 0.0) * 0.36) * step(0.0, sd) * (0.045 + 0.075 * u_lensOpen);

  if (sd > 1.2) {
    outColor = vec4(0.094, 0.188, 0.271, shadowAlpha);
    return;
  }

  vec2 g = gradCapsule(p, u_half, u_radius);
  float bezelW = min(u_half.y * 0.44, 9.0);
  float bezel = smoothstep(-bezelW, 0.0, sd);

  // Subtle center lens magnification (<= 0.06) + clean SDF edge refraction (no RGB fringe).
  vec2 refractOffset = (-p * 0.055 * u_lensOpen) - g * (bezel * 4.0 * (0.35 + 0.65 * u_lensOpen));
  vec2 trackPos = clamp(pos - u_pad + refractOffset, vec2(1.0), u_trackSize - vec2(1.0));
  vec4 sampled = texture(u_tex, trackPos / u_trackSize);

  // Preserve high ink contrast inside the traveling lens while lifting background frost.
  float luma = dot(sampled.rgb, vec3(0.299, 0.587, 0.114));
  float inkMask = mix(1.0 - smoothstep(0.28, 0.72, luma), smoothstep(0.32, 0.72, luma), u_isDark);
  vec3 glassColor = mix(sampled.rgb, u_tint, 0.48 * (1.0 - inkMask));

  // Restrained specular top edge & directional bezel reflection.
  float topLight = clamp(0.55 - g.y * 0.55, 0.0, 1.0);
  float rimSheen = smoothstep(-3.0, -0.35, sd) * mix(0.14 + 0.24 * topLight, 0.08 + 0.14 * topLight, u_isDark);
  glassColor = mix(glassColor, vec3(1.0), rimSheen * (1.0 - inkMask * 0.85));

  // Crisp 1px inner border ring matching resting CSS .rubber-thumb.
  float innerBorder = smoothstep(-1.3, -0.35, sd) * (1.0 - smoothstep(-0.35, 0.4, sd));
  vec3 borderCol = mix(vec3(0.141, 0.220, 0.298), vec3(1.0), u_isDark);
  glassColor = mix(glassColor, borderCol, innerBorder * mix(0.11, 0.14, u_isDark));

  float insideAlpha = 1.0 - smoothstep(-0.8, 0.8, sd);
  vec3 shadowRgb = mix(vec3(0.094, 0.188, 0.271), vec3(0.0, 0.0, 0.0), u_isDark);
  float outA = insideAlpha + shadowAlpha * (1.0 - insideAlpha);
  vec3 outRgb = outA > 0.0001
    ? (glassColor * insideAlpha + shadowRgb * shadowAlpha * (1.0 - insideAlpha)) / outA
    : vec3(0.0);
  outColor = vec4(outRgb, outA);
}`;

let shared = null;
let unsupported = false;
const entries = new WeakMap();
const activeTracks = new Set();

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
}

function ensureShared() {
  if (unsupported) return null;
  if (shared) return shared.gl.isContextLost() ? null : shared;

  const canvas = document.createElement('canvas');
  let gl = null;
  try {
    gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      powerPreference: 'default',
    });
  } catch {
    gl = null;
  }
  if (!gl) {
    unsupported = true;
    return null;
  }

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    unsupported = true;
    for (const track of activeTracks) {
      delete track.dataset.lensActive;
      const entry = entries.get(track);
      if (entry?.outCanvas) entry.outCanvas.hidden = true;
    }
    shared = null;
  });

  const vs = compile(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) {
    unsupported = true;
    return null;
  }
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    unsupported = true;
    return null;
  }

  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(program, 'a_pos');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  shared = {
    canvas,
    gl,
    program,
    vao,
    texture,
    u: {
      tex: gl.getUniformLocation(program, 'u_tex'),
      canvasSize: gl.getUniformLocation(program, 'u_canvasSize'),
      trackSize: gl.getUniformLocation(program, 'u_trackSize'),
      pad: gl.getUniformLocation(program, 'u_pad'),
      center: gl.getUniformLocation(program, 'u_center'),
      half: gl.getUniformLocation(program, 'u_half'),
      radius: gl.getUniformLocation(program, 'u_radius'),
      lensOpen: gl.getUniformLocation(program, 'u_lensOpen'),
      vx: gl.getUniformLocation(program, 'u_vx'),
      tint: gl.getUniformLocation(program, 'u_tint'),
      isDark: gl.getUniformLocation(program, 'u_isDark'),
    },
  };
  return shared;
}

function parseRgb(str, fallback) {
  const match = typeof str === 'string' && str.match(/rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
  if (match) return [Number(match[1]) / 255, Number(match[2]) / 255, Number(match[3]) / 255];
  const hex = typeof str === 'string' && str.trim().match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = Number.parseInt(hex[1], 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  return fallback;
}

function getEntry(track) {
  let entry = entries.get(track);
  if (entry) return entry;

  const outCanvas = document.createElement('canvas');
  outCanvas.className = 'phase-lens-canvas';
  outCanvas.setAttribute('aria-hidden', 'true');
  outCanvas.hidden = true;
  track.append(outCanvas);

  const texCanvas = document.createElement('canvas');
  entry = {
    outCanvas,
    outCtx: outCanvas.getContext('2d'),
    texCanvas,
    texCtx: texCanvas.getContext('2d'),
    w: 0,
    h: 0,
    dpr: 0,
    dirty: true,
    needsUpload: true,
    tint: [1, 0.996, 0.988],
  };
  entries.set(track, entry);
  activeTracks.add(track);
  return entry;
}

function paintTrackTexture(track, entry, w, h, dpr) {
  const { texCanvas, texCtx } = entry;
  if (!texCtx) return false;
  const pxW = Math.max(1, Math.round(w * dpr));
  const pxH = Math.max(1, Math.round(h * dpr));
  if (texCanvas.width !== pxW || texCanvas.height !== pxH) {
    texCanvas.width = pxW;
    texCanvas.height = pxH;
  }

  texCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  texCtx.clearRect(0, 0, w, h);

  const isDark = document.documentElement.dataset.theme === 'dark';
  const rootStyle = getComputedStyle(document.documentElement);
  if (isDark) {
    texCtx.fillStyle = 'rgb(34 38 46)';
  } else {
    const bg = parseRgb(rootStyle.getPropertyValue('--canvas-bg'), [0.91, 0.937, 0.965]);
    // Luminous frosted ground tinted gently by canvas base so refracted glass keeps crisp contrast.
    const r = Math.round((bg[0] * 0.22 + 0.78) * 255);
    const g = Math.round((bg[1] * 0.22 + 0.78) * 255);
    const b = Math.round((bg[2] * 0.22 + 0.78) * 255);
    texCtx.fillStyle = `rgb(${r} ${g} ${b})`;
  }
  texCtx.fillRect(0, 0, w, h);

  const thumb = track.querySelector('.rubber-thumb');
  const thumbStyle = thumb ? getComputedStyle(thumb) : null;
  entry.tint = parseRgb(thumbStyle?.backgroundColor, isDark ? [0.18, 0.2, 0.25] : [1, 0.996, 0.988]);
  const inkColor = thumbStyle?.color || (isDark ? '#e6e8ec' : '#183045');

  const trackRect = track.getBoundingClientRect();
  if (!trackRect.width) return false;
  const sx = w / trackRect.width;
  const sy = h / trackRect.height;

  const range = document.createRange();
  for (const button of track.querySelectorAll(':scope > button')) {
    const buttonAlpha = Math.max(0.45, Number.parseFloat(getComputedStyle(button).opacity || '1'));
    const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const text = node.nodeValue.trim();
      if (!text) continue;
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (!rect.width) continue;
      const elStyle = getComputedStyle(node.parentElement);
      texCtx.save();
      texCtx.globalAlpha = buttonAlpha * Number.parseFloat(elStyle.opacity || '1');
      texCtx.fillStyle = inkColor;
      texCtx.font = `${elStyle.fontStyle} ${elStyle.fontWeight} ${elStyle.fontSize} ${elStyle.fontFamily}`;
      texCtx.textBaseline = 'middle';
      texCtx.textAlign = 'left';
      texCtx.fillText(
        text,
        (rect.left - trackRect.left) * sx,
        (rect.top - trackRect.top + rect.height * 0.5) * sy,
      );
      texCtx.restore();
    }
  }
  texCtx.globalAlpha = 1;
  entry.w = w;
  entry.h = h;
  entry.dpr = dpr;
  entry.dirty = false;
  entry.needsUpload = true;
  return true;
}

let currentTrack = null;

export function invalidate(track) {
  const entry = entries.get(track);
  if (entry) entry.dirty = true;
}

export function invalidateAll() {
  for (const track of activeTracks) {
    const entry = entries.get(track);
    if (entry) entry.dirty = true;
  }
}

export function hide(track) {
  const entry = entries.get(track);
  delete track.dataset.lensActive;
  if (entry?.outCanvas) entry.outCanvas.hidden = true;
}

export function render(track, metrics) {
  if (unsupported) {
    hide(track);
    return false;
  }
  const s = ensureShared();
  if (!s) {
    hide(track);
    return false;
  }
  const entry = getEntry(track);
  if (!entry.outCtx) {
    hide(track);
    return false;
  }

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = metrics.trackWidth;
  const h = metrics.trackHeight;
  if (w < 8 || h < 8) {
    hide(track);
    return false;
  }

  if (entry.dirty || entry.w !== w || entry.h !== h || entry.dpr !== dpr) {
    if (!paintTrackTexture(track, entry, w, h, dpr)) {
      hide(track);
      return false;
    }
  }

  const canvasW = w + PAD_X * 2;
  const canvasH = h + PAD_Y * 2;
  const pxW = Math.ceil(canvasW * dpr);
  const pxH = Math.ceil(canvasH * dpr);

  if (entry.outCanvas.width !== pxW || entry.outCanvas.height !== pxH) {
    entry.outCanvas.width = pxW;
    entry.outCanvas.height = pxH;
  }
  if (s.canvas.width < pxW || s.canvas.height < pxH) {
    s.canvas.width = Math.max(s.canvas.width, pxW);
    s.canvas.height = Math.max(s.canvas.height, pxH);
  }

  const { gl } = s;
  gl.bindTexture(gl.TEXTURE_2D, s.texture);
  if (entry.needsUpload || currentTrack !== track) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, entry.texCanvas);
    entry.needsUpload = false;
    currentTrack = track;
  }

  const pillW = Math.max(12, metrics.right - metrics.left) * (1 + 0.06 * metrics.lensOpen);
  const pillH = Math.max(12, h - metrics.inset * 2) * (1 + 0.14 * metrics.lensOpen);
  const pillRadius = Math.min(pillH * 0.5, Math.max(8, metrics.radius - metrics.inset) + 2 * metrics.lensOpen);
  const cx = metrics.inset + (metrics.left + metrics.right) * 0.5 + PAD_X;
  const cy = h * 0.5 + PAD_Y;

  gl.viewport(0, gl.drawingBufferHeight - pxH, pxW, pxH);
  gl.useProgram(s.program);
  gl.bindVertexArray(s.vao);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, s.texture);
  gl.uniform1i(s.u.tex, 0);
  gl.uniform2f(s.u.canvasSize, canvasW, canvasH);
  gl.uniform2f(s.u.trackSize, w, h);
  gl.uniform2f(s.u.pad, PAD_X, PAD_Y);
  gl.uniform2f(s.u.center, cx, cy);
  gl.uniform2f(s.u.half, pillW * 0.5, pillH * 0.5);
  gl.uniform1f(s.u.radius, pillRadius);
  gl.uniform1f(s.u.lensOpen, metrics.lensOpen);
  gl.uniform1f(s.u.vx, metrics.vx);
  gl.uniform3f(s.u.tint, entry.tint[0], entry.tint[1], entry.tint[2]);
  gl.uniform1f(s.u.isDark, document.documentElement.dataset.theme === 'dark' ? 1.0 : 0.0);

  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

  entry.outCtx.clearRect(0, 0, pxW, pxH);
  entry.outCtx.drawImage(s.canvas, 0, 0, pxW, pxH, 0, 0, pxW, pxH);

  entry.outCanvas.hidden = false;
  track.dataset.lensActive = 'true';
  return true;
}

window.addEventListener('e30-theme-change', () => {
  for (const track of activeTracks) invalidate(track);
});
