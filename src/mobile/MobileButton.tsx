import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type MobileButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'icon';

type MobileButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: MobileButtonVariant;
  loading?: boolean;
  children: ReactNode;
};

/**
 * The mobile action surface keeps the five semantic variants available to every
 * page while leaving layout-specific sizing to the surrounding component.
 */
export default function MobileButton({
  variant = 'secondary',
  loading = false,
  disabled,
  type = 'button',
  className = '',
  children,
  ...props
}: MobileButtonProps) {
  return (
    <button
      {...props}
      type={type}
      className={`mobile-button mobile-button--${variant} zx-btn zx-btn--${variant}${className ? ` ${className}` : ''}`}
      data-mobile-button={variant}
      data-loading={loading || undefined}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
    >
      {children}
    </button>
  );
}
