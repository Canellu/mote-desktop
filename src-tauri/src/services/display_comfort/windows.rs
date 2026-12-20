use std::collections::HashMap;
use std::ffi::c_void;
use std::ptr::null;

use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
use windows_sys::Win32::Graphics::Gdi::{CreateDCW, DeleteDC, HDC};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows_sys::Win32::UI::ColorSystem::{GetDeviceGammaRamp, SetDeviceGammaRamp};

use super::Profile;
use crate::services::entertainment::displays::query_hdr_states;

type Ramp = [[u16; 256]; 3];

#[derive(Clone)]
struct Applied {
    original: Ramp,
    written: Ramp,
    fade_from: Option<Ramp>,
}

#[derive(Default)]
pub(super) struct Displays {
    applied: HashMap<String, Applied>,
}

struct Device(HDC);

impl Device {
    fn open(name: &str) -> Option<Self> {
        let name: Vec<u16> = name.encode_utf16().chain([0]).collect();
        let dc = unsafe {
            CreateDCW(
                ::windows::core::w!("DISPLAY").as_ptr(),
                name.as_ptr(),
                null(),
                null(),
            )
        };
        (!dc.is_null()).then_some(Self(dc))
    }

    fn read(&self) -> Option<Ramp> {
        let mut ramp = [[0; 256]; 3];
        let success =
            unsafe { GetDeviceGammaRamp(self.0, (&mut ramp as *mut Ramp).cast::<c_void>()) };
        (success != 0).then_some(ramp)
    }

    fn write(&self, ramp: &Ramp) -> bool {
        unsafe { SetDeviceGammaRamp(self.0, (ramp as *const Ramp).cast::<c_void>()) != 0 }
    }
}

impl Drop for Device {
    fn drop(&mut self) {
        unsafe { DeleteDC(self.0) };
    }
}

impl Displays {
    pub(super) fn begin_fade(&mut self) {
        for entry in self.applied.values_mut() {
            entry.fade_from = None;
        }
    }

    pub(super) fn apply(
        &mut self,
        profile: Profile,
        progress: f64,
    ) -> Result<Option<String>, String> {
        let targets = query_hdr_states();
        if targets.is_empty() {
            return Err("Windows could not identify a display and its HDR state.".into());
        }
        if targets.values().all(|hdr| *hdr) {
            return Err(
                "Windows HDR or Advanced Color is active on all connected displays.".into(),
            );
        }
        let limit = if windows_registry::LOCAL_MACHINE
            .open(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\ICM")
            .and_then(|key| key.get_u32("GdiIcmGammaRange"))
            .is_ok_and(|range| range >= 256)
        {
            0.0
        } else {
            0.50
        };
        let requested = gains(profile);
        let gains = requested.map(|gain| gain.max(limit));
        let mut changed = 0;
        for (name, hdr) in &targets {
            if !hdr && self.apply_one(name, gains, progress) {
                changed += 1;
            }
        }
        match changed {
            0 => Err("No connected display accepted Mote’s warmth and dimming controls.".into()),
            count if count < targets.len() => Ok(Some(format!(
                "Applied on {count} of {} displays. HDR or unsupported screens use their Windows settings.",
                targets.len()
            ))),
            _ if gains != requested => Ok(Some("Windows limits how warm or dim these displays can go.".into())),
            _ => Ok(None),
        }
    }

    fn apply_one(&mut self, name: &str, gains: [f64; 3], progress: f64) -> bool {
        let Some(device) = Device::open(name) else {
            return false;
        };
        let Some(current) = device.read() else {
            return false;
        };
        let previous = self
            .applied
            .get(name)
            .filter(|entry| entry.written == current);
        let original = previous.map_or_else(|| calibration_ramp(current), |entry| entry.original);
        let fade_from = (progress < 1.0).then(|| {
            previous
                .and_then(|entry| entry.fade_from)
                .unwrap_or(current)
        });
        let untracked = previous.is_none();
        if untracked {
            self.applied.remove(name);
        }
        let target = adjusted_ramp(original, gains);
        let ramp = fade_from.map_or(target, |from| blend_ramp(&from, &target, progress));
        if ramps_match(&ramp, &current) {
            // A Mote that was killed can leave the screen already showing this
            // level. Take it over, so turning off still clears it.
            if untracked && !ramps_match(&original, &current) {
                self.applied.insert(
                    name.into(),
                    Applied {
                        original,
                        written: current,
                        fade_from,
                    },
                );
            }
            return true;
        }
        // Windows may return success without changing the ramp.
        if !device.write(&ramp) {
            return false;
        }
        let Some(written) = device.read() else {
            return false;
        };
        if written != current {
            self.applied.insert(
                name.into(),
                Applied {
                    original,
                    written,
                    fade_from,
                },
            );
        }
        ramps_match(&ramp, &written)
    }

    pub(super) fn restore(&mut self) {
        self.fade_restore(1.0);
    }

    pub(super) fn has_adjustments(&self) -> bool {
        !self.applied.is_empty()
    }

    pub(super) fn fade_restore(&mut self, progress: f64) {
        if self.applied.is_empty() {
            return;
        }
        let targets = query_hdr_states();
        self.applied.retain(|name, entry| {
            if targets.get(name) != Some(&false) {
                return true;
            }
            let Some(device) = Device::open(name) else {
                return true;
            };
            let Some(current) = device.read() else {
                return true;
            };
            // Let a newer system or calibration change keep its ramp.
            if current != entry.written {
                return false;
            }
            if progress >= 1.0 {
                return current != entry.original
                    && !(device.write(&entry.original)
                        && device
                            .read()
                            .is_some_and(|read| ramps_match(&entry.original, &read)));
            }
            let from = entry.fade_from.get_or_insert(current);
            let ramp = blend_ramp(from, &entry.original, progress);
            if ramp != current && device.write(&ramp) {
                if let Some(written) = device.read() {
                    entry.written = written;
                }
            }
            true
        });
    }
}

fn blend_ramp(from: &Ramp, to: &Ramp, progress: f64) -> Ramp {
    let mut output = *from;
    for (channel, original) in output.iter_mut().zip(to) {
        for (sample, target) in channel.iter_mut().zip(original) {
            let start = f64::from(*sample);
            *sample = (start + (f64::from(*target) - start) * progress).round() as u16;
        }
    }
    output
}

fn gains(profile: Profile) -> [f64; 3] {
    // Normalize the black-body approximation to the display's native white at 6500 K.
    let temperature = f64::from(profile.kelvin) / 100.0;
    let green = |t: f64| 99.4708025861 * t.ln() - 161.1195681661;
    let blue = |t: f64| 138.5177312231 * (t - 10.0).ln() - 305.0447927307;
    // Keep the desktop visible at the bottom of the slider.
    let brightness = (f64::from(profile.brightness) / 100.0).max(0.15);
    [
        brightness,
        brightness * green(temperature) / green(65.0),
        brightness * blue(temperature) / blue(65.0),
    ]
}

fn calibration_ramp(ramp: Ramp) -> Ramp {
    let linear = |index: usize, peak: u16| (index as u32 * u32::from(peak) / 255) as u16;
    // Display filters, and a Mote that was killed, leave scaled straight lines behind.
    // Treat those as neutral, so turning off doesn’t bring an old tint back, and keep
    // actual calibration curves.
    if ramp.iter().all(|channel| {
        channel
            .iter()
            .enumerate()
            .all(|(index, &sample)| sample.abs_diff(linear(index, channel[255])) <= 257)
    }) {
        return [std::array::from_fn(|i| linear(i, u16::MAX)); 3];
    }
    ramp
}

fn adjusted_ramp(mut ramp: Ramp, gains: [f64; 3]) -> Ramp {
    for (channel, gain) in ramp.iter_mut().zip(gains) {
        for sample in channel {
            *sample = (f64::from(*sample) * gain).round() as u16;
        }
    }
    ramp
}

fn ramps_match(expected: &Ramp, actual: &Ramp) -> bool {
    // Some drivers round each channel to eight bits before returning the ramp.
    expected
        .iter()
        .flatten()
        .zip(actual.iter().flatten())
        .all(|(wanted, read)| wanted.abs_diff(*read) <= 257)
}

/// Whether Windows Night light is tinting the screen, or `None` when its state
/// can’t be read. A missing value means Night light was never turned on.
pub(super) fn night_light_on() -> Option<bool> {
    const STATE: &str = r"Software\Microsoft\Windows\CurrentVersion\CloudStore\Store\DefaultAccount\Current\default$windows.data.bluelightreduction.bluelightreductionstate\windows.data.bluelightreduction.bluelightreductionstate";
    let Ok(key) = windows_registry::CURRENT_USER.open(STATE) else {
        return Some(false);
    };
    key.get_value("Data")
        .ok()
        .and_then(|value| parse_night_light_state(&value))
}

/// Windows stores the state as an undocumented Bond payload inside an
/// envelope, both opening with the same marker. The payload's first field is
/// present only while Night light is on.
fn parse_night_light_state(data: &[u8]) -> Option<bool> {
    const MARKER: [u8; 4] = [0x43, 0x42, 0x01, 0x00];
    const ON_FIELD: u8 = 0x10;
    let payload = data
        .windows(MARKER.len())
        .rposition(|bytes| bytes == MARKER)
        .filter(|&at| at > 0)?
        + MARKER.len();
    data.get(payload).map(|&field| field == ON_FIELD)
}

fn match_competing_exe(executable: &str) -> Option<&'static str> {
    match executable.to_ascii_lowercase().as_str() {
        "lightbulb.exe" => Some("LightBulb"),
        "flux.exe" | "f.lux.exe" => Some("f.lux"),
        "redshift.exe" => Some("Redshift"),
        "gammy.exe" => Some("Gammy"),
        _ => None,
    }
}

pub(super) fn competing_app() -> Option<&'static str> {
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return None;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut next = Process32FirstW(snapshot, &mut entry);
        let mut found = None;
        while next != 0 && found.is_none() {
            let length = entry
                .szExeFile
                .iter()
                .position(|&unit| unit == 0)
                .unwrap_or(entry.szExeFile.len());
            found = match_competing_exe(&String::from_utf16_lossy(&entry.szExeFile[..length]));
            next = Process32NextW(snapshot, &mut entry);
        }
        CloseHandle(snapshot);
        found
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pause_interpolates_from_the_applied_ramp_to_each_original_channel() {
        let original = [[54_000; 256], [59_000; 256], [52_000; 256]];
        let applied = [[38_000; 256], [34_000; 256], [29_000; 256]];
        assert_eq!(blend_ramp(&applied, &original, 0.0), applied);
        assert_eq!(
            blend_ramp(&applied, &original, 0.5),
            [[46_000; 256], [46_500; 256], [40_500; 256]]
        );
        assert_eq!(blend_ramp(&applied, &original, 1.0), original);
    }

    #[test]
    fn neutral_undoes_previous_software_dimming_and_preserves_calibration_curves() {
        let dimmed = [42269, 37123, 32958]
            .map(|peak| std::array::from_fn(|i| (i as u32 * peak / 255) as u16));
        assert_eq!(calibration_ramp(dimmed)[0][255], u16::MAX);
        assert_eq!(calibration_ramp(dimmed)[2][128], 128 * 257);
        let mut curved = dimmed;
        curved[0][128] = 15_000;
        assert_eq!(calibration_ramp(curved), curved);
    }

    #[test]
    fn neutral_is_exact_and_warmth_reduces_blue_the_most() {
        let base = [[u16::MAX; 256]; 3];
        assert_eq!(
            adjusted_ramp(
                base,
                gains(Profile {
                    kelvin: 6500,
                    brightness: 100
                })
            ),
            base
        );
        let warm = adjusted_ramp(
            base,
            gains(Profile {
                kelvin: 4500,
                brightness: 80,
            }),
        );
        assert!(warm[0][255] < base[0][255]);
        assert!(warm[2][255] < warm[1][255] && warm[1][255] < warm[0][255]);
    }

    #[test]
    fn matches_known_competing_display_executables_case_insensitively() {
        assert_eq!(match_competing_exe("LightBulb.exe"), Some("LightBulb"));
        assert_eq!(match_competing_exe("f.lux.exe"), Some("f.lux"));
        assert_eq!(match_competing_exe("FLUX.EXE"), Some("f.lux"));
        assert_eq!(match_competing_exe("Redshift.exe"), Some("Redshift"));
        assert_eq!(match_competing_exe("gammy.exe"), Some("Gammy"));
        assert_eq!(match_competing_exe("notepad.exe"), None);
    }

    #[test]
    fn reads_night_light_from_the_registry_payload() {
        let off = [
            0x43, 0x42, 0x01, 0x00, 0x0a, 0x02, 0x01, 0x00, 0x2a, 0x06, 0xfd, 0xff, 0xa7, 0xd8,
            0x06, 0x2a, 0x2b, 0x0e, 0x13, 0x43, 0x42, 0x01, 0x00, 0xd0, 0x0a, 0x02, 0xc6, 0x14,
            0xcb, 0xad, 0x82, 0xa0, 0xc3, 0xd7, 0xdf, 0xee, 0x01, 0x00, 0x00, 0x00, 0x00,
        ];
        assert_eq!(parse_night_light_state(&off), Some(false));
        let mut on = off.to_vec();
        on.splice(23..23, [0x10, 0x00]);
        on[18] = 0x15;
        assert_eq!(parse_night_light_state(&on), Some(true));
        // Off again by its schedule, which leaves out the cause.
        let mut off_by_schedule = off.to_vec();
        off_by_schedule.drain(23..26);
        assert_eq!(parse_night_light_state(&off_by_schedule), Some(false));
        assert_eq!(parse_night_light_state(&off[..20]), None);
        assert_eq!(parse_night_light_state(&[]), None);
    }
}
