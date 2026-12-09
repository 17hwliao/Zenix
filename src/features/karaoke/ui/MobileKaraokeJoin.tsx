import {useId, useRef, useState, type FormEvent} from 'react';
import {ClipboardPaste, Link2} from 'lucide-react';
import {parseKaraokeAddress} from '../lan/secure-channel';
import {KaraokeErrorNotice, KaraokePageFrame, KaraokeStatusNotice, KaraokeWaitingPanel} from './components';
import {extractKaraokeEndpoint, readKaraokeInviteText} from './karaoke-invitation';
import type {KaraokeUiAction, KaraokeUiStatusProps, KaraokeUiValueAction} from './types';
import './karaoke-ui.css';
import './karaoke-mobile.css';

export interface KaraokeJoinInput {
  address: string;
  roomCode: string;
  displayName: string;
  password?: string;
}

export interface MobileKaraokeJoinProps extends KaraokeUiStatusProps {
  onJoin: KaraokeUiValueAction<KaraokeJoinInput>;
  onBack?: KaraokeUiAction;
}

export function normalizeKaraokeGuestAddress(value: string): string | null {
  if (value.length > 128) return null;
  try {
    const {endpoint, publicKey} = parseKaraokeAddress(value.replace(/：/g, ':'));
    return `${endpoint}#${publicKey}`;
  } catch {
    return null;
  }
}

export function readKaraokeGuestInvite(value: string): {address: string; roomCode?: string} | null {
  return readKaraokeInviteText(value);
}

function readSavedNickname(): string {
  try {
    return localStorage.getItem('zenix.karaoke.nickname')?.trim().slice(0, 40) || '';
  } catch {
    return '';
  }
}

function saveNickname(name: string): void {
  try {
    if (name.trim()) localStorage.setItem('zenix.karaoke.nickname', name.trim().slice(0, 40));
  } catch {
    // Ignore storage unavailability.
  }
}

export default function MobileKaraokeJoin({
  phase, statusTitle, statusMessage, error, onDismissError, onDismissStatus, onRetry, onJoin, onBack,
}: MobileKaraokeJoinProps) {
  const [inviteInput, setInviteInput] = useState('');
  const [inviteHint, setInviteHint] = useState('');
  const [address, setAddress] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [displayName, setDisplayName] = useState(readSavedNickname);
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submitPending = useRef(false);
  const [validated, setValidated] = useState(false);
  const [localError, setLocalError] = useState('');
  const formId = useId();
  const normalizedAddress = normalizeKaraokeGuestAddress(address);
  const recognizedInvite = Boolean(normalizedAddress && /^\d{6}$/.test(roomCode));
  const badAddress = validated && !normalizedAddress;
  const badCode = validated && !/^\d{6}$/.test(roomCode);
  const badName = validated && !displayName.trim();
  const waiting = phase === 'waiting';
  const busy = submitting || phase === 'loading' || phase === 'reconnecting';

  function applyInvite(raw: string): boolean {
    const invitation = readKaraokeGuestInvite(raw);
    if (!invitation) return false;
    setAddress(invitation.address);
    if (invitation.roomCode) setRoomCode(invitation.roomCode);
    setInviteHint(`已识别房间${invitation.roomCode ? ` ${invitation.roomCode}` : ''} · ${extractKaraokeEndpoint(invitation.address)}`);
    return true;
  }

  async function pasteInviteFromClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setInviteHint('剪贴板为空，请先复制房主发来的邀请链接。');
        return;
      }
      setInviteInput(text);
      if (!applyInvite(text)) {
        setInviteHint('未识别到有效的 Zenix 房间邀请链接，请核对后重试。');
      }
    } catch {
      setInviteHint('无法读取剪贴板，请长按上方输入框手动粘贴。');
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitPending.current || busy) return;
    setValidated(true);
    const name = displayName.trim();
    if (!normalizedAddress || !/^\d{6}$/.test(roomCode) || !name) return;
    saveNickname(name);
    submitPending.current = true;
    setSubmitting(true);
    setLocalError('');
    try {
      await onJoin({address: normalizedAddress, roomCode, displayName: name, ...(password ? {password} : {})});
    } catch {
      setLocalError('未能提交加入请求，请核对房间信息后重试。');
    } finally {
      submitPending.current = false;
      setSubmitting(false);
    }
  }

  return (
    <KaraokePageFrame title="加入歌曲 PK 房间" eyebrow="局域网红蓝对战" phase={phase} onBack={onBack} mobile>
      {waiting ? <KaraokeWaitingPanel roomCode={roomCode} /> : (
        phase === 'loading' || phase === 'reconnecting' || phase === 'rejected' || phase === 'host-stopped' ? (
          <KaraokeStatusNotice phase={phase} title={statusTitle} message={statusMessage} onDismiss={onDismissStatus} />
        ) : null
      )}
      {error && <KaraokeErrorNotice error={error} onDismiss={onDismissError} onRetry={onRetry} />}
      {!error && localError && (
        <KaraokeErrorNotice error={{message: localError}} onDismiss={() => setLocalError('')} />
      )}
      {!waiting && (
        <form className="zenix-karaoke-mobile-join" onSubmit={(event) => void submit(event)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault();
          }} noValidate>
          <p>连接同一 Wi-Fi 后，粘贴房主转发的文字链接或邀请文案，自动填入信息即可直接加入。</p>
          <div className="zenix-karaoke-quick-invite">
            <label htmlFor={`${formId}-invite`}><Link2 aria-hidden="true" />粘贴邀请链接</label>
            <div className="zenix-karaoke-quick-invite-row">
              <input id={`${formId}-invite`} name="invite" type="text" autoComplete="off" autoCapitalize="none"
                spellCheck={false} value={inviteInput} maxLength={4096} placeholder="粘贴房主发来的邀请链接或文案"
                onChange={(event) => {
                  const text = event.target.value;
                  setInviteInput(text);
                  if (!text.trim()) {
                    setInviteHint('');
                    return;
                  }
                  if (!applyInvite(text)) {
                    setInviteHint('请粘贴完整的 zenix://karaoke-join 链接或完整邀请文案。');
                  }
                }}
                onPaste={(event) => {
                  const text = event.clipboardData.getData('text');
                  if (!text) return;
                  event.preventDefault();
                  setInviteInput(text);
                  if (!applyInvite(text)) {
                    setInviteHint('未识别到有效的房间邀请链接，请核对后重试。');
                  }
                }}
              />
              <button type="button" onClick={() => void pasteInviteFromClipboard()}>
                <ClipboardPaste aria-hidden="true" />粘贴识别
              </button>
            </div>
            {inviteHint && (
              <small className={recognizedInvite ? 'zenix-karaoke-invite-parsed' : 'zenix-karaoke-invite-hint'} role="status">
                {inviteHint}
              </small>
            )}
          </div>
          <label htmlFor={`${formId}-address`}>房主地址</label>
          <input id={`${formId}-address`} name="address" type="text" inputMode="url" autoComplete="off"
            autoCapitalize="none" spellCheck={false} value={address} maxLength={128} placeholder="粘贴房主的邀请链接或连接地址"
            aria-invalid={badAddress || undefined} aria-describedby={badAddress ? `${formId}-address-error` : undefined}
            onChange={(event) => {
              const value = event.target.value;
              if (applyInvite(value)) return;
              setAddress(value);
            }}
            onPaste={(event) => {
              const text = event.clipboardData.getData('text');
              if (!applyInvite(text)) return;
              event.preventDefault();
              setInviteInput(text);
            }}
            required />
          {badAddress && <small id={`${formId}-address-error`}>请粘贴房主分享的邀请链接或完整连接地址，保留 # 后的房间校验信息。</small>}
          <label htmlFor={`${formId}-code`}>六位房号</label>
          <input id={`${formId}-code`} name="roomCode" type="text" inputMode="numeric" autoComplete="off"
            value={roomCode} maxLength={6} placeholder="000000" aria-invalid={badCode || undefined}
            aria-describedby={badCode ? `${formId}-code-error` : undefined}
            onChange={(event) => setRoomCode(event.target.value.replace(/\D/g, '').slice(0, 6))} required />
          {badCode && <small id={`${formId}-code-error`}>请输入六位数字房号。</small>}
          <label htmlFor={`${formId}-name`}>昵称</label>
          <input id={`${formId}-name`} name="displayName" type="text" autoComplete="nickname" value={displayName}
            maxLength={40} aria-invalid={badName || undefined} aria-describedby={badName ? `${formId}-name-error` : undefined}
            onChange={(event) => setDisplayName(event.target.value)} required />
          {badName && <small id={`${formId}-name-error`}>请输入房间里显示的昵称。</small>}
          <label htmlFor={`${formId}-password`}>房间口令 <span>选填</span></label>
          <input id={`${formId}-password`} name="password" type="password" autoComplete="off" value={password}
            maxLength={128} onChange={(event) => setPassword(event.target.value)} />
          <button type="submit" className="zenix-karaoke-primary" disabled={busy}>
            {busy ? '正在连接…' : recognizedInvite ? '直接加入房间' : '申请加入'}
          </button>
        </form>
      )}
    </KaraokePageFrame>
  );
}
