export type InterfaceLanguage = 'en' | 'pt-BR';

export type SubtitleOrder = 'primary-top' | 'secondary-top';

export type SubtitlePosition = 'bottom' | 'top';

export type VerticalPosition = 'top' | 'center' | 'bottom';

export type HorizontalPosition = 'left' | 'center' | 'right';

export type SubtitleFontWeight = 400 | 500 | 600 | 700 | 800;

export type SubtitleTextAlign = 'left' | 'center' | 'right';

export type AppearancePresetId = 'cinema' | 'minimal' | 'high-contrast' | 'classic' | 'custom';

export type SyncMode = 'raf' | 'timeupdate';

export interface LanguageOption {
  code: string;
  label: string;
  nativeLabel: string;
}

export interface FontFamilyOption {
  id: string;
  label: string;
  stack: string;
  supportsExtraBold: boolean;
}

export interface SubtitleTrackStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: SubtitleFontWeight;
  italic: boolean;
  textAlign: SubtitleTextAlign;
  textColor: string;
  backgroundEnabled: boolean;
  backgroundColor: string;
  backgroundOpacity: number;
  paddingX: number;
  paddingY: number;
  borderRadius: number;
  outlineEnabled: boolean;
  outlineColor: string;
  outlineWidth: number;
  shadowEnabled: boolean;
  shadowIntensity: number;
  shadowBlur: number;
}

export interface SubtitlePositioningSettings {
  verticalPosition: VerticalPosition;
  horizontalPosition: HorizontalPosition;
  offsetX: number;
  offsetY: number;
  edgeMargin: number;
  maxWidth: number;
  lineSpacing: number;
  subtitleGap: number;
}

export interface GeneralSettings {
  enabled: boolean;
  primaryEnabled: boolean;
  secondaryEnabled: boolean;
  uiLanguage: InterfaceLanguage;
  defaultPrimaryLanguage: string;
  defaultSecondaryLanguage: string;
  subtitleOrder: SubtitleOrder;
  rememberPreferences: boolean;
}

export interface SubtitleAppearanceSettings {
  // Legacy v1 mirror fields (kept in sync for backward compatibility & Popup quick controls)
  fontFamily: string;
  fontSize: number;
  primaryColor: string;
  secondaryColor: string;
  backgroundOpacity: number;
  textOutline: boolean;
  textShadow: boolean;
  position: SubtitlePosition;
  lineSpacing: number;

  // Sprint 29.6 independent per-track & advanced positioning model
  preset: AppearancePresetId;
  primary: SubtitleTrackStyle;
  secondary: SubtitleTrackStyle;
  positioning: SubtitlePositioningSettings;
}

export interface SubtitleSyncSettings {
  primaryOffsetMs: number;
  secondaryOffsetMs: number;
  syncMode: SyncMode;
}

export interface SubtitleShortcutSettings {
  toggleExtension: string;
  togglePrimary: string;
  toggleSecondary: string;
  increaseFontSize: string;
  decreaseFontSize: string;
  adjustSyncForward: string;
  adjustSyncBackward: string;
}

export interface SubtitleMeSettings {
  version: number;
  general: GeneralSettings;
  appearance: SubtitleAppearanceSettings;
  sync: SubtitleSyncSettings;
  shortcuts: SubtitleShortcutSettings;
}

export const SUBTITLE_FONT_WEIGHTS: readonly SubtitleFontWeight[] = [400, 500, 600, 700, 800];

export const SETTINGS_CONSTRAINTS = {
  fontSize: { min: 12, max: 48, step: 1 },
  backgroundOpacity: { min: 0, max: 1, step: 0.05 },
  lineSpacing: { min: 1.0, max: 2.2, step: 0.05 },
  offsetMs: { min: -30000, max: 30000, step: 100 },
  paddingX: { min: 0, max: 32, step: 2 },
  paddingY: { min: 0, max: 24, step: 1 },
  borderRadius: { min: 0, max: 24, step: 1 },
  outlineWidth: { min: 0.5, max: 4, step: 0.5 },
  shadowIntensity: { min: 0, max: 1, step: 0.05 },
  shadowBlur: { min: 0, max: 24, step: 1 },
  offsetX: { min: -40, max: 40, step: 1 },
  offsetY: { min: -40, max: 40, step: 1 },
  edgeMargin: { min: 0, max: 20, step: 1 },
  maxWidth: { min: 40, max: 100, step: 2 },
  subtitleGap: { min: 0, max: 32, step: 2 },
} as const;

export const SUBTITLE_FONT_FAMILIES: readonly FontFamilyOption[] = [
  {
    id: 'inter',
    label: 'Inter (Default)',
    stack: 'Inter, system-ui, -apple-system, sans-serif',
    supportsExtraBold: true,
  },
  {
    id: 'system-sans',
    label: 'System Sans',
    stack: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    supportsExtraBold: true,
  },
  {
    id: 'roboto',
    label: 'Roboto / Arial',
    stack: 'Roboto, Arial, Helvetica, sans-serif',
    supportsExtraBold: true,
  },
  {
    id: 'segoe-helvetica',
    label: 'Segoe UI / Helvetica',
    stack: '"Segoe UI", "Helvetica Neue", Helvetica, Arial, sans-serif',
    supportsExtraBold: false,
  },
  {
    id: 'trebuchet',
    label: 'Trebuchet MS',
    stack: '"Trebuchet MS", "Lucida Grande", "Lucida Sans Unicode", sans-serif',
    supportsExtraBold: false,
  },
  {
    id: 'verdana',
    label: 'Verdana / Tahoma',
    stack: 'Verdana, Tahoma, Geneva, sans-serif',
    supportsExtraBold: false,
  },
  {
    id: 'georgia',
    label: 'Georgia Serif',
    stack: 'Georgia, "Times New Roman", serif',
    supportsExtraBold: false,
  },
  {
    id: 'monospace',
    label: 'JetBrains Mono / Monospace',
    stack: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
    supportsExtraBold: true,
  },
];

export function fontFamilySupportsExtraBold(stack: string): boolean {
  const match = SUBTITLE_FONT_FAMILIES.find((f) => f.stack === stack);
  return match ? match.supportsExtraBold : false;
}

export const SUBTITLE_LANGUAGES: readonly LanguageOption[] = [
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'pt-BR', label: 'Portuguese (Brazil)', nativeLabel: 'Português (Brasil)' },
  { code: 'pt-PT', label: 'Portuguese (Portugal)', nativeLabel: 'Português (Portugal)' },
  { code: 'es', label: 'Spanish', nativeLabel: 'Español' },
  { code: 'fr', label: 'French', nativeLabel: 'Français' },
  { code: 'de', label: 'German', nativeLabel: 'Deutsch' },
  { code: 'it', label: 'Italian', nativeLabel: 'Italiano' },
  { code: 'ja', label: 'Japanese', nativeLabel: '日本語' },
  { code: 'ko', label: 'Korean', nativeLabel: '한국어' },
  { code: 'zh-CN', label: 'Chinese (Simplified)', nativeLabel: '简体中文' },
];

export const DEFAULT_PRIMARY_TRACK_STYLE: SubtitleTrackStyle = {
  fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
  fontSize: 24,
  fontWeight: 500,
  italic: false,
  textAlign: 'center',
  textColor: '#F4F5FA',
  backgroundEnabled: true,
  backgroundColor: '#0B0D12',
  backgroundOpacity: 0.72,
  paddingX: 12,
  paddingY: 6,
  borderRadius: 6,
  outlineEnabled: true,
  outlineColor: '#000000',
  outlineWidth: 1,
  shadowEnabled: true,
  shadowIntensity: 0.85,
  shadowBlur: 8,
};

export const DEFAULT_SECONDARY_TRACK_STYLE: SubtitleTrackStyle = {
  fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
  fontSize: 22,
  fontWeight: 500,
  italic: false,
  textAlign: 'center',
  textColor: '#36CFC9',
  backgroundEnabled: true,
  backgroundColor: '#0B0D12',
  backgroundOpacity: 0.72,
  paddingX: 12,
  paddingY: 6,
  borderRadius: 6,
  outlineEnabled: true,
  outlineColor: '#000000',
  outlineWidth: 1,
  shadowEnabled: true,
  shadowIntensity: 0.85,
  shadowBlur: 8,
};

export const DEFAULT_POSITIONING_SETTINGS: SubtitlePositioningSettings = {
  verticalPosition: 'bottom',
  horizontalPosition: 'center',
  offsetX: 0,
  offsetY: 0,
  edgeMargin: 5,
  maxWidth: 90,
  lineSpacing: 1.35,
  subtitleGap: 6,
};

export interface AppearancePresetDefinition {
  readonly id: Exclude<AppearancePresetId, 'custom'>;
  readonly primary: SubtitleTrackStyle;
  readonly secondary: SubtitleTrackStyle;
  readonly positioning: SubtitlePositioningSettings;
}

export const APPEARANCE_PRESETS: Record<
  Exclude<AppearancePresetId, 'custom'>,
  AppearancePresetDefinition
> = {
  cinema: {
    id: 'cinema',
    primary: {
      ...DEFAULT_PRIMARY_TRACK_STYLE,
      fontWeight: 400,
      textColor: '#FFFFFF',
      textAlign: 'center',
      backgroundEnabled: true,
      backgroundColor: '#0A0C10',
      backgroundOpacity: 0.72,
      paddingX: 14,
      paddingY: 6,
      borderRadius: 6,
      outlineEnabled: false,
      shadowEnabled: true,
      shadowIntensity: 0.75,
      shadowBlur: 6,
    },
    secondary: {
      ...DEFAULT_SECONDARY_TRACK_STYLE,
      fontWeight: 400,
      textColor: '#D6E4FF',
      textAlign: 'center',
      backgroundEnabled: true,
      backgroundColor: '#0A0C10',
      backgroundOpacity: 0.72,
      paddingX: 14,
      paddingY: 6,
      borderRadius: 6,
      outlineEnabled: false,
      shadowEnabled: true,
      shadowIntensity: 0.75,
      shadowBlur: 6,
    },
    positioning: {
      ...DEFAULT_POSITIONING_SETTINGS,
      verticalPosition: 'bottom',
      horizontalPosition: 'center',
      edgeMargin: 6,
      maxWidth: 86,
      lineSpacing: 1.35,
      subtitleGap: 6,
    },
  },
  minimal: {
    id: 'minimal',
    primary: {
      ...DEFAULT_PRIMARY_TRACK_STYLE,
      fontWeight: 500,
      textColor: '#F8FAFC',
      backgroundEnabled: false,
      backgroundColor: '#000000',
      backgroundOpacity: 0,
      paddingX: 6,
      paddingY: 2,
      borderRadius: 0,
      outlineEnabled: true,
      outlineColor: '#000000',
      outlineWidth: 1,
      shadowEnabled: true,
      shadowIntensity: 0.9,
      shadowBlur: 10,
    },
    secondary: {
      ...DEFAULT_SECONDARY_TRACK_STYLE,
      fontWeight: 400,
      textColor: '#94E2D5',
      backgroundEnabled: false,
      backgroundColor: '#000000',
      backgroundOpacity: 0,
      paddingX: 6,
      paddingY: 2,
      borderRadius: 0,
      outlineEnabled: true,
      outlineColor: '#000000',
      outlineWidth: 1,
      shadowEnabled: true,
      shadowIntensity: 0.9,
      shadowBlur: 10,
    },
    positioning: {
      ...DEFAULT_POSITIONING_SETTINGS,
      verticalPosition: 'bottom',
      horizontalPosition: 'center',
      edgeMargin: 5,
      maxWidth: 88,
      lineSpacing: 1.3,
      subtitleGap: 4,
    },
  },
  'high-contrast': {
    id: 'high-contrast',
    primary: {
      ...DEFAULT_PRIMARY_TRACK_STYLE,
      fontSize: 26,
      fontWeight: 700,
      textColor: '#FFEE00',
      backgroundEnabled: true,
      backgroundColor: '#000000',
      backgroundOpacity: 0.9,
      paddingX: 14,
      paddingY: 7,
      borderRadius: 4,
      outlineEnabled: true,
      outlineColor: '#000000',
      outlineWidth: 2.5,
      shadowEnabled: true,
      shadowIntensity: 0.95,
      shadowBlur: 6,
    },
    secondary: {
      ...DEFAULT_SECONDARY_TRACK_STYLE,
      fontSize: 24,
      fontWeight: 700,
      textColor: '#FFFFFF',
      backgroundEnabled: true,
      backgroundColor: '#000000',
      backgroundOpacity: 0.9,
      paddingX: 14,
      paddingY: 7,
      borderRadius: 4,
      outlineEnabled: true,
      outlineColor: '#000000',
      outlineWidth: 2.5,
      shadowEnabled: true,
      shadowIntensity: 0.95,
      shadowBlur: 6,
    },
    positioning: {
      ...DEFAULT_POSITIONING_SETTINGS,
      verticalPosition: 'bottom',
      horizontalPosition: 'center',
      edgeMargin: 6,
      maxWidth: 92,
      lineSpacing: 1.4,
      subtitleGap: 8,
    },
  },
  classic: {
    id: 'classic',
    primary: {
      ...DEFAULT_PRIMARY_TRACK_STYLE,
      fontFamily: 'Roboto, Arial, Helvetica, sans-serif',
      fontWeight: 500,
      textColor: '#FFFFFF',
      backgroundEnabled: true,
      backgroundColor: '#000000',
      backgroundOpacity: 0.8,
      paddingX: 10,
      paddingY: 4,
      borderRadius: 2,
      outlineEnabled: false,
      shadowEnabled: false,
      shadowIntensity: 0,
      shadowBlur: 0,
    },
    secondary: {
      ...DEFAULT_SECONDARY_TRACK_STYLE,
      fontFamily: 'Roboto, Arial, Helvetica, sans-serif',
      fontWeight: 500,
      textColor: '#E2E8F0',
      backgroundEnabled: true,
      backgroundColor: '#000000',
      backgroundOpacity: 0.8,
      paddingX: 10,
      paddingY: 4,
      borderRadius: 2,
      outlineEnabled: false,
      shadowEnabled: false,
      shadowIntensity: 0,
      shadowBlur: 0,
    },
    positioning: {
      ...DEFAULT_POSITIONING_SETTINGS,
      verticalPosition: 'bottom',
      horizontalPosition: 'center',
      edgeMargin: 5,
      maxWidth: 90,
      lineSpacing: 1.3,
      subtitleGap: 4,
    },
  },
};

export function createAppearanceFromPreset(
  presetId: Exclude<AppearancePresetId, 'custom'>,
): SubtitleAppearanceSettings {
  const def = APPEARANCE_PRESETS[presetId];
  const primary = structuredClone(def.primary);
  const secondary = structuredClone(def.secondary);
  const positioning = structuredClone(def.positioning);
  return {
    fontFamily: primary.fontFamily,
    fontSize: primary.fontSize,
    primaryColor: primary.textColor,
    secondaryColor: secondary.textColor,
    backgroundOpacity: primary.backgroundEnabled ? primary.backgroundOpacity : 0,
    textOutline: primary.outlineEnabled,
    textShadow: primary.shadowEnabled,
    position: positioning.verticalPosition === 'top' ? 'top' : 'bottom',
    lineSpacing: positioning.lineSpacing,
    preset: presetId,
    primary,
    secondary,
    positioning,
  };
}

export const DEFAULT_SETTINGS: SubtitleMeSettings = {
  version: 1,
  general: {
    enabled: true,
    primaryEnabled: true,
    secondaryEnabled: true,
    uiLanguage: 'en',
    defaultPrimaryLanguage: 'en',
    defaultSecondaryLanguage: 'pt-BR',
    subtitleOrder: 'primary-top',
    rememberPreferences: true,
  },
  appearance: {
    fontFamily: DEFAULT_PRIMARY_TRACK_STYLE.fontFamily,
    fontSize: DEFAULT_PRIMARY_TRACK_STYLE.fontSize,
    primaryColor: DEFAULT_PRIMARY_TRACK_STYLE.textColor,
    secondaryColor: DEFAULT_SECONDARY_TRACK_STYLE.textColor,
    backgroundOpacity: DEFAULT_PRIMARY_TRACK_STYLE.backgroundOpacity,
    textOutline: DEFAULT_PRIMARY_TRACK_STYLE.outlineEnabled,
    textShadow: DEFAULT_PRIMARY_TRACK_STYLE.shadowEnabled,
    position: 'bottom',
    lineSpacing: DEFAULT_POSITIONING_SETTINGS.lineSpacing,
    preset: 'custom',
    primary: structuredClone(DEFAULT_PRIMARY_TRACK_STYLE),
    secondary: structuredClone(DEFAULT_SECONDARY_TRACK_STYLE),
    positioning: structuredClone(DEFAULT_POSITIONING_SETTINGS),
  },
  sync: {
    primaryOffsetMs: 0,
    secondaryOffsetMs: 0,
    syncMode: 'raf',
  },
  shortcuts: {
    toggleExtension: 'Alt+Shift+S',
    togglePrimary: 'Alt+1',
    toggleSecondary: 'Alt+2',
    increaseFontSize: 'Alt+ArrowUp',
    decreaseFontSize: 'Alt+ArrowDown',
    adjustSyncForward: 'Alt+ArrowRight',
    adjustSyncBackward: 'Alt+ArrowLeft',
  },
};
