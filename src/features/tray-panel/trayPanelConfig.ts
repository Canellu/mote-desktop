export type TrayTab = "lights" | "display";

const STORAGE_KEY = "mote-tray-panel-config";

function storageKey(tab: TrayTab) {
  return tab === "lights" ? STORAGE_KEY : STORAGE_KEY + "-" + tab;
}

export interface TraySpacePreference {
  visible: boolean;
  showBrightness: boolean;
  /** The space's scenes start open when the panel opens. */
  scenesOpen: boolean;
  /** The lights listed under this space start open when the panel opens. */
  lightsOpen: boolean;
}

export interface TrayPanelConfig {
  /** Saved item IDs. Unlisted items append in default order. */
  order: string[];
  /** Display overrides keyed by item ID. */
  spaces: Record<string, Partial<TraySpacePreference>>;
  /** Single active room/zone UUID shown on Free without clobbering Pro config. */
  freeSpaceId?: string;
}

export const DEFAULT_SPACE_PREFERENCE: TraySpacePreference = {
  visible: true,
  showBrightness: true,
  scenesOpen: false,
  lightsOpen: false,
};

export const EMPTY_TRAY_PANEL_CONFIG: TrayPanelConfig = {
  order: [],
  spaces: {},
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const loadTrayPanelConfig = (
  tab: TrayTab = "lights",
): TrayPanelConfig => {
  try {
    const raw = window.localStorage.getItem(storageKey(tab));
    if (!raw) return EMPTY_TRAY_PANEL_CONFIG;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return EMPTY_TRAY_PANEL_CONFIG;
    const order = Array.isArray(parsed.order)
      ? parsed.order.filter((id): id is string => typeof id === "string")
      : [];
    const spaces: Record<string, Partial<TraySpacePreference>> = {};
    if (isRecord(parsed.spaces)) {
      for (const [id, entry] of Object.entries(parsed.spaces)) {
        if (!isRecord(entry)) continue;
        const clean: Partial<TraySpacePreference> = {};
        if (typeof entry.visible === "boolean") clean.visible = entry.visible;
        if (typeof entry.showBrightness === "boolean") {
          clean.showBrightness = entry.showBrightness;
        }
        if (typeof entry.scenesOpen === "boolean") {
          clean.scenesOpen = entry.scenesOpen;
        } else if (entry.scenesMode === "always") {
          // 0.13.1 stored "expandable", "always" or "hidden" here.
          clean.scenesOpen = true;
        }
        if (typeof entry.lightsOpen === "boolean") {
          clean.lightsOpen = entry.lightsOpen;
        }
        spaces[id] = clean;
      }
    }
    const freeSpaceId =
      typeof parsed.freeSpaceId === "string" && parsed.freeSpaceId.length > 0
        ? parsed.freeSpaceId
        : undefined;
    return { order, spaces, freeSpaceId };
  } catch {
    return EMPTY_TRAY_PANEL_CONFIG;
  }
};

export const saveTrayPanelConfig = (
  config: TrayPanelConfig,
  tab: TrayTab = "lights",
): void => {
  try {
    window.localStorage.setItem(storageKey(tab), JSON.stringify(config));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
};

export const getSpacePreference = (
  config: TrayPanelConfig,
  spaceId: string,
): TraySpacePreference => ({
  ...DEFAULT_SPACE_PREFERENCE,
  ...config.spaces[spaceId],
});

export const resolveOrderedSpaces = <T extends { id: string }>(
  items: readonly T[],
  config: TrayPanelConfig,
): T[] => {
  const remaining = new Map<string, T>(items.map((item) => [item.id, item]));
  const result: T[] = [];
  for (const id of config.order) {
    const match = remaining.get(id);
    if (match) {
      result.push(match);
      remaining.delete(id);
    }
  }
  return result.concat([...remaining.values()]);
};
