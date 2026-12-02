'use strict';

const H = 3600000;

/**
 * An Open-Meteo like answer (timeformat=unixtime): `days` days from `start` (local midnight, ms), hourly values from
 * functions of the hour time t (ms); gti = irradiance of the plane (W/m²) or undefined for none.
 */
function answer({ start, days = 2, off = 0, temp = () => 20, gti, code = () => 1, current = true }) {
    const time = [];
    for (let t = start; t < start + days * 24 * H; t += H) {
        time.push(t / 1000);
    }
    const hourly = {
        time,
        temperature_2m: time.map(s => temp(s * 1000)),
        precipitation_probability: time.map(() => 10),
        precipitation: time.map(() => 0.2),
        weather_code: time.map(s => code(s * 1000)),
        is_day: time.map(s => (new Date(s * 1000 + off * 1000).getUTCHours() >= 7 && new Date(s * 1000 + off * 1000).getUTCHours() < 17 ? 1 : 0)),
        wind_speed_10m: time.map(() => 5),
    };
    if (gti) {
        hourly.global_tilted_irradiance = time.map(s => gti(s * 1000));
    }
    const dl = [];
    for (let i = 0; i < days; i++) {
        dl.push(start + i * 24 * H);
    }
    const a = {
        timezone: 'Europe/Vienna',
        utc_offset_seconds: off,
        hourly,
        daily: {
            time: dl.map(t => t / 1000),
            weather_code: dl.map((t, i) => [3, 61, 0, 45, 71, 95, 2][i % 7]),
            temperature_2m_max: dl.map(() => 5.4),
            temperature_2m_min: dl.map(() => -2.6),
            precipitation_sum: dl.map(() => 1.2),
            precipitation_probability_max: dl.map(() => 60),
            snowfall_sum: dl.map(() => 0),
            sunrise: dl.map(t => t / 1000 + 7.5 * 3600),
            sunset: dl.map(t => t / 1000 + 16.25 * 3600),
            sunshine_duration: dl.map(() => 5400),
            wind_speed_10m_max: dl.map(() => 12),
            wind_gusts_10m_max: dl.map(() => 30),
        },
    };
    if (current) {
        a.current = { time: start / 1000 + 10 * 3600, temperature_2m: -3.2, apparent_temperature: -6.4, relative_humidity_2m: 83, weather_code: 45, is_day: 1, wind_speed_10m: 3.8, wind_gusts_10m: 9.4, wind_direction_10m: 229, precipitation: 0, cloud_cover: 100 };
    }
    return a;
}

module.exports = { answer };
