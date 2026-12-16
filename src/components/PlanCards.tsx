import React from 'react';
import type { BillingPlan } from './PricingScreen';
import {
  PROMO_PERCENT,
  formatMoney,
  formatPrice,
  promoDiscountedPriceCents,
  promoSavingsCents,
} from '../lib/promo';

/** Shared price block: crossed-out regular price + discounted price + badge + savings.
 *  Falls back to the plain price when the sale is off, the plan is the user's current
 *  plan, or the price can't be read. */
export const PlanPriceBlock: React.FC<{
  plan: BillingPlan;
  promoActive: boolean;
  isOwned: boolean;
  compact?: boolean;
}> = ({ plan, promoActive, isOwned, compact = false }) => {
  const validPrice = Number.isFinite(plan.price_cents) && plan.price_cents > 0;
  const showDiscount = promoActive && validPrice && !isOwned;
  if (!showDiscount) {
    return (
      <div className="flex items-baseline gap-1">
        <span className={`${compact ? 'text-xl' : 'text-3xl'} font-tabular font-bold text-[#f5f2ec]`}>
          {formatPrice(plan.price_cents)}
        </span>
      </div>
    );
  }
  const discountedCents = promoDiscountedPriceCents(plan.price_cents);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-sm font-tabular text-[#858076] line-through">
          {formatPrice(plan.price_cents)}
        </span>
        <span className="px-2 py-0.5 rounded-full text-[10px] font-sans font-bold bg-[#c5a059] text-[#09090b]">
          {`${PROMO_PERCENT}% off`}
        </span>
      </div>
      <div className="flex items-baseline gap-1">
        <span className={`${compact ? 'text-xl' : 'text-3xl'} font-tabular font-bold text-[#f5e3b3]`}>
          {formatPrice(discountedCents)}
        </span>
      </div>
      <span className="text-[11px] font-sans text-[#6ee7b7]">
        {`Save ${formatMoney(promoSavingsCents(plan.price_cents))}`}
      </span>
    </div>
  );
};

/** Compact plan row used inside the out-of-credits pop-up. */
export const CompactPlanCard: React.FC<{
  plan: BillingPlan;
  promoActive: boolean;
  isOwned: boolean;
  popular?: boolean;
  onChoose: (tier: string) => void;
}> = ({ plan, promoActive, isOwned, popular = false, onChoose }) => (
  <div
    className={`rounded-lg p-3 flex items-center gap-3 border ${
      popular ? 'border-[#c5a059]/60 bg-[#171510]' : 'border-white/[0.09] bg-[#111114]'
    }`}
  >
    <div className="flex-1 min-w-0">
      <p className="font-editorial text-base text-[#f5f2ec] truncate">{plan.name}</p>
      <p className="text-[11px] text-[#a8a398] font-sans">
        {`${plan.monthly_credits.toLocaleString()} credits/mo`}
        {plan.max_clip_seconds ? ` · up to ${Math.floor(plan.max_clip_seconds / 60)} min songs` : ''}
      </p>
      <div className="mt-1">
        <PlanPriceBlock plan={plan} promoActive={promoActive} isOwned={isOwned} compact />
      </div>
    </div>
    <button
      type="button"
      disabled={isOwned}
      onClick={() => onChoose(plan.tier)}
      className={`shrink-0 min-h-[44px] px-3.5 rounded-md text-xs font-sans font-semibold transition-colors ${
        isOwned
          ? 'bg-[#1a1a22] text-[#6d6860] cursor-default'
          : popular
            ? 'bg-[#c5a059] hover:bg-[#d8ba7f] text-[#09090b] cursor-pointer'
            : 'bg-[#1a1a22] hover:bg-[#252532] border border-white/[0.1] text-[#ede8df] cursor-pointer'
      }`}
    >
      {isOwned ? 'Current plan' : 'Choose'}
    </button>
  </div>
);
export type BillingPlanRow = BillingPlan;
