import {Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent} from 'react';
import {useKaraokeFeedback as useCardHover} from '../karaoke/useKaraokeFeedback';
import {createPortal} from 'react-dom';
import {
  ArrowLeft,
  ArrowRight,
  SlidersHorizontal,
  Check,
  ChevronDown,
  ChevronUp,
  GripHorizontal,
  LayoutGrid,
  Grid3X3,
  ListMusic,
  ChartNoAxesCombined,
  Magnet,
  Maximize2,
  Moon,
  Move,
  Music2,
  Pause,
  Play,
  RotateCcw,
  Settings2,
  SkipBack,
  SkipForward,
  Sparkles,
  X,
} from 'lucide-react';
import {
  clarities,
  defaultOrder,
  goals,
  labels,
  noteBadges,
  slots,
  themes,
  type GlassClarity,
  type ListeningProps,
  type NoteBadge,
  type PlacementScope,
  type Preferences,
  type Theme,
  type Widget,
  type WidgetPlacement,
} from './types';
import {clamp, palette, useHabits, useModal, usePreferences} from './storage';
import MusicTools, {desktopTool, useSleepTimer, type ToolInvoke, type MusicToolTab} from '../../ui/MusicTools';
import PrismFlashCard from './PrismFlashCard';
import PrismCardWorkshopModal from './PrismCardWorkshopModal';
import {resolveCard} from './prismCardTypes';
import {usePrismCard} from './prismCardStorage';
import {Album, HourClock} from './HoloMusicCard';
import WrappedStoryModal from './WrappedStoryModal';
import './HomeGlassWidgets.css';

type Variant = 'desktop-island' | 'desktop-home' | 'mobile-island' | 'mobile-home';
type DragSession = {
  id: Widget;
  mode: 'move' | 'resize';
  startClientX: number;
  startClientY: number;
  startLeft: number;
  startTop: number;
  startSize: number;
  canvasW: number;
  canvasH: number;
  ratio: number;
  maxSize: number;
  z: number;
  snapGrid: boolean;
  el: HTMLElement | null;
  pointerId: number;
};

const SNAP_STEP = 12;
const RESIZE_SNAP = 8;
const MIN_CARD = 112;
const MAX_CARD = 260;

function computeDefaultPlacements(
  ids:Widget[], width:number, height:number, mobile:boolean, scale:number, portrait:boolean,
): Partial<Record<Widget, WidgetPlacement>> {
  const gap=mobile?10:16;
  const cols=Math.max(1,Math.min(ids.length,mobile||width<740?2:ids.length>=5?3:4));
  const rows=Math.ceil(ids.length/cols);
  const extra=portrait&&ids.includes('holo-card')?.5:0;
  const base=mobile?162:clamp(width*.13,152,176);
  const size=Math.floor(clamp(Math.min(base*scale,(width-gap*(cols-1))/cols,
    (height-56-gap*(rows-1))/(rows+extra)),MIN_CARD,MAX_CARD));
  const left=(width-cols*size-gap*(cols-1))/2;
  let top=(height-(rows+extra)*size-gap*(rows-1))/2;
  const result:Partial<Record<Widget,WidgetPlacement>>={};
  for(let row=0;row<rows;row++){
    const group=ids.slice(row*cols,(row+1)*cols);
    const rowHeight=size*(group.includes('holo-card')?1+extra:1);
    group.forEach((id,col)=>{
      const h=size*(id==='holo-card'?1+extra:1);
      result[id]={
        x:clamp((left+col*(size+gap))*100/Math.max(1,width-size),0,100),
        y:clamp((top+(rowHeight-h)/2)*100/Math.max(1,height-h),0,100),
        size,z:row*cols+col+1,
      };
    });
    top+=rowHeight+gap;
  }
  return result;
}

function placementToRect(p:WidgetPlacement,w:number,h:number,ratio:number){
  const maxSize=Math.max(0,Math.floor(Math.min(MAX_CARD,w,h/ratio)));
  const size=Math.min(maxSize,Math.max(MIN_CARD,p.size));
  const height=size*ratio;
  const left=Math.round(clamp(p.x,0,100)*(w-size)/100);
  const top=Math.round(clamp(p.y,0,100)*(h-height)/100);
  return {left,top,size,height,maxSize};
}

function nextTopZ(scopeMap: Partial<Record<Widget, WidgetPlacement>>): {z: number; normalized?: Partial<Record<Widget, WidgetPlacement>>} {
  const entries = Object.entries(scopeMap) as [Widget, WidgetPlacement][];
  const maxZ = entries.reduce((acc, [, p]) => Math.max(acc, p?.z ?? 0), 0);
  if (maxZ < 900) return {z: maxZ + 1};
  const sorted = entries.sort((a, b) => (a[1].z ?? 0) - (b[1].z ?? 0));
  const normalized: Partial<Record<Widget, WidgetPlacement>> = {};
  sorted.forEach(([k, v], i) => { normalized[k] = {...v, z: i + 1}; });
  return {z: sorted.length + 1, normalized};
}

const mobileTool: ToolInvoke = async args => (await import('../../mobile/native')).command('features',args);

function timerText(seconds:number) {
  if (!seconds) return '未开启';
  const parts=[Math.floor(seconds/60)%60,seconds%60];
  if (seconds>=3600) parts.unshift(Math.floor(seconds/3600));
  return parts.map(value=>String(value).padStart(2,'0')).join(':');
}

type ShortcutProps = {
  id:'sleep-timer'|'desktop-widget';
  invoke:ToolInvoke;
  platform:string;
  open:()=>void;
  paused:boolean;
};

function ToolShortcut({id,invoke,platform,open,paused}:ShortcutProps) {
  const timer=id==='sleep-timer';
  const android=platform==='Android';
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  useEffect(()=>{
    if (!notice) return;
    const timeout=window.setTimeout(()=>setNotice(''),3000);
    return ()=>window.clearTimeout(timeout);
  },[notice]);
  const available=platform!=='Windows'||!!window.yzqxy?.companion;
  const {countdown,receive}=useSleepTimer(invoke,timer && available && !paused && !busy);
  const Icon=timer?Moon:Grid3X3;
  async function run(minutes?:number) {
    if (busy) return;
    setNotice('');
    setBusy(true);
    try {
      if (timer) {
        const value=await invoke<{endsAt:number}>(minutes?{operation:'timerSet',minutes}:{operation:'timerCancel'});
        receive(value);
      } else {
        const ok=await invoke<boolean>({operation:android?'widgetPin':'widgetOpen',size:'3x3'});
        setNotice(ok===false?'请手动添加':android?'请在桌面确认':'已打开');
      }
    } catch {
      setNotice('请在应用内重试');
    } finally {
      setBusy(false);
    }
  }
  return <div className="hw-glass hw-shortcut" data-widget={id} role="group" aria-label={labels[id]}>
    <button type="button" className="hw-tool-open" onClick={open} aria-label={'打开'+labels[id]+'设置'}>
      <Icon aria-hidden/>
      <strong>{labels[id]}</strong>
      <span className="hw-tool-value" role={notice?'status':undefined}>{notice || (timer?timerText(countdown):'3×3')}</span>
    </button>
    <div className="hw-tool-actions">
      {timer && !countdown ? [15,30].map(n=>
        <button key={n} type="button" disabled={busy} aria-label={n+' 分钟'} onClick={()=>void run(n)}>{n}m</button>
      ) : <button type="button" disabled={busy} onClick={()=>void run()}>{timer?'取消':android?'添加到桌面':'打开小窗'}</button>}
    </div>
  </div>;
}

function Config({
  prefs,
  update,
  failed,
  island,
  onStartEdit,
  onResetAll,
  onStats,
  onWorkshop,
  close,
}: {
  prefs: Preferences;
  update: (v: Partial<Preferences> | ((cur: Preferences) => Preferences)) => boolean;
  failed: boolean;
  island: boolean;
  onStartEdit: () => void;
  onResetAll: () => void;
  onStats: () => void;
  onWorkshop: () => void;
  close: () => void;
}) {
  const dialog = useModal();
  const moveWidget = (id: Widget, delta: -1 | 1) => {
    update(cur => {
      const idx = cur.order.indexOf(id);
      const nextIdx = idx + delta;
      if (idx < 0 || nextIdx < 0 || nextIdx >= cur.order.length) return cur;
      const order = [...cur.order];
      [order[idx], order[nextIdx]] = [order[nextIdx], order[idx]];
      return {...cur, order};
    });
  };

  return createPortal(
    <dialog data-ui-sound="off" className="hw-config" aria-label="插件配置" ref={dialog} onCancel={close} style={palette(prefs.theme)}>
      <header>
        <strong>插件配置</strong>
        <button type="button" aria-label="关闭配置" onClick={close}><X size={18}/></button>
      </header>
      <div className="hw-cfg-scroll">
        <div className="hw-cfg-actions">
          <button type="button" data-action="open-workshop" className="is-primary" onClick={onWorkshop}>
            <SlidersHorizontal size={15}/>打开 3D 闪卡定制工坊
          </button>
          <button type="button" data-action="open-stats" onClick={onStats}>
            <ChartNoAxesCombined size={15}/>听歌统计明细与 PNG 回忆卡
          </button>
        </div>
        <section className="hw-cfg-section" data-section="layout">
          <h4>布局与外观</h4>
          <div className="hw-cfg-row">
            <span>布局模式</span>
            <div className="hw-cfg-seg" role="group" aria-label="布局模式">
              <button type="button" data-layout-mode="grid" aria-pressed={prefs.layoutMode === 'grid'} onClick={() => update({layoutMode: 'grid'})}>智能网格</button>
              <button type="button" data-layout-mode="free" aria-pressed={prefs.layoutMode === 'free'} onClick={() => update({layoutMode: 'free'})}>自由画布</button>
            </div>
          </div>
          <div className="hw-cfg-row">
            <span>拖拽对齐网格</span>
            <button type="button" role="switch" aria-checked={prefs.snapGrid} className={'hw-pill-toggle' + (prefs.snapGrid ? ' is-on' : '')} onClick={() => update({snapGrid: !prefs.snapGrid})}>
              {prefs.snapGrid ? '已开启' : '已关闭'}
            </button>
          </div>
          <div className="hw-cfg-row">
            <span>默认尺寸 · {Math.round(168 * prefs.cardScale)}px</span>
            <input type="range" aria-label="默认卡片尺寸" min={0.7} max={1.36} step={0.02} value={prefs.cardScale} onChange={e => update({cardScale: Number(e.target.value)})}/>
          </div>
          <div className="hw-cfg-row">
            <span>玻璃通透度</span>
            <div className="hw-cfg-seg" role="group" aria-label="玻璃通透度">
              {(Object.entries(clarities) as [GlassClarity, string][]).map(([id, text]) => (
                <button key={id} type="button" data-clarity-option={id} aria-pressed={prefs.clarity === id} onClick={() => update({clarity: id})}>{text}</button>
              ))}
            </div>
          </div>
          <div className="hw-cfg-actions">
            <button type="button" className="is-primary" data-action="enter-free-edit" onClick={() => { close(); onStartEdit(); }}>
              <Move size={14}/>{island ? '进入自由拖拽编辑' : '进入卡片排序编辑'}
            </button>
            <button type="button" data-action="reset-defaults" onClick={onResetAll}>
              <RotateCcw size={14}/>恢复默认布局
            </button>
          </div>
        </section>

        <section className="hw-cfg-section" data-section="widgets">
          <h4>首页插件与顺序</h4>
          <div className="hw-cfg-widget-list">
            {prefs.order.map((id, idx) => (
              <Fragment key={id}>
                <label className="hw-cfg-switch" data-cfg-widget={id}>
                  <span>{labels[id]}</span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={prefs.enabled[id]}
                    onChange={e => update(cur => ({...cur, enabled: {...cur.enabled, [id]: e.target.checked}}))}
                  />
                </label>
                <span className="hw-cfg-order">
                  <button type="button" aria-label={'上移 ' + labels[id]} disabled={idx === 0} onClick={() => moveWidget(id, -1)}><ChevronUp size={14}/></button>
                  <button type="button" aria-label={'下移 ' + labels[id]} disabled={idx === prefs.order.length - 1} onClick={() => moveWidget(id, 1)}><ChevronDown size={14}/></button>
                </span>
              </Fragment>
            ))}
          </div>
          {prefs.enabled['quick-note'] && (
            <div className="hw-cfg-note-editor">
              <div className="hw-cfg-row" style={{minHeight: 32}}>
                <span>便签徽标</span>
                <div className="hw-cfg-seg" role="group" aria-label="便签徽标">
                  {(Object.entries(noteBadges) as [NoteBadge, string][]).map(([id, text]) => (
                    <button key={id} type="button" data-note-badge={id} aria-pressed={prefs.noteBadge === id} onClick={() => update({noteBadge: id})}>{text}</button>
                  ))}
                </div>
              </div>
              <input
                data-cfg-field="note-title"
                aria-label="便签标题"
                maxLength={16}
                value={prefs.noteTitle}
                placeholder="便签标题（最多 16 字）"
                onChange={e => update({noteTitle: e.target.value})}
              />
              <input
                data-cfg-field="note-body"
                aria-label="便签内容"
                maxLength={60}
                value={prefs.noteBody}
                placeholder="写一句贴在首页的心情文案"
                onChange={e => update({noteBody: e.target.value})}
              />
            </div>
          )}
        </section>

        <section className="hw-cfg-section hw-cfg-habits" data-section="habits">
          <h4>听歌习惯与人格</h4>
          <label>每日目标<select data-cfg-field="goal" value={prefs.goal} onChange={e => update({goal: Number(e.target.value)})}>{goals.map(n => <option key={n} value={n}>{n} 分钟</option>)}</select></label>
          <label>偏好时段<select data-cfg-field="preferred" value={prefs.preferred} onChange={e => update({preferred: e.target.value})}>{['随心', ...slots].map(s => <option key={s}>{s}</option>)}</select></label>
          <label>全息风格<select data-cfg-field="theme" value={prefs.theme} onChange={e => update({theme: e.target.value as Theme})}>{Object.entries(themes).map(([id, [label]]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <label>签名<input data-cfg-field="signature" maxLength={32} value={prefs.signature} placeholder="写一句你的听歌心情" onChange={e => update({signature: e.target.value})}/></label>
        </section>
      </div>
      <small role="status">{failed ? '本机存储不可用，更改仅本次生效' : '更改自动保存在此设备上'}</small>
    </dialog>,
    document.body,
  );
}

// Observe actual occupied bands, including expanded capsules and late-mounted
// medals. The scroll port only shrinks while an obstacle is present.
function useSafeArea(island: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || !island) return;
    const selector = '.zenix-island-ambient,.m-island-ambient,.fx-shelf,.assistant-corner-character,.mobile-mini,.mobile-nav,.mobile-toast,.mobile-source-status';
    let frame = 0;
    function measure() {
      frame = 0;
      let occupied = 0;
      for (const node of document.querySelectorAll(selector)) {
        const r = node.getBoundingClientRect();
        if (r.height && r.width && r.bottom > 0 && r.left < innerWidth && r.right > 0 && getComputedStyle(node).visibility !== 'hidden') {
          occupied = Math.max(occupied, innerHeight - r.top + 10);
        }
      }
      root!.style.setProperty('--occupied', Math.ceil(occupied) + 'px');
    }
    function schedule() { if (!frame) frame = requestAnimationFrame(measure); }
    const size = new ResizeObserver(schedule);
    function bind() {
      size.disconnect();
      document.querySelectorAll(selector).forEach(el => size.observe(el));
      schedule();
    }
    const changes = new MutationObserver(events => {
      if (events.some(e => [...e.addedNodes, ...e.removedNodes].some(n => n instanceof Element && (n.matches(selector) || n.querySelector(selector))))) bind();
      else if (events.some(e => e.target instanceof Element && e.target.matches(selector + ',.assistant-corner-layer'))) schedule();
    });
    changes.observe(document.body, {childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'style', 'class', 'data-expanded']});
    window.addEventListener('resize', schedule);
    bind();
    measure();
    return () => {
      changes.disconnect();
      size.disconnect();
      window.removeEventListener('resize', schedule);
      cancelAnimationFrame(frame);
    };
  }, [island]);
  return ref;
}

export default function HomeGlassWidgets(props: ListeningProps & {variant: Variant}) {
  const {variant, currentTrack, playing = false, onPlay, onTogglePlay, onPrevious, onNext} = props;
  const {prefs, update, failed} = usePreferences();
  const [config, configure] = useState(false);
  const [workshop,setWorkshop]=useState(false);
  const prism=usePrismCard(prefs.theme);
  const [story, open] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<{id: Widget; placement: WidgetPlacement; mode: 'move' | 'resize'} | null>(null);
  const [dragOverId, setDragOverId] = useState<Widget | null>(null);
  const dragCleanup=useRef<(()=>void)|null>(null);
  useEffect(()=>{
    if(!editing)setDraft(null);
    return ()=>dragCleanup.current?.();
  },[editing]);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasSize, setCanvasSize] = useState(() => ({
    width: Math.max(260, typeof window !== 'undefined' ? window.innerWidth - 20 : 800),
    height: Math.max(220, typeof window !== 'undefined' ? window.innerHeight - 280 : 480),
  }));

  const data = useHabits(props, prefs.goal, 'month');
  const mobile = variant.startsWith('mobile');
  const [tool,setTool]=useState<MusicToolTab | null>(null);
  const invoke=mobile?mobileTool:desktopTool;
  const platform=mobile?'Android':'Windows';
  const island = variant.endsWith('island');
  const scope: PlacementScope = mobile ? 'mobile' : 'desktop';
  const freeMode = island && prefs.layoutMode === 'free';
  const portrait=prism.cardAspect==='2:3'||(prism.cardAspect==='auto'&&freeMode);
  const ratioFor=(id:Widget)=>id==='holo-card'&&portrait?1.5:1;
  const hasTools=prefs.enabled['sleep-timer']||prefs.enabled['desktop-widget']||prefs.enabled['playlist-share'];
  const ref = useSafeArea(island&&(!freeMode||hasTools));
  useCardHover(ref);

  const enabledIds = prefs.order.filter(id => prefs.enabled[id]);
  const count = enabledIds.length;
  // A scrollable canvas keeps the minimum card size even when all nine are enabled.
  const columns=mobile||canvasSize.width<740?2:count>=5?3:4;
  const rows=Math.ceil(count/columns);
  const canvasMinHeight=hasTools
    ? 56+(rows+(portrait&&prefs.enabled['holo-card']?.5:0))*MIN_CARD+(rows-1)*(mobile?10:16)
    : undefined;
  const favorite = data.tracks[0];
  const song = favorite?.track || currentTrack;
  const npSong = currentTrack || favorite?.track || props.tracks?.[0];

  useLayoutEffect(() => {
    const el = canvasRef.current;
    if (!freeMode || !el) return;
    const sync = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setCanvasSize(prev => (Math.abs(prev.width - r.width) < 1 && Math.abs(prev.height - r.height) < 1 ? prev : {width: r.width, height: r.height}));
      }
    };
    const obs = new ResizeObserver(sync);
    obs.observe(el);
    window.addEventListener('resize', sync);
    sync();
    return () => {
      obs.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, [freeMode]);

  useEffect(() => {
    if (!editing || config || story || workshop || tool) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setEditing(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [editing, config, story, workshop, tool]);

  useEffect(() => {
    if (!freeMode && island && editing) setEditing(false);
  }, [freeMode, island, editing]);

  const fallbackPlacements = computeDefaultPlacements(enabledIds, canvasSize.width, canvasSize.height, mobile, prefs.cardScale, portrait);
  const scopePlacements = prefs.placements[scope] || {};

  function getPlacement(id: Widget): WidgetPlacement {
    if (draft && draft.id === id) return draft.placement;
    return scopePlacements[id] || fallbackPlacements[id] || {x: 50, y: 50, size: mobile ? 148 : 168, z: 1};
  }

  function enterEditMode() {
    if (island) {
      if (prefs.layoutMode !== 'free') update({layoutMode:'free'});
      setEditing(true);
    } else {
      setEditing(v => !v);
    }
  }

  function resetFreePositions() {
    if (island) {
      update(cur => ({
        ...cur,
        placements: {...cur.placements, [scope]: {}},
      }));
    } else {
      update(cur => ({...cur, order: [...defaultOrder], cardScale: 1}));
    }
  }

  function resetAllDefaults() {
    setEditing(false);
    update(cur => ({
      ...cur,
      order: [...defaultOrder],
      layoutMode: 'grid',
      snapGrid: true,
      cardScale: 1,
      clarity: 'balanced',
      placements: {desktop: {}, mobile: {}},
    }));
  }

  function moveOrder(id: Widget, delta: -1 | 1) {
    update(cur => {
      const enabledOnly = cur.order.filter(w => cur.enabled[w]);
      const pos = enabledOnly.indexOf(id);
      const targetPos = pos + delta;
      if (pos < 0 || targetPos < 0 || targetPos >= enabledOnly.length) return cur;
      const otherId = enabledOnly[targetPos];
      const order = [...cur.order];
      const a = order.indexOf(id);
      const b = order.indexOf(otherId);
      [order[a], order[b]] = [order[b], order[a]];
      return {...cur, order};
    });
  }

  function reorderTo(sourceId: Widget, targetId: Widget) {
    if (sourceId === targetId) return;
    update(cur => {
      const order = [...cur.order];
      const from = order.indexOf(sourceId);
      const to = order.indexOf(targetId);
      if (from < 0 || to < 0) return cur;
      order.splice(from, 1);
      order.splice(to, 0, sourceId);
      return {...cur, order};
    });
  }

  function startFreePointer(id: Widget, mode: 'move' | 'resize', e: ReactPointerEvent<HTMLElement>) {
    if (!editing || dragCleanup.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (mode === 'move' && (e.target as Element).closest('.hw-item-chrome')) return;
    e.preventDefault();
    e.stopPropagation();

    const canvas = canvasRef.current;
    const rect = canvas?.getBoundingClientRect();
    const canvasW = rect && rect.width > 0 ? rect.width : canvasSize.width;
    const canvasH = rect && rect.height > 0 ? rect.height : canvasSize.height;
    const current = getPlacement(id);
    const ratio=ratioFor(id);
    const box = placementToRect(current, canvasW, canvasH, ratio);
    const {z, normalized} = nextTopZ({...fallbackPlacements,...scopePlacements});
    if (normalized) {
      update(cur => ({...cur, placements: {...cur.placements, [scope]: normalized}}));
    }

    const hostEl = e.currentTarget as HTMLElement;
    if (mode === 'move') hostEl.focus({preventScroll: true});
    try { hostEl.setPointerCapture(e.pointerId); } catch {}

    const initialPlacement: WidgetPlacement = {
      x: current.x,
      y: current.y,
      size: box.size,
      z,
    };
    const session: DragSession = {
      id,
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startLeft: box.left,
      startTop: box.top,
      startSize: box.size,
      canvasW,
      canvasH,
      ratio, maxSize: box.maxSize,
      z,
      snapGrid: prefs.snapGrid,
      el: hostEl,
      pointerId: e.pointerId,
    };
    let latest=initialPlacement;
    const preview=(placement:WidgetPlacement)=>{
      latest=placement;
      setDraft({id,mode,placement});
    };
    preview(latest);
    const onMove = (ev: PointerEvent) => {
      const s=session;
      if(ev.pointerId!==s.pointerId)return;
      const dx = ev.clientX - s.startClientX;
      const dy = ev.clientY - s.startClientY;
      if (s.mode === 'move') {
        const availW = Math.max(0, s.canvasW - s.startSize);
        const availH = Math.max(0, s.canvasH - s.startSize*s.ratio);
        const rawLeft = clamp(s.startLeft + dx, 0, availW);
        const rawTop = clamp(s.startTop + dy, 0, availH);
        const left = s.snapGrid && rawLeft<availW ? clamp(Math.round(rawLeft / SNAP_STEP) * SNAP_STEP, 0, availW) : rawLeft;
        const top = s.snapGrid && rawTop<availH ? clamp(Math.round(rawTop / SNAP_STEP) * SNAP_STEP, 0, availH) : rawTop;
        const nextX = availW > 0 ? Math.round((left / availW) * 10000) / 100 : 0;
        const nextY = availH > 0 ? Math.round((top / availH) * 10000) / 100 : 0;
        preview({x: nextX, y: nextY, size: s.startSize, z: s.z});
      } else {
        const delta = Math.abs(dx) >= Math.abs(dy/s.ratio) ? dx : dy/s.ratio;
        const rawSize = clamp(s.startSize + delta, MIN_CARD, s.maxSize);
        const size = s.snapGrid ? clamp(Math.round(rawSize / RESIZE_SNAP) * RESIZE_SNAP, MIN_CARD, s.maxSize) : Math.round(rawSize);
        const availW = Math.max(0, s.canvasW - size);
        const availH = Math.max(0, s.canvasH - size*s.ratio);
        const clampedLeft = clamp(s.startLeft, 0, availW);
        const clampedTop = clamp(s.startTop, 0, availH);
        const nextX = availW > 0 ? Math.round((clampedLeft / availW) * 10000) / 100 : 0;
        const nextY = availH > 0 ? Math.round((clampedTop / availH) * 10000) / 100 : 0;
        preview({x: nextX, y: nextY, size, z: s.z});
      }
    };

    const cleanup=()=>{
      dragCleanup.current=null;
      window.removeEventListener('pointermove',onMove);
      window.removeEventListener('pointerup',onEnd);
      window.removeEventListener('pointercancel',onEnd);
      window.removeEventListener('blur',onEnd);
      try{hostEl.releasePointerCapture(session.pointerId);}catch{}
    };
    const onEnd=(ev:Event)=>{
      if(ev instanceof PointerEvent && ev.pointerId!==session.pointerId)return;
      cleanup();
      setDraft(null);
      if(ev.type==='pointerup')update(cur=>({...cur,placements:{
        ...cur.placements,[scope]:{...cur.placements[scope],[id]:latest},
      }}));
    };
    dragCleanup.current=cleanup;
    window.addEventListener('blur',onEnd);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  }

  function startClassicReorder(id: Widget, e: ReactPointerEvent<HTMLDivElement>) {
    if (!editing || island) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as Element).closest('.hw-item-chrome')) return;
    e.preventDefault();
    let hovered: Widget | null = null;
    const onMove = (ev: PointerEvent) => {
      const hit = document.elementsFromPoint(ev.clientX, ev.clientY)
        .find(node => node instanceof HTMLElement && node.dataset.editWidget && node.dataset.editWidget !== id) as HTMLElement | undefined;
      hovered = (hit?.dataset.editWidget as Widget | undefined) || null;
      setDragOverId(hovered);
    };
    const onEnd = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      setDragOverId(null);
      if (hovered && hovered !== id) reorderTo(id, hovered);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  }

  function onFreeItemKeyDown(id: Widget, e: KeyboardEvent<HTMLDivElement>) {
    if (!editing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      setEditing(false);
      return;
    }
    const current = getPlacement(id);
    const maxSize = Math.min(MAX_CARD, Math.max(MIN_CARD, Math.floor(Math.min(canvasSize.width, canvasSize.height/ratioFor(id)))));
    let patch: Partial<WidgetPlacement> | null = null;
    if (e.key === 'ArrowLeft') patch = {x: clamp(Math.round((current.x - 2) * 100) / 100, 0, 100)};
    else if (e.key === 'ArrowRight') patch = {x: clamp(Math.round((current.x + 2) * 100) / 100, 0, 100)};
    else if (e.key === 'ArrowUp') patch = {y: clamp(Math.round((current.y - 2) * 100) / 100, 0, 100)};
    else if (e.key === 'ArrowDown') patch = {y: clamp(Math.round((current.y + 2) * 100) / 100, 0, 100)};
    else if (e.key === '+' || e.key === '=') patch = {size: clamp(current.size + 12, MIN_CARD, maxSize)};
    else if (e.key === '-' || e.key === '_') patch = {size: clamp(current.size - 12, MIN_CARD, maxSize)};
    if (!patch) return;
    e.preventDefault();
    e.stopPropagation();
    update(cur => ({
      ...cur,
      placements: {
        ...cur.placements,
        [scope]: {
          ...(cur.placements[scope] || {}),
          [id]: {...current, ...patch},
        },
      },
    }));
  }

  function renderWidget(id: Widget) {
    if (id === 'holo-card') {
      return <PrismFlashCard key={id} context={freeMode?'free':'grid'} editing={editing}
        card={resolveCard(prism,{data,prefs,track:currentTrack})} onOpen={()=>open(true)} onWorkshop={()=>setWorkshop(true)}/>;
    }
    if (id === 'habits') {
      return (
        <button key={id} type="button" className="hw-glass" data-widget="habits" onClick={() => open(true)}>
          <strong title={prefs.preferred}>听歌习惯</strong>
          <HourClock data={data}/>
          <small>{prefs.goal}m · {Math.round(data.progress * 100)}%</small>
          <span className="hw-gauge"><i style={{width: data.progress * 100 + '%'}}/></span>
        </button>
      );
    }
    if (id === 'wrapped') {
      return (
        <button key={id} type="button" className="hw-glass" data-widget="wrapped" onClick={() => open(true)}>
          <span className="hw-serial">{data.stats.to.slice(0,4)}</span>
          <span className="hw-orbit" aria-hidden>{Array.from({length: 9}, (_, i) => <i key={i} style={{transform: 'rotate(' + i * 16 + 'deg)'}}/>)}</span>
          <strong>月度 · 年度</strong>
        </button>
      );
    }
    if (id === 'top-track') {
      return (
        <button key={id} type="button" className="hw-glass" data-widget="top-track" onClick={() => song ? onPlay(song) : open(true)}>
          <span className="hw-single"><Album track={song}/>{song && <Play size={15} fill="currentColor"/>}</span>
          <strong className="hw-line">{song?.title || '探索音乐人格'}</strong>
          <small className="hw-line">{song?.artist || '开启回忆'}</small>
        </button>
      );
    }
    if (id === 'now-playing') {
      return (
        <div key={id} className="hw-glass hw-now-playing" data-widget="now-playing" role="group" aria-label="正在播放控制">
          <span className={'hw-single hw-np-art' + (playing ? ' is-spinning' : '')}><Album track={npSong}/></span>
          <strong className="hw-line">{npSong?.title || '等待播放'}</strong>
          <div className="hw-np-controls">
            <button type="button" aria-label="上一首" disabled={!onPrevious} onClick={() => onPrevious?.()}><SkipBack/></button>
            <button
              type="button"
              className="is-main"
              aria-label={playing ? '暂停' : '播放'}
              onClick={() => {
                if (currentTrack && onTogglePlay) onTogglePlay();
                else if (npSong) void onPlay(npSong);
                else open(true);
              }}
            >
              {playing ? <Pause fill="currentColor"/> : <Play fill="currentColor"/>}
            </button>
            <button type="button" aria-label="下一首" disabled={!onNext} onClick={() => onNext?.()}><SkipForward/></button>
          </div>
        </div>
      );
    }
    if (id==='sleep-timer'||id==='desktop-widget') {
      return <ToolShortcut key={id} id={id} invoke={invoke} platform={platform}
        open={()=>setTool(id==='sleep-timer'?'timer':'widget')} paused={tool==='timer'}/>;
    }
    if (id==='playlist-share') {
      return <button type="button" key={id} className="hw-glass hw-share" data-widget={id} onClick={()=>setTool('share')}>
        <ListMusic aria-hidden/>
        <strong>{labels[id]}</strong>
        <span className="hw-tool-value">{props.personal?.playlists.length??0} 个歌单</span>
        <small>局域网 / 文件分享</small>
      </button>;
    }
    const BadgeIcon = prefs.noteBadge === 'music' ? Music2 : prefs.noteBadge === 'moon' ? Moon : Sparkles;
    return (
      <button key={id} type="button" className="hw-glass hw-note" data-widget="quick-note" onClick={() => configure(true)}>
        <span className="hw-note-emblem" aria-hidden><BadgeIcon/></span>
        <strong className="hw-line">{prefs.noteTitle || '今日心情'}</strong>
        <small className="hw-note-body">{prefs.noteBody || '把喜欢的旋律贴在首页'}</small>
      </button>
    );
  }

  const toolbar = (
    <div className={'hw-toolbar' + (editing ? ' hw-is-editing' : '') + (freeMode ? ' hw-free-bar' : '')}>
      {!editing && !freeMode && <small>{count ? data.note : ''}</small>}
      <button type="button" aria-label="插件配置" title="插件配置" onClick={() => configure(true)}><Settings2 size={17}/></button>
      {!editing ? (
        <button
          type="button"
          className={'hw-layout-btn' + (freeMode ? ' is-free' : '')}
          data-action="edit-layout"
          aria-label={island ? (freeMode ? '编辑布局' : '自由拖拽') : '编辑卡片布局'}
          title={island ? (freeMode ? '编辑自由布局' : '切换到自由布局并拖拽卡片') : '编辑卡片顺序与开关'}
          onClick={enterEditMode}
        >
          <Move size={16}/>{island&&<span>{freeMode?'编辑布局':'自由拖拽'}</span>}
        </button>
      ) : (
        <>
          {freeMode && <button type="button" className="hw-edit-pill" aria-label="智能网格" data-action="grid-layout" onClick={()=>{setEditing(false);update({layoutMode:'grid'});}}>
            <LayoutGrid size={15}/><span>智能网格</span>
          </button>}
          {freeMode && (
            <button
              type="button"
              className={'hw-edit-pill' + (prefs.snapGrid ? ' is-active' : '')}
              data-action="toggle-snap" aria-label="网格吸附"
              aria-pressed={prefs.snapGrid}
              onClick={() => update({snapGrid: !prefs.snapGrid})}
            >
              <Magnet size={14}/><span>{prefs.snapGrid ? '吸附开' : '吸附关'}</span>
            </button>
          )}
          <button type="button" className="hw-edit-pill" data-action="reset-layout" aria-label="重置默认位置" onClick={resetFreePositions}>
            <RotateCcw size={14}/><span>{freeMode ? '重置位置' : '恢复顺序'}</span>
          </button>
          <button type="button" className="hw-edit-pill is-primary" data-action="finish-edit" onClick={() => setEditing(false)}>
            <Check size={14}/><span>完成布局</span>
          </button>
        </>
      )}
    </div>
  );

  return (
    <div
      data-ui-sound="off"
      className={'hw-host ' + (mobile ? 'hw-mobile ' : '') + (island ? 'hw-floating' : 'hw-inline') + (freeMode ? ' hw-is-free' : '') + (editing ? ' hw-is-editing' : '')}
      ref={ref}
      data-variant={variant}
      data-theme-id={prefs.theme}
      data-layout-mode={freeMode ? 'free' : 'grid'}
      data-clarity={prefs.clarity}
      data-editing={editing ? 'true' : 'false'}
      style={palette(prefs.theme, prefs.cardScale)}
    >
      {freeMode ? (
        <div className="hw-free-shell">
          {toolbar}
          <div className={hasTools?'hw-free-viewport':undefined} style={hasTools?undefined:{display:'contents'}}>
          <div style={{minHeight:canvasMinHeight}} className={'hw-canvas' + (editing ? ' hw-is-editing' : '')} ref={canvasRef} data-count={count}>
            {enabledIds.map(id => {
              const placement = getPlacement(id);
              const box = placementToRect(placement, canvasSize.width, canvasSize.height, ratioFor(id));
              const isDragging = draft?.id === id;
              return (
                <div
                  key={id}
                  className={'hw-free-item' + (editing ? ' is-editing' : '') + (isDragging ? ' is-dragging' : '')}
                  data-free-widget={id}
                  tabIndex={editing ? 0 : undefined}
                  role={editing ? 'application' : undefined}
                  aria-label={editing ? `${labels[id]}，拖拽移动或方向键微调，加减号缩放` : undefined}
                  style={{left: box.left, top: box.top, width: box.size, height: box.height, zIndex: isDragging ? 999 : placement.z}}
                  onPointerDown={e => startFreePointer(id, 'move', e)}
                  onKeyDown={e => onFreeItemKeyDown(id, e)}
                >
                  {renderWidget(id)}
                  {editing && (
                    <>
                      <span className="hw-item-badge hw-item-chrome" aria-hidden><GripHorizontal size={11}/>拖拽</span>
                      <button
                        type="button"
                        className="hw-item-hide hw-item-chrome"
                        aria-label={'隐藏 ' + labels[id]}
                        title={'隐藏 ' + labels[id]}
                        onClick={e => {
                          e.stopPropagation();
                          update(cur => ({...cur, enabled: {...cur.enabled, [id]: false}}));
                        }}
                      >
                        <X size={13}/>
                      </button>
                      <button
                        type="button"
                        className="hw-resize-handle hw-item-chrome"
                        data-resize-handle={id}
                        aria-label={'缩放 ' + labels[id]}
                        title="拖拽缩放尺寸"
                        onPointerDown={e => startFreePointer(id, 'resize', e)}
                      >
                        <Maximize2 size={12}/>
                      </button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
          </div>
        </div>
      ) : (
        <div className="hw-port">
          <div className="hw-panel" data-count={count}>
            {toolbar}
            <div className="hw-grid">
              {enabledIds.map((id, idx) =>
                editing ? (
                  <div
                    key={id}
                    className={'hw-grid-item is-editing' + (dragOverId === id ? ' is-drop-target' : '')}
                    data-edit-widget={id}
                    onPointerDown={e => startClassicReorder(id, e)}
                  >
                    {renderWidget(id)}
                    <span className="hw-item-badge hw-item-chrome" aria-hidden><GripHorizontal size={11}/>排序</span>
                    <button
                      type="button"
                      className="hw-item-hide hw-item-chrome"
                      aria-label={'隐藏 ' + labels[id]}
                      title={'隐藏 ' + labels[id]}
                      onClick={e => {
                        e.stopPropagation();
                        update(cur => ({...cur, enabled: {...cur.enabled, [id]: false}}));
                      }}
                    >
                      <X size={13}/>
                    </button>
                    <div className="hw-grid-order-bar hw-item-chrome">
                      <button type="button" aria-label={'前移 ' + labels[id]} disabled={idx === 0} onClick={() => moveOrder(id, -1)}><ArrowLeft size={13}/></button>
                      <button type="button" aria-label={'后移 ' + labels[id]} disabled={idx === enabledIds.length - 1} onClick={() => moveOrder(id, 1)}><ArrowRight size={13}/></button>
                    </div>
                  </div>
                ) : (
                  renderWidget(id)
                ),
              )}
            </div>
          </div>
        </div>
      )}
      {config && (
        <Config
          prefs={prefs}
          update={update}
          failed={failed}
          island={island}
          onStartEdit={enterEditMode}
          onResetAll={resetAllDefaults}
          onStats={()=>{configure(false);setTool("stats");}}
          onWorkshop={()=>setWorkshop(true)}
          close={() => configure(false)}
        />
      )}
      {tool && createPortal(
        <MusicTools singleTool initial={tool} invoke={invoke} platform={platform} personal={props.personal} close={()=>setTool(null)}/>,
        document.body,
      )}
      {workshop&&<PrismCardWorkshopModal initial={prism} prefs={prefs} data={data} track={currentTrack}
        enable={()=>prefs.enabled['holo-card']||update(cur=>({...cur,enabled:{...cur.enabled,'holo-card':true}}))}
        close={()=>setWorkshop(false)}/>}
      {story && <WrappedStoryModal {...props} onClose={() => open(false)}/>}
    </div>
  );
}
