import { describe, expect, test } from "bun:test";
import { parseThemeMode } from "../src/context/ThemeContext";

describe("parseThemeMode", () => {
  test("accepts valid theme modes", () => {
    expect(parseThemeMode("light")).toBe("light");
    expect(parseThemeMode("dark")).toBe("dark");
    expect(parseThemeMode("system")).toBe("system");
  });

  test("rejects unknown or malformed values", () => {
    expect(parseThemeMode(null)).toBeNull();
    expect(parseThemeMode(undefined)).toBeNull();
    expect(parseThemeMode("")).toBeNull();
    expect(parseThemeMode("auto")).toBeNull();
    expect(parseThemeMode(123)).toBeNull();
  });
});
