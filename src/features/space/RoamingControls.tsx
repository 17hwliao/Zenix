import {useMemo, useState} from 'react';
import type {PersonalState, PlayerState} from '../../core/types';
import './space.css';
import GlassSelect from './GlassSelect';
import {rules, type SpaceState} from './state';

type Invoke = <T>(args: Record<string, unknown>) => Promise<T>;

const styles = ['日语','ACG','Vocaloid','华语流行','粤语','欧美','摇滚','民谣','电子','说唱','R&B','轻音乐','古风','爵士'];
const blocks = ['DJ|串烧','伴奏|纯音乐','翻唱|Cover','Live|现场','广场舞','喊麦','粤语','说唱','古风','儿歌'];
const keywordKey = (value: string) => [...new Set(value.split('|').map(rules.normal).filter(Boolean))].sort().join('|');

const DISCOVERY_PRESETS = [
  {label: '专注常听', value: 0},
  {label: '轻度发现', value: 0.25},
  {label: '均衡探索', value: 0.5},
  {label: '大胆发现', value: 0.8},
] as const;

function extractFavoriteArtists(personal: PersonalState): string[] {
  const scores = new Map<string, {label: string; score: number}>();
  const add = (raw: string | undefined, weight: number) => {
    for (const part of String(raw || '').split(/\s*(?:[/、&＋+]|\b(?:feat\.?|ft\.?|featuring)\b|\s[xX]\s)\s*/i)) {
      const label = part.trim();
      const key = rules.normal(label);
      if (!key || /^(未知歌手|unknown|unknownartist|variousartists|群星|本地音乐)$/.test(key)) continue;
      const existing = scores.get(key);
      if (existing) existing.score += weight;
      else scores.set(key, {label, score: weight});
    }
  };
  for (const track of personal.liked || []) add(track.artist, 4);
  for (const track of personal.favorites || []) add(track.artist, 3);
  for (const [index, entry] of (personal.history || []).slice(0, 30).entries()) {
    add(entry.track?.artist, index < 8 ? 2.5 : 1);
  }
  for (const list of personal.playlists || []) {
    for (const track of (list.tracks || []).slice(0, 30)) add(track.artist, 0.8);
  }
  return [...scores.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
    .map(item => item.label);
}

export default function RoamingControls({
  state,
  setState,
  personal,
  playback,
  busy,
  run,
  save,
  invoke,
  setMessage,
  roamingActive = false,
  onSkipCurrent,
}: {
  state: SpaceState;
  setState: (value: SpaceState) => void;
  personal: PersonalState;
  playback: PlayerState;
  busy: boolean;
  run: (work: () => Promise<unknown>) => Promise<void>;
  save: (value: SpaceState) => Promise<void>;
  invoke: Invoke;
  setMessage: (text: string) => void;
  roamingActive?: boolean;
  onSkipCurrent?: () => Promise<void> | void;
}) {
  const [artistInput, setArtistInput] = useState('');
  const [preferenceMode, setPreferenceMode] = useState<'reduce' | 'exclude'>('exclude');
  const suggestedArtists = useMemo(() => extractFavoriteArtists(personal), [personal]);
  const preferred = state.roaming.preferredArtists || [];
  const preferredKeys = useMemo(() => new Set(preferred.map(item => rules.normal(item))), [preferred]);

  const [keyword, setKeyword] = useState('');
  const blocked = state.roaming.excluded.filter(row => row.kind === 'keyword');
  const changeKeyword = (input: string, preset = false) => {
    const key = keywordKey(input);
    if (!key) return setMessage('请输入有效的屏蔽词');
    const existing = blocked.find(row => keywordKey(row.key) === key);
    if (existing && !preset) return setMessage('这个词已在屏蔽列表里');
    if (!existing && state.roaming.excluded.length >= 500) return setMessage('已达 500 条偏好上限，请先撤销部分偏好');
    const excluded = existing ? state.roaming.excluded.filter(row => row !== existing)
      : [...state.roaming.excluded, {id: crypto.randomUUID(), kind: 'keyword' as const,
          effect: 'exclude' as const, key, label: input.trim()}];
    void run(async () => {
      await save({...state, roaming: {...state.roaming, excluded}});
      if (!preset) setKeyword('');
      setMessage(existing ? '已撤销屏蔽' : '屏蔽词已生效');
    });
  };

  const togglePreferred = (label: string) => {
    const key = rules.normal(label);
    if (!key) return;
    const exists = preferredKeys.has(key);
    if (!exists && preferred.length >= 30) return setMessage('最多锁定 30 项，请先取消部分定向');
    const next = exists
      ? preferred.filter(item => rules.normal(item) !== key)
      : [...preferred, label.trim()].slice(0, 30);
    void run(async () => {
      await save({...state, roaming: {...state.roaming, preferredArtists: next}});
      setMessage(exists ? `已取消定向「${label}」` : `已锁定漫游偏好「${label}」，将优先只推相关歌曲`);
    });
  };

  const addCustomPreferred = () => {
    const label = artistInput.trim().slice(0, 80);
    const key = rules.normal(label);
    if (!key) return;
    if (preferredKeys.has(key)) {
      setArtistInput('');
      setMessage(`「${label}」已在定向列表中`);
      return;
    }
    if (preferred.length >= 30) return setMessage('最多锁定 30 项，请先取消部分定向');
    const next = [...preferred, label];
    void run(async () => {
      await save({...state, roaming: {...state.roaming, preferredArtists: next}});
      setArtistInput('');
      setMessage(`已添加漫游定向「${label}」`);
    });
  };

  const banCurrentArtistAndSkip = () => {
    const song = playback.track;
    if (!song?.artist?.trim()) return;
    const key = rules.normal(song.artist);
    if (!key) return;
    void run(async () => {
      await save({
        ...state,
        roaming: {
          ...state.roaming,
          preferredArtists: preferred.filter(item => rules.normal(item) !== key),
          excluded: [
            ...state.roaming.excluded.filter(v => !(v.kind === 'artist' && v.key === key)),
            {id: crypto.randomUUID(), kind: 'artist', effect: 'exclude', key, label: song.artist},
          ],
        },
      });
      if (roamingActive && onSkipCurrent) await onSkipCurrent();
      setMessage(`已屏蔽「${song.artist}」，后续漫游不再推荐`);
    });
  };

  return (
    <section className="roaming-controls-section">
      <h3>漫游由你决定</h3>

      <div className="roaming-control-block">
        <div className="roaming-control-head">
          <strong>指定想听的歌手 / 风格</strong>
          <small>{preferred.length ? `已锁定 ${preferred.length} 项 · 仅推相关歌曲` : '未锁定时按你的喜欢与常听推荐'}</small>
        </div>
        <strong className="roaming-sub-label">想听的风格</strong>
        <div className="roaming-chip-group" role="group" aria-label="想听的风格">
          {styles.map(label => <button type="button" className="roaming-chip" key={label} disabled={busy}
            aria-pressed={preferredKeys.has(rules.normal(label))} onClick={() => togglePreferred(label)}>{label}</button>)}
        </div>
        <small>按歌名、歌手或专辑中的关键词匹配。可多选，匹配任一项即可。</small>
        {suggestedArtists.length > 0 && <strong className="roaming-sub-label">常听歌手</strong>}
        {suggestedArtists.length > 0 && (
          <div className="roaming-chip-group" role="group" aria-label="常用歌手快捷锁定">
            {suggestedArtists.map(artist => {
              const selected = preferredKeys.has(rules.normal(artist));
              return (
                <button
                  key={artist}
                  type="button"
                  className="roaming-chip"
                  disabled={busy}
                  aria-pressed={selected}
                  onClick={() => togglePreferred(artist)}
                >
                  {selected ? '✓ ' : '+ '}{artist}
                </button>
              );
            })}
          </div>
        )}
        <div className="roaming-custom-row">
          <input
            value={artistInput}
            maxLength={80}
            disabled={busy}
            aria-label="想听的歌手或关键词" placeholder="歌手或关键词"
            onChange={event => setArtistInput(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                addCustomPreferred();
              }
            }}
          />
          <button type="button" disabled={busy || !artistInput.trim()} onClick={addCustomPreferred}>
            锁定
          </button>
        </div>
        {preferred.length > 0 && (
          <div className="roaming-active-preferred">
            {preferred.map(item => (
              <button key={item} type="button" className="roaming-chip is-locked" disabled={busy} onClick={() => togglePreferred(item)}>
                {item} ×
              </button>
            ))}
            <button
              type="button"
              className="roaming-chip is-clear"
              disabled={busy}
              onClick={() => void run(async () => {
                await save({...state, roaming: {...state.roaming, preferredArtists: []}});
                setMessage('已清空定向，恢复按听歌习惯漫游');
              })}
            >
              清空定向
            </button>
          </div>
        )}
      </div>

      <div className="roaming-control-block">
        <div className="roaming-control-head">
          <strong>屏蔽词与屏蔽风格</strong><small>已屏蔽 {blocked.length} 项</small>
        </div>
        <div className="roaming-chip-group is-block" role="group" aria-label="快捷屏蔽">
          {blocks.map(label => <button key={label} className="roaming-chip" type="button" disabled={busy}
            aria-pressed={blocked.some(row => keywordKey(row.key) === keywordKey(label))}
            onClick={() => changeKeyword(label, true)}>{label.replace('|', ' / ')}</button>)}
        </div>
        <small>歌名、歌手或专辑中包含任一词就跳过。用 | 分隔同义词。</small>
        <div className="roaming-custom-row">
          <input aria-label="自定义屏蔽词" value={keyword} maxLength={120} disabled={busy}
            placeholder="例如 混音|Remix" onChange={e => setKeyword(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); changeKeyword(keyword); }
            }}/>
          <button type="button" disabled={busy || !keywordKey(keyword)} onClick={() => changeKeyword(keyword)}>屏蔽</button>
        </div>
        {blocked.length > 0 && <div className="roaming-chip-group" aria-label="已屏蔽列表">
          {blocked.map(row => <button key={row.id} className="roaming-chip" type="button" disabled={busy}
            aria-label={'撤销屏蔽 ' + row.label} onClick={() => changeKeyword(row.key, true)}>
            {row.label}{row.effect === 'reduce' && ' · 减少'} ×
          </button>)}
        </div>}
      </div>

      <div className="roaming-control-block">
        <div className="roaming-control-head">
          <strong>推荐倾向</strong>
          <small>陌生歌手探索 {Math.round(state.roaming.discovery * 100)}%</small>
        </div>
        <div className="roaming-chip-group roaming-preset-grid" role="group" aria-label="探索倾向预设">
          {DISCOVERY_PRESETS.map(preset => {
            const active = Math.abs(state.roaming.discovery - preset.value) < 0.06;
            return (
              <button
                key={preset.label}
                type="button"
                className="roaming-chip"
                disabled={busy}
                aria-pressed={active}
                onClick={() => void run(() => save({...state, roaming: {...state.roaming, discovery: preset.value}}))}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
        <label>
          陌生歌手探索倾向 {Math.round(state.roaming.discovery * 100)}%
          <input
            type="range"
            min="0"
            max="1"
            step=".05"
            value={state.roaming.discovery}
            disabled={busy}
            onChange={e => setState({...state, roaming: {...state.roaming, discovery: Number(e.target.value)}})}
            onPointerUp={() => void run(() => save(state))}
            onKeyUp={() => void run(() => save(state))}
          />
        </label>
      </div>

      <div className="roaming-control-block">
        <GlassSelect label="候选范围" value={state.roaming.scope} disabled={busy}
          options={[{value:'all',label:'全部音源'},{value:'saved',label:'我的曲库'},{value:'playlist',label:'指定歌单'}] as const}
          onChange={scope => void run(() => save({...state, roaming: {...state.roaming, scope}}))}/>
        {state.roaming.scope === 'saved' && <small>只从喜欢、收藏与歌单中选择</small>}
        {state.roaming.scope === 'playlist' && <GlassSelect label="歌单" variant="sheet" disabled={busy}
          value={state.roaming.playlistId}
          options={[{value:'',label:personal.playlists.length ? '请选择歌单' : '还没有歌单'}, ...personal.playlists.map(v => ({value:v.id,label:v.name}))]}
          onChange={playlistId => void run(() => save({...state, roaming: {...state.roaming, playlistId}}))}/>}
        <GlassSelect label="近期同歌手避让" value={state.roaming.artistGap} disabled={busy}
          options={[0,1,2,3,5].map(value => ({value,label:value ? value + ' 位' : '关闭'}))}
          onChange={artistGap => void run(() => save({...state, roaming: {...state.roaming, artistGap}}))}/>
      </div>

      <div className="space-feature-row">
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(async () => {
            await invoke({operation: 'spaceFeatures', action: 'roaming', edit: 'reset'});
            setMessage('已清空旧推荐池，将按当前偏好重新检索歌曲');
          })}
        >
          清空旧池并按当前偏好重建推荐
        </button>
      </div>

      {playback.track && (
        <div className="roaming-control-block">
          <h4>屏蔽或减少：{playback.track.title}</h4>
          {playback.track.artist && (
            <button type="button" className="roaming-ban-btn" disabled={busy} onClick={banCurrentArtistAndSkip}>
              不再推荐「{playback.track.artist}」{roamingActive && onSkipCurrent ? '并切歌' : ''}
            </button>
          )}
          <GlassSelect label="细分处理方式" value={preferenceMode} disabled={busy}
            options={[{value:'exclude',label:'完全排除'},{value:'reduce',label:'减少出现'}] as const}
            onChange={setPreferenceMode}/>
          <div className="roaming-chip-group">
            {(['song', 'version', 'artist'] as const).map(kind => (
              <button
                key={kind}
                type="button"
                className="roaming-chip"
                disabled={busy}
                onClick={() => void run(() => {
                  const song = playback.track!;
                  const key = kind === 'song' ? rules.songKey(song) : kind === 'version' ? rules.versionKey(song) : rules.normal(song.artist);
                  return save({
                    ...state,
                    roaming: {
                      ...state.roaming,
                      excluded: [
                        ...state.roaming.excluded.filter(v => !(v.kind === kind && v.key === key)),
                        {id: crypto.randomUUID(), kind, effect: kind === 'version' ? 'exclude' : preferenceMode, key, label: kind === 'artist' ? song.artist : `${song.title} · ${song.artist}`},
                      ],
                    },
                  });
                })}
              >
                {kind === 'song' ? '减少/屏蔽这首歌' : kind === 'version' ? '排除当前版本' : '减少/屏蔽这位歌手'}
              </button>
            ))}
          </div>
        </div>
      )}

      {state.roaming.excluded.filter(row => row.kind !== 'keyword').map(row => (
        <div key={row.id} className="space-feature-row">
          <span>{row.label} · {row.effect === 'reduce' ? '减少出现' : '自动排除'} · {row.kind === 'artist' ? '歌手' : row.kind === 'version' ? '版本' : '歌曲'}</span>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => save({...state, roaming: {...state.roaming, excluded: state.roaming.excluded.filter(v => v.id !== row.id)}}))}
          >
            撤销偏好
          </button>
        </div>
      ))}
    </section>
  );
}
