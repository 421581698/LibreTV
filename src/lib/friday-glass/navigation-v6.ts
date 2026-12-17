/* Friday V6. GPU effects are opt-in and local to the desktop/iPad top dock.
   The shader is derived from the MIT reference's capsule-normal technique,
   not a copy of its full-page renderer. External image pixels are used only
   after a successful CORS fetch; failures retain the existing native glass. */
export type V6Phase = 'rest' | 'lift' | 'drag' | 'snap';
export type V6Controller = {
  update: (position: number, phase: V6Phase, active: number) => void;
  destroy: () => void;
};
const VERTEX = "#version 300 es\nvoid main() {\n  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));\n  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);\n}";
const FRAGMENT = "#version 300 es\nprecision highp float;\nuniform sampler2D uBackground;\nuniform sampler2D uIcons;\nuniform vec2 uResolution;\nuniform vec2 uCenter;\nuniform vec2 uHalfSize;\nuniform float uLift;\nuniform float uStretch;\nuniform float uWobble;\nuniform float uTime;\nuniform float uIntensity;\nout vec4 outColor;\nfloat capsule(vec2 p, vec2 halfSize) {\n  float r = halfSize.y;\n  vec2 q = abs(p) - vec2(max(halfSize.x - r, 0.0), 0.0);\n  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;\n}\nvoid main() {\n  vec2 frag = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y);\n  vec2 q = frag - uCenter;\n  q.x /= 1.0 + uStretch;\n  float angle = atan(q.y, q.x);\n  float wave = uWobble * (0.018 * sin(3.0 * angle + uTime * 16.0)\n                            + 0.012 * sin(5.0 * angle - uTime * 11.0));\n  float distanceToEdge = capsule(q, uHalfSize * uLift * (1.0 + wave));\n  float mask = 1.0 - smoothstep(-1.4, 1.4, distanceToEdge);\n  vec2 uv = frag / uResolution;\n  vec4 ordinaryIcon = texture(uIcons, uv);\n  if (mask < 0.002) {\n    outColor = ordinaryIcon;\n    return;\n  }\n  float rim = 1.0 - smoothstep(-5.0, 0.0, distanceToEdge);\n  float edge = 1.0 - smoothstep(-15.0, -1.0, distanceToEdge);\n  vec2 normal = normalize(q + vec2(0.0001));\n  vec2 bend = normal * edge * (2.7 + 3.8 * uIntensity);\n  vec2 refractedUV = clamp((frag - bend) / uResolution, 0.001, 0.999);\n  vec2 rgbOffset = normal / uResolution * edge * 0.9 * uIntensity;\n  vec3 glass = vec3(\n    texture(uBackground, clamp(refractedUV + rgbOffset, 0.001, 0.999)).r,\n    texture(uBackground, refractedUV).g,\n    texture(uBackground, clamp(refractedUV - rgbOffset, 0.001, 0.999)).b\n  );\n  vec4 icon = texture(uIcons, clamp(refractedUV, 0.001, 0.999));\n  // Optical image + icon sampling share the same curvature; neither is a flat overlay.\n  glass = mix(glass, icon.rgb, icon.a);\n  float fresnel = pow(clamp(edge, 0.0, 1.0), 2.0);\n  glass = mix(glass, glass * 0.90, 0.18);\n  glass += vec3(0.028, 0.042, 0.050) * fresnel;\n  glass += vec3(0.14, 0.16, 0.18) * (1.0 - rim) * 0.28;\n  float a = clamp(mask + ordinaryIcon.a * (1.0 - mask), 0.0, 1.0);\n  outColor = vec4(mix(ordinaryIcon.rgb, glass, mask), a);\n}";

function shader(gl: WebGL2RenderingContext, type: number, source: string) {
  const result = gl.createShader(type);
  if (!result) return null;
  gl.shaderSource(result, source);
  gl.compileShader(result);
  if (!gl.getShaderParameter(result, gl.COMPILE_STATUS)) {
    gl.deleteShader(result);
    return null;
  }
  return result;
}

function programFor(gl: WebGL2RenderingContext) {
  const vertex = shader(gl, gl.VERTEX_SHADER, VERTEX);
  const fragment = shader(gl, gl.FRAGMENT_SHADER, FRAGMENT);
  if (!vertex || !fragment) {
    if (vertex) gl.deleteShader(vertex);
    if (fragment) gl.deleteShader(fragment);
    return null;
  }
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

function makeTexture(gl: WebGL2RenderingContext) {
  const texture = gl.createTexture();
  if (!texture) return null;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

function upload(gl: WebGL2RenderingContext, texture: WebGLTexture, canvas: HTMLCanvasElement) {
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
}

const ARTWORK = '.ipad-edition__cinema-hero-media .poster-engine__image';

export function mountFridayV6(root: HTMLElement, intensity: number): V6Controller | null {
  const bar = root.parentElement;
  if (!bar || !bar.matches('.ipad-nav__topbar-inner') || !('WebGL2RenderingContext' in window) ||
    matchMedia('(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (forced-colors: active), (prefers-contrast: more)').matches ||
    document.documentElement.dataset.fridayGlass === 'safe') return null;
  const canvas = document.createElement('canvas');
  canvas.className = 'friday-v6-optics';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false,
    powerPreference: 'low-power', depth: false, stencil: false });
  if (!gl) return null;
  const program = programFor(gl);
  const backdrop = makeTexture(gl);
  const icons = makeTexture(gl);
  if (!program || !backdrop || !icons) return null;
  root.appendChild(canvas);
  const backgroundCanvas = document.createElement('canvas');
  const iconCanvas = document.createElement('canvas');
  const bg = backgroundCanvas.getContext('2d');
  const glyph = iconCanvas.getContext('2d');
  if (!bg || !glyph) return null;
  gl.useProgram(program);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const uResolution = uniform('uResolution');
  const uCenter = uniform('uCenter');
  const uHalfSize = uniform('uHalfSize');
  const uLift = uniform('uLift');
  const uStretch = uniform('uStretch');
  const uWobble = uniform('uWobble');
  const uTime = uniform('uTime');
  const uIntensity = uniform('uIntensity');
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, backdrop);
  gl.uniform1i(uniform('uBackground'), 0);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, icons);
  gl.uniform1i(uniform('uIcons'), 1);
  let disposed = false;
  let ready = false;
  let currentSource = '';
  let abort: AbortController | null = null;
  let artwork: ImageBitmap | null = null;
  let frame = 0;
  let last = 0;
  let previous = 1;
  let desired = 1;
  let velocity = 0;
  let phase: V6Phase = 'rest';
  let target = 1;
  let dpr = 1;
  let offsetY = 14;
  let width = 360;
  let height = 73;
  let navWidth=360,navHeight=45;
  let hasSized=false;
  let count = 0;
  let start = performance.now();
  let lastFrame = 0;
  const auditMode = new URLSearchParams(window.location.search).has('friday_v6_audit');
  const RECT_PAD = 14;

  const drawGlyphs = () => {
    const rect = bar.getBoundingClientRect();
    glyph.setTransform(1, 0, 0, 1, 0, 0);
    glyph.clearRect(0, 0, width, height);
    glyph.setTransform(dpr, 0, 0, dpr, 0, offsetY);
    const actions = Array.from(bar.children).filter(node => node.matches('a, button'));
    actions.forEach((action, index) => {
      const svg = action.querySelector('svg');
      if (!svg) return;
      const box = svg.getBoundingClientRect();
      const x = box.left - rect.left;
      const y = box.top - rect.top;
      glyph.save();
      glyph.translate(x, y);
      glyph.scale(box.width / 24, box.height / 24);
      glyph.strokeStyle = index === target ? '#64d2ff' : getComputedStyle(action).color;
      glyph.fillStyle = glyph.strokeStyle;
      glyph.lineWidth = 1.7;
      glyph.lineCap = 'round';
      glyph.lineJoin = 'round';
      for (const element of Array.from(svg.querySelectorAll('path, circle, rect'))) {
        if (element instanceof SVGPathElement) {
          const d = element.getAttribute('d');
          if (d) glyph.stroke(new Path2D(d));
        } else if (element instanceof SVGCircleElement) {
          glyph.beginPath();
          glyph.arc(Number(element.getAttribute('cx')), Number(element.getAttribute('cy')),
            Number(element.getAttribute('r')), 0, Math.PI * 2);
          glyph.stroke();
        } else if (element instanceof SVGRectElement) {
          glyph.beginPath();
          glyph.roundRect(Number(element.getAttribute('x')), Number(element.getAttribute('y')),
            Number(element.getAttribute('width')), Number(element.getAttribute('height')),
            Number(element.getAttribute('rx') || 0));
          glyph.stroke();
        }
      }
      glyph.restore();
    });
    gl.activeTexture(gl.TEXTURE1);
    upload(gl, icons, iconCanvas);
  };

  const paintBackground = () => {
    if (!artwork || !ready) return;
    const img = document.querySelector<HTMLImageElement>(ARTWORK);
    if (!img) { deactivate(); return; }
    const rect = img.getBoundingClientRect();
    const nav = bar.getBoundingClientRect();
    const style = getComputedStyle(img);
    const cover = style.objectFit !== 'contain';
    const size = cover ? Math.max(rect.width / artwork.width, rect.height / artwork.height)
      : Math.min(rect.width / artwork.width, rect.height / artwork.height);
    const actualWidth = artwork.width * size;
    const actualHeight = artwork.height * size;
    const positions = style.objectPosition.split(/\s+/);
    const pct = (value: string | undefined) => value?.endsWith('%') ? parseFloat(value) / 100 : .5;
    const x = rect.left + (rect.width - actualWidth) * pct(positions[0]) - nav.left;
    const y = rect.top + (rect.height - actualHeight) * pct(positions[1]) - nav.top;
    bg.setTransform(1, 0, 0, 1, 0, 0);
    bg.clearRect(0, 0, width, height);
    bg.setTransform(dpr, 0, 0, dpr, 0, offsetY);
    bg.drawImage(artwork, x, y, actualWidth, actualHeight);
    gl.activeTexture(gl.TEXTURE0);
    upload(gl, backdrop, backgroundCanvas);
  };

  const resize = () => {
    if (disposed) return;
    const rect = bar.getBoundingClientRect();
    const nextDpr=Math.min(devicePixelRatio || 1,2);
    const nextWidth=Math.max(1,Math.round(rect.width*nextDpr));
    const nextHeight=Math.max(1,Math.round((rect.height+2*RECT_PAD)*nextDpr));
    navWidth=rect.width;navHeight=rect.height;
    // Initial ResizeObserver notification often repeats the synchronous
    // dimensions. Do not clear three canvases or rebuild icon textures twice.
    if(hasSized&&canvas.width===nextWidth&&canvas.height===nextHeight&&backgroundCanvas.width===nextWidth&&backgroundCanvas.height===nextHeight&&dpr===nextDpr)return;
    hasSized=true;
    dpr=nextDpr;
    width=nextWidth;
    offsetY=RECT_PAD*dpr;
    height=nextHeight;
    canvas.width = backgroundCanvas.width = iconCanvas.width = width;
    canvas.height = backgroundCanvas.height = iconCanvas.height = height;
    gl.viewport(0, 0, width, height);
    drawGlyphs();
    if (ready) paintBackground();
  };

  const deactivate = () => {
    ready = false;
    root.dataset.v6Optics = 'fallback';
    root.dataset.v6Live = 'false';
    delete root.dataset.v6Source;
    cancelAnimationFrame(frame);
    frame = 0;
  };

  const checkSource = () => {
    if (disposed) return;
    const img = document.querySelector<HTMLImageElement>(ARTWORK);
    const src = img?.currentSrc || img?.src || '';
    if (!img || !src) {
      if (currentSource) { currentSource = ''; abort?.abort(); artwork?.close(); artwork = null; }
      deactivate();
      return;
    }
    if (src === currentSource) return;
    // Do not compete with the actual LCP image. The load listener will retry
    // once the foreground image has finished; no hidden pre-decode download.
    if (!img.complete || !img.naturalWidth) {
      if(currentSource){currentSource='';abort?.abort();artwork?.close();artwork=null;deactivate();}
      return;
    }
    currentSource = src;
    abort?.abort();
    artwork?.close();
    artwork = null;
    deactivate();
    const request = new AbortController();
    abort = request;
    // No arbitrary DOM screenshots, no cross-origin taint, no credentials.
    // Same-origin media-proxy images have already decoded at their original
    // rendition. Reuse the decoded DOM image instead of downloading it again
    // via fetch. Cross-origin artwork still requires the existing CORS proof.
    const sameOrigin=new URL(src,location.href).origin===location.origin;
    const bitmapTask=sameOrigin
      ? img.decode().then(()=>{if(request.signal.aborted||(img.currentSrc||img.src)!==src)throw Error('image changed');return createImageBitmap(img);})
      : fetch(src,{mode:'cors',credentials:'omit',signal:request.signal})
        .then(response=>{if(!response.ok)throw Error('image fetch');return response.blob();})
        .then(blob=>createImageBitmap(blob));
    void bitmapTask
      .then(bitmap => {
        if (disposed || request.signal.aborted) { bitmap.close(); return; }
        artwork = bitmap;
        ready = true;
        root.dataset.v6Optics = 'ready';
        root.dataset.v6Source = 'hero-image';
        root.dataset.v6ImageVersion = String(Number(root.dataset.v6ImageVersion || '0') + 1);
        root.dataset.v6Live = phase === 'rest' ? 'false' : 'true';
        paintBackground();
        drawGlyphs();
        if (phase !== 'rest') schedule();
      })
      .catch(() => { if (!request.signal.aborted) deactivate(); });
  };

  const draw = (now: number) => {
    frame = 0;
    if (disposed || !ready || phase === 'rest' || document.visibilityState !== 'visible') return;
    const elapsed = Math.min(.032, (now - (last || now)) / 1000);
    last = now;
    const difference = desired - previous;
    if (phase === 'drag') {
      previous += difference * Math.min(1, elapsed * 26);
      velocity = difference * 17;
    } else {
      velocity += (difference * 360 - velocity * 32) * elapsed;
      previous += velocity * elapsed;
    }
    if (!Number.isFinite(previous)) previous = desired;
    const slot = navWidth / 4;
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program);
    gl.uniform2f(uResolution, width, height);
    gl.uniform2f(uCenter, ((previous + .5) * slot) * dpr, (navHeight / 2 + RECT_PAD) * dpr);
    gl.uniform2f(uHalfSize, (slot - 4) * dpr / 2, (navHeight - 6) * dpr / 2);
    gl.uniform1f(uLift, phase === 'snap' ? 1.13 : 1.16);
    gl.uniform1f(uStretch, Math.min(.22, Math.abs(velocity) * .007));
    gl.uniform1f(uWobble, phase === 'drag' ? 1 : Math.min(1, Math.abs(velocity) * .06));
    gl.uniform1f(uTime, now / 1000);
    gl.uniform1f(uIntensity, Math.min(1, Math.max(0, intensity / 100)));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, backdrop);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, icons);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (auditMode && count === 2) {
      const sx = Math.max(0, Math.min(width - 1, Math.round(((previous + .5) * slot + (slot - 4) * .35) * dpr)));
      const sy = Math.max(0, Math.min(height - 1, Math.round((navHeight / 2 + RECT_PAD) * dpr)));
      const pixel = new Uint8Array(4);
      gl.readPixels(sx, height - sy - 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      const reference = bg.getImageData(sx, sy, 1, 1).data;
      canvas.dataset.v6RefractionDifference = String(Math.abs(pixel[0] - reference[0]) + Math.abs(pixel[1] - reference[1]) + Math.abs(pixel[2] - reference[2]));
    }
    count += 1;
    canvas.dataset.v6Frames = String(count);
    if (now - start > 400) {
      canvas.dataset.v6Fps = String(Math.round(count * 1000 / (now - start)));
    }
    lastFrame = now;
    if (phase === 'drag' || Math.abs(difference) > .004 || Math.abs(velocity) > .02 ||
      now - start < 280) schedule();
  };

  const schedule = () => {
    if (!frame && !disposed && ready && phase !== 'rest') frame = requestAnimationFrame(draw);
  };

  const update = (next: number, nextPhase: V6Phase, active: number) => {
    if (disposed) return;
    desired = Math.max(0, Math.min(3, next));
    if (phase === 'rest' && nextPhase !== 'rest') {
      previous = desired;
      velocity = 0;
      count = 0;
      start = performance.now();
    }
    phase = nextPhase;
    if (target !== active) { target = active; drawGlyphs(); }
    if (phase === 'rest') {
      root.dataset.v6Live = 'false';
      cancelAnimationFrame(frame);
      frame = 0;
      last = 0;
      checkSource();
      return;
    }
    checkSource();
    root.dataset.v6Live = ready ? 'true' : 'false';
    if (ready) {
      if (lastFrame && performance.now() - lastFrame > 120) last = 0;
      schedule();
    }
  };

  const onDocumentLoad = (event: Event) => {
    if (event.target instanceof HTMLImageElement && event.target.matches(ARTWORK)) checkSource();
  };
  const onScroll = () => { if (ready && phase !== 'rest') paintBackground(); };
  const onVisible = () => { if (document.visibilityState !== 'visible') { cancelAnimationFrame(frame); frame = 0; root.dataset.v6Live = 'false'; }
    else if (phase !== 'rest') { root.dataset.v6Live = ready ? 'true' : 'false'; schedule(); } };
  const onContextLost = (event: Event) => { event.preventDefault(); deactivate(); };
  document.addEventListener('load', onDocumentLoad, true);
  window.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('visibilitychange', onVisible);
  canvas.addEventListener('webglcontextlost', onContextLost);
  const observer = new ResizeObserver(resize);
  observer.observe(bar);
  resize();
  checkSource();

  return {
    update,
    destroy: () => {
      disposed = true;
      cancelAnimationFrame(frame);
      abort?.abort();
      observer.disconnect();
      document.removeEventListener('load', onDocumentLoad, true);
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', onVisible);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      artwork?.close();
      root.removeAttribute('data-v6-optics');
      root.removeAttribute('data-v6-live');
      root.removeAttribute('data-v6-source');
      root.removeAttribute('data-v6-image-version');
      canvas.remove();
      gl.deleteTexture(backdrop);
      gl.deleteTexture(icons);
      gl.deleteProgram(program);
    },
  };
}
