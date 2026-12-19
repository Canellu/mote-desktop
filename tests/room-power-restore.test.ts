import { beforeEach, expect, mock, test } from "bun:test";

const calls: { command: string; args: Record<string, unknown> }[] = [];
mock.module("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: async (command: string, args: Record<string, unknown>) => {
    calls.push({ command, args });
  },
}));

const { useHueResourcesStore } =
  await import("../src/stores/HueResourcesStore");

type State = ReturnType<typeof useHueResourcesStore.getState>;

const switchOnRoom = (levels: number[]) => {
  const lights = levels.map((brightness, index) => ({
    id: `light-${index}`,
    isOn: false,
    brightness,
  })) as State["lights"];
  const room = {
    id: "room",
    name: "Room",
    groupedLightId: "group",
    lightIds: lights.map((light) => light.id),
  } as State["roomZones"][number];
  useHueResourcesStore.setState({ lights, roomZones: [room] });
  useHueResourcesStore.getState().setRoomZoneState(room, true, null);
};

beforeEach(() => {
  calls.length = 0;
});

test("a room switched on returns to its last brightness in one command", () => {
  switchOnRoom([40, 40]);
  expect(calls.map(({ command, args }) => [command, args.brightness])).toEqual([
    ["set-grouped-light-state", 40],
  ]);
});

test("lights dimmed differently each return to their own brightness", () => {
  switchOnRoom([10, 80]);
  expect(
    calls.map(({ command, args }) => [command, args.id, args.brightness]),
  ).toEqual([
    ["set-light-state", "light-0", 10],
    ["set-light-state", "light-1", 80],
  ]);
  expect(
    useHueResourcesStore.getState().lights.map((light) => light.brightness),
  ).toEqual([10, 80]);
});
