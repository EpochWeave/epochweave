import { setDisplayFormats } from '@ew/ui/components';
import type { UserPreferences, WorkspaceSettingsDoc } from '@ew/shared/contracts';
import { useEffect, useMemo, useSyncExternalStore, type ReactElement } from 'react';
import { inkOn, mix, paletteVars, readable, resolvePalette, type Modes } from '../ui/palette';
import { applyTheme } from './theme';

/** CSS rules giving a selector a palette's variables in light and in dark mode. */
export function paletteCss(
  selector: string,
  modes: Modes,
  extra: { light?: Record<string, string>; dark?: Record<string, string> } = {},
): string {
  const decl = (vars: Record<string, string>): string =>
    Object.entries(vars)
      .map(([k, v]) => `${k}:${v};`)
      .join('');
  const light = decl({ ...paletteVars(modes.light), ...extra.light });
  const dark = decl({ ...paletteVars(modes.dark), ...extra.dark });
  const scoped = (root: string): string => (selector === ':root' ? root : `${root} ${selector}`);
  return [
    `${selector}{${light}}`,
    `@media (prefers-color-scheme: dark){${scoped(":root:not([data-theme='light'])")}{${dark}}}`,
    `${scoped(":root[data-theme='dark']")}{${dark}}`,
  ].join('\n');
}

const GROUND = {
  light: { paper: '#ffffff', night: '#2a3445', soft: 0.1, open: 0.06 },
  dark: { paper: '#161d29', night: '#2a3445', soft: 0.24, open: 0.14 },
} as const;

/**
 * The workspace's colour wherever a control, a link, a choice or the focus shows (tokens.ts). A button on
 * white has the colour as chosen; lines, text and what lies on dark get the nearest shade that can be read.
 */
export function accentVars(accent: string, mode: 'light' | 'dark'): Record<string, string> {
  const { paper, night, soft, open } = GROUND[mode];
  const fill = mode === 'light' ? accent : readable(accent, paper, 3);
  const tint = mix(paper, accent, soft);
  const text = readable(readable(accent, tint, 4.5), paper, 4.5);
  const onNight = readable(accent, night, 4.5);
  return {
    '--ew-primary': fill,
    '--ew-primary-ink': inkOn(fill),
    '--ew-primary-line': readable(accent, paper, 3),
    '--ew-thread': text,
    '--ew-thread-ink': inkOn(text),
    '--ew-thread-soft': tint,
    '--ew-row-open': mix(paper, accent, open),
    '--ew-night-accent': onNight,
    '--ew-night-accent-ink': inkOn(onNight),
  };
}

/** A style element owned by one component, replaced as its rules change. */
export function useStyle(id: string, css: string): void {
  useEffect(() => {
    let el = document.getElementById(id) as HTMLStyleElement | null;
    if (!el) {
      el = document.createElement('style');
      el.id = id;
      document.head.appendChild(el);
    }
    el.textContent = css;
    return () => {
      el.remove();
    };
  }, [id, css]);
}

/**
 * The workspace's look and the person's preferences (ADR 0025): display formats, light or dark,
 * the workspace's colour on every control, and the report palette as chart colour variables.
 */
export function Appearance({
  settings,
  prefs,
}: {
  settings: WorkspaceSettingsDoc;
  prefs: UserPreferences | undefined;
}): ReactElement | null {
  const formats = {
    dateFormat: prefs?.dateFormat ?? settings.locale.dateFormat,
    timeFormat: prefs?.timeFormat ?? settings.locale.timeFormat,
    numberFormat: prefs?.numberFormat ?? settings.locale.numberFormat,
  };
  // Set while drawing, before the pages below draw, so their first render already uses them.
  setDisplayFormats(formats);

  const theme = prefs?.theme ?? 'system';
  // The profile's theme; also remembered in this browser so the next page load starts in it.
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const accent = settings.branding.accent;
  const css = useMemo(() => {
    const modes = resolvePalette(settings.branding.palette, accent);
    return paletteCss(':root', modes, accent ? { light: accentVars(accent, 'light'), dark: accentVars(accent, 'dark') } : {});
  }, [settings.branding.palette, accent]);
  useStyle('ew-appearance', css);
  return null;
}

/** Whether pages show light or dark now: the person's choice, else the device's. */
export function useColourMode(): 'light' | 'dark' {
  return useSyncExternalStore(
    (notify) => {
      const media = window.matchMedia?.('(prefers-color-scheme: dark)');
      media?.addEventListener('change', notify);
      const watch = new MutationObserver(notify);
      watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
      return () => {
        media?.removeEventListener('change', notify);
        watch.disconnect();
      };
    },
    () => {
      const t = document.documentElement.dataset['theme'];
      if (t === 'dark' || t === 'light') return t;
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    },
    () => 'light',
  );
}
