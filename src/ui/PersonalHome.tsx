import {Plus, Upload} from 'lucide-react';
import DesktopLibraryHome, {type HomeProps} from './DesktopLibraryHome';
import './PersonalHome.css';

export default function PersonalHome({onAddFiles, ...home}: HomeProps & {onAddFiles?: () => void | Promise<void>}) {
  return (
    <div className="zenix-home-space is-library-layout">
      <div className="zenix-home-scroll" tabIndex={0} aria-label="个人首页内容">
        <DesktopLibraryHome {...home}/>
        <div className="zenix-home-foot">
          <div>
            <button type="button" onClick={() => void home.onImportFolder()}>
              <Upload size={13} aria-hidden="true"/>导入文件夹
            </button>
            {onAddFiles && <button type="button" onClick={() => void onAddFiles()}>
              <Plus size={13} aria-hidden="true"/>添加音乐文件
            </button>}
            {home.onImportPlaylist && home.personal.playlists.length > 0 &&
              <button type="button" onClick={() => void home.onImportPlaylist?.()}>导入 M3U 歌单</button>}
          </div>
        </div>
      </div>
    </div>
  );
}
