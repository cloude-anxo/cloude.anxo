// Farmer advice: irrigation, pesticide spraying and extreme-weather warnings for the saved location.
// Returns { level, items: [ { kind, text } ] } or an "all clear" item. Forecast comes from Open-Meteo.
const { fmt, hr12 } = require('./_profiles');
const { j } = require('./_engine');

async function farmAlert(lat, lon, P) {
  const R = await j('https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lon +
    '&timezone=auto&forecast_days=1&hourly=precipitation_probability,precipitation,wind_speed_10m,wind_gusts_10m,weather_code');
  const H = R.hourly || {}, f = fmt(P);
  const off = (R.utc_offset_seconds || 0) * 1000;
  const now = Math.min(23, new Date(Date.now() + off).getUTCHours());   // local hour at the farm
  const at = (k, h) => (H[k] && H[k][h] != null ? H[k][h] : 0);
  const items = []; let level = 'ok';
  const bump = (l) => { if (l === 'warn' || (l === 'watch' && level === 'ok')) level = l; };

  // 1. Rain within 6 hours: irrigation.
  let rainH = -1, wet = 0;
  for (let h = now; h <= Math.min(now + 6, 23); h++) {
    wet += at('precipitation', h);
    if (rainH < 0 && (at('precipitation_probability', h) >= P.rainSoon || at('precipitation', h) >= 1)) rainH = h;
  }
  if (rainH >= 0) {
    items.push({ kind: 'irrigation', text: (rainH <= now ? 'Rain likely right now or very soon' : 'Rain likely from ' + hr12(rainH) + ', within 6 hours') + '. Skip irrigation today.' });
    bump('watch');
  } else {
    items.push({ kind: 'irrigation', text: 'No rain expected in the next 6 hours. Irrigate if the soil is dry.' });
  }

  // 2. Spraying: wind and rain decide the window.
  let windH = -1;
  for (let h = now; h <= 23; h++) if (at('wind_gusts_10m', h) >= 30 || at('wind_speed_10m', h) >= 20) { windH = h; break; }
  if (rainH >= 0) {
    items.push({ kind: 'spray', text: 'Hold off on spraying. Rain would wash it off.' });
  } else if (windH >= 0 && windH - 2 <= now) {
    items.push({ kind: 'spray', text: 'Wind is too strong for spraying ' + (windH <= now ? 'now' : 'from ' + hr12(windH)) + '. Wait for a calmer day.' });
    bump('watch');
  } else if (windH >= 0) {
    items.push({ kind: 'spray', text: 'Strong winds expected after ' + hr12(windH) + '. Finish spraying before ' + hr12(windH - 2) + '.' });
    bump('watch');
  } else {
    items.push({ kind: 'spray', text: 'Calm and dry for the rest of today. Good time to spray.' });
  }

  // 3. Extreme weather for this place.
  const codes = []; for (let h = now; h <= 23; h++) codes.push([h, at('weather_code', h)]);
  const storm = codes.find((c) => c[1] >= 95), hail = codes.find((c) => c[1] === 96 || c[1] === 99);
  let day = 0, hrMax = 0; for (let h = 0; h < 24; h++) { day += at('precipitation', h); hrMax = Math.max(hrMax, at('precipitation', h)); }
  let gMax = 0; for (let h = now; h <= 23; h++) gMax = Math.max(gMax, at('wind_gusts_10m', h));
  if (storm) { items.push({ kind: 'extreme', text: 'Thunderstorm around ' + hr12(storm[0]) + '. Move people, animals and equipment under cover.' }); bump('warn'); }
  if (hail) { items.push({ kind: 'extreme', text: 'Hail possible around ' + hr12(hail[0]) + '. Cover nurseries and young crops if you can.' }); bump('warn'); }
  if (hrMax >= P.heavyHr || day >= P.heavyDay) { items.push({ kind: 'extreme', text: 'Heavy rain (' + f.r(day) + ' today) with flooding risk. Clear drains and move produce off the ground.' }); bump('warn'); }
  if (gMax >= P.gust) { items.push({ kind: 'extreme', text: 'High winds, gusts up to ' + f.s(gMax) + '. Secure sheds, nets and young plants.' }); bump('warn'); }

  return { level, items };
}
module.exports = { farmAlert };
