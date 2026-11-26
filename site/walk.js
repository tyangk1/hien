const IMAGE_ASPECT = 9 / 16;
export const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const mix = (from, to, amount) => from + (to - from) * amount;
export function smooth(start, end, value) {
  const t = clamp((value - start) / (end - start));
  return t * t * (3 - 2 * t);
}

const vertexSource = `
attribute vec2 a_position;
varying vec2 v_uv;
void main() {
  v_uv = vec2(a_position.x, -a_position.y) * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const fragmentSource = `
varying vec2 v_uv;
uniform sampler2D u_image, u_depth, u_nextImage, u_nextDepth;
uniform float u_aspect, u_amount;
uniform int u_mode;
uniform vec4 u_door, u_camera, u_opening;
uniform vec2 u_look, u_feather;

vec2 photoCrop(float aspect) {
  const float imageAspect = 9.0 / 16.0;
  return min(vec2(1.0), vec2(aspect / imageAspect, imageAspect / aspect));
}

vec3 viewColor(sampler2D photo, sampler2D depth, vec2 uv, vec2 center,
               vec2 zoom, vec2 pan, float pitch) {
  if (zoom == vec2(0.0) && pan == vec2(0.0)) return texture2D(photo, uv).rgb;
  vec2 ray = uv - center;
  ray /= 1.0 + pitch * ray.y;
  vec2 source = uv;
  for (int i = 0; i < 3; i++) {
    float d = texture2D(depth, source).r;
    float z = 1.0 + zoom.x + zoom.y * d;
    source = center + (ray - pan * (0.32 + 0.68 * d)) / z;
  }
  return texture2D(photo, source).rgb;
}

void main() {
  vec2 crop = photoCrop(u_aspect);
  vec2 uv = 0.5 + (v_uv - 0.5) * crop;
  if (u_mode == 1) {
    vec2 edge = (abs(v_uv - u_opening.xy) - u_opening.zw * 0.5) / u_feather;
    float mask = (1.0 - smoothstep(-1.0, 1.0, max(edge.x, edge.y) - 2.0 * u_amount))
               * smoothstep(0.0, 0.18, u_amount);
    vec3 incoming = vec3(0.0);
    if (mask > 0.0) {
      vec2 nextUV = (v_uv - u_opening.xy) / u_opening.zw;
      nextUV = 0.5 + nextUV * photoCrop(u_aspect * u_opening.z / u_opening.w);
      incoming = viewColor(u_nextImage, u_nextDepth, nextUV, vec2(0.5),
                           vec2(0.0), u_look, 0.0);
    }
    if (mask >= 1.0) {
      gl_FragColor = vec4(incoming, 1.0);
      return;
    }
    vec3 outgoing = viewColor(u_image, u_depth, uv, u_door.xy, u_camera.xy,
                              vec2(u_look.x, u_look.y + u_camera.z), u_camera.w);
    gl_FragColor = vec4(mix(outgoing, incoming, mask), 1.0);
    return;
  }
  vec2 pan = vec2(u_look.x, u_look.y + u_camera.z);
  vec3 color = viewColor(u_image, u_depth, uv, u_door.xy, u_camera.xy, pan, u_camera.w);
  if (u_mode == 2) {
    vec3 dawn = viewColor(u_nextImage, u_nextDepth, uv, u_door.xy, u_camera.xy, pan, u_camera.w);
    color = mix(color, dawn, u_amount);
  }
  gl_FragColor = vec4(color, 1.0);
}
`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader));
  }
  return shader;
}

function createProgram(gl) {
  const precision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
  const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource);
  const fragment = compile(gl, gl.FRAGMENT_SHADER,
    `precision ${precision?.precision ? 'highp' : 'mediump'} float;\n${fragmentSource}`);
  const program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program));
  }
  return program;
}

async function decode(url) {
  if (!('createImageBitmap' in window)) {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url} (${response.status})`);
  const blob = await response.blob();
  const source = URL.createObjectURL(blob);
  const img = new Image();
  img.src = source;
  try {
    await img.decode();
    // A Blob lets the browser prepare the upload bitmap off the main thread.
    return await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  } finally {
    URL.revokeObjectURL(source);
  }
}

function texture(gl, img) {
  const result = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, result);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
  return result;
}

const BEDROOM_CENTER = [0.5, 0.5, 0, 0];

export function createWalk(canvas, scenes, onReady, onError) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false });
  if (!gl) return null;
  const program = createProgram(gl);
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'a_position');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  const uniforms = Object.fromEntries(
    ['image', 'depth', 'nextImage', 'nextDepth', 'aspect', 'amount', 'mode', 'door', 'camera',
      'opening', 'look', 'feather'].map(key => [key, gl.getUniformLocation(program, `u_${key}`)])
  );
  ['image', 'depth', 'nextImage', 'nextDepth'].forEach((key, unit) => gl.uniform1i(uniforms[key], unit));

  const cache = new Map();
  const pending = new Set();
  let wanted = new Set();
  let desiredKey;
  let active = true;
  let aspect = 1;
  let cropX = 1;
  let cropY = 1;
  let assetSize = 1600;
  let lastFrame;
  let bindings;
  let lastDoor;
  let light = 0;
  let fadeStart = 0;
  let fadeFrom = 0;
  let fadeTarget = 0;
  let lastScene;
  const view = { index: 0, local: 0, blend: 0, ready: false, fading: false };

  function free(name) {
    const pair = cache.get(name);
    gl.deleteTexture(pair.photo);
    gl.deleteTexture(pair.depth);
    cache.delete(name);
  }

  function load(asset) {
    const { image, depth } = asset;
    const size = assetSize;
    const request = `${image}-${size}`;
    if (pending.has(request) || cache.get(image)?.size === size) return;
    pending.add(request);
    Promise.allSettled([decode(`img/${image}-${size}.webp`), decode(`img/${depth}.webp`)]).then(([photo, map]) => {
      try {
        if (!active || !wanted.has(image) || assetSize !== size) return;
        if (photo.status === 'rejected') throw photo.reason;
        if (map.status === 'rejected') throw map.reason;
        if (cache.has(image)) free(image);
        gl.activeTexture(gl.TEXTURE0);
        cache.set(image, { size, photo: texture(gl, photo.value), depth: texture(gl, map.value) });
        bindings = undefined;
        onReady();
      } finally {
        photo.value?.close?.();
        map.value?.close?.();
      }
    }).catch(error => {
      if (active && wanted.has(image) && assetSize === size) onError(error);
    }).finally(() => pending.delete(request));
  }

  function prepare(index, dawn) {
    const key = `${index}/${dawn}/${assetSize}`;
    if (key === desiredKey) return;
    desiredKey = key;
    const scene = scenes[index];
    const previous = scenes[index - 1];
    const next = scenes[index + 1];
    const keep = [scene, next, scene.dawn ?? (dawn && previous?.dawn ? previous.dawn : previous)].filter(Boolean);
    wanted = new Set(keep.map(asset => asset.image));
    for (const name of cache.keys()) {
      if (!wanted.has(name)) free(name);
    }
    keep.forEach(load);
  }

  function bind(pair, unit) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, pair.photo);
    gl.activeTexture(gl.TEXTURE0 + unit + 1);
    gl.bindTexture(gl.TEXTURE_2D, pair.depth);
  }

  function resize(width, height, dpr, mobile) {
    if (!width || !height || !active) return;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    aspect = width / height;
    cropX = Math.min(1, aspect / IMAGE_ASPECT);
    cropY = Math.min(1, IMAGE_ASPECT / aspect);
    assetSize = mobile ? 1600 : 2048;
    gl.uniform1f(uniforms.aspect, aspect);
    gl.uniform2f(uniforms.feather, Math.max(5 / width, 0.005), Math.max(5 / height, 0.005));
    // Keep the default framebuffer size and its uniforms in sync before the next draw.
    lastFrame = undefined;
  }

  function draw(progress, mouseX, mouseY, dawn, time) {
    const position = progress * scenes.length;
    const index = Math.min(Math.floor(position), scenes.length - 1);
    const scene = scenes[index];
    const lightGoal = Number(dawn);
    let local = position - index;
    prepare(index, dawn);
    const original = cache.get(scene.image);
    const alternate = cache.get(scene.dawn?.image);
    const next = cache.get(scenes[index + 1]?.image);
    if (!original) return view;

    if (index !== 0 || (lastScene !== undefined && lastScene !== 0 && alternate)) {
      light = fadeTarget = lightGoal;
    } else if (alternate && lightGoal !== fadeTarget) {
      fadeFrom = light;
      fadeTarget = lightGoal;
      fadeStart = time;
    }
    if (index === 0 && alternate && light !== fadeTarget) {
      light = mix(fadeFrom, fadeTarget, smooth(fadeStart, fadeStart + 600, time));
    }
    lastScene = index;
    const lightFade = index === 0 && alternate && light > 0 && light < 1;
    const fading = index === 0 && alternate && light !== fadeTarget;
    if ((!next && scene.door) || lightFade || fading) local = Math.min(local, 0.75);

    const current = alternate && light === 1 ? alternate : original;
    const [doorX, doorY, doorW, doorH] = scene.door ?? BEDROOM_CENTER;
    // Depth at the frame is the median of samples along its edges in the source map.
    const duskDepth = scene.frameDepth ?? 0;
    const frameDepth = alternate ? mix(duskDepth, scene.dawn.frameDepth, light) : duskDepth;
    const hero = index === 0;
    const transfer = scene.door ? smooth(0.75, 1, local) : 0;
    // The last room has no door: keep drifting slowly toward the sea until the end instead of freezing.
    let travel = scene.door ? smooth(0.15, 0.75, local) : smooth(0.1, 1, local);
    let zoom = scene.door ? Math.max(1, (0.86 * cropX) / doorW) : 1.32;
    let parallax = (zoom - 1) * 0.94;
    if (hero) {
      zoom = 3.12;
      parallax = Math.min(0.92, (3.5 - zoom) / Math.max(0.01, 1 - frameDepth));
      const meetDoor = clamp((0.27 * cropX / doorW - 1) / (zoom - 1));
      travel = mix(meetDoor * travel, 1, transfer);
    }
    const far = travel * (zoom - 1 - parallax * frameDepth);
    const near = travel * parallax;
    const panY = (0.5 - doorY) * travel * (hero ? 0.72 : 0.5);
    const pitch = hero ? 0.36 * travel : 0;
    const lookX = mouseX * cropX;
    const lookY = mouseY * cropY;
    const mode = transfer > 0 ? 1 : lightFade ? 2 : 0;
    const amount = mode === 1 ? transfer : light;
    const secondary = mode === 1 ? next : mode === 2 ? alternate : current;

    const frame = [current, secondary, far, near, panY, pitch, lookX, lookY, mode, amount];
    if (!lastFrame || frame.some((value, i) => value !== lastFrame[i])) {
      if (bindings?.[0] !== current) bind(current, 0);
      if (bindings?.[1] !== secondary) bind(secondary, 2);
      bindings = [current, secondary];
      if (index !== lastDoor) {
        gl.uniform4f(uniforms.door, doorX, doorY, doorW, doorH);
        lastDoor = index;
      }
      if (!lastFrame || far !== lastFrame[2] || near !== lastFrame[3] ||
          panY !== lastFrame[4] || pitch !== lastFrame[5]) {
        gl.uniform4f(uniforms.camera, far, near, panY, pitch);
      }
      if (!lastFrame || lookX !== lastFrame[6] || lookY !== lastFrame[7]) {
        gl.uniform2f(uniforms.look, lookX, lookY);
      }
      if (mode !== lastFrame?.[8]) gl.uniform1i(uniforms.mode, mode);
      if (amount !== lastFrame?.[9]) gl.uniform1f(uniforms.amount, amount);
      if (mode === 1) {
        const z = 1 + far + near * frameDepth;
        const influence = 0.32 + 0.68 * frameDepth;
        const y0 = -doorH * z / 2 + (lookY + panY) * influence;
        const y1 = doorH * z / 2 + (lookY + panY) * influence;
        // Project the same doorway plane used by the inverse camera in the shader.
        const top = y0 / (1 - pitch * y0);
        const bottom = y1 / (1 - pitch * y1);
        const centerX = 0.5 + (doorX - 0.5 + lookX * influence) / cropX;
        const centerY = 0.5 + (doorY - 0.5 + (top + bottom) / 2) / cropY;
        gl.uniform4f(uniforms.opening, mix(centerX, 0.5, transfer), mix(centerY, 0.5, transfer),
          mix(doorW * z / cropX, 1, transfer), mix((bottom - top) / cropY, 1, transfer));
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      lastFrame = frame;
    }
    view.index = index;
    view.local = local;
    view.blend = light;
    view.ready = true;
    view.fading = Boolean(fading);
    return view;
  }

  function contextLost(event) {
    event.preventDefault();
    onError();
  }
  canvas.addEventListener('webglcontextlost', contextLost);
  return {
    resize, draw,
    destroy() {
      active = false;
      canvas.removeEventListener('webglcontextlost', contextLost);
      for (const name of cache.keys()) free(name);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    }
  };
}
