import { motion, useReducedMotion } from 'framer-motion';
import { Heart, Sparkles, Star } from 'lucide-react';

// Uses the existing MIT Motion spring animation and ISC Lucide icon assets.
export default function SaveFeedback({ kinds }: { kinds: ('liked' | 'favorites')[] }) {
  const reduced = useReducedMotion();
  const triple = kinds.length === 2;
  return <div className={`song-save-feedback${triple ? ' is-triple' : ''}`} role="status" aria-label={triple ? '一键三连：已加入喜欢和收藏' : '歌曲已保存'}>
    <motion.div className="save-halo" initial={{ scale: reduced ? 1 : .3, opacity: .85 }} animate={{ scale: reduced ? 1 : 2.35, opacity: 0 }} transition={{ duration: .68 }} />
    <motion.div className="save-symbols" initial={{ scale: reduced ? 1 : .2, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 400, damping: 14 }}>
      {kinds.includes('liked') && <Heart className="liked" fill="currentColor" />}
      {kinds.includes('favorites') && <Star className="favorites" fill="currentColor" />}
      {triple && <Sparkles className="triple-spark" />}
    </motion.div>
    {!reduced && Array.from({ length: triple ? 8 : 6 }, (_, i) => { const angle = i * Math.PI / (triple ? 4 : 3); return <motion.i key={i} initial={{ x: 0, y: 0, opacity: 1, scale: .35 }} animate={{ x: Math.cos(angle) * 95, y: Math.sin(angle) * 95, opacity: 0, scale: 1 }} transition={{ duration: .72 }} />; })}
    <span>{triple ? '一键三连 · 已加入喜欢和收藏' : kinds[0] === 'liked' ? '已加入喜欢' : '已加入收藏'}</span>
  </div>;
}
