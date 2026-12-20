//! Right-edge Notification-Center-style fly-in panel triggered when the user
//! single-clicks a pinned Mote icon in the Windows notification area.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

pub const TRAY_PANEL_LABEL: &str = "tray-panel";
const TRAY_PANEL_VISIBILITY_EVENT: &str = "tray-panel-visibility";

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum HorizontalAnchor {
    Left,
    #[default]
    Right,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum VerticalAnchor {
    Top,
    #[default]
    Bottom,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PanelAnchor {
    pub horizontal: HorizontalAnchor,
    pub vertical: VerticalAnchor,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayPanelVisibility {
    pub open: bool,
    pub anchor: PanelAnchor,
}

/// Logical width of the floating card itself (excluding outer screen margin).
const PANEL_WIDTH_LOGICAL: f64 = 372.0;
/// Outer gap between the floating card and the screen's right/bottom/top edges.
const PANEL_MARGIN_LOGICAL: f64 = 12.0;

/// Ignore transient focus-loss events right after opening while the taskbar
/// hands focus to the fly-in window.
const OPEN_GRACE: Duration = Duration::from_millis(250);
/// Ignore a tray click immediately after blur-dismissal so clicking the tray
/// icon to close an open panel doesn't reopen it on mouse-up.
const REOPEN_GUARD: Duration = Duration::from_millis(350);
/// Matches the frontend slide-out transition before hiding the native window.
const HIDE_ANIMATION_MS: u64 = 175;

#[derive(Default)]
pub struct TrayPanelState {
    inner: Mutex<Inner>,
}

#[derive(Default)]
struct Inner {
    is_open: bool,
    anchor: PanelAnchor,
    generation: u64,
    opened_at: Option<Instant>,
    last_closed_at: Option<Instant>,
}

/// Pre-creates the hidden fly-in window at app startup so WebView2 and Hue
/// resources are warm before the user's first tray click.
pub fn prewarm(app: &AppHandle) {
    let _ = ensure_window(app);
}

/// Toggles the fly-in panel anchored to the bottom-right of the monitor
/// containing `(click_x, click_y)` (in physical screen pixels).
pub fn toggle_at(app: &AppHandle, click_x: i32, click_y: i32) {
    let state = app.state::<TrayPanelState>();
    let should_open = {
        let mut inner = state.inner.lock().unwrap();
        if inner.is_open {
            inner.is_open = false;
            inner.generation = inner.generation.wrapping_add(1);
            inner.last_closed_at = Some(Instant::now());
            false
        } else if inner
            .last_closed_at
            .is_some_and(|at| at.elapsed() < REOPEN_GUARD)
        {
            return;
        } else {
            inner.is_open = true;
            inner.generation = inner.generation.wrapping_add(1);
            inner.opened_at = Some(Instant::now());
            true
        }
    };

    if should_open {
        open_at(app, click_x, click_y);
    } else {
        schedule_hide(app);
    }
}

/// Dismisses on focus loss unless we are still inside the post-open grace window.
fn dismiss_on_blur(app: &AppHandle) {
    let state = app.state::<TrayPanelState>();
    let should_dismiss = {
        let mut inner = state.inner.lock().unwrap();
        if !inner.is_open {
            return;
        }
        if inner.opened_at.is_some_and(|at| at.elapsed() < OPEN_GRACE) {
            return;
        }
        inner.is_open = false;
        inner.generation = inner.generation.wrapping_add(1);
        inner.last_closed_at = Some(Instant::now());
        true
    };

    if should_dismiss {
        schedule_hide(app);
    }
}

/// Begins closing the fly-in panel if it is currently open.
pub fn dismiss(app: &AppHandle) {
    let state = app.state::<TrayPanelState>();
    let was_open = {
        let mut inner = state.inner.lock().unwrap();
        if !inner.is_open {
            return;
        }
        inner.is_open = false;
        inner.generation = inner.generation.wrapping_add(1);
        inner.last_closed_at = Some(Instant::now());
        true
    };

    if was_open {
        schedule_hide(app);
    }
}

/// Hides the panel immediately without waiting for the slide-out animation.
pub fn hide_immediately(app: &AppHandle) {
    let anchor = if let Some(state) = app.try_state::<TrayPanelState>() {
        let mut inner = state.inner.lock().unwrap();
        inner.is_open = false;
        inner.generation = inner.generation.wrapping_add(1);
        inner.last_closed_at = Some(Instant::now());
        inner.anchor
    } else {
        PanelAnchor::default()
    };
    if let Some(window) = app.get_webview_window(TRAY_PANEL_LABEL) {
        let _ = window.emit(
            TRAY_PANEL_VISIBILITY_EVENT,
            TrayPanelVisibility {
                open: false,
                anchor,
            },
        );
        let _ = window.hide();
    }
}

fn open_at(app: &AppHandle, click_x: i32, click_y: i32) {
    let window = match ensure_window(app) {
        Ok(win) => win,
        Err(_) => {
            if let Some(state) = app.try_state::<TrayPanelState>() {
                let mut inner = state.inner.lock().unwrap();
                inner.is_open = false;
            }
            return;
        }
    };

    let (work_area, anchor) = monitor_layout(click_x, click_y);
    if let Some(state) = app.try_state::<TrayPanelState>() {
        state.inner.lock().unwrap().anchor = anchor;
    }

    position_window(&window, work_area, anchor);
    raise_to_topmost(&window);
    let _ = window.show();
    let _ = window.set_focus();
    let _ = window.emit(
        TRAY_PANEL_VISIBILITY_EVENT,
        TrayPanelVisibility { open: true, anchor },
    );
}

fn schedule_hide(app: &AppHandle) {
    let (gen, anchor) = {
        let state = app.state::<TrayPanelState>();
        let inner = state.inner.lock().unwrap();
        (inner.generation, inner.anchor)
    };
    if let Some(window) = app.get_webview_window(TRAY_PANEL_LABEL) {
        let _ = window.emit(
            TRAY_PANEL_VISIBILITY_EVENT,
            TrayPanelVisibility {
                open: false,
                anchor,
            },
        );
    }
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(HIDE_ANIMATION_MS));
        let should_hide = {
            let Some(state) = handle.try_state::<TrayPanelState>() else {
                return;
            };
            let inner = state.inner.lock().unwrap();
            !inner.is_open && inner.generation == gen
        };
        if should_hide {
            if let Some(window) = handle.get_webview_window(TRAY_PANEL_LABEL) {
                let _ = window.hide();
            }
        }
    });
}

fn ensure_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    if let Some(existing) = app.get_webview_window(TRAY_PANEL_LABEL) {
        return Ok(existing);
    }

    let window = WebviewWindowBuilder::new(
        app,
        TRAY_PANEL_LABEL,
        WebviewUrl::App("index.html?window=tray-panel".into()),
    )
    .title("Mote Quick Controls")
    .inner_size(PANEL_WIDTH_LOGICAL + PANEL_MARGIN_LOGICAL, 560.0)
    .decorations(false)
    .resizable(false)
    .always_on_top(true)
    .transparent(true)
    .skip_taskbar(true)
    .visible(false)
    .build()?;

    let _ = window.set_shadow(false);
    remove_window_border(&window);

    let app_handle = app.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Focused(false) => {
            dismiss_on_blur(&app_handle);
        }
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            dismiss(&app_handle);
        }
        _ => {}
    });

    Ok(window)
}

fn position_window(
    window: &WebviewWindow,
    work_area: Option<(i32, i32, i32, i32)>,
    anchor: PanelAnchor,
) {
    let scale = window.scale_factor().unwrap_or(1.0);
    let (work_left, work_top, work_right, work_bottom) = work_area.unwrap_or_else(|| {
        let w = (1920.0 * scale) as i32;
        let h = (1040.0 * scale) as i32;
        (0, 0, w, h)
    });

    let work_w_phys = (work_right - work_left).max(400);
    let work_h_phys = (work_bottom - work_top).max(400);

    // The transparent window spans the full work-area height along the tray's
    // screen edge so the floating card inside can grow/shrink smoothly with
    // CSS/Motion animations without native window resize jank or edge clipping.
    let win_w_phys = ((PANEL_WIDTH_LOGICAL + PANEL_MARGIN_LOGICAL * 2.0) * scale)
        .round()
        .min(work_w_phys as f64) as i32;

    let x = match anchor.horizontal {
        HorizontalAnchor::Left => work_left,
        HorizontalAnchor::Right => work_right - win_w_phys,
    };
    let y = work_top;

    let _ = window.set_position(PhysicalPosition::new(x, y));
    let _ = window.set_size(PhysicalSize::new(win_w_phys as u32, work_h_phys as u32));
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct ScreenRect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

impl ScreenRect {
    fn width(self) -> i32 {
        (self.right - self.left).max(0)
    }

    fn height(self) -> i32 {
        (self.bottom - self.top).max(0)
    }

    fn contains(self, x: i32, y: i32) -> bool {
        x >= self.left && x < self.right && y >= self.top && y < self.bottom
    }

    fn intersect(self, other: Self) -> Self {
        Self {
            left: self.left.max(other.left),
            top: self.top.max(other.top),
            right: self.right.min(other.right),
            bottom: self.bottom.min(other.bottom),
        }
    }
}

/// Computes the usable work area and slide anchor for the fly-in panel.
///
/// Windows' `MONITORINFO.rcWork` excludes a pinned taskbar, but equals the full
/// monitor rect when taskbar auto-hide is enabled—even while the taskbar is
/// currently shown on screen. When a visible taskbar occupies an edge of the
/// monitor (more than its collapsed auto-hide trigger strip), shrink the work
/// area so the fly-in sits cleanly beside/above the taskbar.
fn compute_monitor_layout(
    monitor: ScreenRect,
    mut work: ScreenRect,
    taskbar: Option<ScreenRect>,
    click_x: i32,
    click_y: i32,
) -> ((i32, i32, i32, i32), PanelAnchor) {
    let mon_mid_x = monitor.left + monitor.width() / 2;
    let mon_mid_y = monitor.top + monitor.height() / 2;

    let click_horizontal = if click_x < mon_mid_x {
        HorizontalAnchor::Left
    } else {
        HorizontalAnchor::Right
    };
    let click_vertical = if click_y < mon_mid_y {
        VerticalAnchor::Top
    } else {
        VerticalAnchor::Bottom
    };

    if let Some(tb) = taskbar {
        let tb_w = tb.width();
        let tb_h = tb.height();
        if tb_w > 0 && tb_h > 0 {
            let visible = tb.intersect(monitor);
            let mon_w = monitor.width();
            let mon_h = monitor.height();

            if tb_w >= tb_h {
                // Horizontal taskbar (top or bottom): slide from the side the
                // tray icon sits on (right in LTR, left in RTL).
                let vertical = if tb.top + tb_h / 2 < mon_mid_y {
                    VerticalAnchor::Top
                } else {
                    VerticalAnchor::Bottom
                };
                let hidden_strip_max = (tb_h / 6).max(4);
                let is_shown =
                    visible.width() > 0 && visible.height() > hidden_strip_max && tb_h < mon_h / 2;
                if is_shown {
                    let mut adjusted = work;
                    match vertical {
                        VerticalAnchor::Top => {
                            let edge = tb.bottom.max(monitor.top + tb_h);
                            adjusted.top = adjusted.top.max(edge);
                        }
                        VerticalAnchor::Bottom => {
                            let edge = tb.top.min(monitor.bottom - tb_h);
                            adjusted.bottom = adjusted.bottom.min(edge);
                        }
                    }
                    if adjusted.height() >= 200 {
                        work = adjusted;
                    }
                }
                return (
                    (work.left, work.top, work.right, work.bottom),
                    PanelAnchor {
                        horizontal: click_horizontal,
                        vertical,
                    },
                );
            } else {
                // Vertical taskbar (left or right): slide out from that edge,
                // anchored vertically to whichever half the tray icon sits in.
                let horizontal = if tb.left + tb_w / 2 < mon_mid_x {
                    HorizontalAnchor::Left
                } else {
                    HorizontalAnchor::Right
                };
                let hidden_strip_max = (tb_w / 6).max(4);
                let is_shown =
                    visible.height() > 0 && visible.width() > hidden_strip_max && tb_w < mon_w / 2;
                if is_shown {
                    let mut adjusted = work;
                    match horizontal {
                        HorizontalAnchor::Left => {
                            let edge = tb.right.max(monitor.left + tb_w);
                            adjusted.left = adjusted.left.max(edge);
                        }
                        HorizontalAnchor::Right => {
                            let edge = tb.left.min(monitor.right - tb_w);
                            adjusted.right = adjusted.right.min(edge);
                        }
                    }
                    if adjusted.width() >= 200 {
                        work = adjusted;
                    }
                }
                return (
                    (work.left, work.top, work.right, work.bottom),
                    PanelAnchor {
                        horizontal,
                        vertical: click_vertical,
                    },
                );
            }
        }
    }

    let anchor = PanelAnchor {
        horizontal: if work.left > monitor.left {
            HorizontalAnchor::Left
        } else if work.right < monitor.right {
            HorizontalAnchor::Right
        } else {
            click_horizontal
        },
        vertical: if work.top > monitor.top {
            VerticalAnchor::Top
        } else if work.bottom < monitor.bottom {
            VerticalAnchor::Bottom
        } else {
            click_vertical
        },
    };
    ((work.left, work.top, work.right, work.bottom), anchor)
}

#[cfg(target_os = "windows")]
fn find_taskbar_rect(
    hmon: windows_sys::Win32::Graphics::Gdi::HMONITOR,
    monitor: ScreenRect,
    click_x: i32,
    click_y: i32,
) -> Option<ScreenRect> {
    use windows_sys::Win32::Foundation::{HWND, RECT};
    use windows_sys::Win32::Graphics::Gdi::{MonitorFromWindow, MONITOR_DEFAULTTONEAREST};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        FindWindowExW, GetWindowRect, IsWindowVisible,
    };

    let mut fallback: Option<ScreenRect> = None;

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
            let mut r = RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            };
            if unsafe { GetWindowRect(hwnd, &mut r) } == 0 {
                continue;
            }
            let rect = ScreenRect {
                left: r.left,
                top: r.top,
                right: r.right,
                bottom: r.bottom,
            };
            if rect.contains(click_x, click_y) {
                return Some(rect);
            }
            if fallback.is_none() {
                let tb_mon = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
                let ix = rect.intersect(monitor);
                if tb_mon == hmon && ix.width() > 0 && ix.height() > 0 {
                    fallback = Some(rect);
                }
            }
        }
    }

    fallback
}

#[cfg(target_os = "windows")]
fn monitor_layout(x: i32, y: i32) -> (Option<(i32, i32, i32, i32)>, PanelAnchor) {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };

    let hmon = unsafe { MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST) };
    if hmon.is_null() {
        return (None, PanelAnchor::default());
    }
    let mut info: MONITORINFO = unsafe { std::mem::zeroed() };
    info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
    if unsafe { GetMonitorInfoW(hmon, &mut info) } == 0 {
        return (None, PanelAnchor::default());
    }

    let monitor = ScreenRect {
        left: info.rcMonitor.left,
        top: info.rcMonitor.top,
        right: info.rcMonitor.right,
        bottom: info.rcMonitor.bottom,
    };
    let work = ScreenRect {
        left: info.rcWork.left,
        top: info.rcWork.top,
        right: info.rcWork.right,
        bottom: info.rcWork.bottom,
    };
    let taskbar = find_taskbar_rect(hmon, monitor, x, y);
    let (work_area, anchor) = compute_monitor_layout(monitor, work, taskbar, x, y);
    (Some(work_area), anchor)
}

#[cfg(not(target_os = "windows"))]
fn monitor_layout(_x: i32, _y: i32) -> (Option<(i32, i32, i32, i32)>, PanelAnchor) {
    (None, PanelAnchor::default())
}

#[cfg(target_os = "windows")]
fn raise_to_topmost(window: &WebviewWindow) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    };

    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    unsafe {
        SetWindowPos(
            hwnd.0 as _,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
}

#[cfg(not(target_os = "windows"))]
fn raise_to_topmost(window: &WebviewWindow) {
    let _ = window.set_always_on_top(true);
}

#[cfg(target_os = "windows")]
fn remove_window_border(window: &WebviewWindow) {
    use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_BORDER_COLOR};

    const DWMWA_COLOR_NONE: u32 = 0xFFFF_FFFE;
    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    let color: u32 = DWMWA_COLOR_NONE;
    unsafe {
        DwmSetWindowAttribute(
            hwnd.0 as _,
            DWMWA_BORDER_COLOR as u32,
            &color as *const u32 as *const core::ffi::c_void,
            std::mem::size_of::<u32>() as u32,
        );
    }
}

#[cfg(not(target_os = "windows"))]
fn remove_window_border(_window: &WebviewWindow) {}

#[tauri::command(rename = "tray-panel-ready")]
pub fn tray_panel_ready(app: AppHandle) -> TrayPanelVisibility {
    let state = app.state::<TrayPanelState>();
    let inner = state.inner.lock().unwrap();
    TrayPanelVisibility {
        open: inner.is_open,
        anchor: inner.anchor,
    }
}

#[tauri::command(rename = "hide-tray-panel")]
pub fn hide_tray_panel(app: AppHandle) {
    dismiss(&app);
}

#[tauri::command(rename = "open-main-from-tray-panel")]
pub fn open_main_from_tray_panel(
    app: AppHandle,
    pro_feature: Option<String>,
) -> Result<(), String> {
    hide_immediately(&app);
    crate::commands::app_settings::show_main_window(&app)?;
    if let Some(feature) = pro_feature {
        let _ = app.emit_to("main", "open-pro-upgrade", feature);
    }
    Ok(())
}

#[tauri::command(rename = "open-tray-panel-target")]
pub fn open_tray_panel_target(app: AppHandle, kind: String, id: String) -> Result<(), String> {
    hide_immediately(&app);
    crate::commands::widget::open_widget_target(app, kind, id)
}

#[cfg(test)]
mod tests {
    use super::*;

    const MON_1440P: ScreenRect = ScreenRect {
        left: 0,
        top: 0,
        right: 2560,
        bottom: 1440,
    };

    #[test]
    fn pinned_bottom_taskbar_preserves_work_area() {
        let work = ScreenRect {
            left: 0,
            top: 0,
            right: 2560,
            bottom: 1392,
        };
        let tb = ScreenRect {
            left: 0,
            top: 1392,
            right: 2560,
            bottom: 1440,
        };
        let (area, anchor) = compute_monitor_layout(MON_1440P, work, Some(tb), 2400, 1416);
        assert_eq!(area, (0, 0, 2560, 1392));
        assert_eq!(
            anchor,
            PanelAnchor {
                horizontal: HorizontalAnchor::Right,
                vertical: VerticalAnchor::Bottom,
            }
        );
    }

    #[test]
    fn autohide_bottom_taskbar_shown_reserves_taskbar_height() {
        // Windows leaves rcWork == rcMonitor when auto-hide is enabled, even while shown.
        let tb = ScreenRect {
            left: 0,
            top: 1392,
            right: 2560,
            bottom: 1440,
        };
        let (area, anchor) = compute_monitor_layout(MON_1440P, MON_1440P, Some(tb), 2400, 1416);
        assert_eq!(area, (0, 0, 2560, 1392));
        assert_eq!(
            anchor,
            PanelAnchor {
                horizontal: HorizontalAnchor::Right,
                vertical: VerticalAnchor::Bottom,
            }
        );
    }

    #[test]
    fn autohide_bottom_taskbar_mid_slide_reserves_full_height() {
        let tb = ScreenRect {
            left: 0,
            top: 1404,
            right: 2560,
            bottom: 1452,
        };
        let (area, _) = compute_monitor_layout(MON_1440P, MON_1440P, Some(tb), 2400, 1420);
        assert_eq!(area, (0, 0, 2560, 1392));
    }

    #[test]
    fn autohide_bottom_taskbar_hidden_keeps_full_height() {
        // Collapsed to a 2px trigger strip along the bottom edge.
        let strip = ScreenRect {
            left: 0,
            top: 1438,
            right: 2560,
            bottom: 1486,
        };
        let (area, anchor) = compute_monitor_layout(MON_1440P, MON_1440P, Some(strip), 2400, 1439);
        assert_eq!(area, (0, 0, 2560, 1440));
        assert_eq!(
            anchor,
            PanelAnchor {
                horizontal: HorizontalAnchor::Right,
                vertical: VerticalAnchor::Bottom,
            }
        );

        // Completely off-screen.
        let offscreen = ScreenRect {
            left: 0,
            top: 1440,
            right: 2560,
            bottom: 1488,
        };
        let (area, _) = compute_monitor_layout(MON_1440P, MON_1440P, Some(offscreen), 2400, 1439);
        assert_eq!(area, (0, 0, 2560, 1440));
    }

    #[test]
    fn autohide_top_left_right_taskbars_shown_and_hidden() {
        // Top shown vs hidden
        let top_shown = ScreenRect {
            left: 0,
            top: 0,
            right: 2560,
            bottom: 48,
        };
        let (area, anchor) =
            compute_monitor_layout(MON_1440P, MON_1440P, Some(top_shown), 2400, 24);
        assert_eq!(area, (0, 48, 2560, 1440));
        assert_eq!(
            anchor,
            PanelAnchor {
                horizontal: HorizontalAnchor::Right,
                vertical: VerticalAnchor::Top,
            }
        );

        let top_hidden = ScreenRect {
            left: 0,
            top: -46,
            right: 2560,
            bottom: 2,
        };
        let (area, _) = compute_monitor_layout(MON_1440P, MON_1440P, Some(top_hidden), 2400, 1);
        assert_eq!(area, (0, 0, 2560, 1440));

        // Left shown vs hidden
        let left_shown = ScreenRect {
            left: 0,
            top: 0,
            right: 62,
            bottom: 1440,
        };
        let (area, anchor) =
            compute_monitor_layout(MON_1440P, MON_1440P, Some(left_shown), 30, 1300);
        assert_eq!(area, (62, 0, 2560, 1440));
        assert_eq!(
            anchor,
            PanelAnchor {
                horizontal: HorizontalAnchor::Left,
                vertical: VerticalAnchor::Bottom,
            }
        );

        let left_hidden = ScreenRect {
            left: -60,
            top: 0,
            right: 2,
            bottom: 1440,
        };
        let (area, _) = compute_monitor_layout(MON_1440P, MON_1440P, Some(left_hidden), 1, 1300);
        assert_eq!(area, (0, 0, 2560, 1440));

        // Right shown vs hidden
        let right_shown = ScreenRect {
            left: 2498,
            top: 0,
            right: 2560,
            bottom: 1440,
        };
        let (area, anchor) =
            compute_monitor_layout(MON_1440P, MON_1440P, Some(right_shown), 2530, 100);
        assert_eq!(area, (0, 0, 2498, 1440));
        assert_eq!(
            anchor,
            PanelAnchor {
                horizontal: HorizontalAnchor::Right,
                vertical: VerticalAnchor::Top,
            }
        );

        let right_hidden = ScreenRect {
            left: 2558,
            top: 0,
            right: 2620,
            bottom: 1440,
        };
        let (area, _) = compute_monitor_layout(MON_1440P, MON_1440P, Some(right_hidden), 2559, 100);
        assert_eq!(area, (0, 0, 2560, 1440));
    }

    #[test]
    fn secondary_monitor_with_negative_coords() {
        let mon = ScreenRect {
            left: -1920,
            top: 0,
            right: 0,
            bottom: 1080,
        };
        let tb = ScreenRect {
            left: -1920,
            top: 1032,
            right: 0,
            bottom: 1080,
        };
        let (area, anchor) = compute_monitor_layout(mon, mon, Some(tb), -120, 1056);
        assert_eq!(area, (-1920, 0, 0, 1032));
        assert_eq!(
            anchor,
            PanelAnchor {
                horizontal: HorizontalAnchor::Right,
                vertical: VerticalAnchor::Bottom,
            }
        );
    }

    #[test]
    fn ignores_bogus_oversized_taskbar_rect() {
        let huge = ScreenRect {
            left: 0,
            top: 400,
            right: 2560,
            bottom: 1440,
        };
        let (area, _) = compute_monitor_layout(MON_1440P, MON_1440P, Some(huge), 2400, 1400);
        assert_eq!(area, (0, 0, 2560, 1440));
    }
}
