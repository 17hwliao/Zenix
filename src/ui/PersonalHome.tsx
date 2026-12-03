import {Plus, Upload} from 'lucide-react';
import type {PersonalState} from '../core/types';
import type {TrackView} from './types';
import DesktopLibraryHome from './DesktopLibraryHome';
import './PersonalHome.css';

type Props = {
  personal: PersonalState;
  onPlayTrack: (track: TrackView, queue?: TrackView[]) => void;
  onOpenManager: (id: string) => void;
  onImportFolder: () => void | Promise<void>;
  onAddFiles?: () => void | Promise<void>;
  onImportPlaylist?: () => void | Promise<void>;
  onSearch: () => void;
  onSpace?: () => void;
  onTool?: (id: string) => void;
};

export default function PersonalHome(props: Props) {
  return (
    <div className="zenix-home-space is-library-layout">
      <div className="zenix-home-scroll" tabIndex={0} aria-label="个人首页内容">
        <DesktopLibraryHome
          personal={props.personal}
          onSearch={props.onSearch}
          onOpenCollection={props.onOpenManager}
          onPlay={props.onPlayTrack}
          onSpace={props.onSpace}
          onTool={props.onTool}
        />
        <div className="zenix-home-foot">
          <div>
            <button type="button" onClick={() => void props.onImportFolder()}>
              <Upload size={13} aria-hidden="true"/>导入文件夹
            </button>
            {props.onAddFiles && (
              <button type="button" onClick={() => void props.onAddFiles?.()}>
                <Plus size={13} aria-hidden="true"/>添加音乐文件
              </button>
            )}
            {props.onImportPlaylist && (
              <button type="button" onClick={() => void props.onImportPlaylist?.()}>
                导入 M3U 歌单
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
