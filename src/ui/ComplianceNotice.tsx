import { ShieldCheck } from 'lucide-react';
import './ComplianceNotice.css';

export default function ComplianceNotice({ compact = false }: { compact?: boolean }) {
  return (
    <aside
      className={`zenix-compliance-notice${compact ? ' is-compact' : ''}`}
      aria-label="开源合规与免责声明"
    >
      <div className="zenix-compliance-head">
        <ShieldCheck size={17} aria-hidden="true" />
        <strong>开源合规与免责声明</strong>
      </div>
      <ul>
        <li>
          <strong>零内置音源：</strong>
          本软件仅作为本地音频播放器与开放插件宿主，不内置、不推荐、也不分发任何第三方音乐源或商业音乐平台接口。
        </li>
        <li>
          <strong>纯技术学习与非商业用途：</strong>
          本项目遵循 Apache-2.0 协议开源，无商业收费、无广告、无会员解锁功能。
        </li>
        <li>
          <strong>内容责任自负：</strong>
          用户自行导入的本地音频或外部兼容脚本，其来源合法性与版权责任均由用户自行承担；本软件不存储、不提供任何版权音频流。
        </li>
      </ul>
    </aside>
  );
}
