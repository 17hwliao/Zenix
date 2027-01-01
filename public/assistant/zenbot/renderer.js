(() => {
  const TAU = Math.PI * 2;
  const expressions = ['neutral', 'happy', 'wink', 'love', 'shy', 'surprised', 'angry', 'sad', 'sleepy', 'thinking', 'smug', 'pout', 'worried', 'determined', 'flustered', 'scared', 'excited', 'cry', 'confused'];
  const motions = ['stand', 'jump', 'hop', 'look', 'turn', 'nod', 'shake', 'spin', 'sit', 'walk', 'run', 'wave', 'bow', 'shiver', 'flap', 'peek', 'dance'];
  const DEFORMER_IDS = ['root', 'body', 'chest', 'head', 'hair_back', 'arm_l', 'arm_r', 'skirt', 'leg_l', 'leg_r', 'sit_full'];
  const states = {
    idle: ['neutral', 'stand'], listening: ['neutral', 'look'], thinking: ['thinking', 'look'],
    executing: ['determined', 'nod'], success: ['happy', 'jump'], failure: ['worried', 'shake'],
    shy: ['shy', 'bow'], greeting: ['happy', 'wave'], cheer: ['excited', 'hop'],
    talking: ['happy', 'stand'], dragged: ['scared', 'shiver'], falling: ['surprised', 'flap'],
    landed: ['happy', 'hop'], tap: ['shy', 'nod'], pet: ['love', 'look'],
    sleep: ['sleepy', 'sit'], dizzy: ['flustered', 'shiver'], dance: ['excited', 'dance'],
    peek: ['wink', 'peek'], sit: ['happy', 'sit'], wave: ['happy', 'wave'],
  };

  // Motion durations & cadence match 17hwliao/zebot zenbot-rig-motions.js + rig/motions/spec.json.
  const MOTION_SPECS = {
    stand:  { seconds: 1.2, loop: false },
    jump:   { seconds: 1.2, loop: false },
    hop:    { seconds: 0.9, loop: false },
    look:   { seconds: 2.7, loop: false },
    turn:   { seconds: 0.56, loop: false },
    nod:    { seconds: 0.8, loop: false },
    shake:  { seconds: 0.8, loop: false },
    spin:   { seconds: 0.8, loop: false },
    sit:    { seconds: 0.8, loop: false, lasting: true },
    walk:   { seconds: 12, loop: true, cadence: 2.1 },
    run:    { seconds: 12, loop: true, cadence: 4.4 },
    wave:   { seconds: 1.7, loop: false },
    bow:    { seconds: 1.7, loop: false },
    shiver: { seconds: 1.9, loop: false },
    flap:   { seconds: 1.5, loop: false },
    peek:   { seconds: 3.6, loop: true },
    dance:  { seconds: 3.4, loop: false, cadence: 1.1 },
  };

  const LIMITS = {
    gazeX: 5,
    gazeY: 4,
    hairSway: 3.5,
    skirtSway: 4,
    breathSeconds: 4.2,
  };

  const texturePool = new Map();
  const mipmapPool = new WeakMap();
  const manifestPool = new Map();
  const spriteFeet = new WeakMap();
  const nativeFetch = window.fetch;
  const hidden = () => document.hidden || document.documentElement?.dataset?.zenixWindowHidden === 'true';

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const smoothstep = (e0, e1, v) => {
    if (e1 <= e0) return v < e0 ? 0 : 1;
    const k = clamp((v - e0) / (e1 - e0), 0, 1);
    return k * k * (3 - 2 * k);
  };
  const bell = (v) => Math.sin(Math.PI * clamp(v, 0, 1)) ** 2;

  // Progressive 0.5x mipmap ladder eliminates bilinear aliasing & pixelation
  // when high-resolution rig textures are drawn small on 1x PC displays.
  function smoothTexture(source, targetWidth, targetHeight) {
    if (!source || !source.width || !source.height) return source;
    const desiredW = Math.max(1, Math.ceil(targetWidth));
    const desiredH = Math.max(1, Math.ceil(targetHeight));
    if (source.width <= desiredW * 2 && source.height <= desiredH * 2) return source;
    let ladder = mipmapPool.get(source);
    if (!ladder) {
      ladder = [source];
      let current = source;
      while (current.width > 96 && current.height > 96 && ladder.length < 4) {
        const nextW = Math.max(1, Math.round(current.width / 2));
        const nextH = Math.max(1, Math.round(current.height / 2));
        const step = document.createElement('canvas');
        step.width = nextW;
        step.height = nextH;
        const ctx = step.getContext('2d');
        if (!ctx) break;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        if (ladder.length === 1 && typeof ctx.filter === 'string') ctx.filter = 'blur(0.55px)';
        ctx.drawImage(current, 0, 0, nextW, nextH);
        if (typeof ctx.filter === 'string') ctx.filter = 'none';
        ladder.push(step);
        current = step;
      }
      mipmapPool.set(source, ladder);
    }
    let chosen = ladder[0];
    for (let i = 1; i < ladder.length; i++) {
      if (ladder[i].width >= desiredW && ladder[i].height >= desiredH) chosen = ladder[i];
      else break;
    }
    return chosen;
  }

  function spriteFoot(bitmap) {
    if (!spriteFeet.has(bitmap)) {
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext('2d');
      context.drawImage(bitmap, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let foot = canvas.height;
      outer: for (let y = canvas.height - 1; y >= 0; y--) {
        for (let x = 0; x < canvas.width; x++) {
          if (pixels[(y * canvas.width + x) * 4 + 3] > 24) { foot = y + 1; break outer; }
        }
      }
      spriteFeet.set(bitmap, foot);
    }
    return spriteFeet.get(bitmap);
  }

  function decodeHtmlImage(url) {
    return new Promise((resolve, reject) => {
      const value = new Image();
      value.decoding = 'async';
      value.onload = () => resolve(value);
      value.onerror = () => reject(Error('Zenbot 素材无法读取'));
      value.src = url;
    });
  }

  function image(url) {
    if (!texturePool.has(url)) {
      const pending = (typeof createImageBitmap === 'function' && /^https?:|^yzqxy:/i.test(url)
        ? fetch(url).then(res => { if (!res.ok) throw Error('status'); return res.blob(); }).then(blob => createImageBitmap(blob)).catch(() => decodeHtmlImage(url))
        : decodeHtmlImage(url)
      ).catch(err => { texturePool.delete(url); throw err; });
      texturePool.set(url, pending);
    }
    return texturePool.get(url);
  }

  function readJson(url) {
    if (window.fetch !== nativeFetch) {
      return window.fetch(url).then(res => {
        if (!res.ok) throw Error('manifest');
        return res.json();
      });
    }
    if (!manifestPool.has(url)) {
      manifestPool.set(url, fetch(url).then(res => {
        if (!res.ok) throw Error('manifest');
        return res.json();
      }).catch(err => { manifestPool.delete(url); throw err; }));
    }
    return manifestPool.get(url);
  }

  // Calibrated Zebot Rig Motion Evaluator (ported from 17hwliao/zebot zenbot-rig-motions.js,
  // zenbot-gait.js, zenbot-hair.js, and pet-physics.js interactionPose).
  function emptyDeformers() {
    const out = {};
    for (const id of DEFORMER_IDS) out[id] = { a: 0, tx: 0, ty: 0, sx: 1, sy: 1 };
    return out;
  }

  function addD(d, id, v) {
    const item = d[id];
    if (!item || !v) return;
    if (v.a) item.a += v.a;
    if (v.tx) item.tx += v.tx;
    if (v.ty) item.ty += v.ty;
    if (v.sx !== undefined) item.sx *= v.sx;
    if (v.sy !== undefined) item.sy *= v.sy;
  }

  function sampleGait(phase, run, weight) {
    const stride = run ? 17 : 10;
    const lift = run ? 15 : 8;
    const feet = [0, 1].map(side => {
      const angle = phase + side * Math.PI;
      return {
        dx: clamp(stride * Math.sin(angle), -stride, stride),
        lift: clamp(lift * Math.max(0, Math.cos(angle)), 0, lift),
      };
    });
    const supportLift = Math.min(feet[0].lift, feet[1].lift);
    return feet.map(foot => ({ dx: foot.dx * weight, lift: (foot.lift - supportLift) * weight }));
  }

  function applyIdleBreath(d, time) {
    const breath = Math.sin((TAU * time) / LIMITS.breathSeconds);
    addD(d, 'body', { ty: 0.15 * breath });
    addD(d, 'chest', { ty: -0.6 * breath, sy: 1 + 0.0025 * breath });
    addD(d, 'head', { ty: 0.2 * breath, a: -0.15 * breath });
    addD(d, 'arm_l', { a: 0.25 * breath });
    addD(d, 'arm_r', { a: -0.25 * breath });
    addD(d, 'hair_back', { a: 0.2 * Math.sin((TAU * time) / (LIMITS.breathSeconds * 1.15) - 0.4) });
    addD(d, 'skirt', { a: 0.18 * Math.sin((TAU * time) / (LIMITS.breathSeconds * 1.25) - 0.7) });
  }

  function evaluateRigPose(motion, seconds, time, options) {
    const d = emptyDeformers();
    const spec = MOTION_SPECS[motion] || MOTION_SPECS.stand;
    // Match 17hwliao/zebot: one-shot motions play once and settle cleanly on the live companion
    // (groundAligned), while Settings/preview canvases gently replay after a short rest beat.
    const elapsed = spec.loop || spec.lasting
      ? seconds
      : options.groundAligned
        ? clamp(seconds, 0, spec.seconds)
        : (seconds > 0 ? Math.min(seconds % (spec.seconds + 0.45), spec.seconds) : 0);
    const isExplicitMotion = Boolean(options.explicitMotion);
    const appState = options.state || 'idle';

    // Physical drag / airborne interaction poses match zebot pet-physics.js interactionPose.
    if (appState === 'dragged') {
      const swing = clamp((options.tilt || 0) * 4, -38, 38) * (options.facing || 1);
      const wave = Math.sin(time * 3.6);
      const kick = Math.sin(time * 12) * 8;
      addD(d, 'root', { a: clamp(swing * 0.45, -24, 24) });
      addD(d, 'body', { a: swing * 0.09 });
      addD(d, 'chest', { ty: -1 });
      addD(d, 'head', { a: -swing * 0.12 + Math.sin(time * 16) * 1.2, ty: -1.6 });
      addD(d, 'arm_l', { a: 54 + 9 * Math.sin(time * 14) });
      addD(d, 'arm_r', { a: -54 - 9 * Math.sin(time * 14 + 1.5) });
      addD(d, 'leg_l', { a: kick + 4 });
      addD(d, 'leg_r', { a: -kick - 4 });
      addD(d, 'hair_back', { a: clamp(-wave * 2 + swing * 0.05, -LIMITS.hairSway, LIMITS.hairSway) });
      addD(d, 'skirt', { a: clamp(-wave * 2.2 + swing * 0.08, -LIMITS.skirtSway, LIMITS.skirtSway) });
      applyIdleBreath(d, time);
      return d;
    }

    if (appState === 'falling') {
      const wave = Math.sin(time * 3.6);
      const arms = 46 + wave * 5;
      addD(d, 'body', { a: wave * 1.4 });
      addD(d, 'head', { a: -wave * 2.6, ty: -1.4 });
      addD(d, 'arm_l', { a: arms });
      addD(d, 'arm_r', { a: -arms });
      addD(d, 'leg_l', { a: 6 + wave * 5 });
      addD(d, 'leg_r', { a: -6 - wave * 5 });
      addD(d, 'hair_back', { a: wave * 3, ty: -4 });
      addD(d, 'skirt', { a: Math.cos(time * 3.6) * 3, ty: -1.8 });
      return d;
    }

    switch (motion) {
      case 'stand': {
        if (isExplicitMotion && seconds < 1.2) {
          const p = clamp(elapsed / 1.2, 0, 1);
          const lift = smoothstep(0, 0.18, p) * (1 - smoothstep(0.45, 1.2, p));
          const stretch = bell(clamp((p - 0.15) / 0.38, 0, 1)) * (1 - smoothstep(0.75, 1, p));
          addD(d, 'body', { ty: -2.1 * lift, sy: 1 + 0.025 * stretch });
          addD(d, 'chest', { a: -1.4 * stretch, ty: -0.7 * lift });
          addD(d, 'head', { a: 2.2 * stretch, ty: -0.35 * lift });
          addD(d, 'arm_l', { a: 7 * lift });
          addD(d, 'arm_r', { a: -7 * lift });
          addD(d, 'skirt', { a: -1.2 * lift });
        }
        break;
      }
      case 'jump':
      case 'hop': {
        const hop = motion === 'hop';
        const dur = hop ? 0.9 : 1.2;
        const p = clamp(elapsed / dur, 0, 1);
        const crouchEnd = hop ? 0.12 : 0.16;
        const airEnd = hop ? 0.42 : 0.58;
        const crouch = smoothstep(0, crouchEnd * 0.75, p) * (1 - smoothstep(crouchEnd, crouchEnd + 0.065, p));
        const air = Math.sin(Math.PI * clamp((p - crouchEnd) / (airEnd - crouchEnd), 0, 1));
        const land = bell(clamp((p - airEnd) / 0.2, 0, 1)) * (1 - smoothstep(0.82, 1, p));
        const height = hop ? 7.5 : 34;
        const armLift = hop ? 26 : 52;
        addD(d, 'body', {
          ty: 4.2 * crouch - height * air + 3 * land,
          sy: 1 - (hop ? 0.09 : 0.14) * crouch - 0.08 * land + 0.03 * air,
          sx: 1 + 0.025 * land,
        });
        addD(d, 'chest', { a: 1.5 * air, ty: -1.4 * air, sy: 1 + 0.025 * air });
        addD(d, 'head', { a: -1.8 * air + 1.2 * land, ty: 0.8 * crouch });
        addD(d, 'arm_l', { a: armLift * air - 5 * crouch });
        addD(d, 'arm_r', { a: -armLift * air + 5 * crouch });
        addD(d, 'hair_back', { a: -2.1 * air + 1.2 * land });
        addD(d, 'skirt', { a: -1.7 * air + 1.8 * land });
        addD(d, 'leg_l', { a: 9 * crouch - 5 * air, ty: (hop ? -0.8 : -2.5) * air });
        addD(d, 'leg_r', { a: -9 * crouch + 5 * air, ty: (hop ? -0.8 : -2.5) * air });
        break;
      }
      case 'look': {
        const p = clamp(elapsed / 2.7, 0, 1);
        const turnIn = smoothstep(0, 0.25, p);
        const settle = smoothstep(1.8 / 2.7, 1, p);
        const hold = turnIn * (1 - settle);
        const side = elapsed < 0.9 ? -1 : elapsed < 1.8 ? 1 : 0.35;
        const glance = hold * side;
        addD(d, 'body', { a: 0.7 * glance });
        addD(d, 'chest', { a: 1.2 * glance, tx: 0.6 * glance });
        addD(d, 'head', { a: 2.4 * glance, tx: 2.1 * glance, ty: elapsed > 1.8 && elapsed < 2.6 ? 0.7 : 0 });
        addD(d, 'arm_l', { a: -2.2 * glance });
        addD(d, 'arm_r', { a: 2.2 * glance });
        addD(d, 'hair_back', { a: -1.2 * glance });
        addD(d, 'skirt', { a: -0.8 * glance });
        break;
      }
      case 'turn': {
        const p = clamp(elapsed / 0.56, 0, 1);
        const turn = bell(clamp((p - 0.05) / 0.62, 0, 1)) * (1 - smoothstep(0.78, 1, p));
        addD(d, 'body', { a: -3.5 * turn, sx: 1 - 0.56 * turn, tx: 1.5 * turn });
        addD(d, 'chest', { a: 2.2 * turn, sx: 1 - 0.08 * turn });
        addD(d, 'head', { a: 4.5 * turn, tx: 3 * turn });
        addD(d, 'arm_l', { a: 4 * turn });
        addD(d, 'arm_r', { a: -4 * turn });
        addD(d, 'hair_back', { a: 3.1 * turn });
        addD(d, 'skirt', { a: 3.4 * turn });
        break;
      }
      case 'nod': {
        const p = clamp(elapsed / 0.8, 0, 1);
        const ramp = smoothstep(0, 0.12, p) * (1 - smoothstep(0.62, 1, p));
        const q = clamp((p - 0.12) / 0.5, 0, 1);
        const dip = Math.abs(Math.sin(TAU * q)) * ramp;
        addD(d, 'body', { ty: 0.8 * dip });
        addD(d, 'chest', { a: 2.1 * dip, ty: 0.9 * dip });
        addD(d, 'head', { a: 4.8 * dip, ty: 3.6 * dip });
        addD(d, 'hair_back', { a: -1.6 * dip, ty: 1.1 * dip });
        addD(d, 'arm_l', { a: 0.8 * dip });
        addD(d, 'arm_r', { a: -0.8 * dip });
        break;
      }
      case 'shake': {
        const p = clamp(elapsed / 0.8, 0, 1);
        const ramp = smoothstep(0, 0.1, p) * (1 - smoothstep(0.64, 1, p));
        const decay = 1 - 0.55 * smoothstep(0.45, 1, p);
        const q = clamp((p - 0.1) / 0.54, 0, 1);
        const wiggle = Math.sin(TAU * 2.6 * q) * ramp * decay;
        addD(d, 'body', { tx: 2.6 * wiggle, a: -0.8 * wiggle });
        addD(d, 'chest', { a: 1.5 * wiggle, tx: 1.1 * wiggle });
        addD(d, 'head', { a: 4.2 * wiggle, tx: 3.2 * wiggle });
        addD(d, 'arm_l', { a: -2.2 * wiggle });
        addD(d, 'arm_r', { a: -2.2 * wiggle });
        addD(d, 'hair_back', { a: -2.8 * wiggle });
        addD(d, 'skirt', { a: 2.7 * wiggle });
        break;
      }
      case 'spin': {
        // Horizontal 3D-like turnaround via body.sx (never an upside-down 360° cartwheel).
        const p = clamp(elapsed / 0.8, 0, 1);
        const spin = smoothstep(0.12 / 0.8, 0.64 / 0.8, p);
        const env = smoothstep(0, 0.12, p) * (1 - smoothstep(0.64, 1, p));
        const angle = TAU * spin;
        addD(d, 'body', {
          a: 2.5 * Math.sin(angle) * env,
          sx: 1 - 0.82 * env * (1 - Math.cos(angle)) / 2,
          ty: -2 * Math.sin(Math.PI * spin) * env,
        });
        addD(d, 'chest', { a: -1.6 * Math.sin(angle) * env });
        addD(d, 'head', { a: 3 * Math.sin(angle + 0.5) * env, tx: 2.2 * Math.sin(angle) * env });
        addD(d, 'arm_l', { a: 10 * env + 4 * Math.sin(angle) * env });
        addD(d, 'arm_r', { a: -10 * env - 4 * Math.sin(angle) * env });
        addD(d, 'hair_back', { a: 3.4 * Math.sin(angle - 0.6) * env });
        addD(d, 'skirt', { a: -3.8 * Math.sin(angle - 0.75) * env });
        break;
      }
      case 'walk':
      case 'run': {
        const run = motion === 'run';
        const cadence = run ? 4.4 : 2.1;
        const phase = TAU * cadence * elapsed;
        const s = Math.sin(phase);
        const s2 = Math.sin(phase * 2);
        const lean = run ? 3 : 1;
        const weight = smoothstep(0, run ? 0.16 : 0.2, elapsed);
        const feet = sampleGait(phase, run, weight);
        const angles = feet.map(foot => -Math.atan2(foot.dx, 78 - foot.lift) * 180 / Math.PI);
        addD(d, 'body', { a: lean * weight, tx: (run ? 0.8 : 0.4) * s2 * weight, ty: (run ? 2.4 : 1.2) * Math.abs(s) * weight });
        addD(d, 'chest', { a: (run ? 2.2 : 0.7) * weight, tx: -0.4 * s2 * weight });
        addD(d, 'head', { a: -(run ? 4.2 : 1.5) * weight, ty: 0.4 * Math.abs(s) * weight });
        addD(d, 'arm_l', { a: -angles[0] * 0.5 });
        addD(d, 'arm_r', { a: -angles[1] * 0.5 });
        addD(d, 'hair_back', { a: (run ? 3.1 : 2.2) * Math.sin(phase - 0.55) * weight });
        addD(d, 'skirt', { a: (run ? 3.8 : 2.8) * Math.sin(phase - 0.7) * weight });
        addD(d, 'leg_l', { a: angles[0], ty: -feet[0].lift });
        addD(d, 'leg_r', { a: angles[1], ty: -feet[1].lift });
        break;
      }
      case 'dance': {
        const p = clamp(elapsed / 3.4, 0, 1);
        const amp = smoothstep(0, 0.25, p) * (1 - smoothstep(2.8 / 3.4, 1, p));
        const phase = TAU * 1.1 * elapsed;
        const s = Math.sin(phase);
        const c = Math.cos(phase);
        addD(d, 'body', { a: 4.8 * s * amp, tx: 2.2 * Math.sin(phase * 0.5) * amp, ty: -1.4 * Math.abs(s) * amp });
        addD(d, 'chest', { a: -2.5 * s * amp, tx: 1.1 * c * amp });
        addD(d, 'head', { a: 3.1 * Math.sin(phase + 0.4) * amp, ty: 0.8 * Math.abs(c) * amp });
        addD(d, 'arm_l', { a: (14 + 18 * c) * amp });
        addD(d, 'arm_r', { a: (-14 + 18 * c) * amp });
        addD(d, 'hair_back', { a: 3.2 * Math.sin(phase - 0.5) * amp });
        addD(d, 'skirt', { a: -3.7 * Math.sin(phase - 0.65) * amp });
        addD(d, 'leg_l', { a: -18 * s * amp, ty: -2.3 * Math.max(0, c) * amp });
        addD(d, 'leg_r', { a: 18 * s * amp, ty: -2.3 * Math.max(0, -c) * amp });
        break;
      }
      case 'wave': {
        const raise = smoothstep(0, 0.18, elapsed) * (1 - smoothstep(1.2, 1.7, elapsed));
        const wave = Math.sin((elapsed - 0.18) * TAU * 2.35) * raise;
        addD(d, 'body', { a: 1.2 * raise, ty: -0.8 * raise });
        addD(d, 'chest', { a: -1.1 * raise, tx: 0.8 * raise });
        addD(d, 'head', { a: 2.4 * raise, tx: 1.8 * raise });
        addD(d, 'arm_r', { a: -112 * raise + 12 * wave, tx: 2.5 * raise });
        addD(d, 'arm_l', { a: 2 * raise });
        addD(d, 'hair_back', { a: -1.8 * raise });
        addD(d, 'skirt', { a: 1.4 * raise });
        break;
      }
      case 'bow': {
        const bend = smoothstep(0, 0.22, elapsed) * (1 - smoothstep(0.8, 1.7, elapsed));
        addD(d, 'body', { a: 5 * bend, ty: 0.8 * bend });
        addD(d, 'chest', { a: 21 * bend });
        addD(d, 'head', { a: 8 * bend, ty: 1.5 * bend });
        addD(d, 'arm_l', { a: 7 * bend });
        addD(d, 'arm_r', { a: -7 * bend });
        addD(d, 'hair_back', { a: 3.4 * bend });
        addD(d, 'skirt', { a: -2.3 * bend });
        break;
      }
      case 'shiver': {
        const amp = smoothstep(0, 0.16, elapsed) * (1 - smoothstep(1.35, 1.9, elapsed));
        const vib = Math.sin(elapsed * 64);
        const counter = Math.sin(elapsed * 57 + 0.9);
        addD(d, 'body', { tx: 1.1 * vib * amp });
        addD(d, 'chest', { a: 1.8 * vib * amp, tx: 0.7 * counter * amp });
        addD(d, 'head', { a: 2.4 * vib * amp, tx: 1.4 * counter * amp });
        addD(d, 'arm_l', { a: 7 * amp + 2.2 * counter * amp });
        addD(d, 'arm_r', { a: -7 * amp - 2.2 * counter * amp });
        addD(d, 'hair_back', { a: 2.1 * counter * amp });
        addD(d, 'skirt', { a: -2.4 * vib * amp });
        addD(d, 'leg_l', { a: -1.6 * counter * amp });
        addD(d, 'leg_r', { a: 1.6 * counter * amp });
        break;
      }
      case 'flap': {
        const p = clamp(elapsed / 1.5, 0, 1);
        const crouch = smoothstep(0, 0.16, p) * (1 - smoothstep(0.16, 0.23, p));
        const air = Math.sin(Math.PI * clamp((p - 0.16) / 0.69, 0, 1));
        const settle = bell(clamp((p - 0.85) / 0.25, 0, 1)) * (1 - smoothstep(0.92, 1, p));
        const flutter = Math.sin(elapsed * TAU * 4.5);
        addD(d, 'body', { ty: 4 * crouch - 23 * air + 2 * settle, sy: 1 - 0.1 * crouch - 0.06 * settle + 0.02 * air });
        addD(d, 'chest', { a: 1.8 * air, ty: -0.8 * air });
        addD(d, 'head', { a: -2.2 * air, ty: 0.7 * air });
        addD(d, 'arm_l', { a: (52 + 30 * flutter) * air });
        addD(d, 'arm_r', { a: (-52 - 30 * flutter) * air });
        addD(d, 'hair_back', { a: -3.2 * air });
        addD(d, 'skirt', { a: 3.6 * air + 0.8 * flutter * air });
        addD(d, 'leg_l', { a: 7 * crouch - 4 * air });
        addD(d, 'leg_r', { a: -7 * crouch + 4 * air });
        break;
      }
      case 'peek': {
        // Matches zebot pet-physics.js interactionPose({ kind: 'peek' }) — gentle curious head tilt + tucked arms.
        const wave = Math.sin(time * 3.6);
        const beat = Math.sin(time * 1.45);
        addD(d, 'body', { a: 1.5 + wave * 0.6 });
        addD(d, 'head', { a: 3.6 * beat, ty: -1.4 + 1.2 * Math.cos(time * 1.2), tx: 1.2 * beat });
        addD(d, 'arm_l', { a: 12 });
        addD(d, 'arm_r', { a: 18 + wave * 4 });
        addD(d, 'hair_back', { a: -wave * 1.6 });
        break;
      }
      case 'sit':
      default:
        break;
    }

    applyIdleBreath(d, time);
    d.hair_back.a = clamp(d.hair_back.a, -LIMITS.hairSway, LIMITS.hairSway);
    d.skirt.a = clamp(d.skirt.a, -LIMITS.skirtSway, LIMITS.skirtSway);
    return d;
  }

  class ZenbotRenderer {
    constructor(canvas, base, options = {}) {
      this.canvas = canvas;
      canvas.dataset.figure = 'zenbot';
      this.skinRevision = 0;
      this.seat = 0;
      this.base = base;
      this.options = options;
      this.images = new Map();
      this.started = performance.now();
      this.createdAt = this.started;
      this.state = 'idle';
      this.disposed = false;
      this.frameInterval = Math.max(16, Math.min(1000, Number(options.frameInterval) || 1000 / 30));
      this.lastPaintAt = 0;
      this.timer = undefined;
      this.metrics = { paintedFrames: 0, skippedFrames: 0, faceRepaints: 0 };
      this.context = canvas.getContext('2d');
      this.reduced = matchMedia('(prefers-reduced-motion:reduce)');
      this.visibility = () => { this.cancelDraw(); if (!hidden()) this.draw(); };
      this.media = () => this.visibility();
      document.addEventListener('visibilitychange', this.visibility);
      document.addEventListener('zenix-visual-visibility', this.visibility);
      this.reduced.addEventListener('change', this.media);
      this.resizeObserver = new ResizeObserver(() => { this.bounds = { width: canvas.clientWidth, height: canvas.clientHeight }; this.visibility(); });
      this.resizeObserver.observe(canvas);
      this.ready = this.load();
    }

    async load() {
      try {
        const manifest = await readJson(this.base + '/rig/manifest.json');
        if (manifest.parts.length !== 19 || !manifest.parts.some(part => part.id === 'sit_full')) throw Error('parts');
        this.manifest = manifest;
        await this.setSkin(this.options.scheme, this.options.outfit);
      } catch {
        this.fallback = await image(this.base + '/expressions/neutral.png');
        this.options.onFallback?.();
      }
      this.loaded = true;
      if (!this.disposed) {
        if (this.fallback) this.setState(this.state, this.options);
        else this.draw();
      }
    }

    async setSkin(scheme = 'aurora', outfit = 'default') {
      if (!this.manifest || this.disposed) return;
      const target = this.manifest.schemes.find(value => value.id === scheme) || this.manifest.schemes[0];
      const clothes = this.manifest.outfits.find(value => value.id === outfit) || this.manifest.outfits[0];
      const key = target.id + ':' + clothes.id;
      if (key === this.skinKey) {
        if (this.pendingSkinKey && this.pendingSkinKey !== key) { this.skinRevision++; this.pendingSkinKey = undefined; this.pendingSkin = undefined; }
        return;
      }
      if (key === this.pendingSkinKey) return this.pendingSkin;
      const revision = ++this.skinRevision;
      this.pendingSkinKey = key;
      const base = this.base + '/rig/' + target.dir;
      this.pendingSkin = (async () => {
        const entries = await Promise.all([
          ...this.manifest.parts.map(async part => [part.id, await image(base + (clothes.partFiles[part.id] || part.file))]),
          ...expressions.map(async value => ['expression:' + value, await image(base + this.manifest.expressions[value].file)]),
        ]);
        if (this.disposed || revision !== this.skinRevision) return;
        this.images = new Map(entries);
        this.skinKey = key;
        this.canvas.dataset.scheme = target.id;
        this.canvas.dataset.outfit = clothes.id;
        this.visibility();
      })().finally(() => { if (revision === this.skinRevision) { this.pendingSkinKey = undefined; this.pendingSkin = undefined; } });
      return this.pendingSkin;
    }

    async face(expression) {
      return this.images.get('expression:' + expression);
    }

    motion() {
      const requested = this.options.motion;
      if (requested === 'sleep') return 'sit';
      if (requested === 'dizzy') return 'shiver';
      return motions.includes(requested) ? requested : (states[this.state] || states.idle)[1];
    }

    setState(state, settings = {}) {
      if (this.state !== state || settings.motion !== this.options.motion) this.started = performance.now();
      const previousFace = this.expression();
      this.state = state;
      this.options = { ...this.options, ...settings };
      this.canvas.dataset.expression = this.expression();
      this.canvas.dataset.motion = this.motion();
      if (!this.nextBlink || this.expression() !== previousFace) {
        this.nextBlink = performance.now() + 2700 + Math.random() * 2200;
      }
      if (this.manifest && (settings.scheme !== undefined || settings.outfit !== undefined)) void this.setSkin(this.options.scheme, this.options.outfit).catch(() => {});
      if (this.fallback) {
        this.visibility();
        return;
      }
      if (!this.disposed && (this.manifest || this.fallback)) this.visibility();
    }

    expression() {
      if (this.options.motion === 'sleep') return 'sleepy';
      if (this.options.motion === 'dizzy') return 'flustered';
      return expressions.includes(this.options.expression) ? this.options.expression : (states[this.state] || states.idle)[0];
    }

    cancelDraw() {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      clearTimeout(this.timer);
      this.timer = undefined;
    }

    scheduleDraw(interval) {
      if (this.disposed || hidden()) return;
      const delay = Math.max(0, this.lastPaintAt + interval - performance.now() - 1);
      this.timer = setTimeout(() => {
        this.timer = undefined;
        if (!this.disposed && !hidden()) this.frame = requestAnimationFrame(() => this.draw(false));
      }, delay);
    }

    draw(force = true) {
      if (this.disposed || !this.context || !this.loaded || (!this.fallback && !this.images.size)) return;
      this.cancelDraw();
      if (hidden()) return;
      const context = this.context;
      const now = performance.now();
      const animated = !document.hidden && !this.reduced.matches && this.options.animated !== false;
      const activeMotion = this.state !== 'idle' || (this.options.motion && this.options.motion !== 'stand');
      const paintInterval = activeMotion ? 1000 / 60 : this.frameInterval;
      if (animated && !force && now - this.lastPaintAt + 0.000001 < paintInterval) {
        this.metrics.skippedFrames++;
        this.scheduleDraw(paintInterval);
        return;
      }
      this.metrics.paintedFrames++;
      if (animated) this.lastPaintAt = force ? now : this.lastPaintAt + Math.floor((now - this.lastPaintAt + 0.000001) / paintInterval) * paintInterval;
      const dpr = devicePixelRatio || 1;
      const pixelRatio = Math.min(3, Math.max(2, dpr * 2));
      const bounds = this.bounds || { width: this.canvas.clientWidth, height: this.canvas.clientHeight };
      if (!bounds.width || !bounds.height) return;
      const width = Math.min(1024, Math.round(bounds.width * pixelRatio));
      const height = Math.min(1024, Math.round(bounds.height * pixelRatio));
      const effectiveRatioX = width / bounds.width, effectiveRatioY = height / bounds.height;
      if (this.canvas.width !== width) this.canvas.width = width;
      if (this.canvas.height !== height) this.canvas.height = height;
      context.setTransform(effectiveRatioX, 0, 0, effectiveRatioY, 0, 0);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.clearRect(0, 0, bounds.width, bounds.height);
      if (this.options.direction === -1) { context.translate(bounds.width, 0); context.scale(-1, 1); }

      const seconds = animated ? Math.max(0, (now - this.started) / 1000) : 0;
      const time = animated ? Math.max(0, (now - this.createdAt) / 1000) : 0;
      const motion = this.motion();
      const facing = this.options.direction === -1 ? -1 : 1;

      if (this.fallback) {
        const scale = Math.min(bounds.width / this.fallback.width, bounds.height / this.fallback.height);
        const d = evaluateRigPose(motion, seconds, time, { state: this.state, tilt: this.options.tilt, facing, explicitMotion: Boolean(this.options.motion) });
        const centerY = this.options.groundAligned ? bounds.height - (spriteFoot(this.fallback) - this.fallback.height / 2) * scale : bounds.height / 2;
        context.translate(bounds.width / 2 + d.body.tx, centerY + d.body.ty * 0.5);
        context.rotate(((d.root.a || 0) + d.body.a + d.head.a * 0.3) * Math.PI / 180);
        context.scale(d.body.sx, d.body.sy);
        const drawW = this.fallback.width * scale, drawH = this.fallback.height * scale;
        const smoothFallback = smoothTexture(this.fallback, drawW * effectiveRatioX, drawH * effectiveRatioY);
        context.drawImage(smoothFallback, -drawW / 2, -drawH / 2, drawW, drawH);
        this.canvas.dataset.renderer = 'sprite';
        if (animated) this.scheduleDraw(paintInterval);
        return;
      }
      if (!this.manifest) return;
      this.canvas.dataset.renderer = 'rig';

      const d = animated
        ? evaluateRigPose(motion, seconds, time, {
          state: this.state,
          tilt: this.options.tilt,
          facing,
          groundAligned: Boolean(this.options.groundAligned),
          explicitMotion: Boolean(this.options.motion),
        })
        : emptyDeformers();

      const dt = Math.max(0, Math.min(0.1, (now - (this.poseAt || now)) / 1000));
      this.poseAt = now;
      const targetSeat = motion === 'sit' ? 1 : 0;
      this.seat = animated ? this.seat + (targetSeat - this.seat) * (1 - Math.exp(-dt * 12)) : targetSeat;
      if (Math.abs(this.seat - targetSeat) < 0.001) this.seat = targetSeat;
      const seat = this.seat;
      const sitAlpha = smoothstep(0.45, 0.72, seat);
      if (seat > 0) {
        const sitP = clamp(seconds / 0.8, 0, 1);
        const plop = animated ? Math.sin(Math.PI * smoothstep(0.35, 0.92, sitP)) * (1 - smoothstep(0.92, 1, sitP)) * 0.9 : 0;
        const breathe = animated ? Math.sin((TAU * seconds) / LIMITS.breathSeconds) : 0;
        addD(d, 'body', { ty: 36 * seat - 0.8 * plop, a: -0.6 * seat, sx: 1 + 0.035 * plop, sy: 1 - 0.055 * plop });
        addD(d, 'chest', { a: 1 * seat, ty: -0.6 * seat });
        addD(d, 'head', { a: 1.2 * seat, ty: 0.5 * seat });
        addD(d, 'arm_l', { a: -34 * seat, tx: 4 * seat, ty: 1 * seat });
        addD(d, 'arm_r', { a: 34 * seat, tx: -4 * seat, ty: 1 * seat });
        addD(d, 'hair_back', { a: 1 * seat });
        addD(d, 'skirt', { a: -1.6 * seat });
        addD(d, 'leg_l', { ty: -36 * seat });
        addD(d, 'leg_r', { ty: -36 * seat });
        addD(d, 'sit_full', {
          ty: -12 * (1 - seat) - 0.8 * plop + 0.7 * breathe * seat,
          a: 0.25 * breathe * seat,
          sx: 1 + 0.035 * plop,
          sy: (1 - 0.055 * plop) * (1 + 0.004 * Math.max(0, breathe) * seat),
        });
      }

      const gaze = this.options.gaze || { x: 0, y: 0 };
      if (animated) {
        addD(d, 'head', {
          tx: facing * clamp(gaze.x * 1.4, -2, 2),
          ty: clamp(gaze.y * 1.6, -2, 2),
          a: facing * clamp(gaze.x * 2.4, -3, 3),
        });
      }

      const blinkAge = now - this.nextBlink;
      if (blinkAge > 155) this.nextBlink = now + 2700 + Math.random() * 2200;
      const blink = animated && this.expression() === 'neutral' && blinkAge >= 0 && blinkAge <= 155
        ? Math.sin(Math.PI * blinkAge / 155) : 0;

      const view = this.manifest.drawing.view;
      const viewWidth = view[2] - view[0], viewHeight = view[3] - view[1];
      const scale = Math.min(bounds.width / viewWidth, bounds.height / viewHeight);
      const originY = this.options.groundAligned
        ? bounds.height - this.manifest.drawing.feetY * scale
        : (bounds.height - viewHeight * scale) / 2 - view[1] * scale;
      context.translate((bounds.width - viewWidth * scale) / 2 - view[0] * scale, originY);
      context.scale(scale, scale);

      // Reparent leg_l & leg_r directly under body (matches installZenbotGait in 17hwliao/zebot)
      // so skirt sway never swings legs sideways.
      const parentOf = (id) => {
        if (id === 'leg_l' || id === 'leg_r') return 'body';
        return this.manifest.deformers[id]?.parent || null;
      };

      const applyDeformerChain = (id, skipSelf = false) => {
        const deformer = this.manifest.deformers[id];
        if (!deformer) return;
        const parent = parentOf(id);
        if (parent) applyDeformerChain(parent, false);
        if (skipSelf) return;
        const v = d[id];
        if (!v) return;
        const [px, py] = deformer.pivot;
        context.translate(px + v.tx, py + v.ty);
        if (v.a) context.rotate(v.a * Math.PI / 180);
        if (v.sx !== 1 || v.sy !== 1) context.scale(v.sx, v.sy);
        context.translate(-px, -py);
      };

      const headAnchorY = this.manifest.deformers.head?.pivot?.[1] ?? 94;
      const hairFreeY = headAnchorY + 64;
      const hairPivot = this.manifest.deformers.hair_back?.pivot ?? [140, 64];

      const sortedParts = this.manifest.sortedParts
        || (this.manifest.sortedParts = [...this.manifest.parts].sort((left, right) => left.z - right.z));

      for (const part of sortedParts) {
        const alpha = part.id === 'sit_full' ? sitAlpha : part.alpha * (1 - sitAlpha);
        if (alpha <= 0.001) continue;
        const texture = part.id === 'face_base'
          ? this.images.get('expression:' + this.expression()) || this.images.get(part.id)
          : this.images.get(part.id);
        if (!texture) continue;
        const smoothPart = smoothTexture(texture, part.box[2] * scale * effectiveRatioX, part.box[3] * scale * effectiveRatioY);

        context.save();
        context.globalAlpha = alpha;

        // Anchored back-hair warp (exact smoothstep curve from 17hwliao/zebot zenbot-hair.js):
        // scalp above head.pivot[1] stays locked to head; lower locks sway smoothly with zero seams.
        if (part.id === 'hair_back' && (Math.abs(d.hair_back.a) > 0.02 || Math.abs(d.hair_back.tx) > 0.02 || Math.abs(d.hair_back.ty) > 0.02)) {
          applyDeformerChain('hair_back', true);
          const [bx, by, bw, bh] = part.box;
          const strips = 18;
          const sway = d.hair_back;
          const rad = sway.a * Math.PI / 180;
          const sinA = Math.sin(rad);
          const cosA = Math.cos(rad);
          const sw = smoothPart.width, sh = smoothPart.height;
          for (let i = 0; i < strips; i++) {
            const t0 = i / strips;
            const t1 = (i + 1) / strips;
            const dy0 = by + bh * t0;
            const dy1 = by + bh * t1;
            const midY = (dy0 + dy1) * 0.5;
            const w = smoothstep(headAnchorY, hairFreeY, midY);
            const relY = midY - hairPivot[1];
            const dx = (sway.tx - relY * sinA) * w;
            const dy = (sway.ty + relY * (cosA - 1)) * w;
            const sy0 = Math.max(0, Math.floor(sh * t0) - (i > 0 ? 1 : 0));
            const sy1 = Math.min(sh, Math.ceil(sh * t1) + (i < strips - 1 ? 1 : 0));
            const shSlice = Math.max(1, sy1 - sy0);
            const padTop = i > 0 ? (sh * t0 - sy0) * (bh / sh) : 0;
            const padBot = i < strips - 1 ? (sy1 - sh * t1) * (bh / sh) : 0;
            context.drawImage(smoothPart, 0, sy0, sw, shSlice, bx + dx, dy0 - padTop + dy, bw, (dy1 - dy0) + padTop + padBot);
          }
          context.restore();
          continue;
        }

        applyDeformerChain(part.parent, false);
        context.drawImage(smoothPart, ...part.box);

        if (part.id === 'face_base' && blink > 0) {
          context.save();
          context.beginPath();
          context.rect(106, 53, 31, 26);
          context.rect(155, 53, 22, 26);
          context.clip();
          context.globalAlpha *= blink;
          const eyes = smoothTexture(this.images.get('expression:happy'), part.box[2] * scale * effectiveRatioX, part.box[3] * scale * effectiveRatioY);
          if (eyes) context.drawImage(eyes, ...part.box);
          context.restore();
        }
        if (part.id === 'sit_full' && sitAlpha > 0 && this.expression() !== 'neutral') {
          context.save();
          context.beginPath();
          context.ellipse(146, 116, 34, 24, 0, 0, TAU);
          context.clip();
          const smoothExpr = smoothTexture(this.images.get('expression:' + this.expression()), 100 * scale * effectiveRatioX, 127 * scale * effectiveRatioY);
          if (smoothExpr) context.drawImage(smoothExpr, 97, 12, 100, 127);
          context.restore();
        }
        if (part.id === 'face_base' && this.state === 'talking' && animated) {
          context.fillStyle = '#60454d';
          const open = 1 + Math.abs(Math.sin(seconds * 12)) * 2;
          context.beginPath();
          context.ellipse(140, 73, 2, open, 0, 0, TAU);
          context.fill();
        }
        context.restore();
      }
      if (animated) this.scheduleDraw(paintInterval);
    }

    dispose() {
      this.disposed = true;
      this.skinRevision++;
      this.resizeObserver.disconnect();
      this.cancelDraw();
      document.removeEventListener('visibilitychange', this.visibility);
      document.removeEventListener('zenix-visual-visibility', this.visibility);
      this.reduced.removeEventListener('change', this.media);
    }
  }

  window.ZenixZenbot = { Renderer: ZenbotRenderer, expressions, motions };
})();
