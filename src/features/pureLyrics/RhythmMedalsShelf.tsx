import {useEffect, useRef, useState} from 'react';
import type {TrackView} from '../../ui/types';
import {recordingIdentity} from '../recording';
import {deleteRhythmRecord, MEDAL_META, recordId, toggleMedalPinned, useRhythmRecords} from './storage';
import {FxButton, MedalBadge} from './MedalBadge';
import type {RhythmLiveState} from './types';

export function Breakdown({live: r}: {live: RhythmLiveState}) {
  return (
    <dl className="fx-stats">
      {(['perfect', 'great', 'good', 'miss', 'maxCombo', 'scoreRatio'] as const).map((key) => (
        <div key={key}>
          <dt>{key === 'maxCombo' ? 'MAX COMBO' : key === 'scoreRatio' ? '得分占比' : key.toUpperCase()}</dt>
          <dd>{key === 'scoreRatio' ? (r.scoreRatio * 100).toFixed(2) + '%' : r[key]}</dd>
        </div>
      ))}
    </dl>
  );
}

export function RhythmMedalsShelf<T extends TrackView>({
  variant,
  tracks,
  onPlay,
}: {
  variant: 'desktop-home' | 'island-dock' | 'mobile-home' | 'mobile-island';
  tracks: () => T[];
  onPlay: (song: T) => void;
}) {
  const pinned = useRhythmRecords().filter((record) => record.pinnedToHome);
  const [selected, select] = useState(''),
    [confirm, setConfirm] = useState(false),
    [error, setError] = useState('');
  const record = pinned.find((r) => recordId(r) === selected);
  const dialog = useRef<HTMLDialogElement>(null);
  const song =
    record &&
    tracks().find(
      (item) => recordingIdentity(item as Parameters<typeof recordingIdentity>[0]) === record.trackIdentity
    );
  useEffect(() => {
    const node = dialog.current;
    if (!node || !record) return;
    node.showModal();
    return () => node.close();
  }, [!!record]);
  function close() {
    select('');
    setConfirm(false);
    setError('');
  }
  function change(remove: boolean) {
    try {
      (remove ? deleteRhythmRecord : toggleMedalPinned)(selected);
      close();
    } catch (e) {
      setError(String(e));
    }
  }
  if (!pinned.length) return null;
  return (
    <section className={'fx-shelf ' + variant} aria-label="音游奖牌">
      <div className="fx-showcase">
        {pinned.map((r) => (
          <FxButton
            key={recordId(r)}
            variant="ghost"
            onClick={() => select(recordId(r))}
            title={r.title + ' · ' + MEDAL_META[r.tier].name}
          >
            <MedalBadge record={r} />
            <span>
              {r.title}
              <small>
                {r.score.toLocaleString()} · {(r.accuracy * 100).toFixed(1)}%
              </small>
            </span>
          </FxButton>
        ))}
      </div>
      {record && (
        <dialog ref={dialog} className="fx-detail" aria-label="奖牌详情" onCancel={close}>
          <FxButton variant="icon" aria-label="关闭奖牌详情" onClick={close}>
            ×
          </FxButton>
          <MedalBadge record={record} />
          <h2>{record.title}</h2>
          <p>
            {record.artist} · {MEDAL_META[record.tier].name}
          </p>
          <strong>
            {record.score.toLocaleString()} · 准确率 {(record.accuracy * 100).toFixed(2)}%
          </strong>
          <Breakdown live={record} />
          {error && <p role="alert">{error}</p>}
          <div>
            {song && (
              <FxButton
                variant="primary"
                onClick={() => {
                  close();
                  onPlay(song);
                }}
              >
                播放该曲
              </FxButton>
            )}
            <FxButton onClick={() => change(false)}>取消首页展示</FxButton>
            <FxButton variant="danger" onClick={() => (confirm ? change(true) : setConfirm(true))}>
              {confirm ? '确认移除记录' : '移除记录'}
            </FxButton>
          </div>
        </dialog>
      )}
    </section>
  );
}
