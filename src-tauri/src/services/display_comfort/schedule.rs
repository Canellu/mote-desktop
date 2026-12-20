use chrono::{DateTime, Datelike, Duration, Local, NaiveDate, TimeZone, Utc};

use super::{Profile, Settings, Timing, TransitionMode};

#[derive(Debug, Clone, Copy)]
pub(super) struct Schedule {
    pub profile: Profile,
    pub next_change: DateTime<Utc>,
    pub sunrise: Option<DateTime<Utc>>,
    pub sunset: Option<DateTime<Utc>>,
    pub twilight_minutes: Option<u16>,
}

#[derive(Debug, Clone, Copy)]
struct SolarDay {
    sunrise: DateTime<Utc>,
    sunset: DateTime<Utc>,
    twilight_minutes: u16,
}

fn effective_transition(settings: &Settings, solar: Option<SolarDay>) -> u16 {
    match settings.transition_mode {
        TransitionMode::Twilight => {
            solar.map_or(settings.transition_minutes, |day| day.twilight_minutes)
        }
        TransitionMode::Custom | TransitionMode::Curve => settings.transition_minutes,
    }
}

pub(super) fn current<Tz: TimeZone>(settings: &Settings, now: DateTime<Tz>) -> Schedule {
    let today = now.date_naive();
    let today_solar = solar_day(settings, today);
    let now_utc = now.to_utc();

    if settings.transition_mode == TransitionMode::Curve {
        let mut events = Vec::new();
        for days in -3..=3 {
            let date = today + Duration::days(days);
            let sun = (settings.timing == Timing::Sun)
                .then(|| solar_day(settings, date))
                .flatten();
            let (day, night) = sun.map_or_else(
                || {
                    (
                        local_time(&now.timezone(), date, settings.day_minute),
                        local_time(&now.timezone(), date, settings.night_minute),
                    )
                },
                |times| (times.sunrise, times.sunset),
            );
            let offset = Duration::minutes(i64::from(settings.offset_minutes));
            let (day, night) = if sun.is_some() {
                (day + offset, night + offset)
            } else {
                (day, night)
            };
            events.extend([(day, true), (night, false)]);
        }
        events.sort_by_key(|(at, _)| *at);
        let next = events.partition_point(|(at, _)| *at <= now_utc);
        let (start, is_day) = events[next - 1];
        let (end, _) = events[next];
        let profile = if is_day {
            let span = (end - start).num_seconds() as f64;
            let progress = if span <= 0.0 {
                1.0
            } else {
                (std::f64::consts::PI * (now_utc - start).num_seconds() as f64 / span)
                    .sin()
                    .clamp(0.0, 1.0)
            };
            settings.night.blend(settings.day, progress)
        } else {
            settings.night
        };
        return Schedule {
            profile,
            next_change: end,
            sunrise: today_solar.map(|day| day.sunrise),
            sunset: today_solar.map(|day| day.sunset),
            twilight_minutes: today_solar.map(|day| day.twilight_minutes),
        };
    }

    let mut changes = Vec::new();
    for days in -3..=3 {
        let date = today + Duration::days(days);
        let solar = solar_day(settings, date);
        let sun = (settings.timing == Timing::Sun).then_some(solar).flatten();
        let (day, night) = sun.map_or_else(
            || {
                (
                    local_time(&now.timezone(), date, settings.day_minute),
                    local_time(&now.timezone(), date, settings.night_minute),
                )
            },
            |times| (times.sunrise, times.sunset),
        );
        let offset = Duration::minutes(i64::from(settings.offset_minutes));
        let (day, night) = if sun.is_some() {
            (day + offset, night + offset)
        } else {
            (day, night)
        };
        let fade = effective_transition(settings, solar);
        let half_day = (night - day).num_minutes().rem_euclid(24 * 60) / 2;
        let evening_fade = Duration::minutes(i64::from(fade).min(half_day));
        changes.extend([
            (day, settings.day, fade),
            (night - evening_fade, settings.night, fade),
        ]);
    }
    changes.sort_by_key(|(at, _, _)| *at);
    let next = changes.partition_point(|(at, _, _)| *at <= now_utc);
    let (start, target, fade) = changes[next - 1];
    let (previous, initial, _) = changes[next - 2];
    let length = Duration::minutes(i64::from(fade))
        .min(start - previous)
        .min(changes[next].0 - start)
        .num_seconds();
    let progress = if length == 0 {
        1.0
    } else {
        ((now_utc - start).num_seconds() as f64 / length as f64).clamp(0.0, 1.0)
    };
    Schedule {
        profile: initial.blend(target, progress),
        next_change: changes[next].0,
        sunrise: today_solar.map(|day| day.sunrise),
        sunset: today_solar.map(|day| day.sunset),
        twilight_minutes: today_solar.map(|day| day.twilight_minutes),
    }
}

fn local_time<Tz: TimeZone>(zone: &Tz, date: NaiveDate, minute: u16) -> DateTime<Utc> {
    let civil = date.and_hms_opt(0, 0, 0).unwrap() + Duration::minutes(i64::from(minute));
    // A skipped clock time starts at the first valid local minute. Use the
    // earlier occurrence when the clock runs through the same hour twice.
    (0..=180)
        .find_map(|offset| {
            zone.from_local_datetime(&(civil + Duration::minutes(offset)))
                .earliest()
        })
        .map(|time| time.to_utc())
        .unwrap_or_else(|| civil.and_utc())
}

fn solar_day(settings: &Settings, date: NaiveDate) -> Option<SolarDay> {
    let (latitude, longitude) = (settings.latitude?, settings.longitude?);
    // NOAA's sunrise equation uses 90.833° for sunrise/sunset (refraction + solar disk)
    // and 96.0° for civil twilight (sun 6° below horizon).
    // https://gml.noaa.gov/grad/solcalc/solareqns.PDF
    let year_length = if date.leap_year() { 366.0 } else { 365.0 };
    let year_angle = std::f64::consts::TAU * f64::from(date.ordinal0()) / year_length;
    let (sin, cos) = year_angle.sin_cos();
    let (sin2, cos2) = (2.0 * year_angle).sin_cos();
    let (sin3, cos3) = (3.0 * year_angle).sin_cos();
    let equation =
        229.18 * (0.000075 + 0.001868 * cos - 0.032077 * sin - 0.014615 * cos2 - 0.040849 * sin2);
    let declination = 0.006918 - 0.399912 * cos + 0.070257 * sin - 0.006758 * cos2
        + 0.000907 * sin2
        - 0.002697 * cos3
        + 0.00148 * sin3;
    let latitude = latitude.to_radians();
    let cos_hour_angle = |zenith_deg: f64| {
        zenith_deg.to_radians().cos() / (latitude.cos() * declination.cos())
            - latitude.tan() * declination.tan()
    };
    let angle = cos_hour_angle(90.833).acos().to_degrees();
    if !angle.is_finite() {
        return None;
    }
    // During white nights the sun stays above -6° all night; clamping to -1
    // gives 180° (twilight running to solar midnight), then capping at 120 min.
    let civil_angle = cos_hour_angle(96.0).clamp(-1.0, 1.0).acos().to_degrees();
    let twilight_minutes = (4.0 * (civil_angle - angle)).round().clamp(1.0, 120.0) as u16;
    let utc_midnight = date.and_hms_opt(0, 0, 0)?.and_utc();
    let noon = 720.0 - 4.0 * longitude - equation;
    let at = |minutes: f64| utc_midnight + Duration::seconds((minutes * 60.0).round() as i64);
    Some(SolarDay {
        sunrise: at(noon - 4.0 * angle),
        sunset: at(noon + 4.0 * angle),
        twilight_minutes,
    })
}

pub(super) fn now(settings: &Settings) -> Schedule {
    current(settings, Local::now())
}

pub(super) fn at_local_minute(settings: &Settings, minute: f64) -> Profile {
    let midnight = local_time(&Local, Local::now().date_naive(), 0);
    let at = midnight + Duration::milliseconds((minute * 60_000.0) as i64);
    current(settings, at.with_timezone(&Local)).profile
}

/// The local minute shown `fraction` of the way through a cycle preview that
/// runs a full day from `start`. Each transition gets a quarter of the
/// preview, so a 30-minute fade is visible instead of passing in a few frames.
pub(super) fn preview_minute(settings: &Settings, start: f64, fraction: f64) -> f64 {
    const DAY: f64 = 1440.0;
    let date = Local::now().date_naive();
    let midnight = local_time(&Local, date, 0);
    let local_minute = |at: DateTime<Utc>| (at - midnight).num_seconds() as f64 / 60.0;
    let solar = solar_day(settings, date);
    let (day, night) = match solar.filter(|_| settings.timing == Timing::Sun) {
        Some(times) => {
            let offset = f64::from(settings.offset_minutes);
            (
                local_minute(times.sunrise) + offset,
                local_minute(times.sunset) + offset,
            )
        }
        None => (
            f64::from(settings.day_minute),
            f64::from(settings.night_minute),
        ),
    };
    let (day, night) = (day.rem_euclid(DAY), night.rem_euclid(DAY));
    let day_length = (night - day).rem_euclid(DAY);
    if settings.transition_mode == TransitionMode::Curve {
        if day_length < 1.0 || day_length >= DAY - 1.0 {
            return (start + fraction * DAY).rem_euclid(DAY);
        }
        // Give the daylight arch half of the preview so short winter days aren't rushed.
        let day_weight = (DAY / 2.0) / day_length;
        let night_weight = (DAY / 2.0) / (DAY - day_length);
        let mut remaining = fraction.clamp(0.0, 1.0) * DAY;
        let mut minute = start;
        while minute < start + DAY {
            let in_day = (minute - day).rem_euclid(DAY) < day_length;
            let weight = if in_day { day_weight } else { night_weight };
            let next = [day, night]
                .iter()
                .map(|edge| (edge - minute).rem_euclid(DAY))
                .filter(|step| *step > 1e-9)
                .fold(start + DAY - minute, f64::min);
            if remaining <= next * weight {
                return (minute + remaining / weight).rem_euclid(DAY);
            }
            remaining -= next * weight;
            minute += next;
        }
        return start;
    }
    let transition =
        f64::from(effective_transition(settings, solar)).min((day_length / 2.0).floor());
    if transition < 1.0 {
        return (start + fraction * DAY).rem_euclid(DAY);
    }
    let evening = (night - transition).rem_euclid(DAY);
    // Minutes inside a transition count `slow` times, outside count once.
    let slow = (DAY / 2.0 - transition) / transition;
    let in_transition = |minute: f64| {
        [day, evening]
            .iter()
            .any(|start| (minute - start).rem_euclid(DAY) < transition)
    };
    let total = DAY - 2.0 * transition + 2.0 * transition * slow;
    let mut remaining = fraction.clamp(0.0, 1.0) * total;
    let mut minute = start;
    while minute < start + DAY {
        let weight = if in_transition(minute) { slow } else { 1.0 };
        let next = [day, evening, day + transition, night]
            .iter()
            .map(|edge| (edge - minute).rem_euclid(DAY))
            .filter(|step| *step > 1e-9)
            .fold(start + DAY - minute, f64::min);
        if remaining <= next * weight {
            return (minute + remaining / weight).rem_euclid(DAY);
        }
        remaining -= next * weight;
        minute += next;
    }
    start
}

pub(super) fn local_minute_now() -> f64 {
    let now = Local::now();
    let midnight = local_time(&Local, now.date_naive(), 0);
    (now.to_utc() - midnight).num_seconds() as f64 / 60.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixed_schedule_blends_and_wraps_at_midnight() {
        let settings = Settings {
            timing: Timing::Fixed,
            ..Settings::default()
        };
        let at = |day, hour, minute| {
            Utc.with_ymd_and_hms(2026, 11, day, hour, minute, 0)
                .unwrap()
        };
        assert_eq!(current(&settings, at(27, 0, 0)).profile, settings.night);
        assert_eq!(current(&settings, at(27, 12, 0)).profile, settings.day);
        let evening = current(&settings, at(27, 17, 45));
        assert_eq!(evening.profile, settings.day.blend(settings.night, 0.5));
        assert_eq!(evening.next_change, at(28, 8, 0));
        assert_eq!(current(&settings, at(27, 18, 0)).profile, settings.night);
    }

    #[test]
    fn oslo_in_winter_and_polar_night_fallback() {
        let mut settings = Settings {
            timing: Timing::Sun,
            latitude: Some(59.91),
            longitude: Some(10.75),
            ..Settings::default()
        };
        let midday = Utc.with_ymd_and_hms(2026, 11, 27, 12, 0, 0).unwrap();
        let today = current(&settings, midday);
        let sunrise = Utc.with_ymd_and_hms(2026, 11, 27, 7, 45, 0).unwrap();
        assert!((today.sunrise.unwrap() - sunrise).num_minutes().abs() < 12);
        settings.latitude = Some(80.0);
        assert!(current(&settings, midday).sunset.is_none());
        assert_eq!(current(&settings, midday).profile, settings.day);
    }

    #[test]
    fn cycle_preview_spends_a_quarter_on_each_transition() {
        let settings = Settings {
            timing: Timing::Fixed,
            day_minute: 480,
            night_minute: 1200,
            transition_minutes: 30,
            ..Settings::default()
        };
        let at = |fraction| preview_minute(&settings, 0.0, fraction);
        assert_eq!(at(0.0), 0.0);
        let from_noon = |fraction| preview_minute(&settings, 720.0, fraction);
        assert!((from_noon(0.0) - 720.0).abs() < 1e-6);
        assert!((from_noon(1.0) - 720.0).abs() < 1e-6);
        let evening_start = (1170.0 - 720.0) / 2760.0;
        assert!((from_noon(evening_start) - 1170.0).abs() < 1e-6);
        assert!((from_noon(evening_start + 0.25) - 1200.0).abs() < 1e-6);
        let morning_start = at(480.0 / 2760.0);
        assert!((morning_start - 480.0).abs() < 1e-6);
        let morning_end = (480.0 + 690.0) / 2760.0;
        assert!((at(morning_end) - 510.0).abs() < 1e-6);
        assert!((morning_end - 480.0 / 2760.0 - 0.25).abs() < 1e-6);
        assert!(at(1.0).abs() < 1e-6);
    }

    #[test]
    fn twilight_mode_tracks_civil_twilight_and_falls_back_cleanly() {
        let oslo = Settings {
            timing: Timing::Sun,
            latitude: Some(59.91),
            longitude: Some(10.75),
            transition_mode: TransitionMode::Twilight,
            transition_minutes: 30,
            ..Settings::default()
        };
        let nov_noon = Utc.with_ymd_and_hms(2026, 11, 27, 12, 0, 0).unwrap();
        let nov = current(&oslo, nov_noon);
        let twilight = nov.twilight_minutes.expect("Oslo twilight in November");
        assert!((50..=65).contains(&twilight), "got {twilight} min");
        let sunset = nov.sunset.unwrap();
        let half_evening = current(&oslo, sunset - Duration::seconds(i64::from(twilight) * 30));
        assert_eq!(half_evening.profile, oslo.day.blend(oslo.night, 0.5));

        let equator = Settings {
            timing: Timing::Sun,
            latitude: Some(0.0),
            longitude: Some(0.0),
            transition_mode: TransitionMode::Twilight,
            ..Settings::default()
        };
        let equinox = Utc.with_ymd_and_hms(2026, 3, 20, 12, 0, 0).unwrap();
        let eq_twilight = current(&equator, equinox).twilight_minutes.unwrap();
        assert!((19..=25).contains(&eq_twilight), "got {eq_twilight} min");

        // Oslo on summer solstice has long civil twilight (~104 min).
        let solstice = Utc.with_ymd_and_hms(2026, 6, 21, 12, 0, 0).unwrap();
        let summer = current(&oslo, solstice);
        assert!(summer.sunrise.is_some());
        let summer_twilight = summer.twilight_minutes.unwrap();
        assert!(
            (95..=120).contains(&summer_twilight),
            "got {summer_twilight} min"
        );

        // Just north of 60.6°N on summer solstice, sun never dips below -6° (white nights);
        // half-night exceeds 120 min so twilight caps cleanly at 120 min.
        let white_night = Settings {
            timing: Timing::Sun,
            latitude: Some(61.0),
            longitude: Some(10.75),
            transition_mode: TransitionMode::Twilight,
            ..Settings::default()
        };
        assert_eq!(current(&white_night, solstice).twilight_minutes, Some(120));

        // Polar night has no solar twilight; twilight mode falls back to manual minutes.
        let polar = Settings {
            timing: Timing::Sun,
            latitude: Some(80.0),
            longitude: Some(10.75),
            transition_mode: TransitionMode::Twilight,
            transition_minutes: 30,
            ..Settings::default()
        };
        assert_eq!(current(&polar, nov_noon).twilight_minutes, None);
        let fallback_mid = Utc.with_ymd_and_hms(2026, 11, 27, 17, 45, 0).unwrap();
        assert_eq!(
            current(&polar, fallback_mid).profile,
            polar.day.blend(polar.night, 0.5)
        );
    }

    #[test]
    fn sun_curve_mode_peaks_at_midday_and_holds_night_outside_daylight() {
        let settings = Settings {
            timing: Timing::Fixed,
            day_minute: 8 * 60,
            night_minute: 20 * 60,
            transition_mode: TransitionMode::Curve,
            ..Settings::default()
        };
        let at = |hour, minute| Utc.with_ymd_and_hms(2026, 11, 27, hour, minute, 0).unwrap();
        assert_eq!(current(&settings, at(4, 0)).profile, settings.night);
        assert_eq!(current(&settings, at(8, 0)).profile, settings.night);
        // Midday (14:00) is halfway between 08:00 and 20:00 -> sin(pi/2) = 1.0 -> full day
        let midday = current(&settings, at(14, 0));
        assert_eq!(midday.profile, settings.day);
        assert_eq!(midday.next_change, at(20, 0));
        // One-sixth through day (10:00) -> sin(pi/6) = 0.5 -> exact midpoint
        assert_eq!(
            current(&settings, at(10, 0)).profile,
            settings.night.blend(settings.day, 0.5)
        );
        assert_eq!(current(&settings, at(20, 0)).profile, settings.night);
        assert_eq!(current(&settings, at(22, 0)).profile, settings.night);

        // Midnight-wrapping fixed schedule (20:00 -> 06:00, midpoint 01:00)
        let wrapped = Settings {
            timing: Timing::Fixed,
            day_minute: 20 * 60,
            night_minute: 6 * 60,
            transition_mode: TransitionMode::Curve,
            ..Settings::default()
        };
        assert_eq!(current(&wrapped, at(1, 0)).profile, wrapped.day);
        assert_eq!(current(&wrapped, at(12, 0)).profile, wrapped.night);

        // Cycle preview gives daylight half the preview time
        let preview_end_of_day = preview_minute(&settings, 8.0 * 60.0, 0.5);
        assert!((preview_end_of_day - 20.0 * 60.0).abs() < 1e-6);
    }
}
