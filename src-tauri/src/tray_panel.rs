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

#[derive(Debug, Clone, Copy, Default, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum HorizontalAnchor {
    Left,
    #[default]
    Right,
}

#[derive(Debug, Clone, Copy, Default, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum VerticalAnchor {
    Top,
    #[default]
    Bottom,
}

#[derive(Debug, Clone, Copy, Default, Serialize)]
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
        if inner
            .opened_at
            .is_some_and(|at| at.elapsed() < OPEN_GRACE)
        {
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

#[cfg(target_os = "windows")]
fn monitor_layout(x: i32, y: i32) -> (Option<(i32, i32, i32, i32)>, PanelAnchor) {
    use windows_sys::Win32::Foundation::{POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{FindWindowW, GetWindowRect};

    let hmon = unsafe { MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST) };
    if hmon.is_null() {
        return (None, PanelAnchor::default());
    }
    let mut info: MONITORINFO = unsafe { std::mem::zeroed() };
    info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
    if unsafe { GetMonitorInfoW(hmon, &mut info) } == 0 {
        return (None, PanelAnchor::default());
    }

    let w = info.rcWork;
    let m = info.rcMonitor;
    let work_area = Some((w.left, w.top, w.right, w.bottom));
    let mon_mid_x = (m.left + m.right) / 2;
    let mon_mid_y = (m.top + m.bottom) / 2;

    let click_horizontal = if x < mon_mid_x {
        HorizontalAnchor::Left
    } else {
        HorizontalAnchor::Right
    };
    let click_vertical = if y < mon_mid_y {
        VerticalAnchor::Top
    } else {
        VerticalAnchor::Bottom
    };

    // Detect taskbar orientation & edge from Shell_TrayWnd (handles auto-hide too).
    let class_name: Vec<u16> = "Shell_TrayWnd\0".encode_utf16().collect();
    let hwnd = unsafe { FindWindowW(class_name.as_ptr(), std::ptr::null()) };
    if !hwnd.is_null() {
        let mut tb = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if unsafe { GetWindowRect(hwnd, &mut tb) } != 0 {
            let tb_w = tb.right - tb.left;
            let tb_h = tb.bottom - tb.top;
            let anchor = if tb_w >= tb_h {
                // Horizontal taskbar (top or bottom): slide from the side the
                // tray icon sits on (right in LTR, left in RTL).
                let vertical = if (tb.top + tb.bottom) / 2 < mon_mid_y {
                    VerticalAnchor::Top
                } else {
                    VerticalAnchor::Bottom
                };
                PanelAnchor {
                    horizontal: click_horizontal,
                    vertical,
                }
            } else {
                // Vertical taskbar (left or right): slide out from that edge,
                // anchored vertically to whichever half the tray icon sits in.
                let horizontal = if (tb.left + tb.right) / 2 < mon_mid_x {
                    HorizontalAnchor::Left
                } else {
                    HorizontalAnchor::Right
                };
                PanelAnchor {
                    horizontal,
                    vertical: click_vertical,
                }
            };
            return (work_area, anchor);
        }
    }

    let anchor = PanelAnchor {
        horizontal: if w.left > m.left {
            HorizontalAnchor::Left
        } else if w.right < m.right {
            HorizontalAnchor::Right
        } else {
            click_horizontal
        },
        vertical: if w.top > m.top {
            VerticalAnchor::Top
        } else if w.bottom < m.bottom {
            VerticalAnchor::Bottom
        } else {
            click_vertical
        },
    };
    (work_area, anchor)
}

#[cfg(not(target_os = "windows"))]
fn monitor_layout(_x: i32, _y: i32) -> (Option<(i32, i32, i32, i32)>, PanelAnchor) {
    (None, PanelAnchor::default())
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
