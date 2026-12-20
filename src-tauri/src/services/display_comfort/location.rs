use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SolarTimes {
    sunrise: Option<i64>,
    sunset: Option<i64>,
    twilight_minutes: Option<u16>,
}

#[tauri::command(rename = "get-display-solar-times")]
pub fn get_display_solar_times(latitude: f64, longitude: f64) -> Result<SolarTimes, String> {
    let settings = super::Settings {
        latitude: Some(latitude),
        longitude: Some(longitude),
        ..super::Settings::default()
    };
    settings.validate()?;
    let schedule = super::schedule::now(&settings);
    Ok(SolarTimes {
        sunrise: schedule.sunrise.map(|at| at.timestamp_millis()),
        sunset: schedule.sunset.map(|at| at.timestamp_millis()),
        twilight_minutes: schedule.twilight_minutes,
    })
}

#[derive(Serialize)]
pub struct Position {
    latitude: f64,
    longitude: f64,
}

#[tauri::command(rename = "get-precise-display-location")]
pub async fn get_precise_display_location(app: tauri::AppHandle) -> Result<Position, String> {
    #[cfg(windows)]
    {
        use windows::Devices::Geolocation::{
            GeolocationAccessStatus, Geolocator, PositionAccuracy,
        };
        use windows::Foundation::TimeSpan;

        let unavailable = || {
            "Windows couldn’t get your location. Check Location in Windows Settings or enter coordinates.".to_string()
        };
        let (sender, receiver) = tokio::sync::oneshot::channel();
        app.run_on_main_thread(move || {
            let _ = sender.send(Geolocator::RequestAccessAsync());
        })
        .map_err(|_| unavailable())?;
        let request = receiver
            .await
            .map_err(|_| unavailable())?
            .map_err(|_| unavailable())?;
        if request.await.map_err(|_| unavailable())? != GeolocationAccessStatus::Allowed {
            return Err("Allow location access in Windows Settings or enter coordinates.".into());
        }
        let locator = Geolocator::new().map_err(|_| unavailable())?;
        locator
            .SetDesiredAccuracy(PositionAccuracy::High)
            .map_err(|_| unavailable())?;
        let position = locator
            .GetGeopositionAsyncWithAgeAndTimeout(
                TimeSpan { Duration: 0 },
                TimeSpan {
                    Duration: 15 * 10_000_000,
                },
            )
            .map_err(|_| unavailable())?
            .await
            .map_err(|_| unavailable())?;
        let coordinate = position
            .Coordinate()
            .and_then(|value| value.Point())
            .and_then(|point| point.Position())
            .map_err(|_| unavailable())?;
        Ok(Position {
            latitude: coordinate.Latitude,
            longitude: coordinate.Longitude,
        })
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        Err("Precise location is available on Windows.".into())
    }
}
