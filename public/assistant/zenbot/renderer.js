(() => {
  const expressions = ['neutral', 'happy', 'wink', 'love', 'shy', 'surprised', 'angry', 'sad', 'sleepy', 'thinking', 'smug', 'pout', 'worried', 'determined', 'flustered', 'scared', 'excited', 'cry', 'confused'];
  const motions = ['stand', 'jump', 'hop', 'look', 'turn', 'nod', 'shake', 'spin', 'sit', 'walk', 'run', 'wave', 'bow', 'shiver', 'flap'];
  const states = {idle: ['neutral', 'stand'], listening: ['neutral', 'look'], thinking: ['thinking', 'look'], executing: ['determined', 'nod'], success: ['happy', 'jump'], failure: ['worried', 'shake'], shy: ['shy', 'bow'], greeting: ['happy', 'wave'], cheer: ['excited', 'hop'], talking: ['happy', 'stand'], dragged: ['scared', 'shiver'], falling: ['surprised', 'stand'], landed: ['happy', 'hop'], tap: ['shy', 'nod'], pet: ['love', 'look'], sleep: ['sleepy', 'sit'], dizzy: ['flustered', 'shiver'], dance: ['neutral', 'stand'], sit: ['happy', 'sit'], wave: ['happy', 'wave']};
  const texturePool = new Map();
  const manifestPool = new Map();
  const spriteFeet = new WeakMap();
  const nativeFetch = window.fetch;
  const hidden = () => document.hidden || document.documentElement?.dataset?.zenixWindowHidden === 'true';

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

  function pose(motion, seconds) {
    const wave = Math.sin(seconds * 3), fast = Math.sin(seconds * 9);
    const value = {root: {y: -Math.sin(seconds * 1.5) * 1.3}, chest: {rotation: wave * .5}, hair_back: {rotation: wave * .8}};
    switch (motion) {
      case 'jump': case 'hop': value.root.y -= Math.max(0, Math.sin(seconds * 5)) * (motion === 'jump' ? 18 : 9); break;
      case 'look': value.head = {rotation: Math.sin(seconds * 1.8) * 3}; break;
      case 'turn': value.root.rotation = Math.sin(seconds * 4) * 7; break;
      case 'nod': value.head = {rotation: Math.max(0, fast) * 7}; break;
      case 'shake': value.head = {rotation: fast * 7}; break;
      case 'spin': value.root.rotation = seconds % 1.2 / 1.2 * 360; break;
      case 'sit': value.root.y = 0; break;
      case 'walk': case 'run': {
        const stride = Math.sin(seconds * (motion === 'run' ? 12 : 7));
        value.leg_l = {rotation: stride * 13}; value.leg_r = {rotation: -stride * 13};
        value.arm_l = {rotation: -stride * 8}; value.arm_r = {rotation: stride * 8};
        value.root.y -= Math.abs(stride) * 3;
        break;
      }
      case 'wave': value.arm_r = {rotation: -65 + fast * 14}; break;
      case 'bow': value.body = {rotation: Math.max(0, wave) * 14}; value.head = {rotation: Math.max(0, wave) * 9}; break;
      case 'shiver': value.root.x = Math.sin(seconds * 35) * 2; break;
      case 'flap': value.arm_l = {rotation: 30 + fast * 20}; value.arm_r = {rotation: -30 - fast * 20}; break;
    }
    return value;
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
      this.state = 'idle';
      this.disposed = false;
      this.frameInterval = Math.max(16, Math.min(1000, Number(options.frameInterval) || 1000 / 30));
      this.lastPaintAt = 0;
      this.timer = undefined;
      this.metrics = {paintedFrames: 0, skippedFrames: 0, faceRepaints: 0};
      this.context = canvas.getContext('2d');
      this.reduced = matchMedia('(prefers-reduced-motion:reduce)');
      this.visibility = () => { this.cancelDraw(); if (!hidden()) this.draw(); };
      this.media = () => this.visibility();
      document.addEventListener('visibilitychange', this.visibility);
      document.addEventListener('zenix-visual-visibility', this.visibility);
      this.reduced.addEventListener('change', this.media);
      this.resizeObserver = new ResizeObserver(() => {this.bounds = {width:canvas.clientWidth,height:canvas.clientHeight};this.visibility();});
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
      if (key === this.skinKey) {if (this.pendingSkinKey && this.pendingSkinKey !== key) {this.skinRevision++;this.pendingSkinKey=undefined;this.pendingSkin=undefined;}return;}
      if (key === this.pendingSkinKey) return this.pendingSkin;
      const revision = ++this.skinRevision;
      this.pendingSkinKey = key;
      const base = this.base + '/rig/' + target.dir;
      this.pendingSkin = (async () => {
        // Keep the old frame and texture map until the complete skin is decoded.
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
      })().finally(() => { if (revision === this.skinRevision) {this.pendingSkinKey = undefined;this.pendingSkin = undefined;} });
      return this.pendingSkin;
    }

    async face(expression) {
      // All expression textures participate in the same atomic skin load.
      return this.images.get('expression:' + expression);
    }

    motion() {
      const requested = this.options.motion;
      // Only the compatibility boundary understands retired external actions.
      if (requested === 'sleep') return 'sit';
      if (requested === 'dizzy') return 'shiver';
      if (requested === 'dance') return 'stand';
      return motions.includes(requested) ? requested : (states[this.state] || states.idle)[1];
    }

    setState(state, settings = {}) {
      if (this.state !== state || settings.motion !== this.options.motion) this.started = performance.now();
      this.state = state;
      this.options = {...this.options, ...settings};
      this.canvas.dataset.expression=this.expression();
      this.canvas.dataset.motion=this.motion();
      if (this.manifest && (settings.scheme !== undefined || settings.outfit !== undefined)) void this.setSkin(this.options.scheme, this.options.outfit).catch(() => {});
      if (this.fallback) {
        this.visibility();
        return;
      }
      if (!this.disposed && (this.manifest || this.fallback)) this.visibility();
    }

    expression() { if (this.options.motion === 'sleep') return 'sleepy'; if (this.options.motion === 'dizzy') return 'flustered'; return expressions.includes(this.options.expression) ? this.options.expression : (states[this.state] || states.idle)[0]; }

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
      if (animated && !force && now - this.lastPaintAt + .000001 < paintInterval) {
        this.metrics.skippedFrames++;
        this.scheduleDraw(paintInterval);
        return;
      }
      this.metrics.paintedFrames++;
      if (animated) this.lastPaintAt = force ? now : this.lastPaintAt + Math.floor((now - this.lastPaintAt + .000001) / paintInterval) * paintInterval;
      const pixelRatio = Math.min(2, devicePixelRatio || 1);
      const bounds = this.bounds || {width: this.canvas.clientWidth, height: this.canvas.clientHeight};
      if (!bounds.width || !bounds.height) return;
      const width = Math.round(bounds.width * pixelRatio), height = Math.round(bounds.height * pixelRatio);
      if (this.canvas.width !== width) this.canvas.width = width;
      if (this.canvas.height !== height) this.canvas.height = height;
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      context.clearRect(0, 0, bounds.width, bounds.height);
      if (this.options.direction === -1) { context.translate(bounds.width, 0); context.scale(-1, 1); }
      if (this.fallback) {
        const scale = Math.min(bounds.width / this.fallback.width, bounds.height / this.fallback.height);
        const seconds = animated ? (now - this.started) / 1000 : 0;
        const motion = this.motion();
        const transform = pose(motion, seconds);
        const centerY = this.options.groundAligned ? bounds.height - (spriteFoot(this.fallback) - this.fallback.height / 2) * scale : bounds.height / 2;
        context.translate(bounds.width / 2 + (transform.root.x || 0), centerY + (transform.root.y || 0));
        context.rotate(((transform.root.rotation || 0) + (transform.head?.rotation || 0) * .3) * Math.PI / 180);
        context.drawImage(this.fallback, -this.fallback.width * scale / 2, -this.fallback.height * scale / 2, this.fallback.width * scale, this.fallback.height * scale);
        this.canvas.dataset.renderer = 'sprite';
        if (animated) this.scheduleDraw(paintInterval);
        return;
      }
      if (!this.manifest) return;
      this.canvas.dataset.renderer = 'rig';
      const seconds = animated ? (now - this.started) / 1000 : 0;
      const motion = this.motion();
      const transforms = pose(motion, seconds);
      const dt = Math.max(0, Math.min(.1, (now - (this.poseAt || now)) / 1000));
      this.poseAt = now;
      const targetSeat = motion === 'sit' ? 1 : 0;
      this.seat = animated ? this.seat + (targetSeat - this.seat) * (1 - Math.exp(-dt * 12)) : targetSeat;
      if (Math.abs(this.seat - targetSeat) < .001) this.seat = targetSeat;
      const seat = this.seat, mix = Math.max(0, Math.min(1, (seat - .45) / .27));
      const sitAlpha = mix * mix * (3 - 2 * mix);
      // Source seated base: lower the hips and fold the hands; never splay legs.
      transforms.body = {...transforms.body,y:(transforms.body?.y || 0) + 36 * seat,rotation:(transforms.body?.rotation || 0) - .6 * seat};
      transforms.chest.y = -.6 * seat;
      transforms.arm_l = {...transforms.arm_l,rotation:(transforms.arm_l?.rotation || 0) - 34 * seat,x:4 * seat,y:seat};
      transforms.arm_r = {...transforms.arm_r,rotation:(transforms.arm_r?.rotation || 0) + 34 * seat,x:-4 * seat,y:seat};
      transforms.leg_l = {...transforms.leg_l,y:-36 * seat};
      transforms.leg_r = {...transforms.leg_r,y:-36 * seat};
      transforms.sit_full = {y:-12 * (1 - seat),scaleY:1 + Math.sin(seconds * Math.PI * 2 / 4.2) * .004 * seat};
      if (seat > 0) transforms.root.y = 0;
      if (this.state === 'dragged') transforms.root.rotation = this.options.tilt || 0;
      const gaze = this.options.gaze || {x: 0, y: 0};
      transforms.head = {...transforms.head, rotation: (transforms.head?.rotation || 0) + Math.max(-3, Math.min(3, gaze.x * 3))};
      const view = this.manifest.drawing.view;
      const viewWidth = view[2] - view[0], viewHeight = view[3] - view[1];
      const scale = Math.min(bounds.width / viewWidth, bounds.height / viewHeight);
      const originY = this.options.groundAligned ? bounds.height - this.manifest.drawing.feetY * scale : (bounds.height - viewHeight * scale) / 2 - view[1] * scale;
      context.translate((bounds.width - viewWidth * scale) / 2 - view[0] * scale, originY);
      context.scale(scale, scale);
      const transform = id => {
        const deformer = this.manifest.deformers[id];
        if (!deformer) return;
        if (deformer.parent) transform(deformer.parent);
        const value = transforms[id] || {};
        context.translate(deformer.pivot[0] + (value.x || 0), deformer.pivot[1] + (value.y || 0));
        context.rotate((value.rotation || 0) * Math.PI / 180);
        context.scale(value.scaleX || 1, value.scaleY || 1);
        context.translate(-deformer.pivot[0], -deformer.pivot[1]);
      };
      for (const part of this.manifest.sortedParts || (this.manifest.sortedParts = [...this.manifest.parts].sort((left, right) => left.z - right.z))) {
        context.save();
        transform(part.parent);
        const texture = part.id === 'face_base' ? this.images.get('expression:' + this.expression()) || this.images.get(part.id) : this.images.get(part.id);
        context.globalAlpha = part.id === 'sit_full' ? sitAlpha : part.alpha * (1 - sitAlpha);
        if (!context.globalAlpha) {context.restore();continue;}
        context.drawImage(texture, ...part.box);
        if (part.id === 'sit_full' && sitAlpha > 0 && this.expression() !== 'neutral') {
          // Expression texture cropped onto the calibrated seated face, below bangs.
          context.save();context.beginPath();context.ellipse(146,116,34,24,0,0,Math.PI*2);context.clip();
          context.drawImage(this.images.get('expression:' + this.expression()),97,12,100,127);
          context.restore();
        }
        if (part.id === 'face_base' && this.state === 'talking' && animated) {
          context.fillStyle = '#60454d';
          context.beginPath(); context.ellipse(140, 73, 2, 1 + Math.abs(Math.sin(seconds * 12)) * 2, 0, 0, Math.PI * 2); context.fill();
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

  window.ZenixZenbot = {Renderer: ZenbotRenderer, expressions, motions};
})();
