import {
  DEFAULT_SETTINGS,
  SETTINGS_CONSTRAINTS,
  fontFamilySupportsExtraBold,
  type AppearancePresetId,
  type HorizontalPosition,
  type InterfaceLanguage,
  type SubtitleFontWeight,
  type SubtitleMeSettings,
  type SubtitleOrder,
  type SubtitlePosition,
  type SubtitlePositioningSettings,
  type SubtitleTextAlign,
  type SubtitleTrackStyle,
  type SyncMode,
  type VerticalPosition,
} from './settings';

export interface SettingsValidationResult {
  valid: boolean;
  settings: SubtitleMeSettings;
  errors: string[];
}

const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const LANGUAGE_TAG_PATTERN = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/;
const VALID_UI_LANGUAGES = new Set<InterfaceLanguage>(['en', 'pt-BR']);
const VALID_ORDERS = new Set<SubtitleOrder>(['primary-top', 'secondary-top']);
const VALID_POSITIONS = new Set<SubtitlePosition>(['bottom', 'top']);
const VALID_VERTICAL_POSITIONS = new Set<VerticalPosition>(['top', 'center', 'bottom']);
const VALID_HORIZONTAL_POSITIONS = new Set<HorizontalPosition>(['left', 'center', 'right']);
const VALID_FONT_WEIGHTS = new Set<SubtitleFontWeight>([400, 500, 600, 700, 800]);
const VALID_TEXT_ALIGNS = new Set<SubtitleTextAlign>(['left', 'center', 'right']);
const VALID_PRESETS = new Set<AppearancePresetId>([
  'cinema',
  'minimal',
  'high-contrast',
  'classic',
  'custom',
]);
const VALID_SYNC_MODES = new Set<SyncMode>(['raf', 'timeupdate']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readBoolean(
  record: Record<string, unknown>,
  key: string,
  fallback: boolean,
  path: string,
  errors: string[],
): boolean {
  const val = record[key];
  if (typeof val === 'boolean') {
    return val;
  }
  if (val !== undefined) {
    errors.push(`${path} must be a boolean`);
  }
  return fallback;
}

function readBoundedNumber(
  record: Record<string, unknown>,
  key: string,
  fallback: number,
  min: number,
  max: number,
  path: string,
  errors: string[],
): number {
  const val = record[key];
  if (typeof val === 'number' && Number.isFinite(val)) {
    if (val < min || val > max) {
      errors.push(`${path} must be between ${min} and ${max}`);
      return Math.min(max, Math.max(min, val));
    }
    return val;
  }
  if (val !== undefined) {
    errors.push(`${path} must be a finite number`);
  }
  return fallback;
}

function readHexColor(
  record: Record<string, unknown>,
  key: string,
  fallback: string,
  path: string,
  errors: string[],
): string {
  const val = record[key];
  if (typeof val === 'string' && HEX_COLOR_PATTERN.test(val.trim())) {
    return val.trim().toUpperCase();
  }
  if (val !== undefined) {
    errors.push(`${path} must be a valid hex color`);
  }
  return fallback;
}

function readLanguageTag(
  record: Record<string, unknown>,
  key: string,
  fallback: string,
  path: string,
  errors: string[],
): string {
  const val = record[key];
  if (typeof val === 'string' && LANGUAGE_TAG_PATTERN.test(val.trim())) {
    return val.trim();
  }
  if (val !== undefined) {
    errors.push(`${path} must be a valid BCP-47 language code`);
  }
  return fallback;
}

function readNonEmptyString(
  record: Record<string, unknown>,
  key: string,
  fallback: string,
  path: string,
  errors: string[],
  maxLength = 120,
): string {
  const val = record[key];
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed.length > 0 && trimmed.length <= maxLength) {
      return trimmed;
    }
    errors.push(`${path} must be between 1 and ${maxLength} characters`);
    return fallback;
  }
  if (val !== undefined) {
    errors.push(`${path} must be a string`);
  }
  return fallback;
}

function validateTrackStyle(
  raw: unknown,
  fallback: SubtitleTrackStyle,
  pathPrefix: string,
  errors: string[],
): SubtitleTrackStyle {
  if (raw === undefined) {
    return structuredClone(fallback);
  }
  if (!isRecord(raw)) {
    errors.push(`${pathPrefix} must be an object`);
    return structuredClone(fallback);
  }

  const fontFamily = readNonEmptyString(
    raw,
    'fontFamily',
    fallback.fontFamily,
    `${pathPrefix}.fontFamily`,
    errors,
    160,
  );

  const fontWeightRaw = raw.fontWeight;
  let fontWeight: SubtitleFontWeight = fallback.fontWeight;
  if (typeof fontWeightRaw === 'number' && VALID_FONT_WEIGHTS.has(fontWeightRaw as SubtitleFontWeight)) {
    fontWeight = fontWeightRaw as SubtitleFontWeight;
  } else if (fontWeightRaw !== undefined) {
    errors.push(`${pathPrefix}.fontWeight must be one of 400, 500, 600, 700, 800`);
  }
  if (fontWeight === 800 && !fontFamilySupportsExtraBold(fontFamily)) {
    fontWeight = 700;
  }

  const textAlignRaw = raw.textAlign;
  let textAlign: SubtitleTextAlign = fallback.textAlign;
  if (typeof textAlignRaw === 'string' && VALID_TEXT_ALIGNS.has(textAlignRaw as SubtitleTextAlign)) {
    textAlign = textAlignRaw as SubtitleTextAlign;
  } else if (textAlignRaw !== undefined) {
    errors.push(`${pathPrefix}.textAlign must be "left", "center", or "right"`);
  }

  return {
    fontFamily,
    fontSize: Math.round(
      readBoundedNumber(
        raw,
        'fontSize',
        fallback.fontSize,
        SETTINGS_CONSTRAINTS.fontSize.min,
        SETTINGS_CONSTRAINTS.fontSize.max,
        `${pathPrefix}.fontSize`,
        errors,
      ),
    ),
    fontWeight,
    italic: readBoolean(raw, 'italic', fallback.italic, `${pathPrefix}.italic`, errors),
    textAlign,
    textColor: readHexColor(raw, 'textColor', fallback.textColor, `${pathPrefix}.textColor`, errors),
    backgroundEnabled: readBoolean(
      raw,
      'backgroundEnabled',
      fallback.backgroundEnabled,
      `${pathPrefix}.backgroundEnabled`,
      errors,
    ),
    backgroundColor: readHexColor(
      raw,
      'backgroundColor',
      fallback.backgroundColor,
      `${pathPrefix}.backgroundColor`,
      errors,
    ),
    backgroundOpacity: Number(
      readBoundedNumber(
        raw,
        'backgroundOpacity',
        fallback.backgroundOpacity,
        SETTINGS_CONSTRAINTS.backgroundOpacity.min,
        SETTINGS_CONSTRAINTS.backgroundOpacity.max,
        `${pathPrefix}.backgroundOpacity`,
        errors,
      ).toFixed(2),
    ),
    paddingX: Math.round(
      readBoundedNumber(
        raw,
        'paddingX',
        fallback.paddingX,
        SETTINGS_CONSTRAINTS.paddingX.min,
        SETTINGS_CONSTRAINTS.paddingX.max,
        `${pathPrefix}.paddingX`,
        errors,
      ),
    ),
    paddingY: Math.round(
      readBoundedNumber(
        raw,
        'paddingY',
        fallback.paddingY,
        SETTINGS_CONSTRAINTS.paddingY.min,
        SETTINGS_CONSTRAINTS.paddingY.max,
        `${pathPrefix}.paddingY`,
        errors,
      ),
    ),
    borderRadius: Math.round(
      readBoundedNumber(
        raw,
        'borderRadius',
        fallback.borderRadius,
        SETTINGS_CONSTRAINTS.borderRadius.min,
        SETTINGS_CONSTRAINTS.borderRadius.max,
        `${pathPrefix}.borderRadius`,
        errors,
      ),
    ),
    outlineEnabled: readBoolean(
      raw,
      'outlineEnabled',
      fallback.outlineEnabled,
      `${pathPrefix}.outlineEnabled`,
      errors,
    ),
    outlineColor: readHexColor(
      raw,
      'outlineColor',
      fallback.outlineColor,
      `${pathPrefix}.outlineColor`,
      errors,
    ),
    outlineWidth: Number(
      readBoundedNumber(
        raw,
        'outlineWidth',
        fallback.outlineWidth,
        SETTINGS_CONSTRAINTS.outlineWidth.min,
        SETTINGS_CONSTRAINTS.outlineWidth.max,
        `${pathPrefix}.outlineWidth`,
        errors,
      ).toFixed(1),
    ),
    shadowEnabled: readBoolean(
      raw,
      'shadowEnabled',
      fallback.shadowEnabled,
      `${pathPrefix}.shadowEnabled`,
      errors,
    ),
    shadowIntensity: Number(
      readBoundedNumber(
        raw,
        'shadowIntensity',
        fallback.shadowIntensity,
        SETTINGS_CONSTRAINTS.shadowIntensity.min,
        SETTINGS_CONSTRAINTS.shadowIntensity.max,
        `${pathPrefix}.shadowIntensity`,
        errors,
      ).toFixed(2),
    ),
    shadowBlur: Math.round(
      readBoundedNumber(
        raw,
        'shadowBlur',
        fallback.shadowBlur,
        SETTINGS_CONSTRAINTS.shadowBlur.min,
        SETTINGS_CONSTRAINTS.shadowBlur.max,
        `${pathPrefix}.shadowBlur`,
        errors,
      ),
    ),
  };
}

function validatePositioning(
  raw: unknown,
  fallback: SubtitlePositioningSettings,
  errors: string[],
): SubtitlePositioningSettings {
  if (raw === undefined) {
    return structuredClone(fallback);
  }
  if (!isRecord(raw)) {
    errors.push('appearance.positioning must be an object');
    return structuredClone(fallback);
  }

  const vPosRaw = raw.verticalPosition;
  let verticalPosition: VerticalPosition = fallback.verticalPosition;
  if (typeof vPosRaw === 'string' && VALID_VERTICAL_POSITIONS.has(vPosRaw as VerticalPosition)) {
    verticalPosition = vPosRaw as VerticalPosition;
  } else if (vPosRaw !== undefined) {
    errors.push('appearance.positioning.verticalPosition must be "top", "center", or "bottom"');
  }

  const hPosRaw = raw.horizontalPosition;
  let horizontalPosition: HorizontalPosition = fallback.horizontalPosition;
  if (typeof hPosRaw === 'string' && VALID_HORIZONTAL_POSITIONS.has(hPosRaw as HorizontalPosition)) {
    horizontalPosition = hPosRaw as HorizontalPosition;
  } else if (hPosRaw !== undefined) {
    errors.push('appearance.positioning.horizontalPosition must be "left", "center", or "right"');
  }

  return {
    verticalPosition,
    horizontalPosition,
    offsetX: Math.round(
      readBoundedNumber(
        raw,
        'offsetX',
        fallback.offsetX,
        SETTINGS_CONSTRAINTS.offsetX.min,
        SETTINGS_CONSTRAINTS.offsetX.max,
        'appearance.positioning.offsetX',
        errors,
      ),
    ),
    offsetY: Math.round(
      readBoundedNumber(
        raw,
        'offsetY',
        fallback.offsetY,
        SETTINGS_CONSTRAINTS.offsetY.min,
        SETTINGS_CONSTRAINTS.offsetY.max,
        'appearance.positioning.offsetY',
        errors,
      ),
    ),
    edgeMargin: Math.round(
      readBoundedNumber(
        raw,
        'edgeMargin',
        fallback.edgeMargin,
        SETTINGS_CONSTRAINTS.edgeMargin.min,
        SETTINGS_CONSTRAINTS.edgeMargin.max,
        'appearance.positioning.edgeMargin',
        errors,
      ),
    ),
    maxWidth: Math.round(
      readBoundedNumber(
        raw,
        'maxWidth',
        fallback.maxWidth,
        SETTINGS_CONSTRAINTS.maxWidth.min,
        SETTINGS_CONSTRAINTS.maxWidth.max,
        'appearance.positioning.maxWidth',
        errors,
      ),
    ),
    lineSpacing: Number(
      readBoundedNumber(
        raw,
        'lineSpacing',
        fallback.lineSpacing,
        SETTINGS_CONSTRAINTS.lineSpacing.min,
        SETTINGS_CONSTRAINTS.lineSpacing.max,
        'appearance.positioning.lineSpacing',
        errors,
      ).toFixed(2),
    ),
    subtitleGap: Math.round(
      readBoundedNumber(
        raw,
        'subtitleGap',
        fallback.subtitleGap,
        SETTINGS_CONSTRAINTS.subtitleGap.min,
        SETTINGS_CONSTRAINTS.subtitleGap.max,
        'appearance.positioning.subtitleGap',
        errors,
      ),
    ),
  };
}

export function cloneDefaultSettings(): SubtitleMeSettings {
  return structuredClone(DEFAULT_SETTINGS);
}

/**
 * Validates arbitrary unknown input against SubtitleMeSettings schema,
 * migrating legacy v1 appearance objects safely into independent per-track
 * and positioning structures without losing user preferences.
 */
export function validateSettings(input: unknown): SettingsValidationResult {
  const errors: string[] = [];
  const defaults = cloneDefaultSettings();

  if (!isRecord(input)) {
    return {
      valid: false,
      settings: defaults,
      errors: ['settings root must be an object'],
    };
  }

  const version =
    typeof input.version === 'number' && Number.isInteger(input.version) && input.version >= 1
      ? input.version
      : (input.version !== undefined && errors.push('version must be a positive integer'),
        defaults.version);

  const generalRaw = isRecord(input.general)
    ? input.general
    : (input.general !== undefined && errors.push('general must be an object'), {});

  const uiLanguageRaw = generalRaw.uiLanguage;
  let uiLanguage = defaults.general.uiLanguage;
  if (typeof uiLanguageRaw === 'string' && VALID_UI_LANGUAGES.has(uiLanguageRaw as InterfaceLanguage)) {
    uiLanguage = uiLanguageRaw as InterfaceLanguage;
  } else if (uiLanguageRaw !== undefined) {
    errors.push('general.uiLanguage must be "en" or "pt-BR"');
  }

  const orderRaw = generalRaw.subtitleOrder;
  let subtitleOrder = defaults.general.subtitleOrder;
  if (typeof orderRaw === 'string' && VALID_ORDERS.has(orderRaw as SubtitleOrder)) {
    subtitleOrder = orderRaw as SubtitleOrder;
  } else if (orderRaw !== undefined) {
    errors.push('general.subtitleOrder must be "primary-top" or "secondary-top"');
  }

  const appearanceRaw = isRecord(input.appearance)
    ? input.appearance
    : (input.appearance !== undefined && errors.push('appearance must be an object'), {});

  const posRaw = appearanceRaw.position;
  let position = defaults.appearance.position;
  if (typeof posRaw === 'string' && VALID_POSITIONS.has(posRaw as SubtitlePosition)) {
    position = posRaw as SubtitlePosition;
  } else if (posRaw !== undefined) {
    errors.push('appearance.position must be "bottom" or "top"');
  }

  const legacyFontFamily = readNonEmptyString(
    appearanceRaw,
    'fontFamily',
    defaults.appearance.fontFamily,
    'appearance.fontFamily',
    errors,
    160,
  );
  const legacyFontSize = Math.round(
    readBoundedNumber(
      appearanceRaw,
      'fontSize',
      defaults.appearance.fontSize,
      SETTINGS_CONSTRAINTS.fontSize.min,
      SETTINGS_CONSTRAINTS.fontSize.max,
      'appearance.fontSize',
      errors,
    ),
  );
  const legacyPrimaryColor = readHexColor(
    appearanceRaw,
    'primaryColor',
    defaults.appearance.primaryColor,
    'appearance.primaryColor',
    errors,
  );
  const legacySecondaryColor = readHexColor(
    appearanceRaw,
    'secondaryColor',
    defaults.appearance.secondaryColor,
    'appearance.secondaryColor',
    errors,
  );
  const legacyBgOpacity = Number(
    readBoundedNumber(
      appearanceRaw,
      'backgroundOpacity',
      defaults.appearance.backgroundOpacity,
      SETTINGS_CONSTRAINTS.backgroundOpacity.min,
      SETTINGS_CONSTRAINTS.backgroundOpacity.max,
      'appearance.backgroundOpacity',
      errors,
    ).toFixed(2),
  );
  const legacyTextOutline = readBoolean(
    appearanceRaw,
    'textOutline',
    defaults.appearance.textOutline,
    'appearance.textOutline',
    errors,
  );
  const legacyTextShadow = readBoolean(
    appearanceRaw,
    'textShadow',
    defaults.appearance.textShadow,
    'appearance.textShadow',
    errors,
  );
  const legacyLineSpacing = Number(
    readBoundedNumber(
      appearanceRaw,
      'lineSpacing',
      defaults.appearance.lineSpacing,
      SETTINGS_CONSTRAINTS.lineSpacing.min,
      SETTINGS_CONSTRAINTS.lineSpacing.max,
      'appearance.lineSpacing',
      errors,
    ).toFixed(2),
  );

  // Build migrated fallbacks from legacy v1 fields so existing users keep 100% of their look
  const migratedPrimaryFallback: SubtitleTrackStyle = {
    ...defaults.appearance.primary,
    fontFamily: legacyFontFamily,
    fontSize: legacyFontSize,
    textColor: legacyPrimaryColor,
    backgroundEnabled: legacyBgOpacity > 0,
    backgroundOpacity: legacyBgOpacity,
    outlineEnabled: legacyTextOutline,
    shadowEnabled: legacyTextShadow,
  };

  const migratedSecondaryFallback: SubtitleTrackStyle = {
    ...defaults.appearance.secondary,
    fontFamily: legacyFontFamily,
    fontSize: Math.max(
      SETTINGS_CONSTRAINTS.fontSize.min,
      Math.round(legacyFontSize * 0.9),
    ),
    textColor: legacySecondaryColor,
    backgroundEnabled: legacyBgOpacity > 0,
    backgroundOpacity: legacyBgOpacity,
    outlineEnabled: legacyTextOutline,
    shadowEnabled: legacyTextShadow,
  };

  const migratedPositioningFallback: SubtitlePositioningSettings = {
    ...defaults.appearance.positioning,
    verticalPosition: position,
    lineSpacing: legacyLineSpacing,
  };

  const presetRaw = appearanceRaw.preset;
  let preset: AppearancePresetId = defaults.appearance.preset;
  if (typeof presetRaw === 'string' && VALID_PRESETS.has(presetRaw as AppearancePresetId)) {
    preset = presetRaw as AppearancePresetId;
  } else if (presetRaw !== undefined) {
    errors.push('appearance.preset must be a valid preset id');
  }

  const primary = validateTrackStyle(
    appearanceRaw.primary,
    migratedPrimaryFallback,
    'appearance.primary',
    errors,
  );
  const secondary = validateTrackStyle(
    appearanceRaw.secondary,
    migratedSecondaryFallback,
    'appearance.secondary',
    errors,
  );
  const positioning = validatePositioning(
    appearanceRaw.positioning,
    migratedPositioningFallback,
    errors,
  );

  const syncRaw = isRecord(input.sync)
    ? input.sync
    : (input.sync !== undefined && errors.push('sync must be an object'), {});

  const syncModeRaw = syncRaw.syncMode;
  let syncMode = defaults.sync.syncMode;
  if (typeof syncModeRaw === 'string' && VALID_SYNC_MODES.has(syncModeRaw as SyncMode)) {
    syncMode = syncModeRaw as SyncMode;
  } else if (syncModeRaw !== undefined) {
    errors.push('sync.syncMode must be "raf" or "timeupdate"');
  }

  const shortcutsRaw = isRecord(input.shortcuts)
    ? input.shortcuts
    : (input.shortcuts !== undefined && errors.push('shortcuts must be an object'), {});

  const settings: SubtitleMeSettings = {
    version,
    general: {
      enabled: readBoolean(generalRaw, 'enabled', defaults.general.enabled, 'general.enabled', errors),
      primaryEnabled: readBoolean(
        generalRaw,
        'primaryEnabled',
        defaults.general.primaryEnabled,
        'general.primaryEnabled',
        errors,
      ),
      secondaryEnabled: readBoolean(
        generalRaw,
        'secondaryEnabled',
        defaults.general.secondaryEnabled,
        'general.secondaryEnabled',
        errors,
      ),
      uiLanguage,
      defaultPrimaryLanguage: readLanguageTag(
        generalRaw,
        'defaultPrimaryLanguage',
        defaults.general.defaultPrimaryLanguage,
        'general.defaultPrimaryLanguage',
        errors,
      ),
      defaultSecondaryLanguage: readLanguageTag(
        generalRaw,
        'defaultSecondaryLanguage',
        defaults.general.defaultSecondaryLanguage,
        'general.defaultSecondaryLanguage',
        errors,
      ),
      subtitleOrder,
      rememberPreferences: readBoolean(
        generalRaw,
        'rememberPreferences',
        defaults.general.rememberPreferences,
        'general.rememberPreferences',
        errors,
      ),
    },
    appearance: {
      fontFamily: legacyFontFamily,
      fontSize: legacyFontSize,
      primaryColor: legacyPrimaryColor,
      secondaryColor: legacySecondaryColor,
      backgroundOpacity: legacyBgOpacity,
      textOutline: legacyTextOutline,
      textShadow: legacyTextShadow,
      position,
      lineSpacing: legacyLineSpacing,
      preset,
      primary,
      secondary,
      positioning,
    },
    sync: {
      primaryOffsetMs: Math.round(
        readBoundedNumber(
          syncRaw,
          'primaryOffsetMs',
          defaults.sync.primaryOffsetMs,
          SETTINGS_CONSTRAINTS.offsetMs.min,
          SETTINGS_CONSTRAINTS.offsetMs.max,
          'sync.primaryOffsetMs',
          errors,
        ),
      ),
      secondaryOffsetMs: Math.round(
        readBoundedNumber(
          syncRaw,
          'secondaryOffsetMs',
          defaults.sync.secondaryOffsetMs,
          SETTINGS_CONSTRAINTS.offsetMs.min,
          SETTINGS_CONSTRAINTS.offsetMs.max,
          'sync.secondaryOffsetMs',
          errors,
        ),
      ),
      syncMode,
    },
    shortcuts: {
      toggleExtension: readNonEmptyString(
        shortcutsRaw,
        'toggleExtension',
        defaults.shortcuts.toggleExtension,
        'shortcuts.toggleExtension',
        errors,
        40,
      ),
      togglePrimary: readNonEmptyString(
        shortcutsRaw,
        'togglePrimary',
        defaults.shortcuts.togglePrimary,
        'shortcuts.togglePrimary',
        errors,
        40,
      ),
      toggleSecondary: readNonEmptyString(
        shortcutsRaw,
        'toggleSecondary',
        defaults.shortcuts.toggleSecondary,
        'shortcuts.toggleSecondary',
        errors,
        40,
      ),
      increaseFontSize: readNonEmptyString(
        shortcutsRaw,
        'increaseFontSize',
        defaults.shortcuts.increaseFontSize,
        'shortcuts.increaseFontSize',
        errors,
        40,
      ),
      decreaseFontSize: readNonEmptyString(
        shortcutsRaw,
        'decreaseFontSize',
        defaults.shortcuts.decreaseFontSize,
        'shortcuts.decreaseFontSize',
        errors,
        40,
      ),
      adjustSyncForward: readNonEmptyString(
        shortcutsRaw,
        'adjustSyncForward',
        defaults.shortcuts.adjustSyncForward,
        'shortcuts.adjustSyncForward',
        errors,
        40,
      ),
      adjustSyncBackward: readNonEmptyString(
        shortcutsRaw,
        'adjustSyncBackward',
        defaults.shortcuts.adjustSyncBackward,
        'shortcuts.adjustSyncBackward',
        errors,
        40,
      ),
    },
  };

  return {
    valid: errors.length === 0,
    settings,
    errors,
  };
}

export function sanitizeSettings(input: unknown): SubtitleMeSettings {
  return validateSettings(input).settings;
}
