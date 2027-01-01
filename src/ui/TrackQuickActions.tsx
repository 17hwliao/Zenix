import {playableTrack} from './types';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Heart, ListPlus, Sparkles, Star, X } from 'lucide-react';
import type { PersonalState } from '../core/types';
import type { TrackView } from './types';
import { useTripleLike } from './useTripleLike';
import './TrackQuickActions.css';

type Props = {
  track: TrackView;
  personal: PersonalState;
  onToggleSaved?: (kind: 'liked' | 'favorites', track: TrackView) => void;
  onAddToPlaylist?: (id: string, track: TrackView) => void;
  onCreatePlaylist?: (name: string, track: TrackView) => void;
  compact?: boolean;
};

const TRIPLE_PARTICLES = Array.from({ length: 8 }, (_, index) => {
  const angle = (index * Math.PI) / 4;
  return { id: index, dx: `${Math.round(Math.cos(angle) * 76)}px`, dy: `${Math.round(Math.sin(angle) * 76)}px` };
});

export default function TrackQuickActions({ track, personal, onToggleSaved, onAddToPlaylist, onCreatePlaylist, compact = false }: Props) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [placement, setPlacement] = useState({ left: 0, top: 0 });
  const [tripleFeedbackId, setTripleFeedbackId] = useState<number | null>(null);
  const feedbackTimer = useRef<number | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const liked = personal.liked.some(item => item.id === track.id);
  const favorite = personal.favorites.some(item => item.id === track.id);

  useEffect(() => () => {
    if (feedbackTimer.current !== null) window.clearTimeout(feedbackTimer.current);
  }, []);

  const triggerTripleSave = () => {
    if (!liked) onToggleSaved?.('liked', track);
    if (!favorite) onToggleSaved?.('favorites', track);
    setTripleFeedbackId(Date.now());
    if (feedbackTimer.current !== null) window.clearTimeout(feedbackTimer.current);
    feedbackTimer.current = window.setTimeout(() => {
      feedbackTimer.current = null;
      setTripleFeedbackId(null);
    }, 1150);
  };

  const triple = useTripleLike(triggerTripleSave);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (anchor.current?.contains(event.target as Node) || menu.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); } };
    const reposition = () => setOpen(false);
    const onScroll = (event: Event) => {
      if (menu.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', onScroll, true);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape, true); window.removeEventListener('resize', reposition); window.removeEventListener('scroll', onScroll, true); };
  }, [open]);

  const toggleMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!open && anchor.current) {
      const rect = anchor.current.getBoundingClientRect();
      const estimatedHeight = Math.min(264, 152 + personal.playlists.length * 37);
      const openBelow = window.innerHeight - rect.bottom >= estimatedHeight + 12;
      const top = openBelow ? rect.bottom + 6 : Math.max(12, rect.top - estimatedHeight - 6);
      setPlacement({ left: Math.max(12, Math.min(window.innerWidth - 232, rect.right - 220)), top });
    }
    setOpen(value => !value);
  };
  const create = () => {
    if (!name.trim()) return;
    onCreatePlaylist?.(name.trim(), track);
    setName('');
    setOpen(false);
  };

  return <div className={`yz-track-actions${compact ? ' is-compact' : ''}${triple.charging ? ' is-triple-charging' : ''}${triple.bursting ? ' is-triple-burst' : ''}`} onClick={event => event.stopPropagation()}>
    <button
      type="button"
      className={`yz-like-btn${liked ? ' is-on' : ''}${triple.charging ? ' is-charging' : ''}${triple.bursting ? ' is-burst' : ''}`}
      title={liked ? '取消喜欢（长按一键三连）' : '喜欢（长按一键三连）'}
      aria-label={liked ? '取消喜欢' : '喜欢'}
      aria-pressed={liked}
      {...triple.handlers}
      onClick={event => {
        event.stopPropagation();
        if (triple.consumeSuppressClick()) return;
        onToggleSaved?.('liked', track);
      }}
    >
      {triple.charging && <svg className="yz-triple-ring" viewBox="0 0 36 36" aria-hidden="true"><circle className="yz-triple-ring-track" cx="18" cy="18" r="15" /><circle className="yz-triple-ring-fill" cx="18" cy="18" r="15" /></svg>}
      <Heart size={compact ? 15 : 17} fill={liked ? 'currentColor' : 'none'} />
    </button>
    <button type="button" className={`${favorite ? 'is-on' : ''}${triple.bursting ? ' is-burst' : ''}`} title={favorite ? '取消收藏' : '收藏'} aria-label={favorite ? '取消收藏' : '收藏'} aria-pressed={favorite} onClick={event => { event.stopPropagation(); onToggleSaved?.('favorites', track); }}><Star size={compact ? 15 : 17} fill={favorite ? 'currentColor' : 'none'} /></button>
    <button ref={anchor} type="button" className={triple.bursting ? 'is-burst' : ''} title="加入歌单" aria-label="加入歌单" aria-expanded={open} onClick={toggleMenu}><ListPlus size={compact ? 16 : 18} /></button>
    {tripleFeedbackId !== null && createPortal(
      <div key={tripleFeedbackId} className="yz-triple-feedback" role="status" aria-live="polite" aria-label="一键三连：已加入喜欢和收藏">
        <span className="yz-triple-halo" aria-hidden="true" />
        <div className="yz-triple-icons" aria-hidden="true">
          <Heart className="is-heart" fill="currentColor" size={34} />
          <Star className="is-star" fill="currentColor" size={34} />
          <Sparkles className="is-spark" size={28} />
        </div>
        {TRIPLE_PARTICLES.map(particle => (
          <i key={particle.id} className="yz-triple-particle" style={{ '--dx': particle.dx, '--dy': particle.dy } as React.CSSProperties} aria-hidden="true" />
        ))}
        <span>一键三连 · 已加入喜欢和收藏</span>
      </div>,
      document.body,
    )}
    {open && createPortal(<div ref={menu} className="yz-track-actions-menu" style={placement}>
      <div className="yz-track-actions-menu-head"><strong>加入歌单</strong><button type="button" onClick={() => setOpen(false)} aria-label="关闭"><X size={15} /></button></div>
      <div className="yz-track-actions-menu-list"><button type="button" onClick={async () => {const {player}=await import('../core/player');player.playNext(playableTrack(track));setOpen(false);}}>下一首播放</button><button type="button" onClick={async () => {const {player}=await import('../core/player');player.enqueue(playableTrack(track));setOpen(false);}}>加入播放队列</button>{personal.playlists.map(list => <button type="button" key={list.id} onClick={() => { onAddToPlaylist?.(list.id, track); setOpen(false); }}>{list.name}<small>{list.tracks.length} 首</small></button>)}</div>
      <form onSubmit={event => { event.preventDefault(); create(); }}><input value={name} onChange={event => setName(event.target.value)} placeholder="新歌单名称" aria-label="新歌单名称" /><button type="submit" disabled={!name.trim()}>新建</button></form>
    </div>, document.body)}
  </div>;
}
