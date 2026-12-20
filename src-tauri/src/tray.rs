//! The notification-area icon: show and quit, plus a running focus session's
//! phase and controls, so a session can be paused or ended while Mote stays in
//! the tray.

use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::{AppHandle, Manager};

use crate::commands;
use crate::commands::app_settings::TrayIconStyle;
use crate::services::automations::focus::{FocusStatus, Lifecycle, Phase};
use crate::services::automations::runtime::AutomationRuntime;
use crate::services::display_comfort::{self, Action};

const TRAY_ID: &str = "main";
const TOOLTIP: &str = "Mote Desktop";
#[cfg(target_os = "windows")]
const PERSONALIZE_KEY: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Themes\Personalize";

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let style = commands::app_settings::tray_icon_style(app);
    let icon = icon_for_style(style)?;
    tauri::tray::TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip(TOOLTIP)
        .menu(&menu(app, &FocusStatus::default())?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => {
                let _ = commands::app_settings::show_main_window(app);
            }
            "quit" => app.exit(0),
            "focus-pause" => {
                let _ = commands::focus::pause(app);
            }
            "focus-resume" => {
                let _ = commands::focus::resume(app);
            }
            "focus-skip" => {
                let _ = commands::focus::skip(app);
            }
            "focus-stop" => {
                let _ = commands::focus::stop(app);
            }
            "display-pause" | "display-resume" => {
                let action = if event.id().as_ref() == "display-pause" {
                    Action::Pause
                } else {
                    Action::Resume
                };
                let _ = display_comfort::control_display_comfort(app.clone(), app.state(), action);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| match event {
            tauri::tray::TrayIconEvent::Click {
                button: tauri::tray::MouseButton::Left,
                button_state: tauri::tray::MouseButtonState::Up,
                position,
                ..
            } => {
                let x = position.x.round() as i32;
                let y = position.y.round() as i32;
                if is_click_on_taskbar(x, y) {
                    crate::tray_panel::toggle_at(tray.app_handle(), x, y);
                } else {
                    let _ = commands::app_settings::show_main_window(tray.app_handle());
                }
            }
            tauri::tray::TrayIconEvent::DoubleClick {
                button: tauri::tray::MouseButton::Left,
                ..
            } => {
                crate::tray_panel::hide_immediately(tray.app_handle());
                let _ = commands::app_settings::show_main_window(tray.app_handle());
            }
            _ => {}
        })
        .build(app)?;
    Ok(())
}

/// Returns true when the tray click happened on the taskbar itself (icon is
/// pinned in the notification area) rather than inside the "Show hidden icons"
/// overflow flyout above the taskbar.
#[cfg(target_os = "windows")]
fn is_click_on_taskbar(x: i32, y: i32) -> bool {
    use windows_sys::Win32::Foundation::{HWND, POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        FindWindowExW, GetWindowRect, IsWindowVisible,
    };

    for class_str in ["Shell_TrayWnd\0", "Shell_SecondaryTrayWnd\0"] {
        let class_name: Vec<u16> = class_str.encode_utf16().collect();
        let mut prev: HWND = std::ptr::null_mut();
        loop {
            let hwnd = unsafe {
                FindWindowExW(
                    std::ptr::null_mut(),
                    prev,
                    class_name.as_ptr(),
                    std::ptr::null(),
                )
            };
            if hwnd.is_null() {
                break;
            }
            prev = hwnd;
            if unsafe { IsWindowVisible(hwnd) } == 0 {
                continue;
            }
            let mut rect = RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            };
            if unsafe { GetWindowRect(hwnd, &mut rect) } != 0
                && x >= rect.left
                && x < rect.right
                && y >= rect.top
                && y < rect.bottom
            {
                return true;
            }
        }
    }

    let hmon = unsafe { MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST) };
    if !hmon.is_null() {
        let mut info: MONITORINFO = unsafe { std::mem::zeroed() };
        info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        if unsafe { GetMonitorInfoW(hmon, &mut info) } != 0 {
            let w = info.rcWork;
            let in_work = x >= w.left && x < w.right && y >= w.top && y < w.bottom;
            return !in_work;
        }
    }

    false
}

#[cfg(not(target_os = "windows"))]
fn is_click_on_taskbar(_x: i32, _y: i32) -> bool {
    false
}

fn phase_name(phase: Option<Phase>) -> &'static str {
    match phase {
        Some(Phase::Focus) | None => "Focus",
        Some(Phase::Break) => "Break",
        Some(Phase::LongBreak) => "Long break",
    }
}

fn menu(app: &AppHandle, focus: &FocusStatus) -> tauri::Result<Menu<tauri::Wry>> {
    let show = MenuItem::with_id(app, "show", "Show Mote Desktop", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let display = app
        .state::<display_comfort::Service>()
        .tray_paused()
        .map(|paused| {
            let (id, label) = if paused {
                ("display-resume", "Resume display comfort")
            } else {
                ("display-pause", "Pause display comfort")
            };
            MenuItem::with_id(app, id, label, true, None::<&str>)
        })
        .transpose()?;
    let mut items: Vec<&dyn IsMenuItem<tauri::Wry>> = vec![&show];
    if let Some(display) = &display {
        items.push(display);
    }
    let active = matches!(
        focus.lifecycle,
        Lifecycle::Running | Lifecycle::Paused | Lifecycle::Intermission
    );
    if !active {
        items.push(&quit);
        return Menu::with_items(app, &items);
    }
    let paused = focus.lifecycle == Lifecycle::Paused;
    let toggle = if paused {
        MenuItem::with_id(
            app,
            "focus-resume",
            "Resume focus session",
            true,
            None::<&str>,
        )?
    } else {
        MenuItem::with_id(
            app,
            "focus-pause",
            "Pause focus session",
            true,
            None::<&str>,
        )?
    };
    let skip = MenuItem::with_id(
        app,
        "focus-skip",
        if focus.intermission {
            "Start next phase now"
        } else {
            "Skip to next phase"
        },
        true,
        None::<&str>,
    )?;
    let stop = MenuItem::with_id(app, "focus-stop", "End focus session", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let second = PredefinedMenuItem::separator(app)?;
    items.extend([
        &separator as &dyn IsMenuItem<tauri::Wry>,
        &toggle,
        &skip,
        &stop,
        &second,
        &quit,
    ]);
    Menu::with_items(app, &items)
}

pub(crate) fn refresh_display(app: &AppHandle) {
    show_focus(app, &app.state::<AutomationRuntime>().focus_status());
}

/// The tooltip line for a focus session, e.g. "Focus · round 2 of 4 · ends 14:05".
fn tooltip(focus: &FocusStatus) -> String {
    match focus.lifecycle {
        Lifecycle::Running | Lifecycle::Intermission => {
            let phase = if focus.intermission {
                format!("{} next", phase_name(focus.next_phase))
            } else {
                phase_name(focus.phase).to_string()
            };
            // The time it ends stays true between status changes; a count of
            // minutes left would not.
            let ends = focus
                .ends_at
                .and_then(|at| chrono::DateTime::from_timestamp_millis(at as i64))
                .map(|at| at.with_timezone(&chrono::Local).format("%H:%M").to_string());
            let round = format!("round {} of {}", focus.round, focus.rounds);
            match ends {
                Some(ends) => format!("{TOOLTIP}\n{phase} until {ends} · {round}"),
                None => format!("{TOOLTIP}\n{phase} · {round}"),
            }
        }
        Lifecycle::Paused => format!("{TOOLTIP}\nFocus session paused"),
        _ => TOOLTIP.to_string(),
    }
}

/// Follows a focus session's changes. Called only when its status changes.
pub fn show_focus(app: &AppHandle, focus: &FocusStatus) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    let _ = tray.set_tooltip(Some(tooltip(focus)));
    if let Ok(menu) = menu(app, focus) {
        let _ = tray.set_menu(Some(menu));
    }
}

pub fn apply_icon(app: &AppHandle, style: TrayIconStyle) -> tauri::Result<()> {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return Ok(());
    };
    let icon = icon_for_style(style)?;
    tray.set_icon(Some(icon))
}

/// Re-tints the monochrome bulb whenever Windows switches the taskbar between
/// light and dark. Window theme events follow the separate app theme, so they
/// miss a taskbar-only change.
#[cfg(target_os = "windows")]
pub fn follow_taskbar_theme(app: &AppHandle) {
    use windows_sys::Win32::System::Registry::{
        RegNotifyChangeKeyValue, REG_NOTIFY_CHANGE_LAST_SET,
    };

    let app = app.clone();
    std::thread::spawn(move || {
        let Ok(key) = windows_registry::CURRENT_USER.open(PERSONALIZE_KEY) else {
            return;
        };
        // Blocks until a value in the key is written.
        while unsafe {
            RegNotifyChangeKeyValue(
                key.as_raw(),
                0,
                REG_NOTIFY_CHANGE_LAST_SET,
                std::ptr::null_mut(),
                0,
            )
        } == 0
        {
            if commands::app_settings::tray_icon_style(&app) == TrayIconStyle::Bulb {
                let _ = apply_icon(&app, TrayIconStyle::Bulb);
            }
        }
    });
}

#[cfg(not(target_os = "windows"))]
pub fn follow_taskbar_theme(_app: &AppHandle) {}

fn icon_for_style(style: TrayIconStyle) -> tauri::Result<tauri::image::Image<'static>> {
    match style {
        TrayIconStyle::Logo => {
            let decoded = tauri::image::Image::from_bytes(include_bytes!("../icons/32x32.png"))?;
            Ok(decoded.to_owned())
        }
        TrayIconStyle::Mascot => {
            let decoded =
                tauri::image::Image::from_bytes(include_bytes!("../icons/tray-mascot.png"))?;
            Ok(decoded.to_owned())
        }
        TrayIconStyle::Bulb => {
            let decoded =
                tauri::image::Image::from_bytes(include_bytes!("../icons/tray-bulb.png"))?;
            let (width, height) = (decoded.width(), decoded.height());
            let mut rgba = decoded.rgba().to_vec();
            let rgb = if windows_taskbar_is_light() {
                (0x1A, 0x1A, 0x1A)
            } else {
                (0xFF, 0xFF, 0xFF)
            };
            tint_monochrome_rgba(&mut rgba, rgb);
            Ok(tauri::image::Image::new_owned(rgba, width, height))
        }
    }
}

fn tint_monochrome_rgba(rgba: &mut [u8], (r, g, b): (u8, u8, u8)) {
    for px in rgba.chunks_exact_mut(4) {
        if px[3] > 0 {
            px[0] = r;
            px[1] = g;
            px[2] = b;
        }
    }
}

#[cfg(target_os = "windows")]
fn windows_taskbar_is_light() -> bool {
    windows_registry::CURRENT_USER
        .open(PERSONALIZE_KEY)
        .and_then(|key| key.get_u32("SystemUsesLightTheme"))
        .is_ok_and(|value| value == 1)
}

#[cfg(not(target_os = "windows"))]
fn windows_taskbar_is_light() -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_tray_icon_style_decodes() {
        for style in [
            TrayIconStyle::Logo,
            TrayIconStyle::Bulb,
            TrayIconStyle::Mascot,
        ] {
            let img = icon_for_style(style).expect("icon should decode");
            assert!(img.width() >= 32 && img.height() >= 32);
        }
    }

    #[test]
    fn tint_monochrome_rgba_recolors_only_opaque_pixels() {
        let mut pixels = vec![255, 255, 255, 0, 255, 255, 255, 180, 0, 0, 0, 255];
        tint_monochrome_rgba(&mut pixels, (0x1A, 0x1A, 0x1A));
        assert_eq!(
            pixels,
            vec![255, 255, 255, 0, 0x1A, 0x1A, 0x1A, 180, 0x1A, 0x1A, 0x1A, 255]
        );
    }
}
