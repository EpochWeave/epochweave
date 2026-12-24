import type { ResolvedComponent } from '@ew/platform/layering';
import {
  DEFAULT_WORKSPACE_SETTINGS,
  settingsPropsSchema,
  settingValueOf,
  workspaceSettingValue,
  type SettingValue,
  type WorkspaceSettingsDoc,
} from '@ew/shared/contracts';

/**
 * Reads settings by name (ADR 0025): "workspace.<key>" from the workspace's settings,
 * "<module>.<setting>" from the module's `settings` component (the workspace's value, else the
 * default). Unknown names read as null.
 */
export function settingReader(
  components: ReadonlyMap<string, ResolvedComponent>,
  workspace?: WorkspaceSettingsDoc,
): (name: string) => SettingValue {
  const ws = workspace ?? { ...DEFAULT_WORKSPACE_SETTINGS, name: 'Workspace' };
  return (name) => {
    const dot = name.indexOf('.');
    if (dot < 0) return null;
    const scope = name.slice(0, dot);
    const key = name.slice(dot + 1);
    if (scope === 'workspace') return workspaceSettingValue(ws, key);
    const c = components.get(`settings:${scope}`);
    const p = c ? settingsPropsSchema.safeParse(c.props) : undefined;
    const e = p?.success ? p.data.elements.find((x) => x.id === key) : undefined;
    return e ? settingValueOf(e) : null;
  };
}
