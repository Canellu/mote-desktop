import type { HueRoomZone } from "@/types/hue";

const STORAGE_KEY = "mote-tray-panel-config";

export interface TraySpacePreference {
  visible: boolean;
  showBrightness: boolean;
  /** The space's scenes start open when the panel opens. */
  scenesOpen: boolean;
  /** The lights listed under this space start open when the panel opens. */
  lightsOpen: boolean;
}

export interface TrayPanelConfig {
  /** Custom ordering of room/zone UUIDs. Unlisted spaces append in default order. */
  order: string[];
  /** Per-space display overrides keyed by room/zone UUID. */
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

export const loadTrayPanelConfig = (): TrayPanelConfig => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_TRAY_PANEL_CONFIG;
    const parsed = JSON.parse(raw) as Partial<TrayPanelConfig>;
    const order = Array.isArray(parsed.order)
      ? parsed.order.filter((id): id is string => typeof id === "string")
      : [];
    const spaces: Record<string, Partial<TraySpacePreference>> = {};
    if (parsed.spaces && typeof parsed.spaces === "object") {
      for (const [id, entry] of Object.entries(parsed.spaces)) {
        if (!entry || typeof entry !== "object") continue;
        const clean: Partial<TraySpacePreference> = {};
        if (typeof entry.visible === "boolean") clean.visible = entry.visible;
        if (typeof entry.showBrightness === "boolean") {
          clean.showBrightness = entry.showBrightness;
        }
        if (typeof entry.scenesOpen === "boolean") {
          clean.scenesOpen = entry.scenesOpen;
        } else if ("scenesMode" in entry && entry.scenesMode === "always") {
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

export const saveTrayPanelConfig = (config: TrayPanelConfig): void => {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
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

/** Returns all rooms/zones ordered by the user's saved order, with newly
 * discovered rooms followed by zones appended at the end. */
export const resolveOrderedSpaces = (
  roomZones: HueRoomZone[],
  config: TrayPanelConfig,
): HueRoomZone[] => {
  const byId = new Map(roomZones.map((rz) => [rz.id, rz]));
  const result: HueRoomZone[] = [];
  const seen = new Set<string>();

  for (const id of config.order) {
    const match = byId.get(id);
    if (match && !seen.has(id)) {
      result.push(match);
      seen.add(id);
    }
  }

  for (const rz of roomZones) {
    if (rz.resourceType === "room" && !seen.has(rz.id)) {
      result.push(rz);
      seen.add(rz.id);
    }
  }
  for (const rz of roomZones) {
    if (rz.resourceType === "zone" && !seen.has(rz.id)) {
      result.push(rz);
      seen.add(rz.id);
    }
  }

  return result;
};
