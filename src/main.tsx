import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Toaster } from "./components/ui/sonner";
import { EntitlementProvider } from "./context/EntitlementContext";
import { ProUpgradeProvider } from "./features/pro/ProUpgradeProvider";
import { TrialNotices } from "./features/pro/TrialNotices";
import { RatingRequest } from "./features/rating/RatingRequest";
import { StoreUpdateProvider } from "./features/updates/StoreUpdateContext";
import { WhatsNew } from "./features/whats-new/WhatsNew";
import { HueProvider } from "./context/HueContext";
import { ThemeProvider } from "./context/ThemeContext";
import { TrayPanelScreen } from "./features/tray-panel/TrayPanelScreen";
import { WidgetScreen } from "./features/widget-screen/WidgetScreen";
import { WidgetErrorScreen } from "./features/widget-screen/components/WidgetErrorScreen";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./App.css";
import { initializeShortcuts } from "./features/shortcuts/store";
import { initializeUiDensity } from "./stores/UiDensityStore";
import { initializeFormatPreferences } from "./stores/FormatPreferencesStore";
import { initializeUiScale } from "./stores/UiScaleStore";

const searchParams = new URLSearchParams(window.location.search);
const isWidgetUrl = searchParams.get("window") === "widget";
const isTrayPanelUrl = searchParams.get("window") === "tray-panel";

const currentWindowLabel = (() => {
  try {
    if (!("__TAURI_INTERNALS__" in window)) return "main";
    return getCurrentWindow().label;
  } catch {
    return "main";
  }
})();

const isTrayPanelWindow = isTrayPanelUrl || currentWindowLabel === "tray-panel";

const widgetId =
  searchParams.get("widgetId") ??
  (currentWindowLabel.startsWith("widget-")
    ? currentWindowLabel.slice("widget-".length)
    : undefined);

const isWidgetWindow = !isTrayPanelWindow && (isWidgetUrl || Boolean(widgetId));

if (!isWidgetWindow && !isTrayPanelWindow) {
  void initializeShortcuts();
  initializeUiScale();
  initializeUiDensity();
}
if (isTrayPanelWindow) {
  document.documentElement.dataset.window = "tray-panel";
}
// Widgets show times and readings too, so every window fills in defaults.
void initializeFormatPreferences();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ThemeProvider manageDocument={!isWidgetWindow}>
      <ErrorBoundary
        fallback={
          isWidgetWindow
            ? ({ error, componentStack, onReset }) => (
                <WidgetErrorScreen
                  error={error}
                  componentStack={componentStack}
                  onReset={onReset}
                />
              )
            : undefined
        }
      >
        {isTrayPanelWindow ? (
          // The taskbar fly-in reads entitlements to limit Free to one space.
          <EntitlementProvider>
            <TrayPanelScreen />
          </EntitlementProvider>
        ) : isWidgetWindow ? (
          // Widgets read entitlements too, to leave Pro controls out on Free.
          <EntitlementProvider>
            <WidgetScreen widgetId={widgetId ?? "main"} />
            <Toaster />
          </EntitlementProvider>
        ) : (
          <EntitlementProvider>
            <StoreUpdateProvider>
              <ProUpgradeProvider>
                <HueProvider>
                  <App />
                  <TrialNotices />
                  <WhatsNew />
                  <RatingRequest />
                  <Toaster />
                </HueProvider>
              </ProUpgradeProvider>
            </StoreUpdateProvider>
          </EntitlementProvider>
        )}
      </ErrorBoundary>
    </ThemeProvider>
  </React.StrictMode>,
);
