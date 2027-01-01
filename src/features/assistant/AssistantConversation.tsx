import {useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {isAndroid, isNativeMobile, observeAssistantVoice} from '../../mobile/native';
import {speechChunks} from './speechText';
import {speakReply} from './replyVoice';
import {ASSISTANT_VOICE_PRESETS, readPreferredVoice, subscribePreferredVoice, voicePresetById, writePreferredVoice, type AssistantVoiceId} from './voicePresets';
import {HoldRecording} from './recording';
import SkinCharacter from './SkinCharacter';
import {ChevronDown, ChevronUp, SlidersHorizontal, X} from 'lucide-react';
import {createPortal} from 'react-dom';
import AssistantCornerCharacter from './AssistantCornerCharacter';
import {companionChatRight, type CompanionAnchor} from './app-companion';
import {getAssistantRuntime} from './remote/runtime';
import ModelSettings from './remote/ModelSettings';
import {requestOpenModelSettings} from './remote/modelFocus';
import {remoteCharacterPhase} from './remote/SessionContent';
import {resultSummaryLines} from './remote/presentation';
import {karaokeOwnsMicrophone} from '../karaoke/voice-lock';
import './conversation.css';
import ChatWorkspace from './ChatWorkspace';

type Invoke = <T = unknown>(args: Record<string, unknown>) => Promise<T>;
type RecordingSession = {
  token: string;
  held: boolean;
  source: 'pointer' | 'keyboard';
  recording?: InstanceType<typeof HoldRecording>;
  native: boolean;
};
type Phase = 'idle' | 'preparing' | 'listening' | 'thinking' | 'executing' | 'talking'
  | 'shy' | 'greeting' | 'cheer' | 'success' | 'failure';

/** Text, held speech and character entrances all submit to the same lifetime coordinator. */
export default function AssistantConversation({mobile = false, invoke: provided, execute, openRequest = 0, suppressed = false, backHandler}: {
  mobile?: boolean;
  invoke?: Invoke;
  execute?: (action: string, args: Record<string, unknown>) => Promise<unknown>;
  openRequest?: number;
  suppressed?: boolean;
  backHandler?: {current: (() => void) | undefined};
}) {
  const runtime = useMemo(() => getAssistantRuntime(mobile, provided, execute), [mobile, provided, execute]);
  const {session, invoke} = runtime;
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const [open, setOpen] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [topDockOpen, setTopDockOpen] = useState(false);
  const [bottomDockOpen, setBottomDockOpen] = useState(false);
  const edgeDrag = useRef<{edge: 'top' | 'bottom'; startY: number; dragged: boolean} | null>(null);
  const suppressEdgeClick = useRef<'top' | 'bottom' | null>(null);
  const [companionAnchor, setCompanionAnchor] = useState<CompanionAnchor | null>(null);
  const updateAnchor = useCallback((next: CompanionAnchor | null) => {
    setCompanionAnchor(prev => prev && next && prev.left === next.left && prev.width === next.width && prev.viewportWidth === next.viewportWidth ? prev : next);
  }, []);

  const [phase, setPhase] = useState<Phase>('idle');
  const [voiceMessage, setVoiceMessage] = useState<string>();
  const [spoken, setSpoken] = useState(() => {
    try { return localStorage.getItem('zenix.assistant.spoken.v1') !== 'false'; }
    catch { return true; }
  });
  const [voiceId, setVoiceId] = useState<AssistantVoiceId>(() => readPreferredVoice());
  useEffect(() => subscribePreferredVoice(setVoiceId), []);
  useEffect(() => {
    const syncSpoken = () => {
      try { setSpoken(localStorage.getItem('zenix.assistant.spoken.v1') !== 'false'); } catch {}
    };
    window.addEventListener('zenix-assistant-spoken-changed', syncSpoken);
    return () => window.removeEventListener('zenix-assistant-spoken-changed', syncSpoken);
  }, []);
  const active = useRef<RecordingSession | undefined>(undefined);
  const phaseRef = useRef<Phase>('idle');
  const revision = useRef(0);
  const alive = useRef(true);
  const pointerY = useRef(0);
  const heldPointer = useRef<number | null>(null);
  const reaction = useRef(0);
  const reactionTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const speech = useRef<{stop?: () => void} | undefined>(undefined);
  const lastSpoken = useRef(snapshot.result);
  const native = mobile && isAndroid && isNativeMobile;

  useEffect(() => {
    if (openRequest > 0) setOpen(true);
  }, [openRequest]);

  const experience = useCallback((state: Phase, message?: string) => {
    if (!alive.current) return;
    phaseRef.current = state;
    setPhase(state);
    setVoiceMessage(message);
    window.dispatchEvent(new CustomEvent('zenix-assistant-state', {detail: {state, text: message}}));
    if (!mobile) void invoke({operation: 'assistant', action: 'feedback', state, text: message || ''}).catch(() => {});
  }, [invoke, mobile]);

  const silence = useCallback(() => {
    const previous = speech.current;
    speech.current = undefined;
    previous?.stop?.();
    if (native) void invoke({operation: 'assistant', action: 'speechSilence'}).catch(() => {});
    else if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  }, [native, invoke]);

  const answer = useCallback((message: string, emotion: Phase, token: number, messages: string[] = []) => {
    if (!alive.current || token !== revision.current) return;
    experience(emotion, message);
    if (!spoken) return;
    const controller = new AbortController();
    const output: {stop?: () => void} = {stop: () => controller.abort()};
    speech.current?.stop?.();
    speech.current = output;
    const valid = () => alive.current && token === revision.current && speech.current === output;
    void (async () => {
      let fallback = false;
      experience(emotion === 'shy' ? 'shy' : 'talking', message);
      try {
        for (const part of speechChunks([message, ...messages])) {
          if (!valid()) return;
          if (native) {
            const value = await invoke<{spoken: boolean; voice?: string}>({operation: 'assistant', action: 'speechSpeak', text: part, voice: voiceId});
            if (!valid()) return;
            if (!value.spoken) throw Error('系统语音不可用');
            if (value.voice === 'system') fallback = true;
          } else {
            await speakReply(part, invoke, controller.signal, {online: !mobile && !provided && !fallback, voice: voiceId,
              onFallback: () => {fallback = true;}});
          }
        }
        if (valid()) experience(emotion, message + (fallback ? '（在线自然音色暂不可用，本次使用系统音色）' : ''));
      } catch {
        if (valid()) experience(emotion, message + '（语音回复未完成，文字结果已保留）');
      } finally {
        if (speech.current === output) speech.current = undefined;
      }
    })();
  }, [spoken, native, invoke, experience, mobile, provided, voiceId]);

  const previewVoice = useCallback((id: AssistantVoiceId) => {
    writePreferredVoice(id);
    setVoiceId(id);
    const preset = voicePresetById(id);
    const token = ++revision.current;
    silence();
    const controller = new AbortController();
    const output: {stop?: () => void} = {stop: () => controller.abort()};
    speech.current = output;
    const valid = () => alive.current && token === revision.current && speech.current === output;
    void (async () => {
      try {
        experience('talking', `试听：${preset.name}`);
        if (native) {
          await invoke({operation: 'assistant', action: 'speechSpeak', text: preset.preview, voice: id});
        } else {
          await speakReply(preset.preview, invoke, controller.signal, {online: !mobile && !provided, voice: id});
        }
        if (valid()) experience('idle');
      } catch {
        if (valid()) experience('idle');
      } finally {
        if (speech.current === output) speech.current = undefined;
      }
    })();
  }, [silence, experience, native, invoke, mobile, provided]);

  useEffect(() => {
    if (active.current) return;
    const mood = remoteCharacterPhase(snapshot.status) as Phase;
    if (snapshot.result && snapshot.result !== lastSpoken.current) {
      lastSpoken.current = snapshot.result;
      answer(snapshot.message, mood, revision.current, snapshot.result.speech || resultSummaryLines(snapshot.result));
    } else if (!speech.current) experience(mood);
  }, [snapshot.status, snapshot.message, snapshot.result, answer, experience]);

  const stopRecording = useCallback(() => {
    const recording = active.current;
    active.current = undefined;
    recording?.recording?.cancel();
    if (recording) void invoke({operation: 'assistant', action: 'speechCancel', token: recording.token}).catch(() => {});
    session.setListening(false);
  }, [invoke, session]);

  const cancel = useCallback(() => {
    revision.current++;
    stopRecording();
    silence();
    session.cancel();
    experience('idle');
  }, [session, stopRecording, silence, experience]);

  const accept = useCallback(async (value: {transcript: string; confidence?: number}, token = ++revision.current) => {
    if (!alive.current || token !== revision.current) return;
    silence();
    setOpen(true);
    if (mobile) setBottomDockOpen(false);

    setVoiceMessage(undefined);
    session.setListening(false);
    const confidence = value.confidence === undefined || value.confidence < 0 ? .5 : value.confidence;
    await session.submit(value.transcript, confidence);
  }, [session, silence, mobile]);

  const begin = useCallback(async (source: 'pointer' | 'keyboard') => {
    if (karaokeOwnsMicrophone()) {
      experience('idle', '离开 K 歌房间后即可继续使用语音。');
      return;
    }
    if (active.current || session.getSnapshot().busy) return;
    clearTimeout(reactionTimer.current);
    silence();
    const token = ++revision.current;
    const recording: RecordingSession = {token: crypto.randomUUID(), held: true, source, native};
    active.current = recording;
    setOpen(true);
    experience('preparing', '正在准备麦克风，请在提示“正在听”后说话…');
    try {
      if (native) {
        const permission = await invoke<{permitted: boolean}>({operation: 'assistant', action: 'speechPermission'});
        if (active.current !== recording || !recording.held) return;
        if (!permission.permitted) throw Error('未允许麦克风，请授权后再按住说话');
        void invoke<{transcript: string; confidence?: number}>({
          operation: 'assistant', action: 'speechBegin', token: recording.token,
        }).then(value => {
          if (active.current !== recording || token !== revision.current) return;
          active.current = undefined;
          void accept(value, token);
        }).catch(error => {
          if (active.current === recording && token === revision.current) {
            active.current = undefined;
            session.setListening(false);
            experience('failure', error instanceof Error ? error.message : '语音识别失败');
          }
        });
        return;
      }
      recording.recording = new HoldRecording();
      const ready = await recording.recording.start();
      if (active.current !== recording || !recording.held) {recording.recording.cancel(); return;}
      if (ready) {
        session.setListening(true);
        experience('listening', '正在听 · 松开发送，Escape 取消');
      }
    } catch (error) {
      if (active.current === recording) {
        active.current = undefined;
        recording.recording?.cancel();
        session.setListening(false);
        experience('failure', error instanceof Error ? error.message : '麦克风未能启动');
      }
    }
  }, [native, invoke, session, silence, experience, accept]);

  const release = useCallback(async () => {
    const recording = active.current;
    if (!recording?.held) return;
    recording.held = false;
    if (phaseRef.current === 'preparing') {
      revision.current++;
      stopRecording();
      experience('idle', '已取消录音。');
      return;
    }
    const token = revision.current;
    experience('thinking', '已松开，正在识别这句话…');
    try {
      if (recording.native) {
        await invoke({operation: 'assistant', action: 'speechStop', token: recording.token});
        return;
      }
      const wav = recording.recording!.finish();
      const value = await invoke<{transcript: string; confidence?: number}>({
        operation: 'assistant', action: 'speechRecognize', token: recording.token, wav,
      });
      if (active.current !== recording || token !== revision.current) return;
      active.current = undefined;
      await accept(value, token);
    } catch (error) {
      if (active.current === recording && token === revision.current) {
        active.current = undefined;
        session.setListening(false);
        experience('failure', error instanceof Error ? error.message : '语音识别失败');
      }
    }
  }, [invoke, session, stopRecording, experience, accept]);

  const handlers = useRef({begin, release, cancel, accept});
  handlers.current = {begin, release, cancel, accept};
  useEffect(() => {
    alive.current = true;
    runtime.attach();
    let removeVoice: (() => void) | undefined;
    if (native) void observeAssistantVoice(value => {
      const recording = active.current;
      if (!recording || recording.token !== value.token || !recording.held) return;
      if (value.phase === 'listening') {
        session.setListening(true);
        experience('listening', '正在听 · 松开发送，上滑取消');
      } else if (value.phase === 'captured') experience('thinking', '系统已收好这句话，松开发送；也可取消后重说。');
    }).then(handle => {
      if (!alive.current) void handle.remove();
      else removeVoice = () => {void handle.remove();};
    }).catch(() => {});
    const blur = () => {
      if (active.current) {revision.current++; stopRecording(); experience('idle');}
    };
    const hidden = () => {if (document.hidden) {blur(); silence();}};
    const down = (event: KeyboardEvent) => {
      const state = session.getSnapshot();
      if (event.key === 'Escape' && (active.current || state.busy || state.confirmation || speech.current)) {
        event.preventDefault(); event.stopImmediatePropagation(); handlers.current.cancel(); return;
      }
      if (mobile || karaokeOwnsMicrophone() || event.code !== 'Space' || event.altKey || event.ctrlKey || event.metaKey
        || event.shiftKey || event.isComposing) return;
      if (event.target instanceof Element && !event.target.closest('.assistant-corner-character')
        && event.target.closest('input,textarea,select,[contenteditable="true"],button,a,[role="button"],[role="slider"]')) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (!event.repeat) void handlers.current.begin('keyboard');
    };
    const up = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || active.current?.source !== 'keyboard') return;
      event.preventDefault(); event.stopImmediatePropagation(); void handlers.current.release();
    };
    const request = () => setOpen(true);
    const input = (event: Event) => {
      if (active.current) return;
      void handlers.current.accept({transcript: String((event as CustomEvent).detail?.text || ''), confidence: 1});
    };
    const cancelRequest = () => handlers.current.cancel();
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', blur);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('zenix-assistant-conversation', request);
    window.addEventListener('zenix-assistant-input', input);
    window.addEventListener('zenix-assistant-cancel', cancelRequest);
    window.addEventListener('zenix-assistant-silence', silence);
    window.addEventListener('zenix-karaoke-voice-lock', blur);
    const startStop = mobile ? undefined : window.yzqxy?.companion?.onVoiceStart?.(() => {blur(); silence();});
    const stop = mobile ? undefined : window.yzqxy?.companion?.onVoice?.(value => {
      if (!active.current && !karaokeOwnsMicrophone()) void handlers.current.accept(value);
    });
    return () => {
      alive.current = false;
      revision.current++;
      stopRecording();
      silence();
      clearTimeout(reactionTimer.current);
      removeVoice?.(); stop?.(); startStop?.();
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', blur);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('zenix-assistant-conversation', request);
      window.removeEventListener('zenix-assistant-input', input);
      window.removeEventListener('zenix-assistant-cancel', cancelRequest);
      window.removeEventListener('zenix-assistant-silence', silence);
      window.removeEventListener('zenix-karaoke-voice-lock', blur);
      runtime.detach();
    };
  }, [runtime, session, mobile, native, invoke, experience, stopRecording, silence]);

  const closePanel = useCallback(() => {
    if (active.current) {revision.current++; stopRecording();}
    setPrefsOpen(false);
    setTopDockOpen(false);
    setBottomDockOpen(false);
    setOpen(false);
  }, [stopRecording]);
  useEffect(() => {
    if (!open) return;
    const outside = (event:PointerEvent) => {
      if (active.current?.held || !(event.target instanceof Element)) return;
      if (event.target.closest('.assistant-conversation,.zenix-glass-dialog,.zenix-glass-dialog-backdrop,.zenix-glass-dialog-card,[role="alertdialog"],[role="dialog"],dialog[open]')) return;
      closePanel();
    };
    document.addEventListener('pointerdown',outside,true);
    return () => document.removeEventListener('pointerdown',outside,true);
  }, [open,closePanel]);
  useEffect(() => {
    if (!open || !backHandler) return;
    backHandler.current = () => {
      if (mobile && (topDockOpen || bottomDockOpen)) {
        setTopDockOpen(false);
        setBottomDockOpen(false);
        return;
      }
      closePanel();
    };
    return () => { backHandler.current = undefined; };
  }, [open, closePanel, backHandler, mobile, topDockOpen, bottomDockOpen]);
  useEffect(() => {
    if (!suppressed || open) return;
    if (active.current) {revision.current++; stopRecording();}
    silence();
    setOpen(false);
  }, [suppressed, open, stopRecording, silence]);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!mobile && !active.current) document.querySelector<HTMLTextAreaElement>('.assistant-chat .zenix-chat-input textarea')?.focus({preventScroll: true});
    return () => {if (previous?.isConnected) previous.focus({preventScroll: true});};
  }, [open, mobile]);
  const confirm = async (token: string) => {
    silence(); revision.current++; setVoiceMessage(undefined); await session.confirm(token);
  };
  const choose = async (ref: string) => {
    silence(); revision.current++; setVoiceMessage(undefined); await session.chooseCandidate(ref);
  };
  const shy = () => {
    if (active.current || snapshot.busy) return;
    silence();
    const token = ++revision.current;
    const mood = (['shy', 'greeting', 'cheer'] as const)[reaction.current++ % 3];
    answer(mood === 'shy' ? '突然被你碰到，有一点害羞……' : mood === 'greeting'
      ? '你好呀，助手在这里。' : '和你一起听歌很开心！', mood, token);
    clearTimeout(reactionTimer.current);
    reactionTimer.current = setTimeout(() => {
      if (token === revision.current) experience(remoteCharacterPhase(session.getSnapshot().status) as Phase);
    }, 3500);
  };

  const microphoneText = phase === 'listening' ? '松开发送' : phase === 'preparing' ? '准备中'
    : phase === 'thinking' && active.current ? '识别中' : snapshot.busy ? '处理中' : '按住说话';

  const liveStatus = phase === 'listening' ? '正在听…'
    : phase === 'preparing' ? '准备中…'
      : phase === 'thinking' || phase === 'executing' ? '处理中…'
        : phase === 'talking' ? '朗读中'
          : snapshot.confirmation ? '待确认'
            : '';

  const startEdgeDrag = (edge: 'top' | 'bottom', event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || !event.isPrimary) return;
    edgeDrag.current = {edge, startY: event.clientY, dragged: false};
    suppressEdgeClick.current = null;
    try {event.currentTarget.setPointerCapture(event.pointerId);} catch {}
  };
  const moveEdgeDrag = (edge: 'top' | 'bottom', event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = edgeDrag.current;
    if (!drag || drag.edge !== edge) return;
    const dy = event.clientY - drag.startY;
    if (Math.abs(dy) < 18) return;
    drag.dragged = true;
    suppressEdgeClick.current = edge;
    if (edge === 'top') {
      const next = dy > 0;
      setTopDockOpen(next);
      if (next) setBottomDockOpen(false);
    } else {
      const next = dy < 0;
      setBottomDockOpen(next);
      if (next) setTopDockOpen(false);
    }
  };
  const endEdgeDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    edgeDrag.current = null;
  };
  const toggleEdgeDock = (edge: 'top' | 'bottom') => {
    if (suppressEdgeClick.current === edge) {
      suppressEdgeClick.current = null;
      return;
    }
    if (edge === 'top') {
      setTopDockOpen(prev => {
        const next = !prev;
        if (next) setBottomDockOpen(false);
        return next;
      });
    } else {
      setBottomDockOpen(prev => {
        const next = !prev;
        if (next) setTopDockOpen(false);
        return next;
      });
    }
  };
  const collapseMobileDocks = useCallback(() => {
    if (!mobile) return;
    if (topDockOpen) setTopDockOpen(false);
    if (bottomDockOpen && !active.current) setBottomDockOpen(false);
  }, [mobile, topDockOpen, bottomDockOpen]);

  const openModelSettingsPage = useCallback(() => {
    setTopDockOpen(false);
    setBottomDockOpen(false);
    const hasAppHost = Boolean(document.querySelector('.yz-shell, .zenix-mobile'));
    if (mobile || hasAppHost) {
      closePanel();
      requestOpenModelSettings();
      return;
    }
    setPrefsOpen(true);
    requestAnimationFrame(() => {
      const details = document.querySelector<HTMLDetailsElement>('.assistant-chat .assistant-model-details');
      if (details) details.open = true;
    });
  }, [mobile, closePanel]);

  const headerLeading = <>
    <div className="assistant-chat-character" data-state={phase} data-animated="true">
      <button type="button" aria-label="轻触助手：害羞回应" onClick={shy}><SkinCharacter state={phase} invoke={invoke}/></button>
      <span className="assistant-expression" aria-hidden="true">{phase === 'shy' ? '♡' : phase === 'listening' ? '•••' : phase === 'thinking' ? '⋯' : phase === 'success' ? '✦' : ''}</span>
    </div>
    <div className="assistant-topbar-title">
      <strong>Zenbot</strong>
      {liveStatus && <span className="assistant-header-status" data-phase={phase}><i aria-hidden="true"/>{liveStatus}</span>}
    </div>
  </>;

  const headerTrailing = <div className="assistant-header-actions">
    {mobile
      ? <button type="button" aria-label="模型与助手设置" title="模型与助手设置" onClick={() => {setTopDockOpen(false); closePanel(); window.dispatchEvent(new CustomEvent('zenix-open-workbench', {detail: {tab: 'assistant'}}));}}><SlidersHorizontal size={15}/></button>
      : <button type="button" aria-label="语音与模型设置" title="语音与模型设置" aria-expanded={prefsOpen} aria-pressed={prefsOpen} onClick={() => setPrefsOpen(value => !value)}><SlidersHorizontal size={15}/></button>}
    <button type="button" aria-label="关闭语音助手" title="收起聊天" onClick={closePanel}><X size={16}/></button>
  </div>;

  return createPortal(<aside className={`assistant-conversation ${mobile ? 'is-mobile' : ''}`} data-open={open} data-phase={phase} data-mobile-suppressed={mobile && suppressed && !open || undefined} hidden={suppressed && !open} aria-hidden={suppressed && !open || undefined} aria-label="助手语音助手"
    onPointerDownCapture={() => {heldPointer.current = null;}}
    onClickCapture={event => {
      // A touch release can synthesize a click after the status has moved buttons.
      // Consume only the click belonging to the hold; a new pointerdown clears it.
      const pointerId = (event.nativeEvent as PointerEvent).pointerId;
      if (heldPointer.current !== null && pointerId === heldPointer.current) {
        heldPointer.current = null; event.preventDefault(); event.stopPropagation();
      }
    }} style={!mobile && open ? {right: companionChatRight(companionAnchor)} : undefined} onKeyDown={event => {if (event.key === 'Escape' && !event.defaultPrevented) {event.preventDefault();event.stopPropagation();if (prefsOpen) setPrefsOpen(false); else if (mobile && (topDockOpen || bottomDockOpen)) {setTopDockOpen(false); setBottomDockOpen(false);} else closePanel();}}}>
    {mobile && open && <div className="assistant-mobile-scrim" aria-hidden="true" onClick={closePanel}/>}
    <AssistantCornerCharacter hidden={false} chatOpen={open} phase={phase} reaction={snapshot.reaction} invoke={invoke} onOpen={() => open ? closePanel() : setOpen(true)} onAnchor={updateAnchor}/>
    {open && <section className="assistant-chat" aria-label="与助手交流"
      data-top-dock={mobile ? (topDockOpen ? 'open' : 'collapsed') : undefined}
      data-bottom-dock={mobile ? (bottomDockOpen ? 'open' : 'collapsed') : undefined}>
      {mobile && <button type="button" className="assistant-edge-handle is-top" data-edge-toggle="top"
        data-arrow={topDockOpen ? 'inward' : 'outward'} aria-expanded={topDockOpen}
        aria-label={topDockOpen ? '收起顶部功能栏' : '展开顶部功能栏'}
        onPointerDown={event => startEdgeDrag('top', event)}
        onPointerMove={event => moveEdgeDrag('top', event)}
        onPointerUp={endEdgeDrag}
        onPointerCancel={endEdgeDrag}
        onClick={() => toggleEdgeDock('top')}>
        {liveStatus && !topDockOpen && <i className="assistant-edge-dot" aria-hidden="true"/>}
        <ChevronUp size={14} aria-hidden="true"/>
      </button>}
      <ChatWorkspace session={session} snapshot={snapshot} mobile={mobile} onStop={cancel} onSubmit={() => {silence(); if (mobile) setBottomDockOpen(false);}}
        notice={voiceMessage} headerLeading={headerLeading} headerTrailing={headerTrailing}
        topDockOpen={mobile ? topDockOpen : true}
        onFeedInteract={collapseMobileDocks}
        onTopActionComplete={mobile ? () => setTopDockOpen(false) : undefined}
        onRequestComposer={mobile ? () => {setTopDockOpen(false); setBottomDockOpen(true);} : undefined}
        onOpenModelSettings={openModelSettingsPage}/>
      {mobile && <button type="button" className="assistant-edge-handle is-bottom" data-edge-toggle="bottom"
        data-arrow={bottomDockOpen ? 'inward' : 'outward'} aria-expanded={bottomDockOpen}
        aria-label={bottomDockOpen ? '收起输入与语音栏' : '展开输入与语音栏'}
        onPointerDown={event => startEdgeDrag('bottom', event)}
        onPointerMove={event => moveEdgeDrag('bottom', event)}
        onPointerUp={endEdgeDrag}
        onPointerCancel={endEdgeDrag}
        onClick={() => toggleEdgeDock('bottom')}>
        <ChevronDown size={14} aria-hidden="true"/>
      </button>}
      {mobile && <button className="assistant-hold-voice" disabled={snapshot.busy} data-phase={phase}
        aria-label="按住与助手说话" title={microphoneText} aria-pressed={phase === 'listening'}
        onContextMenu={event => event.preventDefault()}
        onClick={event => {event.preventDefault(); event.stopPropagation();}}
        onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary) return;
          event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
          heldPointer.current = event.pointerId;
          pointerY.current = event.clientY; void begin('pointer');
        }}
        onPointerMove={event => {if (active.current?.held && active.current.source === 'pointer' && pointerY.current - event.clientY > 72) {cancel(); setBottomDockOpen(false);}}}
        onPointerUp={() => {
          if (active.current?.source === 'pointer') void release();
        }}
        onPointerCancel={() => {if(active.current?.held&&active.current.source==='pointer'){cancel(); setBottomDockOpen(false);}}}
        onLostPointerCapture={() => {if (active.current?.held && active.current.source === 'pointer') {cancel(); setBottomDockOpen(false);}}}
        onKeyDown={event => {
          if (event.code === 'Space' || event.key === 'Enter') {
            event.preventDefault(); if (!event.repeat) void begin('keyboard');
          }
        }}
        onKeyUp={event => {if (event.code === 'Space' || event.key === 'Enter') {event.preventDefault(); void release();}}}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0014 0v-2M12 19v3M8 22h8"/></svg>
        <span className="assistant-hold-voice-label">{microphoneText}</span>
      </button>}

      {phase === 'talking' && <button className="assistant-inline-pill" onClick={() => {silence(); experience('idle', '已停止朗读，文字结果保留。');}}>停止朗读</button>}
      {!mobile && <details className="assistant-preferences" open={prefsOpen} onToggle={event => setPrefsOpen(event.currentTarget.open)}><summary className="zenix-visually-hidden">语音与连接<ChevronDown size={14}/></summary><div className="assistant-preferences-sheet">
      <div className="assistant-preferences-head"><strong>语音与模型</strong><button type="button" aria-label="收起语音与模型设置" onClick={() => setPrefsOpen(false)}><X size={15}/></button></div>
      <label className="assistant-spoken"><input type="checkbox" checked={spoken} onChange={event => {
        setSpoken(event.target.checked);
        if (!event.target.checked) silence();
        try {localStorage.setItem('zenix.assistant.spoken.v1', String(event.target.checked));} catch {}
        window.dispatchEvent(new Event('zenix-assistant-spoken-changed'));
      }}/>语音回复</label>
      {!provided && (!mobile || native) && <div className="assistant-voice-picker" role="group" aria-label="播报音色">
        <div className="assistant-voice-grid">{ASSISTANT_VOICE_PRESETS.map(item => (
          <button key={item.id} type="button" className="assistant-voice-chip" data-selected={voiceId === item.id || undefined}
            aria-pressed={voiceId === item.id} onClick={() => previewVoice(item.id)}>
            <strong>{item.name}</strong><span>{item.tag}</span>
          </button>
        ))}</div>
        <small>自然神经网络音色，点击即切换并试听；断网时自动切系统音色。</small>
      </div>}
      <details className="assistant-model-details"><summary>模型连接设置</summary>
        <ModelSettings mobile={mobile} transport={runtime.transport} onConfigurationChanged={()=>session.configurationChanged()}/>
      </details>
      <small>在应用空白处按住空格说话；输入框内空格照常输入。</small>
      </div></details>}
      {(active.current || snapshot.busy) && <button className="assistant-inline-pill" onClick={cancel}>取消本次对话</button>}
    </section>}
  </aside>, document.body);
}
