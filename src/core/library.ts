import type { LibraryChange, LibraryPlaylistMutation, LibraryProgress, LibrarySnapshot, Playlist, Track } from './types';

const EMPTY_SNAPSHOT: LibrarySnapshot = {
  tracks: [],
  roots: [],
  playlists: [],
  looseFiles: [],
};

type Listener = (snapshot: LibrarySnapshot) => void;
type ProgressListener = (progress: LibraryProgress | null) => void;

class MusicLibrary {
  private state: LibrarySnapshot = EMPTY_SNAPSHOT;
  private listeners = new Set<Listener>();
  private progressListeners = new Set<ProgressListener>();
  private initialized = false;
  private unlistenChange?: () => void;
  private unlistenProgress?: () => void;
  private tracksById = new Map<string, Track>();
  private searchableText?: string[];
  private syncPromise?: Promise<LibrarySnapshot>;
  private retiredEpochs = new Set<string>();
  private generation = 0;

  get snapshot(): LibrarySnapshot {
    return this.state;
  }

  get tracks(): Track[] {
    return this.state.tracks;
  }

  get playlists(): Playlist[] {
    return this.state.playlists;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  subscribeProgress(listener: ProgressListener): () => void {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  }

  private publish(next: LibrarySnapshot): LibrarySnapshot {
    if (next.epoch && this.retiredEpochs.has(next.epoch)) return this.state;
    if (next.epoch && next.epoch === this.state.epoch && next.revision !== undefined
      && this.state.revision !== undefined && next.revision <= this.state.revision) return this.state;
    if (this.state.epoch && next.epoch && next.epoch !== this.state.epoch) this.retiredEpochs.add(this.state.epoch);
    if (next.tracks !== this.state.tracks) {
      this.tracksById = new Map();
      for (const track of next.tracks) if (!this.tracksById.has(track.id)) this.tracksById.set(track.id, track);
      this.searchableText = undefined;
    }
    this.state = next;
    this.listeners.forEach((listener) => listener(next));
    this.progressListeners.forEach((listener) => listener(null));
    return next;
  }

  private async accept(next: LibraryChange): Promise<LibrarySnapshot> {
    const generation = this.generation;
    if (!('kind' in next)) return this.publish(next);
    if (this.retiredEpochs.has(next.epoch)) return this.state;
    if (next.epoch === this.state.epoch && this.state.revision !== undefined) {
      if (next.revision <= this.state.revision) return this.state;
      if (next.baseRevision === this.state.revision) {
        return this.publish({ ...this.state, revision: next.revision, playlists: next.playlists });
      }
    }
    const synchronized = await this.synchronize();
    if (generation !== this.generation) return this.state;
    if (synchronized.epoch === next.epoch && synchronized.revision !== undefined && next.revision > synchronized.revision) {
      if (next.baseRevision === synchronized.revision) {
        return this.publish({ ...synchronized, revision: next.revision, playlists: next.playlists });
      }
      return this.synchronize();
    }
    return synchronized;
  }

  private synchronize(): Promise<LibrarySnapshot> {
    if (this.syncPromise) return this.syncPromise;
    const bridge = window.yzqxy;
    if (!bridge) return Promise.resolve(this.state);
    const generation = this.generation;
    const pending = bridge.library.load().then(next => generation === this.generation ? this.publish(next) : this.state);
    this.syncPromise = pending;
    void pending.finally(() => { if (this.syncPromise === pending) this.syncPromise = undefined; }).catch(() => {});
    return pending;
  }

  async init(): Promise<LibrarySnapshot> {
    const bridge = window.yzqxy;
    if (!bridge) return this.state;
    if (!this.initialized) {
      this.initialized = true;
      this.unlistenChange = bridge.library.onChanged((change) => { void this.accept(change).catch(() => {}); });
      this.unlistenProgress = bridge.library.onProgress((progress) => {
        this.progressListeners.forEach((listener) => listener(progress));
      });
    }
    return this.synchronize();
  }

  dispose(): void {
    this.unlistenChange?.();
    this.unlistenProgress?.();
    this.initialized = false;
    this.generation += 1;
    this.syncPromise = undefined;
  }

  private async run(action: () => Promise<LibrarySnapshot | null>): Promise<LibrarySnapshot | null> {
    const next = await action();
    return next ? this.accept(next) : null;
  }

  async importFolder(): Promise<LibrarySnapshot | null> {
    return window.yzqxy ? this.run(() => window.yzqxy!.library.importFolder()) : null;
  }

  async addFiles(): Promise<LibrarySnapshot | null> {
    return window.yzqxy ? this.run(() => window.yzqxy!.library.addFiles()) : null;
  }

  async rescan(): Promise<LibrarySnapshot> {
    if (!window.yzqxy) return this.state;
    return this.accept(await window.yzqxy.library.rescan());
  }

  async removeRoot(path: string): Promise<LibrarySnapshot> {
    if (!window.yzqxy) return this.state;
    return this.accept(await window.yzqxy.library.removeRoot(path));
  }

  async removeFile(path: string): Promise<LibrarySnapshot> {
    if (!window.yzqxy) return this.state;
    return this.accept(await window.yzqxy.library.removeFile(path));
  }

  async createPlaylist(name: string): Promise<LibrarySnapshot> {
    if (!window.yzqxy) return this.state;
    if (window.yzqxy.library.mutatePlaylists) return this.mutatePlaylists({ action: 'create', name });
    return this.publish(await window.yzqxy.library.createPlaylist(name));
  }

  async renamePlaylist(id: string, name: string): Promise<LibrarySnapshot> {
    if (!window.yzqxy) return this.state;
    if (window.yzqxy.library.mutatePlaylists) return this.mutatePlaylists({ action: 'rename', id, name });
    return this.publish(await window.yzqxy.library.renamePlaylist(id, name));
  }

  async deletePlaylist(id: string): Promise<LibrarySnapshot> {
    if (!window.yzqxy) return this.state;
    if (window.yzqxy.library.mutatePlaylists) return this.mutatePlaylists({ action: 'delete', id });
    return this.publish(await window.yzqxy.library.deletePlaylist(id));
  }

  async setPlaylistTracks(id: string, trackIds: string[]): Promise<LibrarySnapshot> {
    if (!window.yzqxy) return this.state;
    if (window.yzqxy.library.mutatePlaylists) return this.mutatePlaylists({ action: 'setTracks', id, trackIds });
    return this.publish(await window.yzqxy.library.setPlaylistTracks(id, trackIds));
  }

  async importPlaylist(): Promise<LibrarySnapshot | null> {
    return window.yzqxy ? this.run(() => window.yzqxy!.library.importPlaylist()) : null;
  }

  async exportPlaylist(id: string): Promise<boolean> {
    return window.yzqxy ? window.yzqxy.library.exportPlaylist(id) : false;
  }

  private async mutatePlaylists(mutation: LibraryPlaylistMutation): Promise<LibrarySnapshot> {
    const bridge = window.yzqxy?.library;
    if (!bridge?.mutatePlaylists) return this.state;
    return this.accept(await bridge.mutatePlaylists(mutation));
  }

  getTrack(id: string): Track | undefined {
    return this.tracksById.get(id);
  }

  search(query: string): Track[] {
    const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return this.state.tracks;
    this.searchableText ||= this.state.tracks.map(track => `${track.title} ${track.artist} ${track.album ?? ''}`.toLocaleLowerCase());
    const searchableText = this.searchableText;
    return this.state.tracks.filter((_track, index) => terms.every(term => searchableText[index].includes(term)));
  }
}

export const library = new MusicLibrary();
