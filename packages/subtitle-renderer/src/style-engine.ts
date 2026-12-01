import {
  DEFAULT_POSITIONING_SETTINGS,
  DEFAULT_PRIMARY_TRACK_STYLE,
  DEFAULT_SECONDARY_TRACK_STYLE,
  DEFAULT_SETTINGS,
  SETTINGS_CONSTRAINTS,
  type SubtitleAppearanceSettings,
  type SubtitleOrder,
  type SubtitlePositioningSettings,
  type SubtitleTrackStyle,
} from '@subtitleme/shared-types';

export interface ResolvedAppearance {
  readonly primary: SubtitleTrackStyle;
  readonly secondary: SubtitleTrackStyle;
  readonly positioning: SubtitlePositioningSettings;
}

export interface ComputedTrackCss {
  readonly fontFamily: string;
  readonly fontSize: string;
  readonly fontWeight: string;
  readonly fontStyle: 'italic' | 'normal';
  readonly textAlign: 'left' | 'center' | 'right';
  readonly lineHeight: string;
  readonly color: string;
  readonly backgroundColor: string;
  readonly padding: string;
  readonly borderRadius: string;
  readonly textShadow: string;
}

export interface ComputedOverlayStyles {
  readonly resolved: ResolvedAppearance;
  readonly stage: {
    readonly justifyContent: 'flex-start' | 'center' | 'flex-end';
    readonly alignItems: 'flex-start' | 'center' | 'flex-end';
    readonly padding: string;
  };
  readonly box: {
    readonly flexDirection: 'column' | 'column-reverse';
    readonly alignItems: 'flex-start' | 'center' | 'flex-end';
    readonly gap: string;
    readonly maxWidth: string;
    readonly transform: string;
  };
  readonly primary: ComputedTrackCss;
  readonly secondary: ComputedTrackCss;
}

export interface ComputeStyleOptions {
  readonly scaleFactor?: number;
  readonly isFullscreen?: boolean;
  readonly compact?: boolean;
}

export function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.trim().replace(/^#/, '');
  let r = 11;
  let g = 13;
  let b = 18;
  if (cleaned.length === 3) {
    r = Number.parseInt((cleaned[0] ?? '0') + (cleaned[0] ?? '0'), 16);
    g = Number.parseInt((cleaned[1] ?? '0') + (cleaned[1] ?? '0'), 16);
    b = Number.parseInt((cleaned[2] ?? '0') + (cleaned[2] ?? '0'), 16);
  } else if (cleaned.length === 6) {
    r = Number.parseInt(cleaned.slice(0, 2), 16);
    g = Number.parseInt(cleaned.slice(2, 4), 16);
    b = Number.parseInt(cleaned.slice(4, 6), 16);
  }
  const clampedAlpha = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 0));
  return `rgba(${r}, ${g}, ${b}, ${Number(clampedAlpha.toFixed(2))})`;
}

export function computeTrackTextShadow(track: SubtitleTrackStyle): string {
  const layers: string[] = [];

  if (track.outlineEnabled && track.outlineWidth > 0) {
    const w = Number(track.outlineWidth.toFixed(1));
    const d = Number((w * 0.7).toFixed(1));
    const c = hexToRgba(track.outlineColor, 0.96);
    layers.push(
      `-${w}px 0 0 ${c}`,
      `${w}px 0 0 ${c}`,
      `0 -${w}px 0 ${c}`,
      `0 ${w}px 0 ${c}`,
      `-${d}px -${d}px 0 ${c}`,
      `${d}px -${d}px 0 ${c}`,
      `-${d}px ${d}px 0 ${c}`,
      `${d}px ${d}px 0 ${c}`,
    );
  }

  if (track.shadowEnabled && track.shadowIntensity > 0) {
    const blur = Math.max(0, Math.round(track.shadowBlur));
    const offsetY = Math.max(1, Math.round(blur * 0.25));
    const shadowColor = `rgba(0, 0, 0, ${Number(track.shadowIntensity.toFixed(2))})`;
    layers.push(`0 ${offsetY}px ${blur}px ${shadowColor}`);
  }

  return layers.length > 0 ? layers.join(', ') : 'none';
}

/**
 * Resolves `SubtitleAppearanceSettings` into effective independent primary, secondary,
 * and positioning structures, gracefully honoring shallow legacy overrides such as
 * `{ ...DEFAULT_SETTINGS.appearance, fontSize: 32, position: 'top' }`.
 */
export function resolveEffectiveAppearance(
  appearance: SubtitleAppearanceSettings,
): ResolvedAppearance {
  const def = DEFAULT_SETTINGS.appearance;

  const basePrimary: SubtitleTrackStyle = appearance.primary
    ? { ...DEFAULT_PRIMARY_TRACK_STYLE, ...appearance.primary }
    : {
        ...DEFAULT_PRIMARY_TRACK_STYLE,
        fontFamily: appearance.fontFamily,
        fontSize: appearance.fontSize,
        textColor: appearance.primaryColor,
        backgroundEnabled: appearance.backgroundOpacity > 0,
        backgroundOpacity: appearance.backgroundOpacity,
        outlineEnabled: appearance.textOutline,
        shadowEnabled: appearance.textShadow,
      };

  const baseSecondary: SubtitleTrackStyle = appearance.secondary
    ? { ...DEFAULT_SECONDARY_TRACK_STYLE, ...appearance.secondary }
    : {
        ...DEFAULT_SECONDARY_TRACK_STYLE,
        fontFamily: appearance.fontFamily,
        fontSize: Math.max(
          SETTINGS_CONSTRAINTS.fontSize.min,
          Math.round(appearance.fontSize * 0.9),
        ),
        textColor: appearance.secondaryColor,
        backgroundEnabled: appearance.backgroundOpacity > 0,
        backgroundOpacity: appearance.backgroundOpacity,
        outlineEnabled: appearance.textOutline,
        shadowEnabled: appearance.textShadow,
      };

  const basePositioning: SubtitlePositioningSettings = appearance.positioning
    ? { ...DEFAULT_POSITIONING_SETTINGS, ...appearance.positioning }
    : {
        ...DEFAULT_POSITIONING_SETTINGS,
        verticalPosition: appearance.position,
        lineSpacing: appearance.lineSpacing,
      };

  // Honor shallow legacy overrides if structured sub-objects remained at default values
  if (appearance.primary) {
    if (appearance.fontFamily !== def.fontFamily && basePrimary.fontFamily === def.primary.fontFamily) {
      basePrimary.fontFamily = appearance.fontFamily;
    }
    if (appearance.fontSize !== def.fontSize && basePrimary.fontSize === def.primary.fontSize) {
      basePrimary.fontSize = appearance.fontSize;
    }
    if (appearance.primaryColor !== def.primaryColor && basePrimary.textColor === def.primary.textColor) {
      basePrimary.textColor = appearance.primaryColor;
    }
    if (
      appearance.backgroundOpacity !== def.backgroundOpacity &&
      basePrimary.backgroundOpacity === def.primary.backgroundOpacity
    ) {
      basePrimary.backgroundOpacity = appearance.backgroundOpacity;
      basePrimary.backgroundEnabled = appearance.backgroundOpacity > 0;
    }
    if (appearance.textOutline !== def.textOutline && basePrimary.outlineEnabled === def.primary.outlineEnabled) {
      basePrimary.outlineEnabled = appearance.textOutline;
    }
    if (appearance.textShadow !== def.textShadow && basePrimary.shadowEnabled === def.primary.shadowEnabled) {
      basePrimary.shadowEnabled = appearance.textShadow;
    }
  }

  if (appearance.secondary) {
    if (
      appearance.secondaryColor !== def.secondaryColor &&
      baseSecondary.textColor === def.secondary.textColor
    ) {
      baseSecondary.textColor = appearance.secondaryColor;
    }
  }

  if (appearance.positioning) {
    if (
      appearance.position !== def.position &&
      basePositioning.verticalPosition === def.positioning.verticalPosition
    ) {
      basePositioning.verticalPosition = appearance.position;
    }
    if (
      appearance.lineSpacing !== def.lineSpacing &&
      basePositioning.lineSpacing === def.positioning.lineSpacing
    ) {
      basePositioning.lineSpacing = appearance.lineSpacing;
    }
  }

  return {
    primary: basePrimary,
    secondary: baseSecondary,
    positioning: basePositioning,
  };
}

function buildTrackCss(
  track: SubtitleTrackStyle,
  lineSpacing: number,
  scaleFactor: number,
  compact: boolean,
): ComputedTrackCss {
  const maxPx = compact ? 22 : 48;
  const scaledPx = Math.min(maxPx, Math.max(10, Math.round(track.fontSize * scaleFactor)));
  const hasBg = track.backgroundEnabled && track.backgroundOpacity > 0;

  return {
    fontFamily: track.fontFamily,
    fontSize: `${scaledPx}px`,
    fontWeight: String(track.fontWeight),
    fontStyle: track.italic ? 'italic' : 'normal',
    textAlign: track.textAlign,
    lineHeight: String(lineSpacing),
    color: track.textColor,
    backgroundColor: hasBg ? hexToRgba(track.backgroundColor, track.backgroundOpacity) : 'transparent',
    padding: hasBg ? `${track.paddingY}px ${track.paddingX}px` : '2px 4px',
    borderRadius: hasBg ? `${track.borderRadius}px` : '0px',
    textShadow: computeTrackTextShadow(track),
  };
}

/**
 * Shared style engine used by BOTH the Shadow DOM overlay renderer (`OverlayManager`)
 * and the Vue `SubtitlePreview` component so live preview faithfully matches real rendering.
 */
export function computeOverlayStyles(
  appearance: SubtitleAppearanceSettings,
  order: SubtitleOrder,
  options: ComputeStyleOptions = {},
): ComputedOverlayStyles {
  const scaleFactor = options.scaleFactor ?? 1;
  const isFullscreen = options.isFullscreen ?? false;
  const compact = options.compact ?? false;

  const resolved = resolveEffectiveAppearance(appearance);
  const { primary, secondary, positioning } = resolved;

  const justifyContent =
    positioning.verticalPosition === 'top'
      ? 'flex-start'
      : positioning.verticalPosition === 'center'
        ? 'center'
        : 'flex-end';

  const alignItems =
    positioning.horizontalPosition === 'left'
      ? 'flex-start'
      : positioning.horizontalPosition === 'right'
        ? 'flex-end'
        : 'center';

  const marginPct = compact ? Math.min(positioning.edgeMargin, 6) : positioning.edgeMargin;
  const bottomPadding =
    isFullscreen && positioning.verticalPosition === 'bottom'
      ? `max(${marginPct}%, 72px)`
      : `${marginPct}%`;
  const stagePadding = `${marginPct}% ${marginPct}% ${bottomPadding} ${marginPct}%`;

  const transform =
    positioning.offsetX !== 0 || positioning.offsetY !== 0
      ? `translate(${positioning.offsetX}%, ${positioning.offsetY}%)`
      : 'none';

  return {
    resolved,
    stage: {
      justifyContent,
      alignItems,
      padding: stagePadding,
    },
    box: {
      flexDirection: order === 'secondary-top' ? 'column-reverse' : 'column',
      alignItems,
      gap: `${positioning.subtitleGap}px`,
      maxWidth: `${positioning.maxWidth}%`,
      transform,
    },
    primary: buildTrackCss(primary, positioning.lineSpacing, scaleFactor, compact),
    secondary: buildTrackCss(secondary, positioning.lineSpacing, scaleFactor, compact),
  };
}
