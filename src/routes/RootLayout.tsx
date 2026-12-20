import { AppHeader } from "@/components/AppHeader";
import { Button } from "@/components/ui/button";
import { useEntitlements } from "@/context/EntitlementContext";
import { useHue } from "@/context/HueContext";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  useAutomationsHeader,
  useRunningAutomations,
} from "@/features/automations/useOpenAutomation";
import { getRoomZoneIcon } from "@/features/home-screen/components/room-zone-icons";
import { readStoredGroupingMode } from "@/features/home-screen/utils/homeLayout";
import {
  resolveHomeView,
  type HomeViewSearch,
} from "@/features/home-map/homeView";
import { GroupPane } from "@/features/space-screen/components/GroupPane";
import { LightPane } from "@/features/space-screen/components/LightPane";
import { ScenePane } from "@/features/space-screen/components/ScenePane";
import { useInspector } from "@/features/space-screen/hooks/useInspector";
import {
  isAllLightsSpace,
  resolveFixtureGroup,
  resolveSpace,
} from "@/features/space-screen/utils/light-groups";
import {
  INSPECTOR_TRANSITION,
  InspectorSettleContext,
  type InspectorSettle,
} from "@/features/space-screen/utils/inspector-layout";
import { cn } from "@/lib/utils";
import {
  HueResourcesStoreEffects,
  useHueResourcesStore,
} from "@/stores/HueResourcesStore";
import type { HueLight, HueRoomZone, HueScene } from "@/types/hue";
import {
  EntertainmentStoreEffects,
  useEntertainmentStore,
} from "@/stores/EntertainmentStore";
import { useFixtureGroups } from "@/stores/FixtureGroupsStore";
import { setPageActionsSlot } from "@/stores/PageActionsSlot";
import { boxesForBridge, useSyncBoxStore } from "@/stores/SyncBoxStore";
import {
  Outlet,
  useNavigate,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import {
  AnimatePresence,
  animate,
  motion,
  useAnimate,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type MotionValue,
} from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SyncBoxSession } from "@/types/sync-box";
import { ChevronRight, Loader2, Plus, TriangleAlert, Tv } from "lucide-react";
import { useShallow } from "zustand/react/shallow";

/** Whichever resource the inspector is currently showing. */
type InspectorContent =
  | { kind: "light"; id: string; light: HueLight }
  | { kind: "scene"; id: string; scene: HueScene }
  | { kind: "group"; id: string; roomZone: HueRoomZone; lights: HueLight[] };

/** The room/zone (or All lights page) on screen, from the `/space/$spaceId` path. */
const useActiveSpace = (): HueRoomZone | null => {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { roomZones, lights, homeGroupedLightId } = useHueResourcesStore(
    useShallow((state) => ({
      roomZones: state.roomZones,
      lights: state.lights,
      homeGroupedLightId: state.homeGroupedLightId,
    })),
  );
  return useMemo(
    () =>
      resolveSpace(
        pathname.startsWith("/space/")
          ? decodeURIComponent(pathname.slice("/space/".length))
          : null,
        roomZones,
        lights,
        homeGroupedLightId,
      ),
    [pathname, roomZones, lights, homeGroupedLightId],
  );
};

// Keep a consistent gap between the content edge and the open inspector pane
// across every density (`--page-gutter-x`) and narrow-window breakpoint.
const PANE_GAP = 16;

const getInspectorMetrics = () => {
  const styles = getComputedStyle(document.documentElement);
  const rootFontSize = Number.parseFloat(styles.fontSize) || 16;
  const rawGutter = styles.getPropertyValue("--page-gutter-x").trim();
  const contentGutter = rawGutter.endsWith("rem")
    ? Number.parseFloat(rawGutter) * rootFontSize
    : Number.parseFloat(rawGutter) || 36;
  const paneWidth = Math.min(
    28 * rootFontSize,
    Math.max(20 * rootFontSize, innerWidth * 0.4),
  );
  const reach = paneWidth - Math.max(0, contentGutter - PANE_GAP);
  return { paneWidth, reach };
};

/**
 * Drives the inspector pane from one 0–1 progress value, so the width it takes
 * from the content and the panel sliding in never drift apart. Also reports the
 * move to the content (see `useInspectorSettleWidth`), so grids re-column once
 * at the start instead of reshuffling as the column narrows under them.
 */
const useInspectorPane = (open: boolean) => {
  const reduceMotion = useReducedMotion();
  const [{ paneWidth, reach }, setMetrics] = useState(getInspectorMetrics);
  const progress = useMotionValue(open ? 1 : 0);
  const [settle, setSettle] = useState<InspectorSettle | null>(null);
  const [wasOpen, setWasOpen] = useState(open);

  // Derived during render so the content lays out at its settled width in the
  // same commit that starts the move. Measured from wherever the pane is now,
  // which is mid-move when a close interrupts an open.
  if (open !== wasOpen) {
    setWasOpen(open);
    setSettle(
      reduceMotion
        ? null
        : {
            id: (settle?.id ?? 0) + 1,
            delta: (progress.get() - (open ? 1 : 0)) * reach,
          },
    );
  }

  useEffect(() => {
    const updateMetrics = () => setMetrics(getInspectorMetrics());
    window.addEventListener("resize", updateMetrics);
    const observer = new MutationObserver(updateMetrics);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-density", "style"],
    });
    return () => {
      window.removeEventListener("resize", updateMetrics);
      observer.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    let superseded = false;
    const controls = animate(progress, open ? 1 : 0, {
      ...INSPECTOR_TRANSITION,
      duration: reduceMotion ? 0 : INSPECTOR_TRANSITION.duration,
      onComplete: () => {
        if (!superseded) setSettle(null);
      },
    });
    return () => {
      // `stop()` first ticks the animation to now, which completes it if its
      // time is up; that must not clear the settle the next move just set.
      superseded = true;
      controls.stop();
    };
  }, [open, progress, reduceMotion]);

  return { progress, paneWidth, reach, settle };
};

/**
 * The inspector's real flex width grows so it pushes the main content aside,
 * while the full-width panel translates in from beyond the right edge in step,
 * giving it the movement of a sheet without using an overlay.
 */
const LightInspector: React.FC<{
  open: boolean;
  progress: MotionValue<number>;
  paneWidth: number;
  reach: number;
  settling: boolean;
}> = ({ open, progress, paneWidth, reach, settling }) => {
  const {
    lights,
    scenes,
    roomZones,
    hueEventRevision,
    setLightState,
    setLightColor,
    setGroupColor,
    setRoomZoneState,
  } = useHueResourcesStore(
    useShallow((state) => ({
      lights: state.lights,
      scenes: state.scenes,
      roomZones: state.roomZones,
      hueEventRevision: state.hueEventRevision,
      setLightState: state.setLightState,
      setLightColor: state.setLightColor,
      setGroupColor: state.setGroupColor,
      setRoomZoneState: state.setRoomZoneState,
    })),
  );
  const syncedLightIds = useEntertainmentStore((state) => state.syncedLightIds);

  // The pane's open state and selection both live in the URL (see useInspector),
  // so mouse Back/Forward walk in and out of it like any other navigation.
  const { selection, close } = useInspector();
  const selectedLightId = selection?.kind === "light" ? selection.id : null;
  const selectedGroupId = selection?.kind === "group" ? selection.id : null;
  const selectedSceneId = selection?.kind === "scene" ? selection.id : null;

  // The inspector only opens from inside a space, so resolve which room/zone is
  // on screen — the light pane removes a light from *this* space specifically.
  const activeSpace = useActiveSpace();
  const { bridgeId } = useHue();
  const navigate = useNavigate();
  const fixtureGroups = useFixtureGroups(bridgeId);

  // Light and scene selection are mutually exclusive; resolve whichever is set
  // to a single content descriptor the panel renders.
  const current = useMemo<InspectorContent | null>(() => {
    if (selectedLightId) {
      const light = lights.find((l) => l.id === selectedLightId);
      return light ? { kind: "light", id: light.id, light } : null;
    }
    if (selectedGroupId) {
      const roomZone =
        roomZones.find((r) => r.id === selectedGroupId) ??
        (isAllLightsSpace(activeSpace) ? activeSpace : null) ??
        resolveFixtureGroup(selectedGroupId, lights, fixtureGroups);
      if (!roomZone) return null;
      const ids = new Set(roomZone.lightIds);
      const syncedIds = new Set(syncedLightIds);
      const members = lights
        .filter((light) => ids.has(light.id) && !syncedIds.has(light.id))
        .sort((a, b) => a.name.localeCompare(b.name));
      return { kind: "group", id: roomZone.id, roomZone, lights: members };
    }
    if (selectedSceneId) {
      const scene = scenes.find((s) => s.id === selectedSceneId);
      return scene ? { kind: "scene", id: scene.id, scene } : null;
    }
    return null;
  }, [
    selectedLightId,
    selectedGroupId,
    selectedSceneId,
    lights,
    scenes,
    roomZones,
    activeSpace,
    fixtureGroups,
    syncedLightIds,
  ]);

  const reduceMotion = useReducedMotion();
  const width = useTransform(progress, (p) => p * reach);
  const x = useTransform(progress, (p) => (1 - p) * paneWidth);
  // Opaque for most of the travel: closing, the content re-laid at its wider
  // width slides out from under the panel and mustn't ghost through it.
  const opacity = useTransform(progress, [0, 0.4], [0, 1]);

  // Keep showing the last content while the panel animates closed, so it
  // doesn't blank out before it is fully clipped.
  const [shown, setShown] = useState<InspectorContent | null>(null);
  useEffect(() => {
    if (current) setShown(current);
  }, [current]);
  useEffect(() => {
    if (!open && !settling) setShown(null);
  }, [open, settling]);

  const content = current ?? (open ? null : shown);
  const contentKey = content ? `${content.kind}:${content.id}` : "empty";

  return (
    <motion.aside className="relative shrink-0" style={{ width }} inert={!open}>
      <motion.div
        className="absolute inset-y-0 right-0 h-full shrink-0 p-(--page-gutter-y) pl-0"
        style={{ width: paneWidth, x, opacity }}
      >
        <div className="flex h-full flex-col overflow-hidden rounded-3xl border border-border bg-card text-card-foreground">
          <AnimatePresence initial={false} mode="wait">
            {/* Nothing renders while closed, so opening slides the content in
                with the panel, whole; only swaps between resources fade. */}
            {(content || open) && (
              <motion.div
                key={contentKey}
                initial={
                  shown == null
                    ? false
                    : { opacity: 0, y: reduceMotion ? 0 : 12 }
                }
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{
                  duration: reduceMotion ? 0 : 0.18,
                  ease: "easeOut",
                }}
                className="h-full"
              >
                {content ? (
                  content.kind === "light" ? (
                    <LightPane
                      light={content.light}
                      space={isAllLightsSpace(activeSpace) ? null : activeSpace}
                      hueEventRevision={hueEventRevision}
                      onClose={close}
                      onLightToggle={(l, on) => setLightState(l, on, null)}
                      onLightBrightness={(l, pct, phase) =>
                        setLightState(l, pct > 0, pct, phase)
                      }
                      onLightColor={(l, change) => setLightColor(l, change)}
                    />
                  ) : content.kind === "group" ? (
                    <GroupPane
                      roomZone={content.roomZone}
                      lights={content.lights}
                      hueEventRevision={hueEventRevision}
                      onClose={close}
                      onToggle={(g, on) => setRoomZoneState(g, on, null)}
                      onBrightness={(g, pct, phase) =>
                        setRoomZoneState(g, pct > 0, pct, phase)
                      }
                      onLightColor={(l, change) => setLightColor(l, change)}
                      {...(isAllLightsSpace(content.roomZone)
                        ? {
                            onGroupColor: (change) =>
                              setGroupColor(content.roomZone, change),
                            rooms: roomZones.filter(
                              (space) => space.resourceType === "room",
                            ),
                            onOpenRoom: (id) =>
                              void navigate({
                                to: "/space/$spaceId",
                                params: { spaceId: id },
                              }),
                          }
                        : {})}
                    />
                  ) : (
                    <ScenePane scene={content.scene} onClose={close} />
                  )
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center">
                    <p className="font-heading text-lg font-medium text-foreground">
                      Nothing selected
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Click a light or scene tile to show it here.
                    </p>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </motion.aside>
  );
};

/** Header wired to the Hue resources store; split out so it can read the data layer. */
const ShellHeader: React.FC = () => {
  const [spaceEditMode, setSpaceEditMode] = useState<
    "customize" | "manage" | null
  >(null);
  const {
    homeName,
    isEditLayoutMode,
    groupingMode,
    setGroupingMode,
    enterEditLayout,
    cancelEditLayout,
    saveEditLayout,
    openCreateSection,
  } = useHueResourcesStore(
    useShallow((state) => ({
      homeName: state.homeName,
      isEditLayoutMode: state.isEditLayoutMode,
      groupingMode: state.groupingMode,
      setGroupingMode: state.setGroupingMode,
      enterEditLayout: state.enterEditLayout,
      cancelEditLayout: state.cancelEditLayout,
      saveEditLayout: state.saveEditLayout,
      openCreateSection: state.openCreateSection,
    })),
  );
  const { bridgeId, bridges, switchBridge, beginAddBridge } = useHue();
  const { proLapsed } = useEntitlements();

  // A custom layout outlives Pro: it stays saved, and Home shows the standard
  // grouping until Pro is back. An unknown answer is not a lapse, so this never
  // hides the layout of somebody who paid while the Store is unreachable.
  useEffect(() => {
    if (readStoredGroupingMode() !== "custom") return;
    const { showGroupingMode } = useHueResourcesStore.getState();
    if (proLapsed && groupingMode === "custom") showGroupingMode("rooms-first");
    else if (!proLapsed && groupingMode !== "custom")
      showGroupingMode("custom");
  }, [proLapsed, groupingMode]);
  const navigate = useNavigate();
  const router = useRouter();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const homeSearch = useRouterState({
    select: (s) => s.location.search as HomeViewSearch,
  });
  const homeView = resolveHomeView(homeSearch, bridgeId);

  useEffect(() => {
    const update = (event: Event) =>
      setSpaceEditMode(
        (event as CustomEvent<"customize" | "manage" | null>).detail,
      );
    window.addEventListener("hue-space-edit-state", update);
    return () => window.removeEventListener("hue-space-edit-state", update);
  }, []);

  useEffect(() => {
    setSpaceEditMode(null);
  }, [pathname]);

  // Layout editing and Settings are Home-only; Space/Settings use Back instead.
  const onHome = pathname === "/";
  const onDisplayComfort = pathname === "/display-comfort";
  const activeSpace = useActiveSpace();
  // The All lights page can be customized, but has no bridge metadata to
  // rename, no items to manage and no scenes.
  const editableSpace = isAllLightsSpace(activeSpace) ? null : activeSpace;
  const ActiveSpaceIcon = activeSpace
    ? getRoomZoneIcon(activeSpace.class)
    : null;
  const onDeviceDiscovery = pathname === "/settings/device-discovery";
  const onWidgetWizard = pathname === "/settings/widget-wizard";
  const onAutomations = pathname === "/automations";
  const onAutomationWizard = pathname === "/automations/new";
  const automationsHeader = useAutomationsHeader();
  const runningAutomations = useRunningAutomations();
  const onSpacesWizard = pathname === "/settings/spaces-wizard";
  const onCreateScene = pathname === "/settings/scenes/new";
  const onEntertainmentWizard = pathname === "/settings/entertainment-wizard";
  const entertainmentWizardFrom = useRouterState({
    select: (s) => (s.location.search as { from?: string }).from,
  });
  const onSync = pathname === "/sync";
  const onFocus = pathname === "/focus";
  const onFocusWizard = pathname === "/focus/new";
  const entertainmentAreas = useEntertainmentStore((state) => state.areas);
  const placementAreaId = pathname.startsWith(
    "/settings/entertainment-placement/",
  )
    ? decodeURIComponent(
        pathname.slice("/settings/entertainment-placement/".length),
      )
    : null;
  const placementFrom = useRouterState({
    select: (s) => (s.location.search as { from?: string }).from,
  });
  const placementArea = placementAreaId
    ? entertainmentAreas.find((area) => area.id === placementAreaId)
    : null;
  const onMotionEditor = pathname.startsWith("/settings/motion/");
  const switchDeviceId = pathname.startsWith("/settings/switch/")
    ? decodeURIComponent(pathname.slice("/settings/switch/".length))
    : onMotionEditor
      ? decodeURIComponent(pathname.slice("/settings/motion/".length))
      : null;
  const switchDeviceName = useHueResourcesStore((state) =>
    switchDeviceId
      ? state.accessoryServices.find(
          (service) => service.deviceId === switchDeviceId,
        )?.deviceName
      : undefined,
  );
  const activeSyncAreaId = pathname.startsWith("/sync/")
    ? decodeURIComponent(pathname.slice("/sync/".length))
    : null;
  const activeSyncArea = activeSyncAreaId
    ? entertainmentAreas.find((area) => area.id === activeSyncAreaId)
    : null;
  const title = onDisplayComfort
    ? "Display comfort"
    : onDeviceDiscovery
      ? "Add devices"
      : onWidgetWizard
        ? "Create widget"
        : onAutomationWizard
          ? "Add automation"
          : onFocusWizard
            ? "Create a routine"
            : onSpacesWizard
              ? "Create room or zone"
              : onCreateScene
                ? "Create scene"
                : onEntertainmentWizard
                  ? "Create entertainment area"
                  : placementAreaId
                    ? "Light placement"
                    : switchDeviceId
                      ? onMotionEditor
                        ? "Motion sensor setup"
                        : "Switch setup"
                      : activeSyncArea
                        ? activeSyncArea.name
                        : onSync
                          ? "Sync"
                          : onFocus
                            ? "Focus"
                            : onAutomations
                              ? automationsHeader.title
                              : pathname === "/settings"
                                ? "Settings"
                                : activeSpace?.name;
  const description = onDeviceDiscovery
    ? "Discover and place Hue devices"
    : onWidgetWizard
      ? "Build a pinned desktop widget"
      : onAutomationWizard
        ? "Let your lights respond to your day"
        : onFocusWizard
          ? "A focus rhythm and the lights that keep it"
          : onSpacesWizard
            ? "Group your devices and lights"
            : onCreateScene
              ? "Arrange a room or zone's lights"
              : onEntertainmentWizard
                ? "Choose compatible lights and place them"
                : placementAreaId
                  ? (placementArea?.name ?? "Place your lights around the room")
                  : switchDeviceId
                    ? (switchDeviceName ??
                      (onMotionEditor
                        ? "What motion turns on"
                        : "What each button does"))
                    : activeSyncArea
                      ? "Choose what drives this entertainment area"
                      : onSync
                        ? "PC or Sync Box"
                        : onFocus
                          ? "Timed sessions your lights keep time for"
                          : onAutomations
                            ? automationsHeader.description
                            : pathname === "/settings"
                              ? "Bridge & app preferences"
                              : undefined;
  return (
    <AppHeader
      onBack={
        onHome
          ? undefined
          : switchDeviceId
            ? () =>
                router.history.canGoBack()
                  ? router.history.back()
                  : void navigate({
                      to: "/settings",
                      search: { tab: "devices" },
                      replace: true,
                    })
            : onAutomations && automationsHeader.pageOpen
              ? automationsHeader.closePage
              : // Top-level pages open from Home or Settings, so return to
                // whichever one opened them. Their child pages step back
                // too: pushing the parent from one would leave that child
                // as the parent's previous entry, and Back would bounce
                // between the two forever.
                (onDisplayComfort ||
                    onAutomations ||
                    onFocus ||
                    onSync ||
                    onAutomationWizard ||
                    onFocusWizard ||
                    activeSyncAreaId ||
                    (placementAreaId && placementFrom === "sync") ||
                    (onEntertainmentWizard &&
                      entertainmentWizardFrom === "sync")) &&
                  router.history.canGoBack()
                ? () => router.history.back()
                : () =>
                    void (onDeviceDiscovery
                      ? navigate({
                          to: "/settings",
                          search: { tab: "devices" },
                        })
                      : placementAreaId
                        ? navigate(
                            placementFrom === "sync"
                              ? {
                                  to: "/sync/$areaId",
                                  params: { areaId: placementAreaId },
                                  replace: true,
                                }
                              : {
                                  to: "/settings",
                                  search: { tab: "entertainment" },
                                },
                          )
                        : activeSyncAreaId
                          ? navigate({
                              to: "/sync",
                              search: { source: undefined },
                              replace: true,
                            })
                          : onWidgetWizard
                            ? navigate({
                                to: "/settings",
                                search: { tab: "widget" },
                              })
                            : onAutomationWizard
                              ? navigate({ to: "/automations", replace: true })
                              : onFocusWizard
                                ? navigate({ to: "/focus", replace: true })
                                : onSpacesWizard
                                  ? navigate({
                                      to: "/settings",
                                      search: { tab: "spaces" },
                                    })
                                  : onCreateScene
                                    ? navigate({
                                        to: "/settings",
                                        search: { tab: "scenes" },
                                      })
                                    : onEntertainmentWizard
                                      ? navigate(
                                          entertainmentWizardFrom === "sync"
                                            ? {
                                                to: "/sync",
                                                search: { source: undefined },
                                                replace: true,
                                              }
                                            : {
                                                to: "/settings",
                                                search: {
                                                  tab: "entertainment",
                                                },
                                              },
                                        )
                                      : navigate({ to: "/" }))
      }
      title={title}
      description={description}
      headerAction={
        onDisplayComfort ? (
          <div ref={setPageActionsSlot} className="flex items-center gap-2" />
        ) : onSync ? (
          <Button
            size="xl"
            onClick={() =>
              void navigate({
                to: "/settings/entertainment-wizard",
                search: { from: "sync" },
              })
            }
          >
            <Plus size={20} />
            Create area
          </Button>
        ) : onAutomations && !automationsHeader.pageOpen ? (
          <Button
            size="xl"
            onClick={() => void navigate({ to: "/automations/new" })}
          >
            <Plus size={20} />
            Add automation
          </Button>
        ) : undefined
      }
      titleIcon={
        ActiveSpaceIcon ? (
          <ActiveSpaceIcon size={24} strokeWidth={2.25} />
        ) : undefined
      }
      onTitleRename={
        editableSpace
          ? (name) =>
              window.dispatchEvent(
                new CustomEvent("hue-space-rename", { detail: name }),
              )
          : undefined
      }
      onTitleIconClick={
        editableSpace
          ? () => window.dispatchEvent(new CustomEvent("hue-space-edit-icon"))
          : undefined
      }
      titleActionLabel={
        editableSpace
          ? `Edit ${editableSpace.resourceType === "room" ? "room" : "zone"}`
          : activeSpace
            ? "Edit all lights"
            : undefined
      }
      onTitleAction={() =>
        window.dispatchEvent(new CustomEvent("hue-space-edit-request"))
      }
      onTitleManage={
        editableSpace
          ? () =>
              window.dispatchEvent(new CustomEvent("hue-space-manage-request"))
          : undefined
      }
      onTitleCreateScene={
        editableSpace
          ? () =>
              window.dispatchEvent(new CustomEvent("hue-space-create-scene"))
          : undefined
      }
      titleEditing={activeSpace != null && spaceEditMode === "customize"}
      titleManaging={editableSpace != null && spaceEditMode === "manage"}
      onCancelTitleEdit={() =>
        window.dispatchEvent(new CustomEvent("hue-space-edit-cancel"))
      }
      onSaveTitleEdit={() =>
        window.dispatchEvent(new CustomEvent("hue-space-edit-save"))
      }
      homeName={homeName}
      bridges={bridges}
      onSwitchBridge={(bridgeId) => void switchBridge(bridgeId)}
      onAddBridge={beginAddBridge}
      showSettings={onHome}
      onOpenSettings={() =>
        void navigate({ to: "/settings", search: { tab: undefined } })
      }
      showSync={onHome}
      showFocus={onHome}
      onOpenFocus={() => void navigate({ to: "/focus" })}
      showAutomations={onHome}
      onOpenAutomations={() => void navigate({ to: "/automations" })}
      onOpenDisplayComfort={
        onHome ? () => void navigate({ to: "/display-comfort" }) : undefined
      }
      runningAutomations={runningAutomations}
      onOpenSync={() =>
        void navigate({ to: "/sync", search: { source: undefined } })
      }
      showEditLayout={onHome && (isEditLayoutMode || homeView === "dashboard")}
      groupingMode={groupingMode}
      onGroupingModeChange={setGroupingMode}
      isEditLayoutMode={isEditLayoutMode}
      onEditLayout={enterEditLayout}
      onCancelEditLayout={cancelEditLayout}
      onSaveEditLayout={saveEditLayout}
      onCreateSection={openCreateSection}
    />
  );
};

/**
 * Router root layout: hosts the shared data layer and the global header, and
 * renders the active route (Home / Space / Settings) into the content area.
 */
export const RootLayout: React.FC = () => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // Home pins its own view-switch header and scrolls the content under it, so
  // it owns both the scroll and the padding for either view.
  const routeOwnsScroll =
    pathname === "/settings" ||
    pathname === "/" ||
    pathname === "/automations/new" ||
    pathname === "/focus/new" ||
    (pathname.startsWith("/settings/") &&
      (pathname.endsWith("-wizard") ||
        pathname.startsWith("/settings/entertainment-placement/") ||
        pathname.startsWith("/settings/switch/") ||
        pathname.startsWith("/settings/motion/") ||
        pathname.startsWith("/settings/motion/")));
  // Focus centers its clock in the space under the header, so the content
  // stretches to the viewport's height instead of hugging the route.
  const routeFillsHeight =
    pathname === "/focus" || pathname === "/settings/scenes/new";
  // Full-bleed editors and scrollers own their inner content padding so their
  // canvas or scrollbar can reach the viewport edge.
  const routeIsFullBleed =
    pathname.startsWith("/settings/entertainment-placement/") ||
    pathname.startsWith("/settings/switch/") ||
    pathname === "/focus/new" ||
    pathname === "/settings/scenes/new" ||
    pathname === "/settings/widget-wizard" ||
    pathname === "/";
  const reduceMotion = useReducedMotion();
  /**
   * Navigations used to run through the browser's default view transition,
   * which cross-fades a snapshot of the *whole window*: the title bar, header
   * and sync banner dissolved along with the page, and for a quarter second the
   * outgoing screen sat ghosted over the incoming one. Going in and out of
   * Settings was the worst of it, because the banner is on Home but not on
   * Settings, so the content also slid while the ghost was still fading.
   *
   * Only the area under the header actually changes between routes, so only it
   * fades. The shell stays put and keeps its own tuned animations (the header
   * already crossfades its title and controls). Driven imperatively instead of
   * with a `key` so the fade replays when the path changes without remounting
   * the screen — switching between two spaces keeps its state, as before.
   */
  const [routeFade, animateRouteFade] = useAnimate<HTMLDivElement>();
  useLayoutEffect(() => {
    if (reduceMotion || !routeFade.current) return;
    const animation = animateRouteFade(
      routeFade.current,
      { opacity: [0, 1] },
      { duration: 0.16, ease: "easeOut" },
    );
    return () => animation.complete();
  }, [pathname, reduceMotion, animateRouteFade, routeFade]);
  const navigate = useNavigate();
  const inspectorPaneOpen = useRouterState({
    select: (state) =>
      (state.location.search as { inspect?: string }).inspect != null,
  });
  const inspectorPane = useInspectorPane(inspectorPaneOpen);
  const bridgeConnected = useHueResourcesStore(
    (state) => state.bridgeConnected,
  );
  const {
    refreshSession,
    isLoading: sessionLoading,
    bridgeId: activeBridgeId,
  } = useHue();
  const syncState = useSyncBoxStore((state) => state.state);
  const activeSyncedLightIds = useEntertainmentStore(
    (state) => state.syncedLightIds,
  );
  const syncUpdating = useSyncBoxStore((state) => state.isUpdating);
  const refreshSync = useSyncBoxStore((state) => state.refresh);
  const loadAreaLights = useSyncBoxStore((state) => state.loadAreaLights);
  const updateSync = useSyncBoxStore((state) => state.updateExecution);
  const entertainmentAreas = useEntertainmentStore((state) => state.areas);
  const pcSyncStatus = useEntertainmentStore((state) => state.pcStatus);
  const [pcStopping, setPcStopping] = useState(false);
  // The entertainment area with an active stream and who owns it: this PC's
  // engine, the Sync Box, or another application — the bridge only ever runs
  // one stream at a time.
  const activeSync = (() => {
    const area = entertainmentAreas.find(
      (candidate) => candidate.status === "active",
    );
    if (!area) return null;
    const ownedByPc =
      pcSyncStatus.areaId === area.id &&
      (pcSyncStatus.state === "running" || pcSyncStatus.state === "starting");
    const boxGroup = syncState
      ? Object.entries(syncState.hue.groups).find(
          ([id, group]) =>
            syncState.execution.syncActive &&
            syncState.execution.hueTarget === id &&
            group.name.trim().toLocaleLowerCase() ===
              area.name.trim().toLocaleLowerCase(),
        )
      : undefined;
    // The bridge reports the external owner's name through the box's group
    // list when a box is paired; otherwise the app id is all we have.
    const externalOwner = syncState
      ? Object.values(syncState.hue.groups).find((group) => group.active)?.owner
      : undefined;
    return {
      area,
      owner: ownedByPc
        ? ("pc" as const)
        : boxGroup
          ? ("box" as const)
          : ("other" as const),
      ownerLabel: ownedByPc
        ? "this PC"
        : boxGroup
          ? syncState?.device.name || "the Sync Box"
          : (externalOwner ?? "another app"),
    };
  })();
  const activeSpace = useActiveSpace();
  const activeSpaceSyncedLightCount = activeSpace
    ? activeSpace.lightIds.filter((id) => activeSyncedLightIds.includes(id))
        .length
    : 0;
  const showSyncBanner = pathname === "/" || activeSpaceSyncedLightCount > 0;
  const openSyncControls = () => {
    if (!activeSync) return;
    void navigate({
      to: "/sync/$areaId",
      params: { areaId: activeSync.area.id },
    });
  };

  const syncBoxSession = useSyncBoxStore((state) => state.session);
  const loadSyncBoxSession = useSyncBoxStore((state) => state.loadSession);
  const setSyncBoxSession = useSyncBoxStore((state) => state.setSession);
  const syncBoxConfigured = syncBoxSession?.configured ?? false;
  const activeSyncBoxId = syncBoxSession?.syncBox?.uniqueId;

  useEffect(() => {
    void loadSyncBoxSession();
  }, [loadSyncBoxSession]);

  // The active box follows the active bridge: a box on another bridge cannot
  // sync this bridge's areas. Quietly, since this is not the customer choosing
  // a box; on Free the refusal just leaves the current one in place.
  useEffect(() => {
    const active = syncBoxSession?.syncBox;
    const bridgeId = activeBridgeId;
    if (!active?.bridgeUniqueId || !bridgeId) return;
    if (active.bridgeUniqueId.toLowerCase() === bridgeId.toLowerCase()) return;
    const match = boxesForBridge(syncBoxSession, bridgeId).find(
      (candidate) => candidate.bridgeUniqueId,
    );
    if (!match) return;
    void invoke<SyncBoxSession>("set-active-sync-box", {
      uniqueId: match.uniqueId,
    })
      .then(setSyncBoxSession)
      .catch(() => {});
  }, [activeBridgeId, syncBoxSession, setSyncBoxSession]);

  useEffect(() => {
    if (!syncBoxConfigured) return;
    void refreshSync().then(loadAreaLights);
    const interval = window.setInterval(() => void refreshSync(), 1500);
    return () => window.clearInterval(interval);
  }, [syncBoxConfigured, activeSyncBoxId, loadAreaLights, refreshSync]);

  // The viewport is a single persistent element across route changes, so its
  // scroll offset would otherwise carry over to the next page. Reset to the top
  // whenever the route changes.
  useEffect(() => {
    viewportRef.current?.scrollTo({ top: 0 });
  }, [pathname]);

  useEffect(() => {
    const unlisten = listen<{ widgetId: string }>(
      "open-widget-settings",
      (event) => {
        void navigate({
          to: "/settings",
          search: {
            tab: "widget",
            widgetId: event.payload.widgetId,
            widgetRequest: Date.now(),
          },
        });
      },
    );
    return () => {
      void unlisten.then((dispose) => dispose());
    };
  }, [navigate]);

  // Double-clicking a widget control card jumps here: open the targeted
  // room/zone's Space screen. We land on the space itself (no inspector pane) —
  // the same view you'd get tapping the space on Home. The taskbar
  // panel also opens Display comfort this way.
  useEffect(() => {
    const unlisten = listen<{ kind: string; id: string }>(
      "open-widget-target",
      (event) => {
        if (event.payload.kind === "display") {
          void navigate({ to: "/display-comfort" });
          return;
        }
        void navigate({
          to: "/space/$spaceId",
          params: { spaceId: event.payload.id },
          search: {},
        });
      },
    );
    return () => {
      void unlisten.then((dispose) => dispose());
    };
  }, [navigate]);

  return (
    <>
      <HueResourcesStoreEffects />
      <EntertainmentStoreEffects />
      <div className="flex h-full flex-col">
        <ShellHeader />
        {!bridgeConnected && (
          <div className="mx-(--page-gutter-x) mb-2 flex items-center gap-4 rounded-2xl border border-destructive/25 bg-destructive/10 px-5 py-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-destructive/15 text-(--destructive-text)">
              <TriangleAlert size={21} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-medium">Hue Bridge unreachable</p>
              <p className="truncate text-sm text-muted-foreground">
                Trying to reconnect automatically. Check that the bridge is
                powered and on your network.
              </p>
            </div>
            <Button
              variant="outline"
              disabled={sessionLoading}
              onClick={() => void refreshSession()}
            >
              {sessionLoading && <Loader2 className="animate-spin" />}
              Reconnect
            </Button>
          </div>
        )}
        {showSyncBanner && activeSync && (
          <div
            role="button"
            tabIndex={0}
            aria-label={`Open sync controls for ${activeSync.area.name}`}
            onClick={openSyncControls}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openSyncControls();
              }
            }}
            className="mx-(--page-gutter-x) mb-2 flex cursor-pointer items-center gap-4 rounded-2xl border border-primary/25 bg-primary/10 px-5 py-3 outline-none transition-colors hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
              <Tv size={21} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-medium">Light sync is active</p>
              <p className="truncate text-sm text-muted-foreground">
                {(() => {
                  const subject =
                    activeSpace && activeSpaceSyncedLightCount > 0
                      ? `${activeSpaceSyncedLightCount} ${activeSpaceSyncedLightCount === 1 ? "light" : "lights"} in ${activeSpace.name} ${activeSpaceSyncedLightCount === 1 ? "is" : "are"}`
                      : `${activeSync.area.name} is`;
                  return activeSync.owner === "other"
                    ? `${subject} syncing with ${activeSync.ownerLabel}.`
                    : `${subject} controlled by ${activeSync.ownerLabel}. Stop sync to control those lights normally.`;
                })()}
              </p>
            </div>
            {activeSync.owner === "pc" ? (
              <Button
                variant="outline"
                disabled={pcStopping}
                onClick={(event) => {
                  event.stopPropagation();
                  setPcStopping(true);
                  void invoke("stop-host-sync")
                    .catch(() => undefined)
                    .finally(() => setPcStopping(false));
                }}
              >
                {pcStopping && <Loader2 className="animate-spin" />}
                Stop sync
              </Button>
            ) : activeSync.owner === "box" ? (
              <Button
                variant="outline"
                disabled={syncUpdating}
                onClick={(event) => {
                  event.stopPropagation();
                  void updateSync({ syncActive: false });
                }}
              >
                {syncUpdating && <Loader2 className="animate-spin" />}
                Stop sync
              </Button>
            ) : (
              <ChevronRight className="size-5 shrink-0 text-muted-foreground" />
            )}
          </div>
        )}
        <div className="flex min-h-0 flex-1">
          <InspectorSettleContext.Provider value={inspectorPane.settle}>
            <ScrollArea
              fade
              hideScrollbar={pathname !== "/settings/scenes/new"}
              viewportRef={viewportRef}
              viewportProps={
                routeOwnsScroll ? { style: { overflowY: "hidden" } } : undefined
              }
              className="min-h-0 min-w-0 flex-1"
              viewportClassName={cn(
                !routeIsFullBleed &&
                  "px-(--page-gutter-x) py-(--page-gutter-y)",
              )}
              contentClassName={cn(
                "min-w-0!",
                routeOwnsScroll
                  ? "h-full"
                  : routeFillsHeight
                    ? "flex min-h-full flex-col"
                    : "min-h-full",
              )}
            >
              <div
                ref={routeFade}
                className={routeFillsHeight ? "flex flex-1 flex-col" : "h-full"}
              >
                <Outlet />
              </div>
            </ScrollArea>
          </InspectorSettleContext.Provider>
          <LightInspector
            open={inspectorPaneOpen}
            progress={inspectorPane.progress}
            paneWidth={inspectorPane.paneWidth}
            reach={inspectorPane.reach}
            settling={inspectorPane.settle != null}
          />
        </div>
      </div>
    </>
  );
};
