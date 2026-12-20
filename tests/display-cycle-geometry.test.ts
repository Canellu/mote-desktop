import { describe, expect, test } from "bun:test";
import {
  BRIGHTNESS_BOTTOM_Y,
  BRIGHTNESS_TOP_Y,
  brightnessToY,
  buildBrightnessPath,
  buildSolarPaths,
  buildTemperaturePath,
  DAY_AMP,
  HORIZON_Y,
  kelvinToY,
  MAX_KELVIN,
  MIN_KELVIN,
  NIGHT_AMP,
  plannedValueAt,
  solarYAt,
  TEMP_BOTTOM_Y,
  TEMP_TOP_Y,
  VIEW_HEIGHT,
  yRatioToBrightness,
  yRatioToKelvin,
} from "../src/features/display-comfort/cycleGeometry";

describe("cycleGeometry", () => {
  test("solar curve hits horizon at sunrise and sunset, peaks at solar noon", () => {
    const morning = 8 * 60 + 43;
    const evening = 15 * 60 + 26;
    expect(solarYAt({ minute: morning, morning, evening })).toBeCloseTo(
      HORIZON_Y,
      5,
    );
    expect(solarYAt({ minute: evening, morning, evening })).toBeCloseTo(
      HORIZON_Y,
      5,
    );
    const noon = (morning + evening) / 2;
    expect(solarYAt({ minute: noon, morning, evening })).toBeCloseTo(
      HORIZON_Y - DAY_AMP,
      5,
    );
    expect(solarYAt({ minute: 0, morning, evening })).toBeCloseTo(
      HORIZON_Y + NIGHT_AMP,
      1,
    );
  });

  test("solar curve stays smooth when daytime wraps past midnight", () => {
    const morning = 20 * 60;
    const evening = 6 * 60;
    expect(solarYAt({ minute: morning, morning, evening })).toBeCloseTo(
      HORIZON_Y,
      5,
    );
    expect(solarYAt({ minute: 60, morning, evening })).toBeCloseTo(
      HORIZON_Y - DAY_AMP,
      5,
    );
    expect(solarYAt({ minute: 13 * 60, morning, evening })).toBeGreaterThan(
      HORIZON_Y,
    );
    const { strokePath, areaPath } = buildSolarPaths({ morning, evening });
    expect(strokePath.startsWith("M 0.0,")).toBe(true);
    expect(areaPath.endsWith("Z")).toBe(true);
  });

  test("kelvin and brightness scales map onto fixed vertical bands and invert cleanly", () => {
    expect(kelvinToY(MAX_KELVIN)).toBe(TEMP_TOP_Y);
    expect(kelvinToY(MIN_KELVIN)).toBe(TEMP_BOTTOM_Y);
    expect(kelvinToY(3500)).toBeGreaterThan(kelvinToY(4500));

    expect(yRatioToKelvin(TEMP_TOP_Y / VIEW_HEIGHT)).toBe(MAX_KELVIN);
    expect(yRatioToKelvin(TEMP_BOTTOM_Y / VIEW_HEIGHT)).toBe(MIN_KELVIN);
    expect(yRatioToKelvin(kelvinToY(4500) / VIEW_HEIGHT)).toBe(4500);
    expect(yRatioToKelvin(-0.5)).toBe(MAX_KELVIN);
    expect(yRatioToKelvin(1.5)).toBe(MIN_KELVIN);

    expect(brightnessToY(100)).toBe(BRIGHTNESS_TOP_Y);
    expect(brightnessToY(0)).toBe(BRIGHTNESS_BOTTOM_Y);
    expect(brightnessToY(75)).toBeGreaterThan(brightnessToY(100));

    expect(yRatioToBrightness(BRIGHTNESS_TOP_Y / VIEW_HEIGHT)).toBe(100);
    expect(yRatioToBrightness(BRIGHTNESS_BOTTOM_Y / VIEW_HEIGHT)).toBe(0);
    expect(yRatioToBrightness(brightnessToY(75) / VIEW_HEIGHT)).toBe(75);
    expect(yRatioToBrightness(-0.5)).toBe(100);
    expect(yRatioToBrightness(1.5)).toBe(0);
  });

  test("planned values fade inside daylight and across the midnight wrap", () => {
    const base = {
      dayStart: 8 * 60 + 43,
      nightStart: 15,
      transition: 30,
      dayValue: 6500,
      nightValue: 4500,
    };
    expect(plannedValueAt({ ...base, minute: 8 * 60 + 43 })).toBe(4500);
    expect(plannedValueAt({ ...base, minute: 8 * 60 + 58 })).toBe(5500);
    expect(plannedValueAt({ ...base, minute: 9 * 60 + 13 })).toBe(6500);
    expect(plannedValueAt({ ...base, minute: 23 * 60 + 45 })).toBe(6500);
    expect(plannedValueAt({ ...base, minute: 0 })).toBe(5500);
    expect(plannedValueAt({ ...base, minute: 15 })).toBe(4500);

    const temp = buildTemperaturePath({
      dayStart: base.dayStart,
      nightStart: base.nightStart,
      transition: base.transition,
      dayKelvin: 6500,
      nightKelvin: 4500,
    });
    expect(temp.dayValue).toBe(6500);
    expect(temp.nightValue).toBe(4500);
    expect(temp.nightLabelPercent).toBeGreaterThan(temp.dayLabelPercent);
    expect(temp.path.startsWith("M 0.0,")).toBe(true);
    expect(temp.daySegments).toHaveLength(1);
    expect(temp.nightSegments).toHaveLength(1);
    expect(temp.daySegments[0]).toContain(`,${TEMP_TOP_Y.toFixed(1)}`);

    const winter = buildTemperaturePath({
      dayStart: 8 * 60 + 43,
      nightStart: 15 * 60 + 26,
      transition: 30,
      dayKelvin: 6500,
      nightKelvin: 4500,
    });
    expect(winter.daySegments).toHaveLength(1);
    expect(winter.nightSegments).toHaveLength(2);
    expect(winter.dayRamps).toHaveLength(1);
    expect(winter.nightRamps).toHaveLength(1);
    // Midnight-wrapping evening ramp splits into two pieces
    expect(temp.nightRamps).toHaveLength(2);

    const bri = buildBrightnessPath({
      dayStart: base.dayStart,
      nightStart: base.nightStart,
      transition: base.transition,
      dayBrightness: 100,
      nightBrightness: 75,
    });
    expect(bri.dayValue).toBe(100);
    expect(bri.nightValue).toBe(75);
    expect(bri.nightLabelPercent).toBeGreaterThan(bri.dayLabelPercent);
  });

  test("close or inverted day/night labels preserve order and minimum gap", () => {
    const inverted = buildTemperaturePath({
      dayStart: 8 * 60,
      nightStart: 20 * 60,
      transition: 30,
      dayKelvin: 4900,
      nightKelvin: 5000,
    });
    expect(
      inverted.dayLabelPercent - inverted.nightLabelPercent,
    ).toBeGreaterThanOrEqual(14.9);
  });

  test("equal day/night values keep separation and respect hysteresis order", () => {
    const dayOnTop = buildTemperaturePath({
      dayStart: 8 * 60,
      nightStart: 20 * 60,
      transition: 30,
      dayKelvin: 4500,
      nightKelvin: 4500,
      preferDayAbove: true,
    });
    expect(
      dayOnTop.nightLabelPercent - dayOnTop.dayLabelPercent,
    ).toBeGreaterThanOrEqual(14.9);

    const nightOnTop = buildTemperaturePath({
      dayStart: 8 * 60,
      nightStart: 20 * 60,
      transition: 30,
      dayKelvin: 4500,
      nightKelvin: 4500,
      preferDayAbove: false,
    });
    expect(
      nightOnTop.dayLabelPercent - nightOnTop.nightLabelPercent,
    ).toBeGreaterThanOrEqual(14.9);
  });

  test("instant transition (0 min) produces crisp vertical step vertices", () => {
    const { path } = buildTemperaturePath({
      dayStart: 8 * 60,
      nightStart: 20 * 60,
      transition: 0,
      dayKelvin: 6500,
      nightKelvin: 4500,
    });
    expect(path.match(/333\.3,/g)?.length).toBe(2);
  });

  test("sun curve mode follows a sine arch peaking at midday and holds night outside daylight", () => {
    const base = {
      dayStart: 8 * 60,
      nightStart: 20 * 60,
      transition: 30,
      curve: true,
      dayValue: 6500,
      nightValue: 4500,
    };
    expect(plannedValueAt({ ...base, minute: 4 * 60 })).toBe(4500);
    expect(plannedValueAt({ ...base, minute: 8 * 60 })).toBeCloseTo(4500, 5);
    expect(plannedValueAt({ ...base, minute: 10 * 60 })).toBeCloseTo(5500, 5);
    expect(plannedValueAt({ ...base, minute: 14 * 60 })).toBeCloseTo(6500, 5);
    expect(plannedValueAt({ ...base, minute: 20 * 60 })).toBeCloseTo(4500, 5);

    const curved = buildTemperaturePath({
      dayStart: base.dayStart,
      nightStart: base.nightStart,
      transition: base.transition,
      curve: true,
      dayKelvin: 6500,
      nightKelvin: 4500,
    });
    expect(curved.daySegments).toHaveLength(1);
    expect(curved.nightSegments).toHaveLength(2);
    expect(curved.dayRamps).toHaveLength(1);
    expect(curved.nightRamps).toHaveLength(1);
    expect(curved.path.split(" L ").length).toBeGreaterThan(50);
  });
});
