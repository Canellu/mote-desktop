import {
  hsvToRgb,
  rgbToHex,
  rgbToXy,
} from "@/features/space-screen/utils/color";
import { paintColorWheel } from "@/features/space-screen/utils/wheel-canvas";
import {
  pinToHueSaturation,
  xyToPin,
} from "@/features/space-screen/utils/wheel-color";
import type { HueLight } from "@/types/hue";
import {
  MultiLightWheel,
  type MultiLightWheelProps,
  type Pin,
  type WheelScale,
} from "./MultiLightWheel";

type ColorValue = { xy: [number, number]; vividHex: string };

const colorAt = (pin: Pin) => {
  const [hue, saturation] = pinToHueSaturation(pin.x, pin.y);
  return hsvToRgb(hue, saturation, 1);
};

const colorScale: WheelScale<ColorValue> = {
  paint: paintColorWheel,
  pinForLight: (light) =>
    light.xy ? xyToPin(light.xy) : { x: 0.5, y: 0.5 },
  valueAt: (pin, light) => {
    const rgb = colorAt(pin);
    return {
      xy: rgbToXy(rgb.r, rgb.g, rgb.b, light.gamut),
      vividHex: rgbToHex(rgb),
    };
  },
  colorAt,
  matches: (light, sent) =>
    light.xy != null &&
    Math.abs(sent.xy[0] - light.xy[0]) < 0.012 &&
    Math.abs(sent.xy[1] - light.xy[1]) < 0.012,
};

/** The HSV wheel of {@link ColorWheel}, with one thumb per color light. */
export const MultiColorWheel = ({
  onPickMany,
  ...props
}: Omit<MultiLightWheelProps<ColorValue>, "scale" | "onPickMany"> & {
  onPickMany: (picks: ({ light: HueLight } & ColorValue)[]) => void;
}) => (
  <MultiLightWheel
    {...props}
    scale={colorScale}
    onPickMany={(picks) =>
      onPickMany(picks.map(({ light, value }) => ({ light, ...value })))
    }
  />
);
