import type {ReactNode} from 'react';
import type {MobileButtonVariant} from '../mobile/MobileButton';

type FeatureLauncherButtonProps = {
  tab?: string;
  karaokeMode?: 'solo' | 'lan';
  focused?: boolean;
  variant?: MobileButtonVariant;
  className?: string;
  icon?: ReactNode;
  children?: ReactNode;
  'aria-label'?: string;
};

/** A tiny launcher that keeps the optional workbench and assistant engine out of startup. */
export default function FeatureLauncherButton({
  tab = 'personal',
  karaokeMode,
  focused = false,
  variant = 'primary',
  className = '',
  icon,
  children,
  'aria-label': ariaLabel,
}: FeatureLauncherButtonProps) {
  const content = children ?? (icon ? null : '音乐工作台与助手');
  return (
    <button
      type="button"
      className={`zenix-tools-launch mobile-button mobile-button--${variant} zx-btn zx-btn--${variant}${className ? ` ${className}` : ''}`}
      data-mobile-button={variant}
      data-feature-tab={tab}
      data-karaoke-mode={karaokeMode}
      aria-label={ariaLabel}
      onClick={() => window.dispatchEvent(new CustomEvent('zenix-open-workbench', {
        detail: {tab, ...(karaokeMode ? {karaokeMode} : {}), ...(focused ? {focused: true} : {})},
      }))}
    >
      {icon}
      {content}
    </button>
  );
}
