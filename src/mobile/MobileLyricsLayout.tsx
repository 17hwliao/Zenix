import { savePrefs, usePureLyricsPrefs } from '../features/pureLyrics/storage';

export default function MobileLyricsLayout() {
  const { mobileFullLyricsLayout } = usePureLyricsPrefs();
  return <div className="mobile-lyrics-layout" role="group" aria-label="播放页歌词方式">
    <strong>播放页歌词方式</strong>
    {(['inline', 'swipe'] as const).map(layout =>
      <button type="button" key={layout} data-layout={layout} aria-pressed={mobileFullLyricsLayout === layout}
        onClick={() => savePrefs({ mobileFullLyricsLayout: layout })}>
        {layout === 'inline' ? '显示歌词小窗（默认）' : '纯封面左滑'}
      </button>)}
    <small>{mobileFullLyricsLayout === 'inline' ? '封面下方显示三行歌词。' : '隐藏歌词小窗，放大封面。'}左滑进入纯净歌词，右滑返回封面。</small>
  </div>;
}
