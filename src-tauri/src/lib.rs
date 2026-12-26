mod commands;
// Public so the hardware spike example (examples/pc_sync_spike.rs) can drive
// the entertainment stack directly without the Tauri shell.
pub mod services;
#[cfg(target_os = "windows")]
mod session_end;
#[cfg(target_os = "windows")]
mod session_events;
mod tray;
mod tray_panel;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    services::diagnostics::init();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let _ = commands::app_settings::show_main_window(app);
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(
            // Let the plugin restore size/position, but not visibility — the
            // setup hook decides whether to show the window so a login launch
            // (`--autostart`) can stay hidden in the tray.
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all()
                        & !tauri_plugin_window_state::StateFlags::VISIBLE,
                )
                // Widget windows persist their bounds in widget-settings.json.
                // Letting this plugin track them as well restores a second,
                // stale position after the widget-specific bounds are applied.
                .with_filter(|label| label == "main")
                .build(),
        )
        .manage(services::entitlements::EntitlementRuntime::default())
        .manage(services::automations::runtime::AutomationRuntime::default())
        .manage(services::automations::presence::PresenceService::default())
        .manage(services::automations::calendar::CalendarService::default())
        .manage(services::display_comfort::Service::default())
        .manage(commands::events::EventStreamState::default())
        .manage(tray_panel::TrayPanelState::default())
        .manage(commands::home_map::HomeMapStorageState::default())
        .manage(services::entertainment::engine::HostSyncEngine::default())
        .manage(
            services::sync_box_client::SyncBoxClient::new()
                .expect("failed to create Sync Box HTTP client"),
        )
        .invoke_handler(tauri::generate_handler![
            commands::shortcuts::execute_shortcut,
            commands::automations::get_automation_settings,
            commands::automations::set_automation_settings,
            commands::automations::get_automation_status,
            commands::automations::preview_automation,
            commands::focus::get_focus_data,
            commands::focus::save_focus_ritual,
            commands::focus::delete_focus_ritual,
            commands::focus::start_focus,
            commands::focus::pause_focus,
            commands::focus::resume_focus,
            commands::focus::skip_focus_phase,
            commands::focus::extend_focus_phase,
            commands::focus::stop_focus,
            commands::focus::dismiss_focus,
            commands::focus::preview_focus_look,
            commands::presence::get_presence_settings,
            commands::presence::set_presence_settings,
            commands::presence::get_presence_status,
            commands::presence::probe_presence_device,
            commands::presence::test_presence_action,
            commands::presence::scan_presence_devices,
            commands::calendar::get_calendar_data,
            commands::calendar::add_calendar_feed,
            commands::calendar::remove_calendar_feed,
            commands::calendar::set_calendar_settings,
            commands::calendar::refresh_calendars,
            commands::calendar::preview_calendar_rule,
            commands::calendar::preview_calendar_look,
            commands::app_settings::get_app_settings,
            commands::app_settings::get_launch_versions,
            commands::regional::get_regional_defaults,
            commands::app_settings::set_close_button_behavior,
            commands::app_settings::set_auto_start,
            commands::app_settings::set_desktop_shortcut,
            commands::app_settings::handle_main_window_close,
            commands::app_settings::minimize_main_window,
            commands::home_map::read_home_map,
            commands::home_map::write_home_map,
            commands::discovery::discover_bridges,
            commands::discovery::lookup_bridge,
            commands::discovery::open_firewall_settings,
            commands::feedback::get_diagnostics_code,
            commands::discovery::pair_bridge,
            commands::discovery::get_hue_session,
            commands::discovery::reset_hue_session,
            commands::bridges::list_hue_bridges,
            commands::bridges::set_active_hue_bridge,
            commands::bridges::remove_hue_bridge,
            commands::bridges::rename_hue_bridge,
            commands::lights::get_hue_lights,
            commands::lights::set_light_state,
            commands::lights::signal_light,
            commands::lights::set_light_color,
            commands::rooms::get_hue_rooms,
            commands::rooms::update_room_members,
            commands::zones::get_hue_zones,
            commands::zones::create_hue_zone,
            commands::zones::update_zone_members,
            commands::grouped_lights::set_grouped_light_state,
            commands::grouped_lights::get_hue_home_grouped_light,
            commands::grouped_lights::set_grouped_light_color,
            commands::grouped_lights::set_all_lights_state,
            commands::scenes::get_hue_scenes,
            commands::scenes::get_hue_smart_scenes,
            commands::scenes::activate_scene,
            commands::scenes::start_dynamic_scene,
            commands::scenes::stop_dynamic_scene,
            commands::scenes::set_scene_brightness,
            commands::scenes::activate_smart_scene,
            commands::scenes::deactivate_smart_scene,
            commands::scenes::create_hue_scene,
            commands::scenes::create_hue_gallery_scene,
            commands::settings::get_hue_settings_summary,
            commands::settings::get_hue_home_name,
            commands::settings::rename_hue_resource,
            commands::settings::get_hue_resource,
            commands::settings::create_hue_resource,
            commands::settings::update_hue_resource,
            commands::settings::delete_hue_resource,
            commands::settings::get_hue_accessory_services,
            commands::settings::get_switch_input_configuration,
            commands::settings::set_switch_input_configuration,
            commands::settings::start_hue_device_discovery,
            commands::settings::start_hue_qr_device_discovery,
            commands::settings::start_hue_serial_light_discovery,
            commands::settings::assign_device_to_room,
            commands::settings::assign_device_to_zone,
            commands::settings::create_hue_room,
            commands::store_commerce::get_store_commerce_diagnostic,
            commands::store_commerce::check_store_update,
            commands::store_commerce::download_store_update,
            commands::store_commerce::install_store_update,
            commands::store_commerce::request_store_rating,
            commands::entitlements::get_entitlements,
            commands::entitlements::set_debug_entitlements,
            commands::entitlements::set_debug_trial,
            commands::entitlements::refresh_entitlements,
            commands::entitlements::purchase_pro,
            commands::entitlements::get_pro_offer,
            commands::host_sync::get_host_sync_overview,
            commands::host_sync::get_host_sync_preferences,
            commands::host_sync::set_host_sync_preferences,
            commands::host_sync::provision_host_sync_credentials,
            commands::host_sync::start_host_sync,
            commands::host_sync::update_host_sync,
            commands::host_sync::start_host_sync_color_test,
            commands::host_sync::stop_host_sync,
            commands::host_sync::get_host_sync_status,
            commands::sync_box::discover_sync_boxes,
            commands::sync_box::pair_sync_box,
            commands::sync_box::get_sync_box_session,
            commands::sync_box::set_active_sync_box,
            commands::sync_box::remove_sync_box,
            commands::sync_box::get_sync_box_state,
            commands::sync_box::set_sync_box_execution,
            commands::sync_box::set_sync_box_source_mode,
            commands::feedback::preview_feedback,
            services::display_comfort::get_display_comfort,
            services::display_comfort::set_display_comfort,
            services::display_comfort::control_display_comfort,
            services::display_comfort::open_night_light_settings,
            services::display_comfort::location::get_display_solar_times,
            services::display_comfort::location::get_precise_display_location,
            commands::feedback::submit_feedback,
            commands::events::start_hue_events,
            commands::events::stop_hue_events,
            commands::widget::open_widget_window,
            commands::widget::list_widgets,
            commands::widget::get_widget_state,
            commands::widget::close_widget_window,
            commands::widget::save_widget_bounds,
            commands::widget::sync_widget_layout,
            commands::widget::widget_frontend_ready,
            commands::widget::set_widget_pinned,
            commands::widget::set_widget_always_on_top,
            commands::widget::set_widget_collapsed,
            commands::widget::clear_widget_clip,
            commands::widget::clip_widget_to_panel,
            commands::widget::set_widget_scale,
            commands::widget::get_widget_controls,
            commands::widget::set_widget_controls,
            commands::widget::preview_widget_config,
            commands::widget::set_widget_config,
            commands::widget::open_widget_settings,
            commands::widget::open_widget_target,
            commands::widget::remove_widget,
            commands::widget::set_widget_acrylic,
            commands::widget::get_widget_placement,
            commands::widget::set_widget_position,
            commands::widget::reset_widget_position,
            tray_panel::tray_panel_ready,
            tray_panel::hide_tray_panel,
            tray_panel::open_main_from_tray_panel,
            tray_panel::open_tray_panel_target,
            commands::app_settings::get_tray_icon_style,
            commands::app_settings::set_tray_icon_style,
        ])
        .setup(|app| {
            // The trial is local, so it is known before the Store answers. Load it
            // first, so the widgets restored below already reflect it.
            commands::entitlements::initialize_trial(app.handle());
            commands::entitlements::watch_trial(app.handle().clone());

            // Entitlements start Unknown, and Unknown refuses, so a paid feature
            // stays shut until the Store answers. Ask on launch rather than
            // waiting for the first person to open a gated screen, or the app
            // would look like it had revoked a purchase for a moment.
            {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    commands::entitlements::refresh_entitlements(handle).await;
                });
            }

            services::automations::runtime::start(app.handle());
            services::automations::presence::start(app.handle());
            services::automations::calendar::start(app.handle());
            services::display_comfort::start(app.handle());

            #[cfg(desktop)]
            {
                tray::build(app.handle())?;
                tray::follow_taskbar_theme(app.handle());
                tray_panel::prewarm(app.handle());
            }

            if let Some(window) = app.get_webview_window("main") {
                let app_handle = app.handle().clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        if commands::app_settings::should_minimize_to_tray(&app_handle) {
                            api.prevent_close();
                            let _ = commands::app_settings::hide_main_window(&app_handle);
                        }
                    }
                });
            }

            #[cfg(target_os = "windows")]
            {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.set_shadow(true);

                    if let Ok(hwnd_struct) = window.hwnd() {
                        // 1. Convert the window handle to a plain raw pointer integer
                        let hwnd_raw = hwnd_struct.0 as isize;

                        unsafe {
                            // 2. Dynamically link the Windows DWM function directly to bypass crate version conflicts
                            #[link(name = "dwmapi")]
                            extern "system" {
                                fn DwmSetWindowAttribute(
                                    hwnd: isize,
                                    dwAttribute: u32,
                                    pvAttribute: *const std::ffi::c_void,
                                    cbAttribute: u32,
                                ) -> i32;
                            }

                            let border_color: u32 = 0xFFFFFFFF; // Fully transparent/white fallback
                            const DWMWA_BORDER_COLOR: u32 = 34; // Windows DWM system constant for border color

                            // 3. Make the API call using pure, basic data types
                            let _ = DwmSetWindowAttribute(
                                hwnd_raw,
                                DWMWA_BORDER_COLOR,
                                &border_color as *const u32 as *const _,
                                std::mem::size_of::<u32>() as u32,
                            );
                        }
                    }
                }

                // Without this, Windows waits about 30 seconds for Mote to close
                // before a Store update can install.
                session_end::exit_when_session_ends(app.handle());
                session_events::watch(app.handle());
            }
            // The main window is configured `visible: false`; show it now unless
            // this was a login launch, which should start quietly in the tray.
            if !commands::app_settings::launched_via_autostart() {
                let _ = commands::app_settings::show_main_window(app.handle());
            }

            commands::app_settings::apply_desktop_shortcut_preference(app.handle());

            if let Err(_error) = commands::widget::restore_widget_window(app.handle()) {
                #[cfg(debug_assertions)]
                eprintln!("failed to restore widget window: {_error}");
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                clean_up_before_exit(app_handle);
            }
        });
}

/// Puts the screen and the lights back. Quitting and the end of a Windows
/// session can both get here, in either order, so only the first call counts.
fn clean_up_before_exit(app_handle: &tauri::AppHandle) {
    static CLEANED_UP: std::sync::Once = std::sync::Once::new();
    CLEANED_UP.call_once(|| {
        // First, so the screen is back to normal even if the rest stalls.
        if let Some(display) = app_handle.try_state::<services::display_comfort::Service>() {
            display.shutdown();
        }
        // Bounded best-effort cleanup: stop a live PC sync stream,
        // release the entertainment area, and restore the lights.
        if let Some(engine) =
            app_handle.try_state::<services::entertainment::engine::HostSyncEngine>()
        {
            engine.shutdown_blocking(services::entertainment::engine::EXIT_CLEANUP_TIMEOUT);
        }
        if let Some(automations) =
            app_handle.try_state::<services::automations::runtime::AutomationRuntime>()
        {
            automations.shutdown_blocking(
                app_handle,
                services::automations::runtime::EXIT_CLEANUP_TIMEOUT,
            );
        }
    });
}
