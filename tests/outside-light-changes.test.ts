import { afterEach, beforeEach, expect, mock, test } from "bun:test";

let bridgeLights: Record<string, unknown>[] = [];
const reads: string[] = [];
mock.module("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: async (command: string) => {
    if (command.startsWith("get-")) reads.push(command);
    if (command === "get-hue-lights") return bridgeLights;
    return [];
  },
}));

const { useHueResourcesStore } =
  await import("../src/stores/HueResourcesStore");

type State = ReturnType<typeof useHueResourcesStore.getState>;
type Event = Parameters<State["applyHueEvents"]>[0][number];

const light = {
  id: "outside-light",
  name: "Light",
  isOn: true,
  brightness: 40,
  colorMode: "xy",
  xy: [0.5, 0.4],
  ct: null,
} as unknown as State["lights"][number];
const current = () => useHueResourcesStore.getState().lights[0];
const report = (change: Partial<Event>) =>
  useHueResourcesStore
    .getState()
    .applyHueEvents([
      { type: "light", id: light.id, eventType: "update", ...change } as Event,
    ]);

// Replaces the clock, so a ten second wait takes no time.
const real = { now: Date.now, setTimeout, clearTimeout };
let now = 0;
let timers: { id: number; at: number; run: () => void }[] = [];
let nextId = 1;
const advance = async (ms: number) => {
  const end = now + ms;
  for (;;) {
    await flush();
    const due = timers
      .filter((timer) => timer.at <= end)
      .sort((a, b) => a.at - b.at)[0];
    if (!due) break;
    timers = timers.filter((timer) => timer !== due);
    now = Math.max(now, due.at);
    due.run();
  }
  now = end;
};
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

beforeEach(async () => {
  now = real.now();
  timers = [];
  Date.now = () => now;
  globalThis.setTimeout = ((run: () => void, ms = 0) => {
    timers.push({ id: nextId, at: now + ms, run });
    return nextId++;
  }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((id: number) => {
    timers = timers.filter((timer) => timer.id !== id);
  }) as unknown as typeof clearTimeout;
  useHueResourcesStore.setState({ lights: [light], roomZones: [] });
  useHueResourcesStore.getState().setLightColor(light, { ct: 188 });
  await advance(0);
  reads.length = 0;
});

afterEach(async () => {
  await advance(60_000);
  Date.now = real.now;
  globalThis.setTimeout = real.setTimeout;
  globalThis.clearTimeout = real.clearTimeout;
});

test("a light switched off elsewhere shows off once its new color is confirmed", () => {
  // The bridge omits `on` here because the light was already on.
  report({ colorMode: "ct", mirek: 188 });
  report({ on: false });
  expect(current().isOn).toBe(false);
});

test("an old color that arrives before the confirmation stays hidden", async () => {
  report({ colorMode: "xy", xy: [0.5, 0.4] });
  expect(current().colorMode).toBe("ct");
  report({ colorMode: "ct", mirek: 188 });
  await advance(60_000);
  expect(current().colorMode).toBe("ct");
  expect(reads).toEqual([]);
});

test("a change made elsewhere before the confirmation shows up afterwards", async () => {
  bridgeLights = [{ ...light, xy: [0.2, 0.1] }];
  report({ colorMode: "xy", xy: [0.2, 0.1] });
  expect(current().colorMode).toBe("ct");
  await advance(10_100);
  expect(current().colorMode).toBe("xy");
  expect(current().xy).toEqual([0.2, 0.1]);
});
