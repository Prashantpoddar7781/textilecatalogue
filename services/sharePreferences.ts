import { ShareOptions } from '../types';

const STORAGE_KEY = 'textilehub_share_preferences';

/** Defaults for share dialog; merged with stored partials on load. */
export const DEFAULT_SHARE_OPTIONS: ShareOptions = {
  includeWholesale: false,
  includeRetail: false,
  includeFabric: true,
  includeDescription: false,
  includeFirmName: false,
  includeCatalogueName: false,
  includeDesignName: true
};

export const LABEL_FONT_SIZES = [
  { id: 'normal', label: 'Normal', scale: 1 },
  { id: 'medium', label: 'Medium', scale: 1.22 },
  { id: 'large', label: 'Large', scale: 1.42 }
] as const;

export type LabelFontSize = (typeof LABEL_FONT_SIZES)[number]['id'];

export function isLabelFontSize(value: unknown): value is LabelFontSize {
  return LABEL_FONT_SIZES.some(item => item.id === value);
}

export function labelFontScale(size: LabelFontSize): number {
  return LABEL_FONT_SIZES.find(item => item.id === size)?.scale ?? 1;
}

export function loadSharePreferences(): {
  options: ShareOptions;
  selectedPriceType: string;
  labelFontSize: LabelFontSize;
} {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { options: { ...DEFAULT_SHARE_OPTIONS }, selectedPriceType: 'base', labelFontSize: 'normal' };
    }
    const parsed = JSON.parse(raw) as Partial<{
      options: Partial<ShareOptions>;
      selectedPriceType: string;
      labelFontSize: string;
    }>;
    return {
      options: { ...DEFAULT_SHARE_OPTIONS, ...parsed.options },
      selectedPriceType:
        typeof parsed.selectedPriceType === 'string' ? parsed.selectedPriceType : 'base',
      labelFontSize: parsed.labelFontSize === 'xlarge'
        ? 'large'
        : (isLabelFontSize(parsed.labelFontSize) ? parsed.labelFontSize : 'normal')
    };
  } catch {
    return { options: { ...DEFAULT_SHARE_OPTIONS }, selectedPriceType: 'base', labelFontSize: 'normal' };
  }
}

export function saveSharePreferences(data: {
  options: ShareOptions;
  selectedPriceType: string;
  labelFontSize?: LabelFontSize;
}): void {
  try {
    const current = loadSharePreferences();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      options: data.options,
      selectedPriceType: data.selectedPriceType,
      labelFontSize: data.labelFontSize || current.labelFontSize
    }));
  } catch {
    // quota / private mode
  }
}
