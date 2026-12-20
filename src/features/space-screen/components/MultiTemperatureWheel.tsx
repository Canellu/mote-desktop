import { paintTemperatureWheel } from "@/features/space-screen/utils/wheel-canvas";
import {
  tempWheelY,
  temperatureWheelColor,
} from "@/features/space-screen/utils/wheel-color";
import type { HueLight } from "@/types/hue";
import {
  MultiLightWheel,
  type MultiLightWheelProps,
  type WheelScale,
} from "./MultiLightWheel";

const DEFAULT_CT_MIN = 153;
const DEFAULT_CT_MAX = 500;

const ctMinOf = (light: HueLight): number => light.ctMin ?? DEFAULT_CT_MIN;
const ctMaxOf = (light: HueLight): number => light.ctMax ?? DEFAULT_CT_MAX;

// Spread newly-seen thumbs across the available chord at their current
// temperature so lights at the same temperature don't stack invisibly.
const initialX = (index: number, count: number, y: number): number => {
  if (count <= 1) return 0.5;
  const chordRadius = Math.sqrt(Math.max(0, 0.25 - (y - 0.5) ** 2));
  const insetRadius = chordRadius * 0.8;
  return 0.5 + ((index / (count - 1)) * 2 - 1) * insetRadius;
};

// Only the height sets the temperature, so a thumb keeps its place across.
const temperatureScale: WheelScale<number> = {
  paint: paintTemperatureWheel,
  pinForLight: (light, index, count, previous) => {
    const y =
      light.ct != null
        ? tempWheelY(light.ct, ctMinOf(light), ctMaxOf(light))
        : 0.5;
    return { x: previous?.x ?? initialX(index, count, y), y };
  },
  valueAt: (pin, light) => {
    const min = ctMinOf(light);
    const max = ctMaxOf(light);
    return Math.round(max - pin.y * (max - min));
  },
  colorAt: (pin) => temperatureWheelColor(pin.y),
  matches: (light, sent) => light.ct != null && Math.abs(sent - light.ct) <= 1,
};

/** The warm→cool disk of {@link TemperatureWheel}, with one thumb per light. */
export const MultiTemperatureWheel = (
  props: Omit<MultiLightWheelProps<number>, "scale">,
) => <MultiLightWheel {...props} scale={temperatureScale} />;
