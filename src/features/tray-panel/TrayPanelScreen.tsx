import appLogo from "@/assets/app-logo.png";
import mascotIcon from "@/assets/mascot/moth-cel-shaded.webp";
import { HueSyncIcon } from "@/components/HueSyncIcon";
import { PacedSlider } from "@/components/PacedSlider";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Toaster } from "@/components/ui/sonner";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useEntitlements } from "@/context/EntitlementContext";
import { useDisplayComfort } from "@/features/display-comfort/model";
import { TrayDisplayComfort } from "@/features/display-comfort/TrayDisplayComfort";
import { getRoomZoneIcon } from "@/features/home-screen/components/room-zone-icons";
import { roomZoneTileColor } from "@/features/space-screen/utils/color-state";
import {
  SceneCardRail,
  SceneRailItem,
  WidgetSceneCard,
} from "@/features/widget-screen/components/SceneCardRail";
import { TILE_BRIGHTNESS_SLIDER_CLASS } from "@/lib/tile-theme";
import { cn } from "@/lib/utils";
import {
  EntertainmentStoreEffects,
  useEntertainmentStore,
} from "@/stores/EntertainmentStore";
import {
  HueResourcesStoreEffects,
  useHueResourcesStore,
} from "@/stores/HueResourcesStore";
import type { HueLight, HueRoomZone, HueScene } from "@/types/hue";
import {
  DndContext,
  type DragEndEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Check,
  Eye,
  EyeOff,
  GripVertical,
  Sun,
  Keyboard,
  Lightbulb,
  Loader2,
  type LucideIcon,
  Monitor,
  Palette,
  Pencil,
  Power,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Sparkles,
  WifiOff,
} from "lucide-react";
import {
  AnimatePresence,
  motion,
  MotionConfig,
  useReducedMotion,
  type Variants,
} from "motion/react";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { QuickLightCard } from "./QuickLightCard";
import { CardHeader, CardIcon, CardTitle } from "./TrayCardParts";
import {
  DEFAULT_SPACE_PREFERENCE,
  EMPTY_TRAY_PANEL_CONFIG,
  getSpacePreference,
  loadTrayPanelConfig,
  resolveOrderedSpaces,
  saveTrayPanelConfig,
  type TrayTab,
  type TrayPanelConfig,
  type TraySpacePreference,
} from "./trayPanelConfig";
import {
  keepInList,
  leadingEdgeCollision,
  useSettleOnDrop,
} from "./traySorting";
import {
  litTile,
  TRAY_CARD_CLASS,
  TRAY_POWER_MS,
  TRAY_SWITCH_CLASS,
} from "./trayStyles";
import { useIgnoreSecondClick } from "./useIgnoreSecondClick";

const TRAY_PANEL_VISIBILITY_EVENT = "tray-panel-visibility";

type TrayIconStyle = "logo" | "bulb" | "mascot";

const TRAY_ICON_OPTIONS: ReadonlyArray<{
  value: TrayIconStyle;
  label: string;
}> = [
  { value: "logo", label: "Mote logo" },
  { value: "bulb", label: "System light bulb" },
  { value: "mascot", label: "Mote mascot" },
];

const parseTrayIconStyle = (value: unknown): TrayIconStyle | null =>
  value === "logo" || value === "bulb" || value === "mascot" ? value : null;

const TrayIconGraphic = ({
  style,
  className = "size-6",
}: {
  style: TrayIconStyle;
  className?: string;
}) => {
  switch (style) {
    case "logo":
      return (
        <img
          src={appLogo}
          alt=""
          className={cn(className, "shrink-0 rounded-md")}
          draggable={false}
        />
      );
    case "bulb":
      return (
        <span
          className={cn(
            className,
            "flex shrink-0 items-center justify-center rounded-md text-foreground",
          )}
        >
          <Lightbulb className="size-[78%]" strokeWidth={1.75} />
        </span>
      );
    case "mascot":
      return (
        <img
          src={mascotIcon}
          alt=""
          className={cn(className, "shrink-0 rounded-md object-contain")}
          draggable={false}
        />
      );
    default: {
      const _exhaustive: never = style;
      return _exhaustive;
    }
  }
};

interface PanelAnchor {
  horizontal: "left" | "right";
  vertical: "top" | "bottom";
}

interface TrayPanelVisibilityPayload {
  open: boolean;
  anchor: PanelAnchor;
}

const SCREEN_SECTIONS = [
  { id: "comfort", name: "Screen comfort", icon: Sun, resourceType: "Section" },
  {
    id: "shortcuts",
    name: "Shortcuts",
    icon: Keyboard,
    resourceType: "Section",
  },
] as const;
type ScreenSection = (typeof SCREEN_SECTIONS)[number];

const TRAY_TABS: ReadonlyArray<{
  id: TrayTab;
  label: string;
  Icon: LucideIcon;
}> = [
  { id: "lights", label: "Lights", Icon: Lightbulb },
  { id: "display", label: "Screen", Icon: Monitor },
];

/** After the slide-out and the native hide (HIDE_ANIMATION_MS in tray_panel.rs). */
const RESET_AFTER_CLOSE_MS = 200;

const TAB_CONTENT_TRANSITION = {
  duration: 0.34,
  ease: [0.32, 0.72, 0, 1] as const,
};

const TAB_PILL_TRANSITION = {
  type: "spring" as const,
  bounce: 0.15,
  duration: 0.35,
};

/**
 * One tab's content. Every pane stays mounted, so content that loads its own
 * data (screen comfort) is ready instead of popping in mid-slide.
 * `offset` is the pane's side of the shown tab: -1 left, 0 shown, 1 right.
 */
function TrayTabPane({
  offset,
  instant,
  children,
}: {
  offset: number;
  /** Move without sliding, for the reset to Lights while the panel is hidden. */
  instant: boolean;
  children: ReactNode;
}) {
  const shown = offset === 0;
  const [previousOffset, setPreviousOffset] = useState(offset);
  // A pane sliding out keeps its height in the layout until it's gone, so the
  // scroll area doesn't shrink to the incoming tab and cut it off mid-slide.
  const [leaving, setLeaving] = useState(false);
  if (offset !== previousOffset) {
    setPreviousOffset(offset);
    setLeaving(previousOffset === 0 && !instant);
  }
  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        initial={false}
        onAnimationComplete={(target: { x?: string }) => {
          // Only the slide out ends the hold; a slide in that finishes late
          // (a quick second switch) must not drop it early.
          if (target.x === `${offset * 100}%` && !shown) setLeaving(false);
        }}
        // Panes sit side by side like a carousel and slide a full width, never fading.
        animate={
          shown
            ? { x: "0%", visibility: "visible" }
            : {
                x: `${offset * 100}%`,
                transitionEnd: { visibility: "hidden" },
              }
        }
        transition={instant ? { duration: 0 } : TAB_CONTENT_TRANSITION}
        aria-hidden={!shown || undefined}
        inert={!shown}
        className={cn(
          "flex w-full flex-col gap-2.5 p-3 [grid-area:1/1]",
          !shown && "pointer-events-none",
          // Pinned to the shown pane's box so it can't make the list scroll.
          !shown && !leaving && "absolute inset-0 overflow-hidden",
        )}
      >
        {children}
      </motion.div>
    </MotionConfig>
  );
}

const FLY_IN_TRANSITION = {
  duration: 0.22,
  ease: [0.1, 0.9, 0.2, 1] as const,
};

const FLY_OUT_TRANSITION = {
  duration: 0.16,
  ease: [0.6, 0, 0.8, 0.2] as const,
};

// Starts at once and settles gently, so the quick middle doesn't feel like a jump.
const UNFOLD_EASE = [0.33, 1, 0.68, 1] as const;
// Closing moves the tile down, so a fast start reads as a drop.
const FOLD_EASE = [0.4, 0, 0.2, 1] as const;

const SCENES_SECONDS = 0.28;

// Longer lists get a little more time so a short and a long list feel alike,
// without long ones dragging.
const itemsListSeconds = (count: number) =>
  Math.min(0.42, 0.25 + (count - 1) * 0.035);

interface UnfoldMotion {
  seconds: number;
  content: RefObject<HTMLDivElement | null>;
}

const UNFOLD_VARIANTS = {
  open: ({ seconds }: UnfoldMotion) => ({
    height: "auto",
    transition: { height: { duration: seconds, ease: UNFOLD_EASE } },
  }),
  collapsed: { height: 0 },
  // Closing from "auto" makes Motion measure the content at height 0 for a
  // moment, which snaps a scrolled fly-in back to the top. Starting from the
  // measured height skips that.
  closing: ({ seconds, content }: UnfoldMotion) => ({
    height: [content.current?.offsetHeight ?? 0, 0],
    transition: { height: { duration: seconds, ease: FOLD_EASE } },
  }),
} satisfies Variants;

/**
 * Opens and closes scenes and item lists. The content stays fully visible while
 * it unfolds: fading it left an empty gap that then opened or dropped shut.
 */
function Unfold({
  open,
  seconds,
  children,
}: {
  open: boolean;
  seconds: number;
  children: ReactNode;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          key="content"
          ref={contentRef}
          variants={UNFOLD_VARIANTS}
          custom={{ seconds, content: contentRef }}
          initial="collapsed"
          animate="open"
          exit="closing"
          className="overflow-hidden"
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

interface QuickSpaceCardProps {
  roomZone: HueRoomZone;
  members: HueLight[];
  scenes: HueScene[];
  syncedLightIds: Set<string>;
  hueEventRevision: number;
  preference: TraySpacePreference;
  scenesExpanded: boolean;
  lightsExpanded: boolean;
  onToggleScenes: () => void;
  onToggleLights: () => void;
  onTogglePower: (nextOn: boolean) => void;
  onBrightness: (pct: number, phase: "live" | "final") => void;
  onLightPower: (light: HueLight, nextOn: boolean) => void;
  onLightBrightness: (
    light: HueLight,
    pct: number,
    phase: "live" | "final",
  ) => void;
  onActivateScene: (scene: HueScene) => void;
  onToggleScenePlay: (scene: HueScene) => void;
  onOpen: () => void;
}

const QuickSpaceCard = ({
  roomZone,
  members,
  scenes,
  syncedLightIds,
  hueEventRevision,
  preference,
  scenesExpanded,
  lightsExpanded,
  onToggleScenes,
  onToggleLights,
  onTogglePower,
  onBrightness,
  onLightPower,
  onLightBrightness,
  onActivateScene,
  onToggleScenePlay,
  onOpen,
}: QuickSpaceCardProps) => {
  const Icon = getRoomZoneIcon(roomZone.class);
  const syncedCount = members.filter((l) => syncedLightIds.has(l.id)).length;
  const fullSync = members.length > 0 && syncedCount === members.length;
  const partialSync = syncedCount > 0 && !fullSync;
  const controllable = members.filter((l) => !syncedLightIds.has(l.id));
  const onControllable = controllable.filter((l) => l.isOn);

  const isOn = partialSync ? onControllable.length > 0 : roomZone.anyOn;
  const brightness = partialSync
    ? onControllable.length > 0
      ? onControllable.reduce((sum, l) => sum + (l.brightness ?? 0), 0) /
        onControllable.length
      : 0
    : roomZone.brightness;

  const tile = fullSync
    ? { background: null, glow: null }
    : roomZoneTileColor(partialSync ? controllable : members);
  const lit = isOn && tile.background != null;
  const hasDimmable = members.some((l) => l.brightness != null);
  const pct = brightness ?? 0;

  const status = fullSync
    ? "Synced"
    : !isOn
      ? "Off"
      : hasDimmable
        ? `${Math.round(pct)}%`
        : "On";

  const scenesAvailable = scenes.length > 0 && !fullSync;
  const hasLights = members.length > 0;
  const lightsLabel = `${members.length} ${members.length === 1 ? "light" : "lights"}`;
  const ignoreSecondClick = useIgnoreSecondClick();
  const card = (
    <div
      className={cn(
        "overflow-hidden",
        TRAY_CARD_CLASS,
        fullSync && "border-fuchsia-400/35",
      )}
    >
      <CardHeader
        name={roomZone.name}
        lit={
          lit && tile.background
            ? litTile(
                tile.background,
                tile.glow ?? tile.background,
                brightness ?? undefined,
              )
            : null
        }
        items={
          hasLights
            ? {
                label: lightsLabel,
                open: lightsExpanded,
                onToggle: onToggleLights,
              }
            : undefined
        }
        className={cn(
          fullSync &&
            "bg-gradient-to-r from-indigo-500/22 via-fuchsia-500/20 to-amber-500/20",
        )}
      >
        <div className="flex items-center gap-2.5">
          <CardIcon lit={lit || fullSync}>
            {fullSync ? (
              <HueSyncIcon spin className="size-4" />
            ) : (
              <Icon className="size-4" />
            )}
          </CardIcon>
          <CardTitle
            name={roomZone.name}
            status={`${status}${hasLights ? ` · ${lightsLabel}` : ""}`}
            lit={lit || fullSync}
          />

          {scenesAvailable && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    onClick={(event) => {
                      // The panel grows, so a scene slides under the cursor.
                      ignoreSecondClick(event);
                      onToggleScenes();
                    }}
                    aria-expanded={scenesExpanded}
                    aria-label={`${scenesExpanded ? "Hide" : "Show"} scenes for ${roomZone.name}`}
                    className={cn(
                      "flex size-7 shrink-0 items-center justify-center rounded-md transition-colors",
                      scenesExpanded
                        ? "bg-foreground/15 text-foreground hover:bg-foreground/22"
                        : lit
                          ? "text-foreground/75 hover:bg-foreground/10 hover:text-foreground"
                          : "text-muted-foreground hover:bg-foreground/10 hover:text-foreground",
                    )}
                  >
                    <Palette className="size-4" />
                  </button>
                }
              />
              <TooltipContent side="top">
                {scenesExpanded ? "Hide scenes" : "Scenes"}
              </TooltipContent>
            </Tooltip>
          )}

          <Switch
            checked={fullSync || isOn}
            disabled={fullSync || roomZone.lightCount === 0}
            onCheckedChange={onTogglePower}
            aria-label={`Toggle ${roomZone.name}`}
            className={TRAY_SWITCH_CLASS}
          />
        </div>

        {preference.showBrightness &&
          hasDimmable &&
          (fullSync ? (
            <div className="flex h-3 items-center" aria-hidden="true">
              <span className="h-1 flex-1 overflow-hidden rounded-full bg-foreground/15">
                <span className="block h-full w-full animate-pulse bg-gradient-to-r from-indigo-400/70 via-fuchsia-400/70 to-amber-400/70" />
              </span>
            </div>
          ) : (
            <PacedSlider
              value={isOn ? Math.max(1, pct) : 1}
              min={1}
              max={100}
              disabled={roomZone.lightCount === 0}
              ariaLabel={`${roomZone.name} brightness`}
              className={cn(
                TILE_BRIGHTNESS_SLIDER_CLASS,
                !isOn && "tile-brightness-slider-off",
              )}
              easeMs={TRAY_POWER_MS}
              animateKey={hueEventRevision}
              isGroup
              onCommit={onBrightness}
            />
          ))}
      </CardHeader>

      <Unfold open={scenesAvailable && scenesExpanded} seconds={SCENES_SECONDS}>
        <div className="tray-scenes border-t border-foreground/10 px-2 pt-1.5 pb-1">
          <SceneCardRail>
            {scenes.map((scene) => (
              <SceneRailItem key={scene.id}>
                <WidgetSceneCard
                  scene={scene}
                  disabled={syncedCount > 0}
                  onActivate={() => onActivateScene(scene)}
                  onTogglePlay={() => onToggleScenePlay(scene)}
                />
              </SceneRailItem>
            ))}
          </SceneCardRail>
        </div>
      </Unfold>
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <section aria-label={roomZone.name} className="flex flex-col" />
          }
        >
          {card}
          <div className="ml-4 flex flex-col border-l border-foreground/12 pl-2">
            <Unfold
              open={hasLights && lightsExpanded}
              seconds={itemsListSeconds(members.length)}
            >
              <div className="flex flex-col gap-2 pt-2">
                {members.map((light) => (
                  <QuickLightCard
                    key={light.id}
                    light={light}
                    synced={syncedLightIds.has(light.id)}
                    showBrightness={preference.showBrightness}
                    hueEventRevision={hueEventRevision}
                    onTogglePower={(nextOn) => onLightPower(light, nextOn)}
                    onBrightness={(pct, phase) =>
                      onLightBrightness(light, pct, phase)
                    }
                  />
                ))}
              </div>
            </Unfold>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem onClick={onOpen}>Open in Mote</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </MotionConfig>
  );
};

interface SortableSpaceRowProps {
  entry: HueRoomZone | ScreenSection;
  hasScenes: boolean;
  hasLights: boolean;
  canCustomize: boolean;
  canReorder: boolean;
  isSelectedFree: boolean;
  preference: TraySpacePreference;
  onUpdate: (patch: Partial<TraySpacePreference>) => void;
  onSelectFree: () => void;
}

const RevealToggle = ({
  icon: Icon,
  label,
  pressed,
  onToggle,
}: {
  icon: LucideIcon;
  label: string;
  pressed: boolean;
  onToggle: () => void;
}) => (
  <button
    type="button"
    onClick={onToggle}
    aria-pressed={pressed}
    className={cn(
      "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors",
      pressed
        ? "border-foreground/25 bg-foreground/10 text-foreground"
        : "border-border/70 bg-transparent text-muted-foreground hover:bg-foreground/6 hover:text-foreground",
    )}
  >
    <Icon className="size-3" />
    <span>{label}</span>
  </button>
);

const SortableSpaceRow = ({
  entry,
  hasScenes,
  hasLights,
  canCustomize,
  canReorder,
  isSelectedFree,
  preference,
  onUpdate,
  onSelectFree,
}: SortableSpaceRowProps) => {
  const Icon = "icon" in entry ? entry.icon : getRoomZoneIcon(entry.class);
  const {
    attributes,
    listeners,
    node,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: entry.id, disabled: !canReorder });
  useSettleOnDrop(node, isDragging);

  const style: CSSProperties = {
    // Translate only, so rows never stretch to each other's height.
    transform: CSS.Translate.toString(transform),
    transition,
  };

  const isVisible = canCustomize ? preference.visible : isSelectedFree;

  return (
    <div
      ref={setNodeRef}
      style={style}
      onClick={!canCustomize && !isSelectedFree ? onSelectFree : undefined}
      className={cn(
        "flex flex-col gap-2 px-2.5 py-2 transition-[opacity,box-shadow]",
        TRAY_CARD_CLASS,
        !isVisible && "opacity-55",
        !canCustomize && !isSelectedFree && "cursor-pointer hover:opacity-85",
        isDragging && "relative z-10 shadow-lg",
      )}
    >
      <div className="flex items-center gap-2">
        {canReorder && (
          <button
            type="button"
            {...attributes}
            {...listeners}
            aria-label={`Reorder ${entry.name}`}
            className="flex size-7 shrink-0 cursor-grab items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground active:cursor-grabbing"
          >
            <GripVertical className="size-4" />
          </button>
        )}

        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
          <Icon className="size-3.5" />
        </span>

        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium leading-tight">
            {entry.name}
          </p>
          <p className="text-[11px] capitalize leading-tight text-muted-foreground">
            {entry.resourceType}
          </p>
        </div>

        {canCustomize ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm"
                  variant={preference.visible ? "secondary" : "ghost"}
                  onClick={() => onUpdate({ visible: !preference.visible })}
                  aria-label={
                    preference.visible
                      ? `Hide ${entry.name}`
                      : `Show ${entry.name}`
                  }
                >
                  {preference.visible ? (
                    <Eye className="size-3.5" />
                  ) : (
                    <EyeOff className="size-3.5" />
                  )}
                </Button>
              }
            />
            <TooltipContent side="left">
              {preference.visible ? "Hide from panel" : "Show in panel"}
            </TooltipContent>
          </Tooltip>
        ) : (
          <Button
            type="button"
            size="icon-sm"
            variant={isSelectedFree ? "default" : "ghost"}
            onClick={(event) => {
              event.stopPropagation();
              onSelectFree();
            }}
            aria-pressed={isSelectedFree}
            aria-label={
              isSelectedFree
                ? `${entry.name} shown in panel`
                : `Show ${entry.name} in panel`
            }
          >
            {isSelectedFree ? (
              <Check className="size-3.5" />
            ) : (
              <Eye className="size-3.5" />
            )}
          </Button>
        )}
      </div>

      {!("icon" in entry) && canCustomize && preference.visible && (
        <div
          role="group"
          aria-label={`Show right away in ${entry.name}`}
          className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2 pl-1"
        >
          <span className="text-[11px] text-muted-foreground">
            Show right away
          </span>
          <div className="flex items-center gap-1">
            <RevealToggle
              icon={SlidersHorizontal}
              label="Slider"
              pressed={preference.showBrightness}
              onToggle={() =>
                onUpdate({ showBrightness: !preference.showBrightness })
              }
            />
            {hasScenes && (
              <RevealToggle
                icon={Palette}
                label="Scenes"
                pressed={preference.scenesOpen}
                onToggle={() =>
                  onUpdate({ scenesOpen: !preference.scenesOpen })
                }
              />
            )}
            {hasLights && (
              <RevealToggle
                icon={Lightbulb}
                label="Lights"
                pressed={preference.lightsOpen}
                onToggle={() =>
                  onUpdate({ lightsOpen: !preference.lightsOpen })
                }
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const TrayPanelScreen = () => {
  const { hasPro } = useEntitlements();
  const prefersReducedMotion = useReducedMotion();
  const [isVisible, setIsVisible] = useState(false);
  const [anchor, setAnchor] = useState<PanelAnchor>({
    horizontal: "right",
    vertical: "bottom",
  });
  const [isEditing, setIsEditing] = useState(false);
  const [trayIconStyle, setTrayIconStyle] = useState<TrayIconStyle>("logo");
  const [layouts, setLayouts] = useState(() => ({
    lights: loadTrayPanelConfig(),
    display: loadTrayPanelConfig("display"),
  }));
  const config = layouts.lights;
  // Opened or closed by hand; each open starts from the saved defaults.
  const [scenesOverrides, setScenesOverrides] = useState<
    ReadonlyMap<string, boolean>
  >(() => new Map());
  const [lightsOverrides, setLightsOverrides] = useState<
    ReadonlyMap<string, boolean>
  >(() => new Map());
  // Each opening gets fresh cards, so lists left open last time start closed
  // instead of folding shut while the panel slides in.
  const [openCount, setOpenCount] = useState(0);

  const display = useDisplayComfort();
  const reloadDisplay = display.reload;
  // Free sets screen comfort in the main window; the fly-in tab is Pro.
  const hasScreenTab = hasPro && Boolean(display.status?.enabled);
  const [chosenTab, setChosenTab] = useState<TrayTab>("lights");
  const [instantTabs, setInstantTabs] = useState(false);
  const tab = hasScreenTab ? chosenTab : "lights";
  const tabPosition = TRAY_TABS.findIndex(({ id }) => id === tab);

  // Shown as a toast: the card is taller than a short panel, so a message in it
  // can sit below the fold.
  const displayError = display.error;
  useEffect(() => {
    if (!displayError || !isVisible) return;
    toast.error("Couldn’t change your screen.", {
      id: "screen-comfort",
      description: displayError,
    });
  }, [displayError, isVisible]);

  const canCustomize = tab === "display" || hasPro;
  // The panel sits on the taskbar, so a height change moves its header.
  // While open it never shrinks on a tab switch, and grows smoothly.
  const asideRef = useRef<HTMLElement>(null);
  const growFrom = useRef<number | null>(null);
  const [lockedHeight, setLockedHeight] = useState<number | null>(null);
  const selectTab = (next: TrayTab) => {
    if (next === tab) return;
    // Not offsetHeight: it rounds, and the panel would jump a pixel once it's done growing.
    const height = asideRef.current?.getBoundingClientRect().height ?? 0;
    growFrom.current = height;
    setLockedHeight((prev) => Math.max(prev ?? 0, height));
    setInstantTabs(false);
    setChosenTab(next);
  };
  // Customizing keeps the panel's height, and its list scrolls if it needs more.
  const [editingHeight, setEditingHeight] = useState<number | null>(null);
  const setEditing = (next: boolean) => {
    setEditingHeight(asideRef.current?.getBoundingClientRect().height ?? null);
    setIsEditing(next);
  };

  useLayoutEffect(() => {
    const aside = asideRef.current;
    const from = growFrom.current;
    growFrom.current = null;
    if (!aside || from == null || prefersReducedMotion) return;
    const to = aside.getBoundingClientRect().height;
    if (to <= from) return;
    const grow = aside.animate(
      [{ height: `${from}px` }, { height: `${to}px` }],
      {
        // In step with the content, or the panel shows empty space below it.
        duration: TAB_CONTENT_TRANSITION.duration * 1000,
        easing: `cubic-bezier(${TAB_CONTENT_TRANSITION.ease.join(",")})`,
      },
    );
    // The tab only overflows until the panel has grown, which would flash a scrollbar.
    aside.dataset.growing = "";
    const settle = () => delete aside.dataset.growing;
    grow.onfinish = settle;
    return () => {
      grow.cancel();
      settle();
    };
  }, [tab, prefersReducedMotion]);

  const roomZones = useHueResourcesStore((s) => s.roomZones);
  const lights = useHueResourcesStore((s) => s.lights);
  const scenes = useHueResourcesStore((s) => s.scenes);
  const homeName = useHueResourcesStore((s) => s.homeName);
  const isLoading = useHueResourcesStore((s) => s.isLoading);
  const hasLoaded = useHueResourcesStore((s) => s.hasLoaded);
  const loadError = useHueResourcesStore((s) => s.error);
  const bridgeConnected = useHueResourcesStore((s) => s.bridgeConnected);
  const hueEventRevision = useHueResourcesStore((s) => s.hueEventRevision);
  const loadAll = useHueResourcesStore((s) => s.loadAll);
  const setAllLightsState = useHueResourcesStore((s) => s.setAllLightsState);
  const setRoomZoneState = useHueResourcesStore((s) => s.setRoomZoneState);
  const setLightState = useHueResourcesStore((s) => s.setLightState);
  const activateScene = useHueResourcesStore((s) => s.activateScene);

  const syncedLightIdsList = useEntertainmentStore((s) => s.syncedLightIds);
  const syncedLightIds = useMemo(
    () => new Set(syncedLightIdsList),
    [syncedLightIdsList],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  useEffect(() => {
    document.documentElement.dataset.window = "tray-panel";
    void loadAll();
    void invoke<unknown>("get-tray-icon-style")
      .then((value) => {
        const parsed = parseTrayIconStyle(value);
        if (parsed) setTrayIconStyle(parsed);
      })
      .catch(() => undefined);
    void invoke<TrayPanelVisibilityPayload>("tray-panel-ready")
      .then((state) => {
        setAnchor(state.anchor);
        if (state.open) setIsVisible(true);
      })
      .catch(() => undefined);
  }, [loadAll]);

  useEffect(() => {
    let active = true;
    let resetTimer: number | null = null;
    const resetForNextOpen = () => {
      resetTimer = null;
      setInstantTabs(true);
      setChosenTab("lights");
      setIsEditing(false);
      setScenesOverrides(new Map());
      setLightsOverrides(new Map());
      setOpenCount((count) => count + 1);
      setLockedHeight(null);
      toast.dismiss();
    };
    const unlistenPromise = listen<TrayPanelVisibilityPayload>(
      TRAY_PANEL_VISIBILITY_EVENT,
      (event) => {
        if (!active) return;
        const { open, anchor: nextAnchor } = event.payload;
        setAnchor(nextAnchor);
        setIsVisible(open);
        const resetPending = resetTimer !== null;
        if (resetTimer !== null) window.clearTimeout(resetTimer);
        // Reset while hidden: sooner shows during the slide-out, and later
        // delays the slide-in.
        if (!open) {
          resetTimer = window.setTimeout(
            resetForNextOpen,
            RESET_AFTER_CLOSE_MS,
          );
        } else {
          if (resetPending) resetForNextOpen();
          void loadAll();
          void reloadDisplay();
        }
      },
    );
    return () => {
      active = false;
      if (resetTimer !== null) window.clearTimeout(resetTimer);
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [loadAll, reloadDisplay]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (isEditing) {
          setIsEditing(false);
        } else {
          void invoke("hide-tray-panel");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isEditing]);

  const updateConfig = (
    updater: (prev: TrayPanelConfig) => TrayPanelConfig,
  ) => {
    setLayouts((prev) => {
      const next = updater(prev[tab]);
      saveTrayPanelConfig(next, tab);
      return { ...prev, [tab]: next };
    });
  };

  const [retrying, setRetrying] = useState(false);
  const retryLoad = async () => {
    setRetrying(true);
    await loadAll();
    setRetrying(false);
  };

  const openProUpgrade = () => {
    void invoke("open-main-from-tray-panel", { proFeature: "tray_panel" });
  };

  const orderedSpaces = useMemo(
    () =>
      resolveOrderedSpaces(
        [
          ...roomZones.filter((space) => space.resourceType === "room"),
          ...roomZones.filter((space) => space.resourceType === "zone"),
        ],
        hasPro ? config : EMPTY_TRAY_PANEL_CONFIG,
      ),
    [roomZones, config, hasPro],
  );

  const activeFreeSpaceId = useMemo(() => {
    if (orderedSpaces.length === 0) return null;
    if (
      config.freeSpaceId &&
      orderedSpaces.some((space) => space.id === config.freeSpaceId)
    ) {
      return config.freeSpaceId;
    }
    return orderedSpaces[0].id;
  }, [orderedSpaces, config.freeSpaceId]);

  const visibleSpaces = useMemo(() => {
    if (!hasPro) {
      const match = orderedSpaces.find(
        (space) => space.id === activeFreeSpaceId,
      );
      return match ? [match] : [];
    }
    return orderedSpaces.filter(
      (space) => getSpacePreference(config, space.id).visible,
    );
  }, [orderedSpaces, config, hasPro, activeFreeSpaceId]);

  const hasCustomOrder = hasPro && config.order.length > 0;
  const visibleRooms = useMemo(
    () => visibleSpaces.filter((rz) => rz.resourceType === "room"),
    [visibleSpaces],
  );
  const visibleZones = useMemo(
    () => visibleSpaces.filter((rz) => rz.resourceType === "zone"),
    [visibleSpaces],
  );

  const lightsById = useMemo(
    () => new Map(lights.map((light) => [light.id, light])),
    [lights],
  );

  const scenesByGroupId = useMemo(() => {
    const map = new Map<string, HueScene[]>();
    for (const scene of scenes) {
      if (!scene.group) continue;
      const list = map.get(scene.group);
      if (list) list.push(scene);
      else map.set(scene.group, [scene]);
    }
    return map;
  }, [scenes]);

  const anyLightOn = useMemo(() => lights.some((l) => l.isOn), [lights]);
  const onLightCount = useMemo(
    () => lights.filter((l) => l.isOn).length,
    [lights],
  );

  const canEdit = isEditing || tab === "display" || roomZones.length > 0;
  const sections = resolveOrderedSpaces(
    SCREEN_SECTIONS.filter(
      (item) => item.id === "comfort" || display.status?.scheduled,
    ),
    layouts.display,
  );
  const visibleSections = sections.filter(
    ({ id }) => getSpacePreference(layouts.display, id).visible,
  );
  const entries = tab === "display" ? sections : orderedSpaces;
  const visibleCount =
    tab === "display" ? visibleSections.length : visibleSpaces.length;
  const canReorder = tab === "lights" ? hasPro : entries.length > 1;
  const handleDragEnd = (event: DragEndEvent) => {
    if (!canCustomize) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const currentIds = entries.map((s) => s.id);
    const oldIndex = currentIds.indexOf(String(active.id));
    const newIndex = currentIds.indexOf(String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    const nextOrder = arrayMove(currentIds, oldIndex, newIndex);
    updateConfig((prev) => ({ ...prev, order: nextOrder }));
  };

  const selectFreeSpace = (spaceId: string) => {
    updateConfig((prev) => ({ ...prev, freeSpaceId: spaceId }));
  };

  const updateSpacePref = (
    spaceId: string,
    patch: Partial<TraySpacePreference>,
  ) => {
    if (!canCustomize) return;
    const withoutSpace = (prev: ReadonlyMap<string, boolean>) => {
      const next = new Map(prev);
      next.delete(spaceId);
      return next;
    };
    if (patch.scenesOpen !== undefined) setScenesOverrides(withoutSpace);
    if (patch.lightsOpen !== undefined) setLightsOverrides(withoutSpace);
    updateConfig((prev) => ({
      ...prev,
      spaces: {
        ...prev.spaces,
        [spaceId]: {
          ...prev.spaces[spaceId],
          ...patch,
        },
      },
    }));
  };

  const editor = (
    <>
      {!canCustomize && (
        <div
          className={cn(
            "flex items-center justify-between gap-2.5 px-3 py-2",
            TRAY_CARD_CLASS,
          )}
        >
          <p className="text-[11px] leading-snug text-muted-foreground">
            Free shows 1 space. Mote Pro unlocks all spaces, reordering, and
            display options.
          </p>
          <Button
            type="button"
            size="sm"
            variant="default"
            onClick={openProUpgrade}
            className="h-7 shrink-0 gap-1 px-2 text-xs"
          >
            <Sparkles className="size-3" />
            <span>Pro</span>
          </Button>
        </div>
      )}
      <div className="flex items-center justify-between px-1">
        <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          {tab === "display" ? "Sections" : "Spaces"} ({visibleCount}/
          {entries.length})
        </span>
        {canCustomize && (
          <button
            type="button"
            onClick={() => updateConfig(() => EMPTY_TRAY_PANEL_CONFIG)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <RotateCcw className="size-3" />
            <span>Reset</span>
          </button>
        )}
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={leadingEdgeCollision}
        modifiers={[keepInList]}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={entries.map((s) => s.id)}
          strategy={verticalListSortingStrategy}
        >
          <div className="flex flex-col gap-2">
            {entries.map((space) => (
              <SortableSpaceRow
                key={space.id}
                entry={space}
                hasScenes={(scenesByGroupId.get(space.id)?.length ?? 0) > 0}
                hasLights={"lightCount" in space && space.lightCount > 0}
                canCustomize={canCustomize}
                canReorder={canReorder}
                isSelectedFree={space.id === activeFreeSpaceId}
                preference={getSpacePreference(layouts[tab], space.id)}
                onUpdate={(patch) => updateSpacePref(space.id, patch)}
                onSelectFree={() => selectFreeSpace(space.id)}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </>
  );
  const emptyLayout = (target: TrayTab) => (
    <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-xs text-muted-foreground">
      <span>
        All {target === "display" ? "sections" : "spaces"} are hidden.
      </span>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={() => setEditing(true)}
      >
        Customize panel
      </Button>
    </div>
  );
  const renderSpaceList = (items: HueRoomZone[]) =>
    items.map((roomZone) => {
      const members = roomZone.lightIds
        .map((id) => lightsById.get(id))
        .filter((l): l is HueLight => Boolean(l));
      const spaceScenes = scenesByGroupId.get(roomZone.id) ?? [];
      const preference = hasPro
        ? getSpacePreference(config, roomZone.id)
        : DEFAULT_SPACE_PREFERENCE;
      const scenesExpanded =
        scenesOverrides.get(roomZone.id) ?? preference.scenesOpen;
      const lightsExpanded =
        lightsOverrides.get(roomZone.id) ?? preference.lightsOpen;
      return (
        <QuickSpaceCard
          key={`${roomZone.id}:${openCount}`}
          roomZone={roomZone}
          members={members}
          scenes={spaceScenes}
          syncedLightIds={syncedLightIds}
          hueEventRevision={hueEventRevision}
          preference={preference}
          scenesExpanded={scenesExpanded}
          lightsExpanded={lightsExpanded}
          // Opening or closing a list is a resize the person asked for, so
          // the tab switch's height lock lets go.
          onToggleScenes={() => {
            setLockedHeight(null);
            setScenesOverrides((prev) =>
              new Map(prev).set(roomZone.id, !scenesExpanded),
            );
          }}
          onToggleLights={() => {
            setLockedHeight(null);
            setLightsOverrides((prev) =>
              new Map(prev).set(roomZone.id, !lightsExpanded),
            );
          }}
          onLightPower={(light, nextOn) => setLightState(light, nextOn, null)}
          onLightBrightness={(light, pct, phase) =>
            setLightState(light, true, pct, phase)
          }
          onTogglePower={(nextOn) =>
            setRoomZoneState(roomZone, nextOn, null, "final")
          }
          onBrightness={(pct, phase) =>
            setRoomZoneState(roomZone, true, pct, phase)
          }
          onActivateScene={(scene) => {
            void activateScene(scene);
          }}
          onToggleScenePlay={(scene) => {
            void activateScene(scene, "dynamic");
          }}
          onOpen={() => {
            void invoke("open-tray-panel-target", {
              kind: roomZone.resourceType,
              id: roomZone.id,
            }).catch(() => undefined);
          }}
        />
      );
    });

  const handleSelectTrayIcon = (next: TrayIconStyle) => {
    const previous = trayIconStyle;
    setTrayIconStyle(next);
    void invoke<unknown>("set-tray-icon-style", { style: next })
      .then((value) => {
        const parsed = parseTrayIconStyle(value);
        if (parsed) setTrayIconStyle(parsed);
      })
      .catch(() => setTrayIconStyle(previous));
  };

  // A whole transform runs on the compositor, so loading and rendering on open
  // can't stall the slide. Motion's `x` shorthand runs on the main thread.
  const slidOut = `translateX(${anchor.horizontal === "left" ? "-100%" : "100%"})`;

  return (
    <TooltipProvider delay={300}>
      <div
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) {
            void invoke("hide-tray-panel");
          }
        }}
        className={cn(
          "flex h-screen w-screen flex-col overflow-hidden bg-transparent p-3",
          anchor.vertical === "top" ? "justify-start" : "justify-end",
        )}
      >
        <HueResourcesStoreEffects />
        <EntertainmentStoreEffects />
        <Toaster
          position={anchor.vertical === "top" ? "top-center" : "bottom-center"}
          visibleToasts={1}
        />

        <motion.aside
          initial={
            prefersReducedMotion
              ? { opacity: 0 }
              : { transform: slidOut, opacity: 0.6 }
          }
          animate={
            isVisible
              ? { transform: "translateX(0%)", opacity: 1 }
              : prefersReducedMotion
                ? { opacity: 0 }
                : { transform: slidOut, opacity: 0 }
          }
          transition={
            prefersReducedMotion
              ? { duration: 0.1 }
              : isVisible
                ? FLY_IN_TRANSITION
                : FLY_OUT_TRANSITION
          }
          ref={asideRef}
          style={
            isEditing
              ? { height: editingHeight ?? undefined }
              : { minHeight: lockedHeight ?? undefined }
          }
          className="flex max-h-full w-full flex-col overflow-hidden rounded-2xl border border-border/80 bg-(--tray-panel)/95 text-foreground shadow-2xl backdrop-blur-xl"
        >
          <header
            className="flex shrink-0 items-center justify-between gap-2 border-b border-foreground/10 px-3.5 py-3"
            onDoubleClick={
              !isEditing
                ? (event) => {
                    if (
                      event.target instanceof Element &&
                      event.target.closest('button,input,a,[role="menuitem"]')
                    ) {
                      return;
                    }
                    void invoke("open-main-from-tray-panel");
                  }
                : undefined
            }
          >
            <div className="flex min-w-0 flex-1 select-none items-center gap-2.5">
              {isEditing ? (
                <DropdownMenu>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <DropdownMenuTrigger
                          render={
                            <button
                              type="button"
                              aria-label="Change taskbar icon"
                              className="relative flex size-8 shrink-0 items-center justify-center rounded-lg border border-dashed border-foreground/35 bg-muted/60 transition-all hover:border-primary/80 hover:bg-muted active:scale-95 data-[popup-open]:border-solid data-[popup-open]:border-primary data-[popup-open]:bg-primary/15 data-[popup-open]:ring-2 data-[popup-open]:ring-primary/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                            />
                          }
                        >
                          <TrayIconGraphic
                            style={trayIconStyle}
                            className="size-6"
                          />
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute -right-1 -bottom-1 flex size-3.5 items-center justify-center rounded-full border border-background bg-primary text-primary-foreground shadow-xs"
                          >
                            <Pencil className="size-2" />
                          </span>
                        </DropdownMenuTrigger>
                      }
                    />
                    <TooltipContent side="bottom">
                      Change taskbar icon
                    </TooltipContent>
                  </Tooltip>
                  <DropdownMenuContent
                    side={anchor.vertical === "top" ? "bottom" : "top"}
                    sideOffset={14}
                    align="start"
                    alignOffset={-14}
                    className="min-w-48 bg-popover/95"
                  >
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>Taskbar icon</DropdownMenuLabel>
                      {TRAY_ICON_OPTIONS.map((option) => {
                        const selected = option.value === trayIconStyle;
                        return (
                          <DropdownMenuItem
                            key={option.value}
                            onClick={() => handleSelectTrayIcon(option.value)}
                            className="flex items-center gap-2.5"
                          >
                            <TrayIconGraphic
                              style={option.value}
                              className="size-4"
                            />
                            <span className="flex-1">{option.label}</span>
                            {selected && (
                              <Check className="size-3.5 text-foreground" />
                            )}
                          </DropdownMenuItem>
                        );
                      })}
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                <span className="flex size-8 shrink-0 items-center justify-center">
                  <TrayIconGraphic style={trayIconStyle} className="size-6" />
                </span>
              )}

              <Tooltip disabled={isEditing}>
                <TooltipTrigger
                  render={
                    <div className="min-w-0 flex-1 cursor-default">
                      <h1 className="truncate text-sm font-semibold leading-tight">
                        {isEditing ? "Customize panel" : (homeName ?? "Mote")}
                      </h1>
                      <p className="truncate text-[11px] leading-tight text-muted-foreground">
                        {isEditing
                          ? canCustomize
                            ? "Click icon · drag to reorder"
                            : "Click icon · choose 1 space"
                          : !hasLoaded
                            ? "Loading lights…"
                            : !bridgeConnected
                              ? "Bridge unreachable"
                              : lights.length === 0
                                ? loadError
                                  ? "Lights not loaded"
                                  : "No lights found"
                                : onLightCount > 0
                                ? `${onLightCount} of ${lights.length} lights on`
                                : "All lights off"}
                      </p>
                    </div>
                  }
                />
                <TooltipContent side="bottom">
                  Double-click to open Mote Desktop
                </TooltipContent>
              </Tooltip>
            </div>

            {/* Keyed by opening, like the tab bar, so customizing leaves no fade behind. */}
            <div key={openCount} className="flex shrink-0 items-center gap-1.5">
              {canEdit && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-sm"
                        variant={isEditing ? "default" : "outline"}
                        onClick={() => setEditing(!isEditing)}
                        aria-label={
                          isEditing ? "Done customizing" : "Customize panel"
                        }
                      >
                        {isEditing ? (
                          <Check className="size-3.5" />
                        ) : (
                          <Settings className="size-3.5" />
                        )}
                      </Button>
                    }
                  />
                  <TooltipContent side="bottom">
                    {isEditing ? "Done customizing" : "Customize panel"}
                  </TooltipContent>
                </Tooltip>
              )}

              {lights.length > 0 && (
                <div
                  aria-hidden={isEditing || undefined}
                  className={cn(
                    "flex items-center gap-1.5 transition-opacity duration-150",
                    isEditing && "pointer-events-none opacity-0",
                  )}
                >
                  {canEdit && (
                    <span
                      aria-hidden="true"
                      className="mx-1 h-4 w-px bg-foreground/12"
                    />
                  )}
                  <Tooltip disabled={isEditing}>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          size="icon-sm"
                          variant={anyLightOn ? "default" : "secondary"}
                          disabled={isEditing}
                          tabIndex={isEditing ? -1 : undefined}
                          onClick={() => setAllLightsState(!anyLightOn)}
                          aria-label={
                            anyLightOn
                              ? "Turn all lights off"
                              : "Turn all lights on"
                          }
                        >
                          <Power className="size-3.5" />
                        </Button>
                      }
                    />
                    <TooltipContent side="bottom">
                      {anyLightOn
                        ? "Turn all lights off"
                        : "Turn all lights on"}
                    </TooltipContent>
                  </Tooltip>
                </div>
              )}
            </div>
          </header>

          {!isEditing && hasScreenTab && (
            <div className="shrink-0 border-b border-foreground/10 px-3 py-2">
              <div
                key={openCount} // A new bar, so the last tab's color doesn't fade out on open.
                role="tablist"
                aria-label="Panel sections"
                className="relative grid auto-cols-fr grid-flow-col gap-1 rounded-lg bg-foreground/6 p-0.5"
              >
                {/* Placed by tab number, not Motion's layoutId, which mismeasures inside the sliding panel. */}
                <motion.span
                  aria-hidden="true"
                  initial={false}
                  animate={{
                    transform: `translateX(${tabPosition * 100}%) translateX(${tabPosition * 0.25}rem)`,
                  }}
                  transition={
                    prefersReducedMotion || instantTabs
                      ? { duration: 0 }
                      : TAB_PILL_TRANSITION
                  }
                  style={{
                    width: `calc(${100 / TRAY_TABS.length}% - 0.25rem)`,
                  }}
                  className="absolute inset-y-0.5 left-0.5 rounded-md bg-background shadow-sm ring-1 ring-foreground/10 dark:bg-foreground/15"
                />
                {TRAY_TABS.map(({ id, label, Icon }) => {
                  const active = tab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => selectTab(id)}
                      className={cn(
                        "relative inline-flex h-7 items-center justify-center rounded-md text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        active
                          ? // Lights up as the pill arrives, not ahead of it.
                            "text-foreground duration-300 ease-out"
                          : "text-muted-foreground hover:bg-foreground/6 hover:text-foreground",
                      )}
                    >
                      <span className="relative inline-flex items-center gap-1.5">
                        <Icon className="size-3.5" />
                        {label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <ScrollArea
            fade
            className="flex min-h-0 flex-col"
            viewportClassName="!h-auto w-full min-h-0 flex-1 in-data-growing:[mask-image:none]"
            scrollbarClassName="in-data-growing:invisible"
          >
            <div className="relative grid grid-cols-1 overflow-x-clip">
              {hasScreenTab && (
                <TrayTabPane
                  instant={instantTabs}
                  offset={tab === "display" ? 0 : 1}
                >
                  {isEditing && tab === "display" ? (
                    editor
                  ) : visibleSections.length === 0 ? (
                    emptyLayout("display")
                  ) : (
                    <TrayDisplayComfort
                      sections={visibleSections.map(({ id }) => id)}
                      display={display}
                      active={isVisible && tab === "display"}
                    />
                  )}
                </TrayTabPane>
              )}
              <TrayTabPane
                instant={instantTabs}
                offset={tab === "lights" ? 0 : -1}
              >
                {isLoading && !hasLoaded ? (
                  <div className="flex flex-col items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
                    <Loader2 className="size-5 animate-spin" />
                    <span>Loading lights…</span>
                  </div>
                ) : (!bridgeConnected || loadError || retrying) &&
                  roomZones.length === 0 ? (
                  <div
                    role="alert"
                    className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center text-xs text-muted-foreground"
                  >
                    <WifiOff className="size-5" />
                    <span className="text-sm font-medium text-foreground">
                      Couldn’t load your lights
                    </span>
                    <span>
                      Check that your Hue Bridge is plugged in and on the same
                      network as this PC.
                    </span>
                    <div className="flex gap-2 pt-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={retrying}
                        onClick={() => void retryLoad()}
                      >
                        {retrying && <Loader2 className="animate-spin" />}
                        {retrying ? "Trying…" : "Try again"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => void invoke("open-main-from-tray-panel")}
                      >
                        Open Mote
                      </Button>
                    </div>
                  </div>
                ) : roomZones.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-xs text-muted-foreground">
                    <span>No rooms or zones available.</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => void invoke("open-main-from-tray-panel")}
                    >
                      Open Mote
                    </Button>
                  </div>
                ) : isEditing && tab === "lights" ? (
                  editor
                ) : visibleSpaces.length === 0 ? (
                  emptyLayout("lights")
                ) : hasCustomOrder ? (
                  <section className="flex flex-col gap-2">
                    {renderSpaceList(visibleSpaces)}
                  </section>
                ) : (
                  <>
                    {visibleRooms.length > 0 && (
                      <section className="flex flex-col gap-2">
                        {visibleZones.length > 0 && (
                          <h2 className="px-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                            Rooms
                          </h2>
                        )}
                        {renderSpaceList(visibleRooms)}
                      </section>
                    )}

                    {visibleZones.length > 0 && (
                      <section className="flex flex-col gap-2">
                        {visibleRooms.length > 0 && (
                          <h2 className="px-1 pt-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                            Zones
                          </h2>
                        )}
                        {renderSpaceList(visibleZones)}
                      </section>
                    )}

                    {!hasPro && orderedSpaces.length > 1 && (
                      <div
                        className={cn(
                          "flex items-center justify-between gap-2 px-3 py-2",
                          TRAY_CARD_CLASS,
                        )}
                      >
                        <span className="truncate text-[11px] text-muted-foreground">
                          1 of {orderedSpaces.length} spaces · Mote Pro shows
                          all
                        </span>
                        <button
                          type="button"
                          onClick={openProUpgrade}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-foreground/10"
                        >
                          <Sparkles className="size-3" />
                          <span>Upgrade</span>
                        </button>
                      </div>
                    )}
                  </>
                )}
              </TrayTabPane>
            </div>
          </ScrollArea>
        </motion.aside>
      </div>
    </TooltipProvider>
  );
};
