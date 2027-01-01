import type { TrackView } from '../ui/types';
import {versionPreferences} from '../features/playback/preferences';
// @ts-ignore Universal module: CommonJS in Electron, namespace side effect in Vite development.
import * as imported from './searchGroups.cjs';
type Grouping = {
  normalized(value: string): string;
  sameRecordingMetadata(a: TrackView, b: TrackView): boolean;
  scoreSearchTrack(track: TrackView, keyword: string): number;
  rankSearchGroups<T extends TrackView>(groups: T[], keyword: string): T[];
  mergeSearchGroups<T extends TrackView>(previous: T[], incoming: T[], keyword?: string): T[];
  queueForSelection<T extends TrackView>(groups: T[], selected: T): T[];
  containsTrack(group: TrackView, id?: string): boolean;
};
const direct = imported as unknown as Grouping;
const api = ((imported as { default?: Grouping }).default || (typeof direct.mergeSearchGroups === 'function' ? direct : undefined) || (globalThis as typeof globalThis & { zenixSearchGroups: Grouping }).zenixSearchGroups);
export const { normalized: normalizeSearchText, sameRecordingMetadata, scoreSearchTrack, rankSearchGroups, mergeSearchGroups, containsTrack } = api;
export function queueForSelection<T extends TrackView>(groups:T[],selected:T):T[]{const candidates=(selected.searchAlternatives?.length?selected.searchAlternatives:[selected]) as T[],preferred=versionPreferences.order(candidates,selected,versionPreferences.read())[0]||selected;return api.queueForSelection(groups,preferred);}
