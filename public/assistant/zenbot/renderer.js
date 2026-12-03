(() => {
  const expressions = ['neutral', 'happy', 'wink', 'love', 'shy', 'surprised', 'angry', 'sad', 'sleepy', 'thinking', 'smug', 'pout', 'worried', 'determined', 'flustered', 'scared', 'excited', 'cry', 'confused'];
  const motions = ['stand', 'jump', 'hop', 'look', 'turn', 'nod', 'shake', 'spin', 'sit', 'sleep', 'dizzy', 'walk', 'run', 'wave', 'bow', 'shiver', 'flap', 'dance'];
  const states = {idle: ['neutral', 'stand'], listening: ['neutral', 'look'], thinking: ['thinking', 'look'], executing: ['determined', 'nod'], success: ['happy', 'jump'], failure: ['worried', 'shake'], shy: ['shy', 'bow'], greeting: ['happy', 'wave'], cheer: ['excited', 'dance'], talking: ['happy', 'stand'], dragged: ['scared', 'shiver'], falling: ['surprised', 'stand'], landed: ['happy', 'hop'], tap: ['shy', 'nod'], pet: ['love', 'look'], sleep: ['sleepy', 'sleep'], sit: ['happy', 'sit'], wave: ['happy', 'wave']};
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
      case 'sit': value.root.y += 20; value.leg_l = {rotation: -30}; value.leg_r = {rotation: 30}; break;
      case 'sleep': value.root.rotation = 12; value.head = {rotation: 14}; break;
      case 'dizzy': value.root.rotation = wave * 10; value.head = {rotation: -wave * 10}; break;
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
      case 'dance': value.root.rotation = wave * 5; value.arm_l = {rotation: 20 + fast * 12}; value.arm_r = {rotation: -20 - fast * 12}; value.skirt = {rotation: wave * 4}; break;
    }
    return value;
  }

  class ZenbotRenderer {
    constructor(canvas, base, options = {}) {
      this.canvas = canvas;
      canvas.dataset.figure = options.figure || 'zenbot';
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
        if (this.options.figure === 'whale') {
          await this.loadWhale();
          this.loaded = true;
          if (!this.disposed) this.draw();
          return;
        }
        const manifest = await readJson(this.base + '/rig/manifest.json');
        if (manifest.parts.length !== 18) throw Error('parts');
        this.manifest = manifest;
        await Promise.all(this.manifest.parts.map(async part => this.images.set(part.id, await image(this.base + '/rig/' + part.file))));
        await this.face('neutral');
        // Warm all validated expressions without blocking the initial portrait.
        void Promise.all(expressions.map(value=>this.face(value))).catch(()=>{});
      } catch {
        this.fallback = await image(this.base + (this.options.figure === 'whale' ? '/thumbs/deepseek.png' : '/expressions/neutral.png'));
        this.options.onFallback?.();
      }
      this.loaded = true;
      if (!this.disposed) {
        if (this.fallback) this.setState(this.state, this.options);
        else this.draw();
      }
    }

    async face(expression) {
      if (this.options.figure === 'whale') return;
      const texture = await image(this.base + '/rig/expressions/' + expression + '.png');
      if (!this.disposed) this.images.set('expression:' + expression, texture);
    }

    setState(state, settings = {}) {
      if (this.state !== state || settings.motion !== this.options.motion) this.started = performance.now();
      this.state = state;
      this.options = {...this.options, ...settings};
      this.canvas.dataset.expression=this.expression();
      this.canvas.dataset.motion=motions.includes(this.options.motion)?this.options.motion:(states[this.state]||states.idle)[1];
      if (this.fallback) {
        this.visibility();
        return;
      }
      const expression = this.expression();
      if (!this.images.has('expression:' + expression)) {
        void this.face(expression).then(() => { if (!this.disposed) this.visibility(); }).catch(() => {});
      }
      if (!this.disposed && (this.manifest || this.fallback)) this.visibility();
    }

    expression() { return expressions.includes(this.options.expression) ? this.options.expression : (states[this.state] || states.idle)[0]; }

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
      if (this.disposed || !this.context || !this.loaded) return;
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
        const motion = motions.includes(this.options.motion) ? this.options.motion : (states[this.state] || states.idle)[1];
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
      const motion = motions.includes(this.options.motion) ? this.options.motion : (states[this.state] || states.idle)[1];
      const transforms = pose(motion, seconds);
      if (this.options.figure === 'whale') this.paintWhaleFace(seconds);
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
        context.translate(-deformer.pivot[0], -deformer.pivot[1]);
      };
      for (const part of this.manifest.sortedParts || (this.manifest.sortedParts = [...this.manifest.parts].sort((left, right) => left.z - right.z))) {
        context.save();
        transform(part.parent);
        const texture = part.id === 'face_base' ? this.images.get('expression:' + this.expression()) || this.images.get(part.id) : this.images.get(part.id);
        if (this.options.figure === 'whale' && (part.id.includes('_sit') !== (motion === 'sit') && (part.id.includes('_sit') || ['skirt', 'waist_bow_front'].includes(part.id)))) { context.restore(); continue; }
        context.globalAlpha = part.alpha;
        context.drawImage(texture, ...part.box);
        if (part.id === 'face_base' && this.state === 'talking' && animated) {
          context.fillStyle = '#60454d';
          context.beginPath(); context.ellipse(140, 73, 2, 1 + Math.abs(Math.sin(seconds * 12)) * 2, 0, 0, Math.PI * 2); context.fill();
        }
        context.restore();
      }
      if (animated) this.scheduleDraw(paintInterval);
    }

    async loadWhale() {
      const model = await readJson(this.base + '/model.json');
      this.whale = model;
      const pivots = model.pivots;
      const deformers = {root: {pivot: pivots.body}, body: {parent: 'root', pivot: pivots.waist}, chest: {parent: 'body', pivot: pivots.neck}, head: {parent: 'chest', pivot: pivots.head}, hair_back: {parent: 'head', pivot: pivots.neck}, arm_l: {parent: 'chest', pivot: pivots.armNear}, arm_r: {parent: 'chest', pivot: pivots.armFar}, leg_l: {parent: 'root', pivot: pivots.legBack}, leg_r: {parent: 'root', pivot: pivots.legFront}, skirt: {parent: 'root', pivot: pivots.waist}};
      const parents = {hairSway: 'hair_back', tailBend: 'root', armNear: 'arm_l', armFar: 'arm_r', legBack: 'leg_l', legFront: 'leg_r', skirt: 'skirt', skirtSit: 'skirt', body: 'chest', bangsSway: 'head', headMid: 'head', headFeat: 'head', finNear: 'head', finFar: 'head', ahoge: 'head'};
      const parts = model.parts.map(part => ({...part, parent: parents[part.parent] || 'root', alpha: 1}));
      await Promise.all(parts.map(async part => this.images.set(part.id, await image(this.base + '/tex/' + part.tex + '.png'))));
      const features = [...Object.keys(model.feat.sprites), ...['eyeL', 'eyeR'].flatMap(eye => ['lash', 'ball', 'iris', 'hl'].map(layer => eye + '_' + layer))];
      await Promise.all(features.map(async name => this.images.set(name, await image(this.base + '/feat/' + name + '.png'))));
      const face = document.createElement('canvas'); face.width = 390; face.height = 252;
      this.images.set('faceFx', face);
      parts.push({id: 'faceFx', parent: 'head', box: [103.3, 106.85, 74.1, 47.88], alpha: 1, z: 9});
      this.manifest = {parts, deformers, drawing: {view: [-12, -8, 268, 264], feetY: pivots.body[1]}};
    }

    paintWhaleFace(seconds) {
      const canvas = this.images.get('faceFx'), context = canvas.getContext('2d'), features = this.whale.feat;
      const expression = this.expression();
      const mood = ({happy:'happy',excited:'happy',love:'love',shy:'love',flustered:'surprised',surprised:'surprised',scared:'drag',worried:'drag',sleepy:'sleep',sad:'sleep',cry:'sleep',confused:'dizzy',angry:'drag',pout:'drag',determined:'neutral',smug:'happy',wink:'happy',thinking:'neutral',neutral:'neutral'})[expression]||'neutral';
      const draw = (name, rectangle, x = 0, y = 0) => { const texture = this.images.get(name); if (texture) context.drawImage(texture, rectangle[0] - 520 + x, rectangle[1] - 578 + y, rectangle[2] - rectangle[0], rectangle[3] - rectangle[1]); };
      const blink = seconds % 5.5 > 5.3;
      const mouthOpen = this.state === 'talking' && Math.sin(seconds * 12) > 0;
      const gazeX = this.options.gaze?.x || 0, gazeY = this.options.gaze?.y || 0;
      const faceKey = [expression, blink, mouthOpen, this.state === 'talking', gazeX, gazeY].join('|');
      if (this.whaleFaceKey === faceKey) return;
      this.whaleFaceKey = faceKey;
      this.metrics.faceRepaints++;
      context.clearRect(0, 0, 390, 252);
      for (const eye of ['eyeL', 'eyeR']) {
        const sprite = (blink || expression==='wink'&&eye==='eyeR' ? 'sleep' : mood) + '_' + eye;
        if (features.sprites[sprite]) draw(sprite, features.sprites[sprite]);
        else {
          const geometry = features.eyes[eye];
          draw(eye + '_ball', geometry.ball);
          context.save(); context.globalCompositeOperation = 'source-atop';
          draw(eye + '_iris', geometry.iris, gazeX * 5, gazeY * 3);
          context.restore();
          draw(eye + '_lash', geometry.lash); if (geometry.hl) draw(eye + '_hl', geometry.hl);
        }
      }
      const mouth = mouthOpen ? 'happy_mouth' : (features.sprites[mood + '_mouth'] ? mood + '_mouth' : 'neutral_mouth');
      draw(mouth, features.sprites[mouth], 0, mouth === 'happy_mouth' ? 9 : 0);
      // Adapt moods without source sprites through small facial overlays.
      context.save();context.lineWidth=7;context.lineCap='round';
      if(['angry','determined','pout','worried','thinking','smug'].includes(expression)){
        context.strokeStyle='#4c4380';const slope={angry:15,determined:9,pout:5,worried:-12,thinking:-6,smug:-3}[expression];
        for(const eye of ['eyeL','eyeR']){const b=features.eyes[eye].ball,x=(b[0]+b[2])/2-520,y=b[1]-578-12;context.beginPath();context.moveTo(x-24,y-slope);context.lineTo(x+24,y+slope);context.stroke();}
      }
      if(['shy','flustered','excited'].includes(expression)){context.fillStyle=expression==='shy'?'#f77aa888':expression==='flustered'?'#fb607699':'#ffb16b99';for(const x of [62,305]){context.beginPath();context.ellipse(x,155,28,12,0,0,Math.PI*2);context.fill();}}
      if(expression==='cry'){context.fillStyle='#78ccf3';for(const x of [82,298]){context.beginPath();context.ellipse(x,157,9,30,0,0,Math.PI*2);context.fill();}}
      if(expression==='sad'){context.strokeStyle='#5b487e';context.beginPath();context.arc(194,210,18,Math.PI,2*Math.PI);context.stroke();}
      context.restore();
    }

    dispose() {
      this.disposed = true;
      this.resizeObserver.disconnect();
      this.cancelDraw();
      document.removeEventListener('visibilitychange', this.visibility);
      document.removeEventListener('zenix-visual-visibility', this.visibility);
      this.reduced.removeEventListener('change', this.media);
    }
  }

  window.ZenixZenbot = {Renderer: ZenbotRenderer, expressions, motions};
})();
