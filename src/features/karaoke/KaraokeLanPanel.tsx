import {useEffect, useMemo, useRef, useState} from 'react';
import {Check, Copy, Link2} from 'lucide-react';
import type {InstalledSource, RawLyrics, Track} from '../../core/types';
import {KaraokeRoomTransport, type KaraokeTransportState} from './lan/transport';
import {publicKaraokeTrack} from './round-track';
import {useKaraokeRound} from './useKaraokeRound';
import DesktopKaraokePage from './ui/DesktopKaraokePage';
import MobileKaraokeRoom from './ui/MobileKaraokeRoom';
import MobileKaraokeJoin from './ui/MobileKaraokeJoin';
import type {KaraokeUiPhase, KaraokeUiError, KaraokeUiTrack} from './ui/types';
import {setKaraokeVoiceLock} from './voice-lock';
import {useRoomReferences} from './useRoomReferences';
import {KaraokeSetupForm} from './ui/components';
import {
  extractKaraokeEndpoint,
  formatKaraokeInviteLink,
  formatKaraokeInviteMessage,
  KARAOKE_INVITE_LINK_SCHEME,
} from './ui/karaoke-invitation';
import './KaraokeLanPanel.css';

const uiPhase: Record<KaraokeTransportState['phase'], KaraokeUiPhase> = {
  idle: 'ready', opening: 'loading', waiting: 'waiting', connected: 'approved',
  reconnecting: 'reconnecting', rejected: 'rejected', closed: 'host-stopped', failed: 'failed',
};

export default function KaraokeLanPanel({mobile, tracks, sources, readLyrics, reducedMotion, onBack}: {
  mobile: boolean;
  tracks: readonly Track[];
  sources: readonly InstalledSource[];
  readLyrics(track: Track): Promise<RawLyrics | null>;
  reducedMotion: boolean;
  onBack(): void;
}) {
  const transport = useMemo(() => new KaraokeRoomTransport(mobile), [mobile]);
  const [state, setState] = useState(transport.state);
  const [mode, setMode] = useState<'host' | 'guest'>(mobile ? 'guest' : 'host');
  const [copyError, setCopyError] = useState<KaraokeUiError | null>(null);
  const [mobileCopied, setMobileCopied] = useState<'link' | 'message' | null>(null);
  const copyTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);
  const referencePreparation=useRoomReferences(transport,mobile,tracks,sources,readLyrics);
  const referenceMessage=referencePreparation.message;
  const [refElapsedSec,setRefElapsedSec]=useState(0);
  useEffect(()=>{
    setRefElapsedSec(0);
    if(!referencePreparation.working)return;
    const started=Date.now();
    const timer=window.setInterval(()=>setRefElapsedSec(Math.floor((Date.now()-started)/1000)),1000);
    return()=>window.clearInterval(timer);
  },[referencePreparation.working,referencePreparation.songTitle]);

  useEffect(() => {
    const stop = transport.subscribe(setState);
    return () => {stop(); void transport.close();};
  }, [transport]);
  const ownsVoice = Boolean(state.room && (state.phase === 'connected' || state.phase === 'reconnecting'));
  useEffect(() => {
    if (!ownsVoice) return;
    setKaraokeVoiceLock(true, mobile);
    return () => setKaraokeVoiceLock(false, mobile);
  }, [ownsVoice, mobile]);
  const round = useKaraokeRound({room: state.room, viewerMemberId: state.memberId, tracks, sources, readLyrics, mobile,
    clockOffsetMs: state.clockOffsetMs, submit: event => transport.send(event), closed: !ownsVoice,references:state.references,
    reportCapture:ready=>transport.send({type:'member.ready',ready}),playbackTracks:referencePreparation.playbackTracks});

  const catalog = useMemo(() => {
    const map = new Map<string, {entry: NonNullable<ReturnType<typeof publicKaraokeTrack>>; display: KaraokeUiTrack}>();
    for (const track of tracks) {
      const entry = publicKaraokeTrack(track);
      if (!entry || map.has(entry.recordingId)) continue;
      map.set(entry.recordingId, {entry, display: {...entry.song, recordingId: entry.recordingId, artworkUrl: track.coverUrl}});
    }
    return map;
  }, [tracks]);
  const choices = useMemo(() => {
    const merged = new Map([...catalog].map(([key, entry]) => [key, entry.display]));
    for (const item of state.room?.queue ?? []) {
      if (item.song && !merged.has(item.recordingId)) merged.set(item.recordingId, {...item.song, recordingId: item.recordingId});
    }
    return [...merged.values()];
  }, [catalog, state.room?.queue]);

  async function copyInvite(value: string) {
    const hostName = state.room?.members.find(member => member.role === 'host')?.displayName;
    const content = value.includes('\n') || value.startsWith(KARAOKE_INVITE_LINK_SCHEME)
      ? value
      : state.invitation && state.invitation.addresses.length > 0
        ? formatKaraokeInviteMessage(
            value.includes('#') ? value : state.invitation.addresses[0],
            state.invitation.roomCode,
            {hostName, passwordRequired: state.invitation.passwordRequired},
          )
        : value;
    try {
      await navigator.clipboard.writeText(content);
      setCopyError(null);
    } catch {
      setCopyError({message: '无法写入剪贴板，请从房间连接信息手动复制。', recoverable: true});
      throw Error('clipboard-write-failed');
    }
  }

  const notice = {
    phase: uiPhase[state.phase],
    error: copyError || state.error || round.roundError,
    onDismissError: () => {setCopyError(null); transport.dismissError(); round.dismissError();},
    onRetry: mode === 'guest' && state.phase === 'failed' ? () => transport.retry() : undefined,
  };
  const buttons = {
    onSetReady: (ready: boolean) => {
      if (ready) void round.enableMicrophone();
      else {round.disableMicrophone();transport.send({type: 'member.ready', ready:false});}
    },
    onAddToQueue: ({recordingId}: {recordingId: string}) => {
      const song = catalog.get(recordingId)?.entry.song ?? state.room?.queue.find(item => item.recordingId === recordingId && item.song)?.song;
      if (song) transport.send({type: 'queue.add', recordingId, song, mode: 'chorus'});
    },
    onRemoveQueueItem: (itemId: string) => transport.send({type: 'queue.remove', itemId}),
  };
  const microphone = (round.allowsMicrophone || state.room?.members.find(member=>member.id===state.memberId)?.role==='host') && (
    <div className="zenix-karaoke-connection-action">
      {state.room?.members.find(member=>member.id===state.memberId)?.role==='host'&&['lobby','results'].includes(state.room.status)&&
        <div className="zenix-karaoke-score-profile" role="group" aria-label="本房间评分规则">
          <button type="button" aria-pressed={state.scoreProfile!=='lyrics-v2'} onClick={()=>void transport.setScoreProfile('pitch-coverage-v2')}>音准与覆盖</button>
          <button type="button" aria-pressed={state.scoreProfile==='lyrics-v2'} onClick={()=>void transport.setScoreProfile('lyrics-v2')}>加上唱词匹配</button>
        </div>}
      {mobile&&state.room?.members.find(member=>member.id===state.memberId)?.role==='host'&&['lobby','results'].includes(state.room.status)&&
        state.room.members.filter(member=>member.role!=='listener').map(member=><div key={member.id} className="zenix-karaoke-team-choice" role="group" aria-label={`${member.displayName}的阵营`}>
          <span>{member.displayName}</span>{(['blue','red'] as const).map(side=><button type="button" key={side} aria-pressed={member.side===side}
            onClick={()=>transport.assignSide(member.id,side)}>{side==='blue'?'蓝方':'红方'}</button>)}</div>)}
      {referencePreparation.working && (() => {
        const refProgress = typeof referencePreparation.progress === 'number' && Number.isFinite(referencePreparation.progress) && referencePreparation.progress > 0
          ? Math.max(4, Math.min(100, Math.round(referencePreparation.progress)))
          : null;
        return <div className="zenix-karaoke-ref-progress" role="status" aria-live="polite">
          <div className="zenix-karaoke-ref-progress-head">
            <strong>{referencePreparation.songTitle ? `正在生成《${referencePreparation.songTitle}》音高表` : '正在生成对战歌曲音高表'}</strong>
            <small aria-live="off">{refProgress !== null ? `${refProgress}% · ` : ''}已耗时 {refElapsedSec}s</small>
          </div>
          <p>{referenceMessage || '正在分离人声并提取音高'}</p>
          <progress className="zenix-karaoke-ref-native" aria-label="对战歌曲音高表准备进度" value={refProgress ?? undefined} max={100}/>
          <div className={`zenix-karaoke-ref-track${refProgress !== null ? ' is-determinate' : ''}`} aria-hidden="true">
            <span className="zenix-karaoke-ref-fill" style={refProgress !== null ? {width:`${refProgress}%`} : undefined}/>
          </div>
          <small className="zenix-karaoke-ref-eta">{mobile ? '手机端离线分析，首次生成约需 15–45 秒，完成后会缓存在本机复用。' : '首次生成约需 10–25 秒，完成后会缓存在本机复用。'}</small>
        </div>;
      })()}
      {round.allowsMicrophone&&<><span>{(!referencePreparation.working && referenceMessage) || (round.microphoneStatus === 'active' ? '麦克风已开启 · 本机逐句评分'
        : round.microphoneStatus === 'requesting' ? '正在等待麦克风授权'
          : '麦克风未开启 · 本机分数暂不评估')}</span>
      {!referencePreparation.working && referenceMessage && state.room?.status==='lobby'&&<button type="button" onClick={referencePreparation.retry}>重试准备音高表</button>}
      {round.microphoneStatus==='active'&&state.room?.members.find(member=>member.id===state.memberId)?.ready===false&&
        <button type="button" onClick={()=>void round.enableMicrophone()}>恢复收音准备</button>}
      {round.microphoneStatus !== 'active' && <button type="button"
        disabled={round.microphoneStatus === 'requesting' || state.phase !== 'connected'}
        onClick={() => void round.enableMicrophone()}>开启麦克风</button>}</>}
    </div>
  );
  const roomView = {
    tracks: choices, viewerMemberId: state.memberId ?? '', lyrics: round.lyrics,
    performance: round.performance, grade: round.grade, reducedMotion, ...notice, ...buttons,
  };

  if (mobile) {
    const mobileAddress = state.invitation?.addresses[0];
    const mobileInviteLink = mobileAddress && state.invitation
      ? (() => {
          try {
            return formatKaraokeInviteLink(mobileAddress, state.invitation.roomCode);
          } catch {
            return mobileAddress;
          }
        })()
      : '';
    const copyMobileInvite = async (kind: 'link' | 'message') => {
      if (!mobileAddress || !state.invitation) return;
      const hostName = state.room?.members.find(member => member.role === 'host')?.displayName;
      const text = kind === 'link'
        ? mobileInviteLink
        : formatKaraokeInviteMessage(mobileAddress, state.invitation.roomCode, {
            hostName,
            passwordRequired: state.invitation.passwordRequired,
          });
      try {
        await copyInvite(text);
        setMobileCopied(kind);
        window.clearTimeout(copyTimer.current);
        copyTimer.current = window.setTimeout(() => setMobileCopied(null), 2000);
      } catch {
        setMobileCopied(null);
      }
    };
    return state.room && state.phase !== 'closed'
      ? <>{microphone}{state.invitation && mobileAddress && <section className="zenix-karaoke-lan-invite zenix-karaoke-mobile-invite" aria-label="房间邀请链接">
        <div className="zenix-karaoke-lan-invite-head">
          <strong>房间邀请链接</strong>
          <span className="zenix-karaoke-invite-code">房号 {state.invitation.roomCode}</span>
        </div>
        <div className="zenix-karaoke-invite-meta"><span>局域网地址</span><code>{extractKaraokeEndpoint(mobileAddress)}</code></div>
        <input type="text" readOnly value={mobileInviteLink} aria-label="可复制的 K 歌房间邀请链接"
          onFocus={event => event.currentTarget.select()} onClick={event => event.currentTarget.select()}/>
        <div className="zenix-karaoke-invite-actions">
          <button type="button" className="zenix-karaoke-primary" onClick={() => void copyMobileInvite('link')}>
            {mobileCopied === 'link' ? <Check aria-hidden="true"/> : <Link2 aria-hidden="true"/>}
            {mobileCopied === 'link' ? '已复制链接' : '复制邀请链接'}
          </button>
          <button type="button" onClick={() => void copyMobileInvite('message')}>
            {mobileCopied === 'message' ? <Check aria-hidden="true"/> : <Copy aria-hidden="true"/>}
            {mobileCopied === 'message' ? '已复制转发文案' : '复制转发文案'}
          </button>
        </div>
      </section>}<MobileKaraokeRoom {...roomView} room={state.room}
        microphoneStatus={round.microphoneStatus}
        joinRequests={state.requests.map(request=>({...request,status:'waiting' as const}))}
        onApproveJoin={id=>transport.approve(id,'singer','red')} onRejectJoin={id=>transport.reject(id)}
        onCopyRoomCode={copyInvite} onStartQueueItem={id=>transport.start(id)}
        onPause={()=>transport.pause()} onResume={()=>transport.resume()} onSkip={()=>transport.skip()}
        onFinishCurrent={()=>transport.finish()} onStopRoom={()=>transport.closeRoom()}
        onRetryConnection={notice.onRetry}
        pendingScoreCount={state.pendingScoreCount} unsubmittedScoreCount={state.unsubmittedScoreCount}
        onBack={onBack} /></>
      : <><div className="zenix-karaoke-score-profile" role="group" aria-label="局域网房间方式">
        <button type="button" aria-pressed={mode==='guest'} onClick={()=>setMode('guest')}>加入房间</button>
        <button type="button" aria-pressed={mode==='host'} onClick={()=>setMode('host')}>创建房间</button></div>
        {mode==='host'?<><KaraokeSetupForm mode="host" onCreate={value=>transport.create({displayName:value.hostDisplayName})}/>
          {notice.error&&<p role="alert" className="solo-hint">{notice.error.message}</p>}</>
          :<MobileKaraokeJoin {...notice} onJoin={value => transport.join(value)} onBack={onBack}/>}</>;
  }
  return <DesktopKaraokePage {...roomView} microphoneControl={microphone}
    viewerMode={mode} room={state.room} invite={state.invitation} joinRequests={state.requests.map(request => ({...request, status: 'waiting'}))}
    onChangeViewerMode={value => {setMode(value); void transport.close();}}
    onCreateLanRoom={value => transport.create({displayName: value.hostDisplayName, password: value.password})}
    onJoinLanRoom={value => transport.join(value)}
    onCopyInvite={copyInvite} onCopyRoomCode={copyInvite}
    onApproveLanJoin={({id, side}) => transport.approve(id, side === 'none' ? 'listener' : 'singer', side === 'blue' || side === 'red' ? side : undefined)}
    onRejectJoin={id => transport.reject(id)}
    onAssignSide={({memberId, side}) => transport.assignSide(memberId, side)}
    onStartQueueItem={id => transport.start(id)}
    onPause={() => transport.pause()} onResume={() => transport.resume()} onSkip={() => transport.skip()}
    onFinishCurrent={() => transport.finish()} onRestart={() => transport.restart()}
    onStopRoom={() => transport.closeRoom()} onClose={onBack}
  />;
}
