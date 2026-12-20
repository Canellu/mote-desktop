pub(crate) mod location;
mod schedule;
#[cfg(windows)]
mod windows;

use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_store::StoreExt;
use tokio::sync::Notify;

use super::automations::priority::Source;
use super::entitlements::{Capability, EntitlementRuntime};
use crate::commands::entitlements::require;

const STORE: &str = "display-comfort.json";
const CHANGE: &str = "display-comfort-status";

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
pub struct Profile {
    kelvin: u16,
    brightness: u8,
}

impl Profile {
    fn validate(self) -> Result<(), String> {
        if !(3000..=6500).contains(&self.kelvin) || self.brightness > 100 {
            return Err("Choose 3,000–6,500 K and 0–100% brightness.".into());
        }
        Ok(())
    }

    fn blend(self, target: Self, progress: f64) -> Self {
        let mix = |from: u16, to: u16| {
            (f64::from(from) + (f64::from(to) - f64::from(from)) * progress).round() as u16
        };
        Self {
            kelvin: mix(self.kelvin, target.kelvin),
            brightness: mix(u16::from(self.brightness), u16::from(target.brightness)) as u8,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Timing {
    Sun,
    #[default]
    Fixed,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum TransitionMode {
    #[default]
    Custom,
    Twilight,
    Curve,
}

/// How long a keyboard shortcut step lasts.
#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum ShortcutMode {
    /// Until the next scheduled transition.
    Transition,
    /// Shifts the schedule, which keeps changing underneath, until reset.
    #[default]
    Offset,
    /// Keeps the exact warmth and brightness until reset.
    Hold,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    enabled: bool,
    /// The level held while there is no schedule, which is all Free has.
    by_hand: Profile,
    timing: Timing,
    day: Profile,
    night: Profile,
    day_minute: u16,
    night_minute: u16,
    latitude: Option<f64>,
    longitude: Option<f64>,
    offset_minutes: i16,
    transition_mode: TransitionMode,
    transition_minutes: u16,
    fade_millis: u16,
    warmth_step: u16,
    brightness_step: u8,
    shortcut_mode: ShortcutMode,
    confirm_night_light_off: bool,
    links: Vec<Link>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
struct Link {
    source: Source,
    profile: Profile,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            enabled: false,
            by_hand: Profile {
                kelvin: 5000,
                brightness: 90,
            },
            timing: Timing::Fixed,
            day: Profile {
                kelvin: 6500,
                brightness: 100,
            },
            night: Profile {
                kelvin: 4500,
                brightness: 75,
            },
            day_minute: 8 * 60,
            night_minute: 18 * 60,
            latitude: None,
            longitude: None,
            offset_minutes: 0,
            transition_mode: TransitionMode::Custom,
            transition_minutes: 30,
            fade_millis: 2_000,
            warmth_step: 250,
            brightness_step: 5,
            shortcut_mode: ShortcutMode::Offset,
            confirm_night_light_off: false,
            links: Vec::new(),
        }
    }
}

impl Settings {
    /// Whether moving to `next` changes only what Free may change.
    fn free_change(&self, next: &Self) -> bool {
        *next
            == Self {
                enabled: next.enabled,
                by_hand: next.by_hand,
                confirm_night_light_off: next.confirm_night_light_off,
                ..self.clone()
            }
    }

    fn validate(&self) -> Result<(), String> {
        self.by_hand.validate()?;
        self.day.validate()?;
        self.night.validate()?;
        if self.day_minute >= 1440
            || self.night_minute >= 1440
            || self.day_minute == self.night_minute
        {
            return Err("Choose different start times for day and night.".into());
        }
        if !(-180..=180).contains(&self.offset_minutes) || self.transition_minutes > 120 {
            return Err(
                "Choose an offset of up to three hours and a transition of up to two hours.".into(),
            );
        }
        if self.fade_millis > 10_000 {
            return Err("Choose a display fade of up to ten seconds.".into());
        }
        if !(50..=1000).contains(&self.warmth_step) || !(1..=25).contains(&self.brightness_step) {
            return Err(
                "Choose a shortcut step of 50–1000 K for warmth and 1–25% for brightness.".into(),
            );
        }
        match (self.latitude, self.longitude) {
            (Some(lat), Some(lon))
                if (-90.0..=90.0).contains(&lat) && (-180.0..=180.0).contains(&lon) => {}
            (None, None) => {}
            _ => return Err("Enter both a valid latitude and longitude.".into()),
        }
        let mut seen = std::collections::HashSet::new();
        for link in &self.links {
            link.profile.validate()?;
            if link.source == Source::PcSync || !seen.insert(link.source) {
                return Err("Choose one display profile per automation type.".into());
            }
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Control {
    #[default]
    Off,
    Paused,
    Windows,
    Unknown,
    OtherApp,
    Schedule,
    Manual,
    Offset,
    Preview,
    Automation,
    Unavailable,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    control: Control,
    enabled: bool,
    paused: bool,
    /// False on Free, where the display holds the level set by hand.
    scheduled: bool,
    profile: Option<Profile>,
    preview_minute: Option<f64>,
    next_change: Option<i64>,
    sunrise: Option<i64>,
    sunset: Option<i64>,
    twilight_minutes: Option<u16>,
    using_fixed_hours: bool,
    automation: Option<Source>,
    competing_app: Option<String>,
    message: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Data {
    settings: Settings,
    status: Status,
}

#[derive(Clone)]
struct Conflict {
    control: Control,
    competing_app: Option<String>,
    message: String,
}

#[derive(Default)]
struct Controller {
    settings: Settings,
    status: Status,
    paused: bool,
    fade: Option<(Instant, Duration)>,
    closing: bool,
    manual: Option<(Profile, DateTime<Utc>)>,
    /// Kelvin and brightness added to the schedule by shortcut steps.
    offset: Option<(i32, i32)>,
    preview: Option<(Profile, Instant)>,
    cycle_preview: Option<(Settings, Instant, f64)>,
    conflict: Option<(Instant, bool, Option<Conflict>)>,
    scheduled: bool,
    ranked_sources: Vec<Source>,
    #[cfg(windows)]
    displays: windows::Displays,
}

// A tick costs about 15 ms (one gamma write per display), so 20 ms keeps
// fades and the day preview near 50 frames a second.
const FADE_TICK: Duration = Duration::from_millis(20);
const PREVIEW_TICK: Duration = FADE_TICK;
// Scanning processes for other display apps costs about 5 ms; at fade speed
// reuse the answer for this long.
const CONFLICT_CHECK: Duration = Duration::from_secs(1);
const DISPLAY_TICK: Duration = Duration::from_secs(2);
const CYCLE_PREVIEW: Duration = Duration::from_secs(12);
// Entering or leaving a preview fades over this long, whatever the on/off fade.
const PREVIEW_FADE: Duration = Duration::from_millis(800);

fn shifted(profile: Profile, (kelvin, brightness): (i32, i32)) -> Profile {
    Profile {
        kelvin: (i32::from(profile.kelvin) + kelvin).clamp(3000, 6500) as u16,
        brightness: (i32::from(profile.brightness) + brightness).clamp(0, 100) as u8,
    }
}

fn fade_progress(elapsed: Duration, duration: Duration) -> f64 {
    if duration.is_zero() {
        return 1.0;
    }
    let fraction = (elapsed.as_secs_f64() / duration.as_secs_f64()).min(1.0);
    fraction * fraction * (3.0 - 2.0 * fraction)
}

impl Controller {
    fn set_paused(
        &mut self,
        paused: bool,
        persist: impl FnOnce(bool) -> Result<(), String>,
    ) -> Result<(), String> {
        if self.paused != paused {
            persist(paused)?;
            self.paused = paused;
            self.start_fade();
        }
        Ok(())
    }

    /// Moves between the schedule and the level set by hand. Saved settings
    /// stay either way.
    fn set_scheduled(&mut self, scheduled: bool) {
        if self.scheduled != scheduled {
            self.scheduled = scheduled;
            self.manual = None;
            self.offset = None;
            self.clear_preview();
            self.start_fade();
        }
    }

    fn set_manual(
        &mut self,
        profile: Profile,
        persist_paused: impl FnOnce(bool) -> Result<(), String>,
    ) -> Result<(), String> {
        if !self.settings.enabled {
            return Err("Turn on Display comfort to adjust the display.".into());
        }
        profile.validate()?;
        self.set_paused(false, persist_paused)?;
        // Direct slider moves should take effect immediately rather than lagging behind an unpause fade.
        self.fade = None;
        self.clear_preview();
        self.offset = None;
        if self.scheduled {
            self.manual = Some((profile, schedule::now(&self.settings).next_change));
        } else {
            self.settings.by_hand = profile;
        }
        Ok(())
    }

    fn adjust(
        &mut self,
        adjustment: Adjustment,
        persist_paused: impl FnOnce(bool) -> Result<(), String>,
    ) -> Result<(), String> {
        if !self.settings.enabled {
            return Err("Enable Display comfort to use this shortcut.".into());
        }
        self.set_paused(false, persist_paused)?;
        self.clear_preview();
        let schedule = schedule::now(&self.settings);
        let utc = Utc::now();
        let (_, mut profile, _) = self.selected(schedule, utc, Instant::now());
        let (kelvin, brightness) = (self.settings.warmth_step, self.settings.brightness_step);
        match adjustment {
            Adjustment::Brighter => {
                profile.brightness = profile.brightness.saturating_add(brightness).min(100)
            }
            Adjustment::Dimmer => {
                profile.brightness = profile.brightness.saturating_sub(brightness)
            }
            Adjustment::Warmer => profile.kelvin = profile.kelvin.saturating_sub(kelvin).max(3000),
            Adjustment::Cooler => profile.kelvin = (profile.kelvin + kelvin).min(6500),
        }
        self.manual = None;
        self.offset = None;
        match self.settings.shortcut_mode {
            ShortcutMode::Transition => self.manual = Some((profile, schedule.next_change)),
            ShortcutMode::Hold => self.manual = Some((profile, DateTime::<Utc>::MAX_UTC)),
            ShortcutMode::Offset => {
                let (_, base, _) = self.selected(schedule, utc, Instant::now());
                self.offset = Some((
                    i32::from(profile.kelvin) - i32::from(base.kelvin),
                    i32::from(profile.brightness) - i32::from(base.brightness),
                ));
            }
        }
        Ok(())
    }

    fn selected(
        &mut self,
        schedule: schedule::Schedule,
        utc: DateTime<Utc>,
        now: Instant,
    ) -> (Control, Profile, Option<Source>) {
        if !self.scheduled {
            return (Control::Manual, self.settings.by_hand, None);
        }
        self.manual = self.manual.filter(|(_, expires)| utc < *expires);
        self.preview = self.preview.filter(|(_, expires)| now < *expires);
        if let Some((profile, _)) = self.preview {
            return (Control::Preview, profile, None);
        }
        if let Some((profile, _)) = self.manual {
            return (Control::Manual, profile, None);
        }
        let winner = self.ranked_sources.iter().find_map(|source| {
            self.settings
                .links
                .iter()
                .find(|link| link.source == *source)
        });
        let (control, profile, source) = winner
            .map_or((Control::Schedule, schedule.profile, None), |link| {
                (Control::Automation, link.profile, Some(link.source))
            });
        match self.offset {
            Some(offset) => (Control::Offset, shifted(profile, offset), source),
            None => (control, profile, source),
        }
    }

    fn restore(&mut self) {
        self.fade = None;
        #[cfg(windows)]
        self.displays.restore();
    }

    fn start_fade(&mut self) {
        self.fade_over(Duration::from_millis(u64::from(self.settings.fade_millis)));
    }

    fn start_preview_fade(&mut self) {
        self.fade_over(PREVIEW_FADE);
    }

    fn fade_over(&mut self, duration: Duration) {
        self.fade = (!duration.is_zero()).then(|| (Instant::now(), duration));
        #[cfg(windows)]
        self.displays.begin_fade();
    }

    fn tick_interval(&self) -> Duration {
        if self.cycle_preview.is_some() {
            PREVIEW_TICK
        } else if self.fade.is_some() {
            FADE_TICK
        } else {
            DISPLAY_TICK
        }
    }

    fn clear_preview(&mut self) {
        self.preview = None;
        self.cycle_preview = None;
    }

    fn refresh(&mut self) -> Status {
        let schedule = schedule::now(&self.settings);
        let mut status = Status {
            enabled: self.settings.enabled,
            paused: self.paused,
            scheduled: self.scheduled,
            next_change: self
                .scheduled
                .then(|| schedule.next_change.timestamp_millis()),
            sunrise: schedule.sunrise.map(|at| at.timestamp_millis()),
            sunset: schedule.sunset.map(|at| at.timestamp_millis()),
            twilight_minutes: schedule.twilight_minutes,
            using_fixed_hours: self.settings.timing == Timing::Fixed || schedule.sunrise.is_none(),
            ..Status::default()
        };
        let now = Instant::now();
        let progress = self.fade.map_or(1.0, |(started, duration)| {
            fade_progress(now.duration_since(started), duration)
        });
        if progress >= 1.0 {
            self.fade = None;
        }
        let previewing_before = self.preview.is_some() || self.cycle_preview.is_some();
        self.preview = self.preview.filter(|(_, expires)| now < *expires);
        self.cycle_preview = self
            .cycle_preview
            .take()
            .filter(|(_, started, _)| now.duration_since(*started) < CYCLE_PREVIEW);
        let previewing = self.preview.is_some() || self.cycle_preview.is_some();
        if previewing_before && !previewing {
            self.start_preview_fade();
        }
        if self.closing {
            self.restore();
            return status;
        }
        if !previewing && (!self.settings.enabled || self.paused) {
            #[cfg(windows)]
            if progress < 1.0
                && self.displays.has_adjustments()
                && windows::competing_app().is_none()
            {
                self.displays.fade_restore(progress);
            } else {
                self.restore();
            }
            #[cfg(not(windows))]
            self.restore();
            if self.settings.enabled {
                status.control = Control::Paused;
            }
            return status;
        }
        let confirmed = self.settings.confirm_night_light_off;
        let conflict = match &self.conflict {
            Some((checked, was_confirmed, conflict))
                if *was_confirmed == confirmed && now.duration_since(*checked) < CONFLICT_CHECK =>
            {
                conflict.clone()
            }
            _ => {
                let conflict = display_conflict(confirmed);
                self.conflict = Some((now, confirmed, conflict.clone()));
                conflict
            }
        };
        if let Some(conflict) = conflict {
            self.restore();
            self.clear_preview();
            status.control = conflict.control;
            status.competing_app = conflict.competing_app;
            status.message = Some(conflict.message);
            return status;
        }
        let (control, profile, automation) =
            if let Some((settings, started, start)) = &self.cycle_preview {
                let minute = schedule::preview_minute(
                    settings,
                    *start,
                    now.duration_since(*started).as_secs_f64() / CYCLE_PREVIEW.as_secs_f64(),
                );
                status.preview_minute = Some(minute);
                (
                    Control::Preview,
                    schedule::at_local_minute(settings, minute),
                    None,
                )
            } else {
                self.selected(schedule, Utc::now(), now)
            };
        #[cfg(windows)]
        match self.displays.apply(profile, progress) {
            Ok(message) => {
                status.control = control;
                status.profile = Some(profile);
                status.automation = automation;
                status.message = message;
            }
            Err(message) => {
                if previewing {
                    self.clear_preview();
                    self.restore();
                    status.preview_minute = None;
                }
                status.control = Control::Unavailable;
                status.message = Some(message);
            }
        }
        #[cfg(not(windows))]
        let _ = (control, profile, automation, progress);
        status
    }
}

/// Mote only says what is in the way. Closing another app or changing Night
/// light stays with the person.
#[cfg(windows)]
fn display_conflict(night_light_confirmed_off: bool) -> Option<Conflict> {
    if let Some(app) = windows::competing_app() {
        return Some(Conflict {
            control: Control::OtherApp,
            competing_app: Some(app.into()),
            message: format!("Quit {app} to use Display comfort."),
        });
    }
    match windows::night_light_on() {
        Some(true) => Some(Conflict {
            control: Control::Windows,
            competing_app: None,
            message: "Turn off Night light in Windows settings to use Display comfort.".into(),
        }),
        None if !night_light_confirmed_off => Some(Conflict {
            control: Control::Unknown,
            competing_app: None,
            message: "Mote couldn’t check Windows Night light.".into(),
        }),
        Some(false) | None => None,
    }
}

#[cfg(not(windows))]
fn display_conflict(_: bool) -> Option<Conflict> {
    Some(Conflict {
        control: Control::Unavailable,
        competing_app: None,
        message: "Display comfort is only available on Windows.".into(),
    })
}

#[derive(Default)]
pub struct Service {
    controller: Mutex<Controller>,
    changed: Notify,
}

impl Service {
    pub fn tray_paused(&self) -> Option<bool> {
        let controller = self
            .controller
            .lock()
            .expect("display comfort lock poisoned");
        controller.settings.enabled.then_some(controller.paused)
    }

    pub fn update_sources(&self, sources: Vec<Source>) {
        let mut controller = self
            .controller
            .lock()
            .expect("display comfort lock poisoned");
        if controller.ranked_sources != sources {
            controller.ranked_sources = sources;
            self.changed.notify_one();
        }
    }

    pub fn shutdown(&self) {
        let mut controller = self
            .controller
            .lock()
            .expect("display comfort lock poisoned");
        controller.closing = true;
        controller.restore();
    }
}

/// Whether the schedule may run. Until the Store answers, Mote keeps doing what
/// it did last time, so the screen doesn’t change at every start.
fn scheduled(app: &AppHandle, last: bool) -> bool {
    let Some(entitlements) = app.try_state::<EntitlementRuntime>() else {
        return last;
    };
    if entitlements.authorize(Capability::DisplayComfort).is_ok() {
        return true;
    }
    last && !entitlements.pro_lapsed()
}

fn refresh(app: &AppHandle, mut controller: MutexGuard<'_, Controller>) -> (Status, Duration) {
    let allowed = scheduled(app, controller.scheduled);
    if allowed != controller.scheduled {
        controller.set_scheduled(allowed);
        if let Ok(store) = app.store(STORE) {
            store.set("scheduled", allowed);
        }
    }
    let next = controller.refresh();
    let menu_changed =
        next.enabled != controller.status.enabled || next.paused != controller.status.paused;
    if next != controller.status {
        controller.status = next.clone();
        let _ = app.emit(CHANGE, &next);
    }
    let interval = controller.tick_interval();
    drop(controller);
    #[cfg(desktop)]
    if menu_changed {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || crate::tray::refresh_display(&handle));
    }
    (next, interval)
}

pub fn start(app: &AppHandle) {
    let service = app.state::<Service>();
    if let Ok(store) = app.store(STORE) {
        let mut controller = service
            .controller
            .lock()
            .expect("display comfort lock poisoned");
        controller.settings = store
            .get("settings")
            .and_then(|value| serde_json::from_value::<Settings>(value).ok())
            .filter(|settings| settings.validate().is_ok())
            .unwrap_or_default();
        controller.paused = store
            .get("paused")
            .and_then(|value| value.as_bool())
            .unwrap_or(false);
        controller.scheduled = store
            .get("scheduled")
            .and_then(|value| value.as_bool())
            .unwrap_or(false);
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let service = app.state::<Service>();
        loop {
            let interval = {
                let controller = service
                    .controller
                    .lock()
                    .expect("display comfort lock poisoned");
                if controller.closing {
                    return;
                }
                refresh(&app, controller).1
            };
            tokio::select! {
                _ = service.changed.notified() => {},
                _ = tokio::time::sleep(interval) => {},
            }
        }
    });
}

fn save_settings(app: &AppHandle, settings: &Settings) -> Result<(), String> {
    let store = app.store(STORE).map_err(|error| error.to_string())?;
    store.set(
        "settings",
        serde_json::to_value(settings).map_err(|error| error.to_string())?,
    );
    store.save().map_err(|error| error.to_string())
}

#[tauri::command(rename = "get-display-comfort")]
pub fn get_display_comfort(service: State<'_, Service>) -> Data {
    let controller = service
        .controller
        .lock()
        .expect("display comfort lock poisoned");
    Data {
        settings: controller.settings.clone(),
        status: controller.status.clone(),
    }
}

#[tauri::command(rename = "set-display-comfort")]
pub fn set_display_comfort(
    app: AppHandle,
    service: State<'_, Service>,
    settings: Settings,
) -> Result<Data, String> {
    settings.validate()?;
    let mut controller = service
        .controller
        .lock()
        .expect("display comfort lock poisoned");
    if !controller.settings.free_change(&settings) {
        require(&app, Capability::DisplayComfort)?;
    }
    save_settings(&app, &settings)?;
    let enabled_changed = controller.settings.enabled != settings.enabled;
    controller.settings = settings;
    controller.manual = None;
    controller.offset = None;
    controller.clear_preview();
    if enabled_changed {
        controller.start_fade();
    }
    let settings = controller.settings.clone();
    let (status, _) = refresh(&app, controller);
    service.changed.notify_one();
    Ok(Data { settings, status })
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Action {
    Pause,
    Resume,
    Manual { profile: Profile },
    Preview { profile: Profile },
    PreviewCycle { settings: Settings },
    Adjust { adjustment: Adjustment },
    EndPreview,
}

impl Action {
    /// Free moves the sliders itself; what Mote does on its own is Pro.
    fn needs_pro(&self) -> bool {
        match self {
            Self::Pause | Self::Resume | Self::Manual { .. } | Self::EndPreview => false,
            Self::Preview { .. } | Self::PreviewCycle { .. } | Self::Adjust { .. } => true,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Adjustment {
    Brighter,
    Dimmer,
    Warmer,
    Cooler,
}

#[tauri::command(rename = "control-display-comfort")]
pub fn control_display_comfort(
    app: AppHandle,
    service: State<'_, Service>,
    action: Action,
) -> Result<Status, String> {
    if action.needs_pro() {
        require(&app, Capability::DisplayComfort)?;
    }
    let mut controller = service
        .controller
        .lock()
        .expect("display comfort lock poisoned");
    let starting_preview = matches!(action, Action::Preview { .. } | Action::PreviewCycle { .. });
    let persist_paused = |paused| {
        let store = app.store(STORE).map_err(|error| error.to_string())?;
        store.set("paused", paused);
        store.save().map_err(|error| error.to_string())
    };
    match action {
        Action::Pause | Action::Resume => {
            let paused = matches!(action, Action::Pause);
            controller.set_paused(paused, persist_paused)?;
            controller.manual = None;
            controller.offset = None;
            controller.clear_preview();
        }
        Action::Manual { profile } => {
            controller.set_manual(profile, persist_paused)?;
            if !controller.scheduled {
                save_settings(&app, &controller.settings)?;
            }
        }
        Action::Preview { profile } => {
            profile.validate()?;
            controller.clear_preview();
            controller.fade = None;
            controller.preview = Some((profile, Instant::now() + Duration::from_secs(10)));
        }
        Action::PreviewCycle { settings } => {
            settings.validate()?;
            controller.clear_preview();
            controller.start_preview_fade();
            controller.cycle_preview =
                Some((settings, Instant::now(), schedule::local_minute_now()));
        }
        Action::Adjust { adjustment } => {
            controller.adjust(adjustment, persist_paused)?;
        }
        Action::EndPreview => {
            if controller.preview.is_some() || controller.cycle_preview.is_some() {
                controller.start_preview_fade();
            }
            controller.clear_preview();
        }
    }
    let (status, _) = refresh(&app, controller);
    service.changed.notify_one();
    if starting_preview && status.control != Control::Preview {
        return Err(status
            .message
            .unwrap_or_else(|| "The display could not start the preview.".into()));
    }
    Ok(status)
}

#[tauri::command(rename = "open-night-light-settings")]
pub fn open_night_light_settings() -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg("ms-settings:nightlight")
            .spawn()
            .map(|_| ())
            .map_err(|_| "Windows Night light settings could not be opened.".to_string())
    }
    #[cfg(not(windows))]
    Err("Night light settings are only available on Windows.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn fade_uses_the_configured_duration_and_allows_an_instant_switch() {
        let duration = Duration::from_secs(4);
        assert_eq!(fade_progress(Duration::ZERO, duration), 0.0);
        assert_eq!(fade_progress(Duration::from_secs(2), duration), 0.5);
        assert_eq!(fade_progress(Duration::from_secs(4), duration), 1.0);
        assert_eq!(fade_progress(Duration::ZERO, Duration::ZERO), 1.0);
        let mut controller = Controller::default();
        controller.start_fade();
        assert_eq!(controller.tick_interval(), FADE_TICK);
        controller.settings.fade_millis = 0;
        controller.start_fade();
        assert_eq!(controller.tick_interval(), DISPLAY_TICK);
    }

    #[test]
    fn older_settings_keep_the_default_fade_and_shortcut_steps() {
        let settings: Settings = serde_json::from_str(r#"{"enabled":true}"#).unwrap();
        assert_eq!(settings.transition_mode, TransitionMode::Custom);
        assert_eq!(settings.timing, Timing::Fixed);
        assert_eq!(settings.fade_millis, 2_000);
        assert_eq!((settings.warmth_step, settings.brightness_step), (250, 5));
        assert!(settings.validate().is_ok());
    }

    #[test]
    fn cycle_preview_samples_the_configured_day_and_night() {
        let settings = Settings {
            timing: Timing::Fixed,
            ..Settings::default()
        };
        assert_eq!(schedule::at_local_minute(&settings, 0.0), settings.night);
        assert_eq!(schedule::at_local_minute(&settings, 720.0), settings.day);
        assert_eq!(
            schedule::at_local_minute(&settings, f64::from(settings.night_minute - 15)),
            settings.day.blend(settings.night, 0.5)
        );
    }

    #[test]
    fn preview_and_manual_expire_then_automation_hands_back_to_schedule() {
        let mut controller = Controller {
            scheduled: true,
            ..Controller::default()
        };
        let manual = Profile {
            kelvin: 5500,
            brightness: 80,
        };
        let preview = Profile {
            kelvin: 4000,
            brightness: 65,
        };
        let automatic = Profile {
            kelvin: 5000,
            brightness: 75,
        };
        controller.settings.links = vec![
            Link {
                source: Source::Focus,
                profile: automatic,
            },
            Link {
                source: Source::Calendar,
                profile: preview,
            },
        ];
        controller.ranked_sources = vec![Source::Focus, Source::OnAir, Source::Calendar];
        let utc = Utc.with_ymd_and_hms(2026, 11, 27, 11, 0, 0).unwrap();
        let now = Instant::now();
        let schedule = schedule::current(&controller.settings, utc);
        controller.manual = Some((manual, schedule.next_change));
        controller.preview = Some((preview, now + Duration::from_secs(10)));

        assert_eq!(
            controller.selected(schedule, utc, now),
            (Control::Preview, preview, None)
        );
        let past_preview = now + Duration::from_secs(10);
        assert_eq!(
            controller.selected(schedule, utc, past_preview),
            (Control::Manual, manual, None)
        );
        let change = schedule.next_change;
        assert_eq!(
            controller.selected(schedule, change, past_preview),
            (Control::Automation, automatic, Some(Source::Focus))
        );
        controller.ranked_sources.clear();
        assert_eq!(
            controller.selected(schedule, change, past_preview),
            (Control::Schedule, schedule.profile, None)
        );
    }

    #[test]
    fn first_adjustment_resumes_a_paused_display_and_steps() {
        let mut controller = Controller {
            settings: Settings {
                enabled: true,
                day: Profile {
                    kelvin: 6500,
                    brightness: 100,
                },
                night: Profile {
                    kelvin: 6500,
                    brightness: 100,
                },
                brightness_step: 5,
                ..Settings::default()
            },
            paused: true,
            scheduled: true,
            ..Controller::default()
        };
        let mut persisted = None;
        controller
            .adjust(Adjustment::Dimmer, |paused| {
                persisted = Some(paused);
                Ok(())
            })
            .unwrap();
        assert_eq!(persisted, Some(false));
        assert!(!controller.paused);
        let schedule = schedule::now(&controller.settings);
        let (_, profile, _) = controller.selected(schedule, Utc::now(), Instant::now());
        assert_eq!(profile.brightness, 95);

        controller
            .adjust(Adjustment::Dimmer, |_| panic!("already resumed"))
            .unwrap();
        let (_, profile, _) = controller.selected(schedule, Utc::now(), Instant::now());
        assert_eq!(profile.brightness, 90);
    }

    #[test]
    fn a_shortcut_offset_follows_the_schedule_within_the_display_range() {
        let mut controller = Controller {
            offset: Some((-500, -10)),
            scheduled: true,
            ..Controller::default()
        };
        let utc = Utc.with_ymd_and_hms(2026, 11, 27, 11, 0, 0).unwrap();
        let mut schedule = schedule::current(&controller.settings, utc);
        schedule.profile = Profile {
            kelvin: 6500,
            brightness: 100,
        };
        let (control, profile, _) = controller.selected(schedule, utc, Instant::now());
        assert_eq!(control, Control::Offset);
        assert_eq!((profile.kelvin, profile.brightness), (6000, 90));
        schedule.profile = Profile {
            kelvin: 3200,
            brightness: 5,
        };
        let (_, profile, _) = controller.selected(schedule, utc, Instant::now());
        assert_eq!((profile.kelvin, profile.brightness), (3000, 0));
    }

    #[test]
    fn manual_adjustment_resumes_a_paused_display_and_holds_until_next_change() {
        let mut controller = Controller {
            settings: Settings {
                enabled: true,
                ..Settings::default()
            },
            paused: true,
            scheduled: true,
            ..Controller::default()
        };
        let target = Profile {
            kelvin: 4200,
            brightness: 70,
        };
        let mut persisted = None;
        controller
            .set_manual(target, |paused| {
                persisted = Some(paused);
                Ok(())
            })
            .unwrap();
        assert_eq!(persisted, Some(false));
        assert!(!controller.paused);
        assert!(controller.fade.is_none());
        let schedule = schedule::now(&controller.settings);
        let (control, profile, _) = controller.selected(schedule, Utc::now(), Instant::now());
        assert_eq!(control, Control::Manual);
        assert_eq!(profile, target);
    }

    #[test]
    fn free_changes_the_level_set_by_hand_and_nothing_automatic() {
        let saved = Settings::default();
        let level = Profile {
            kelvin: 3600,
            brightness: 60,
        };
        let by_hand = Settings {
            enabled: true,
            by_hand: level,
            confirm_night_light_off: true,
            ..saved.clone()
        };
        assert!(saved.free_change(&by_hand));
        for paid in [
            Settings {
                day: level,
                ..saved.clone()
            },
            Settings {
                timing: Timing::Sun,
                ..saved.clone()
            },
            Settings {
                links: vec![Link {
                    source: Source::Focus,
                    profile: level,
                }],
                ..by_hand.clone()
            },
        ] {
            assert!(!saved.free_change(&paid));
        }
        assert!(!Action::Manual { profile: level }.needs_pro());
        assert!(Action::Preview { profile: level }.needs_pro());
        assert!(Action::PreviewCycle { settings: saved }.needs_pro());
        assert!(Action::Adjust {
            adjustment: Adjustment::Warmer
        }
        .needs_pro());
    }

    #[test]
    fn losing_pro_holds_the_level_set_by_hand_and_keeps_the_schedule() {
        let automatic = Profile {
            kelvin: 3400,
            brightness: 50,
        };
        let mut controller = Controller {
            settings: Settings {
                enabled: true,
                links: vec![Link {
                    source: Source::Focus,
                    profile: automatic,
                }],
                ..Settings::default()
            },
            ranked_sources: vec![Source::Focus],
            scheduled: true,
            offset: Some((-500, -10)),
            ..Controller::default()
        };
        let saved = controller.settings.clone();
        controller.set_scheduled(false);
        let schedule = schedule::now(&controller.settings);
        assert_eq!(
            controller.selected(schedule, Utc::now(), Instant::now()),
            (Control::Manual, saved.by_hand, None)
        );
        assert_eq!(controller.settings, saved);

        let level = Profile {
            kelvin: 4200,
            brightness: 70,
        };
        controller
            .set_manual(level, |_| panic!("not paused"))
            .unwrap();
        let next_week = Utc::now() + chrono::Duration::days(7);
        let (_, held, _) = controller.selected(schedule, next_week, Instant::now());
        assert_eq!(held, level);

        controller.set_scheduled(true);
        let (control, profile, _) = controller.selected(schedule, Utc::now(), Instant::now());
        assert_eq!((control, profile), (Control::Automation, automatic));
    }
}
