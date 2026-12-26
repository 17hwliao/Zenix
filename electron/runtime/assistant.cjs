const fs = require('node:fs/promises');
const path = require('node:path');
const schemes = ['aurora','crimson','claude','qwen','minimax','harness','chatgpt'];
const scheme = value => schemes.includes(value) ? value : 'aurora';
const {AssistantSpeech} = require('./assistant-speech.cjs');

class Assistant {
  constructor({folder}) {
    this.folder = folder;
    this.writes = Promise.resolve();
    this.speech = new AssistantSpeech();
    this.figure = {schemaVersion: 2, id: 'zenbot', scheme: 'aurora', outfit: 'default', scale: 0.7, wandering: true};
    this.settings = {locked: false, reduced: false, motion: 'full', hidden: false};
    this.karaokeVoiceLocked = false;
  }

  async loadFigure() {
    try {
      const value = JSON.parse(await fs.readFile(path.join(this.folder, 'assistant-figure.v1.json'), 'utf8'));
      if (!['xingyin', 'zenbot', 'whale'].includes(value.id) || !Number.isFinite(value.scale) || value.scale < 0.45 || value.scale > 1.25) throw Error('invalid');
      this.figure = {
        schemaVersion: 2,
        id: 'zenbot',
        scheme: scheme(value.scheme),
        outfit: 'default',
        scale: value.scale,
        wandering: value.schemaVersion === 2 ? value.wandering !== false : true,
      };
      if (value.schemaVersion !== 2 || value.id !== 'zenbot' || value.scheme !== this.figure.scheme || value.outfit !== 'default') await this.saveFigure();
    } catch (error) {
      if (error.code !== 'ENOENT') this.figureError = '形象设置无法读取，已保留原文件';
    }
  }

  saveFigure() {
    const value = JSON.stringify(this.figure);
    this.figureWrites ||= Promise.resolve();
    const operation = this.figureWrites.then(async () => {
      if (this.figureError) throw Error(this.figureError);
      const file = path.join(this.folder, 'assistant-figure.v1.json');
      const temporary = file + '.tmp';
      await fs.mkdir(this.folder, {recursive: true});
      await fs.writeFile(temporary, value, {mode: 0o600});
      await fs.rename(temporary, file);
    });
    this.figureWrites = operation.catch(() => {});
    return operation;
  }

  async load() {
    await this.loadFigure();
  }

  invoke(args) {
    if (args?.action === 'karaokeVoiceLock') {
      this.karaokeVoiceLocked = args.active === true;
      return Promise.resolve(true);
    }
    if (this.karaokeVoiceLocked && args?.action === 'speechRecognize') {
      return Promise.reject(Error('离开 K 歌房间后即可使用语音'));
    }
    if (['speechSynthesize', 'speechSynthesisCancel'].includes(args?.action)) {
      this.voice ||= new (require('./assistant-voice.cjs').AssistantVoice)();
      return args.action === 'speechSynthesize' ? this.voice.synthesize(args) : Promise.resolve(this.voice.cancel(args));
    }
    if (['speechRecognize', 'speechCapabilities'].includes(args?.action)) return this.speech.request(args);
    if (args?.action === 'speechCancel') return Promise.resolve(this.speech.cancel(args.token));
    if (args?.action === 'feedback') {
      this.feedbackState = String(args.state || 'idle');
      return Promise.resolve(true);
    }
    const operation = this.writes.then(() => this.perform(args));
    this.writes = operation.catch(() => {});
    return operation;
  }

  async perform(args) {
    switch (args?.action) {
      case 'figure': {
        if (!['zenbot', 'xingyin'].includes(args.figure) || !Number.isFinite(args.scale) || args.scale < 0.45 || args.scale > 1.25) {
          throw Error('形象参数无效');
        }
        const previous = this.figure;
        this.figure = {
          schemaVersion: 2,
          id: 'zenbot',
          scheme: args.scheme === undefined ? previous.scheme : scheme(args.scheme),
          outfit: 'default',
          scale: args.scale,
          wandering: typeof args.wandering === 'boolean' ? args.wandering : previous.wandering !== false,
        };
        try {
          await this.saveFigure();
        } catch (error) {
          this.figure = previous;
          throw error;
        }
        return this.figure;
      }
      case 'state':
        return {enabled: false, skin: null, figure: this.figure, error: this.figureError || ''};
      case 'pet':
        return {enabled: false};
      case 'configure': {
        const next = {...this.settings};
        for (const key of ['locked', 'reduced', 'hidden']) {
          if (typeof args[key] === 'boolean') next[key] = args[key];
        }
        if (['full', 'light', 'reduced'].includes(args.motion)) next.motion = args.motion;
        this.settings = next;
        return {enabled: false};
      }
      default:
        throw Error('未知助手操作');
    }
  }

  update(value = {}) {
    if (['full', 'light', 'reduced'].includes(value.motion)) this.settings.motion = value.motion;
  }

  close() {
    this.voice?.close();
    this.speech.close();
  }
}

module.exports = {Assistant};
