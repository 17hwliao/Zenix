/** A tiny launcher that keeps the optional workbench and assistant engine out of startup. */
export default function FeatureLauncherButton() {
  return (
    <button
      type="button"
      className="zenix-tools-launch mobile-button mobile-button--primary"
      data-mobile-button="primary"
      onClick={() => window.dispatchEvent(new CustomEvent('zenix-open-workbench', { detail: { tab: 'personal' } }))}
    >
      音乐工作台与助手
    </button>
  );
}
