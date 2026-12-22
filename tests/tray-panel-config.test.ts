import { expect, test } from "bun:test";
import {
  EMPTY_TRAY_PANEL_CONFIG,
  loadTrayPanelConfig,
  resolveOrderedSpaces,
  saveTrayPanelConfig,
} from "../src/features/tray-panel/trayPanelConfig";

test("Screen edits and resets preserve the original Lights layout", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  const lights = {
    order: ["office", "hall"],
    spaces: {
      office: { lightsOpen: true, scenesOpen: true, showBrightness: false },
    },
    freeSpaceId: "hall",
  };
  const store = new Map([["mote-tray-panel-config", JSON.stringify(lights)]]);
  const localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { localStorage },
  });
  try {
    const screen = {
      order: ["shortcuts", "comfort"],
      spaces: { comfort: { visible: false } },
    };
    saveTrayPanelConfig(screen, "display");
    expect(loadTrayPanelConfig()).toEqual(lights);
    expect(loadTrayPanelConfig("display")).toMatchObject(screen);
    expect(
      resolveOrderedSpaces(
        [{ id: "comfort" }, { id: "shortcuts" }],
        loadTrayPanelConfig("display"),
      ).map((item) => item.id),
    ).toEqual(screen.order);
    saveTrayPanelConfig(EMPTY_TRAY_PANEL_CONFIG, "display");
    expect(loadTrayPanelConfig("display")).toMatchObject(
      EMPTY_TRAY_PANEL_CONFIG,
    );
    expect(loadTrayPanelConfig()).toEqual(lights);
    saveTrayPanelConfig(screen, "display");
    saveTrayPanelConfig(EMPTY_TRAY_PANEL_CONFIG);
    expect(loadTrayPanelConfig("display")).toMatchObject(screen);
  } finally {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
