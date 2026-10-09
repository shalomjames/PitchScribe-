import React from 'react';

export interface GoldButtonProps {
  children: React.ReactNode;
  onClick?: () => void;
  className?: string;
  type?: 'button' | 'submit' | 'reset';
  'aria-label'?: string;
}

export const GoldButton: React.FC<GoldButtonProps> = ({
  children,
  onClick,
  className = '',
  type = 'button',
  'aria-label': ariaLabel,
}) => {
  return (
    <button
      type={type}
      onClick={onClick}
      aria-label={ariaLabel}
      className={`min-h-[44px] rounded-full inline-flex items-center justify-center font-medium uppercase tracking-widest text-[#0C0C0C] text-xs sm:text-sm md:text-base px-8 py-3 sm:px-10 sm:py-3.5 md:px-12 md:py-4 cursor-pointer transition-all active:scale-[0.98] hover:brightness-105 shadow-[inset_0_1px_1px_rgba(255,255,255,0.4),0_8px_20px_rgba(197,160,89,0.18)] ${className}`}
      style={{
        background: 'linear-gradient(123deg, #7a5a1e 7%, #c5a059 45%, #e8d49a 100%)',
      }}
    >
      {children}
    </button>
  );
};
