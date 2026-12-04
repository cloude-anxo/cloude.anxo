// Trip alerts. Checks the weather at 5 points along a straight line from start to end,
// for the departure hour and the next 2 hours, and writes ONE short message (or nothing).
// NEW: says what to DO (leave earlier, wait for it to ease, go a different way).
// Route suggestions are ESTIMATES from weather along a rough straight-line path, not live traffic or road data.
const { fmt, hr12 } = require('./_profiles');
const { j } = require('./_engine');

const EXPOSED = ['twowheeler', 'cycling', 'walking'];
const short = (n) => String(n || '').split(',')[0].trim();
const flat = (arr, key) => arr.reduce((a, s) => a.concat(s[key]), []);
const max = (a, d) => (a.length ? Math.max.apply(null, a) : d);
const min = (a, d) => (a.length ? Math.min.apply(null, a) : d);
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const KEYS = ['apparent_temperature', 'precipitation', 'weather_code', 'wind_gusts_10m', 'visibility'];

// Whole-day hour-by-hour worst value across the route points (index = local hour).
const hourly = (R, key, worst) => {
  const out = [];
  for (let h = 0; h < 24; h++) {
    const v = R.map((r) => (r.hourly[key] || [])[h]).filter((x) => x != null);
    out.push(v.length ? (worst === 'min' ? Math.min.apply(null, v) : Math.max.apply(null, v)) : (worst === 'min' ? 99999 : 0));
  }
  return out;
};

const km = (a, b, c, d) => {
  const r = Math.PI / 180, x = (c - a) * r, y = (d - b) * r * Math.cos(((a + c) / 2) * r);
  return Math.sqrt(x * x + y * y) * 6371;
};

// Places in the Bay Area a trip could sensibly be routed through instead.
const BAY_VIAS = [
  { name: 'Oakland', lat: 37.80, lon: -122.27 },
  { name: 'San Mateo', lat: 37.56, lon: -122.32 },
  { name: 'San Jose', lat: 37.34, lon: -121.89 },
  { name: 'Walnut Creek', lat: 37.91, lon: -122.06 }
];

const wx = async (lats, lons, hh) => {
  let R = await j('https://api.open-meteo.com/v1/forecast?latitude=' + lats.join(',') + '&longitude=' + lons.join(',') +
    '&timezone=auto&forecast_days=1&hourly=precipitation,wind_gusts_10m,visibility');
  if (!Array.isArray(R)) R = [R];
  return R.map((r) => ({
    vis: min((r.hourly.visibility || []).slice(hh, hh + 3).filter((v) => v != null), 99999),
    rain: max((r.hourly.precipitation || []).slice(hh, hh + 3).filter((v) => v != null), 0),
    gust: max((r.hourly.wind_gusts_10m || []).slice(hh, hh + 3).filter((v) => v != null), 0)
  }));
};

// Lower = nicer. Fog counts most, then rain, then wind.
const risk = (pts, P) => pts.reduce((s, p) => s + (p.vis < P.fog ? 3 : 0) + Math.min(p.rain, 10) + (p.gust >= P.gust ? 2 : p.gust / P.gust), 0) / Math.max(pts.length, 1);

async function betterWay(t, P, hh, directPts, A, B) {
  const direct = km(t.from_lat, t.from_lon, t.to_lat, t.to_lon);
  const cands = BAY_VIAS.filter((v) =>
    km(t.from_lat, t.from_lon, v.lat, v.lon) > 8 && km(t.to_lat, t.to_lon, v.lat, v.lon) > 8 &&
    km(t.from_lat, t.from_lon, v.lat, v.lon) + km(v.lat, v.lon, t.to_lat, t.to_lon) <= direct * 1.8).slice(0, 3);
  if (!cands.length) return null;
  const la = [], lo = [];
  cands.forEach((v) => {
    [[t.from_lat, t.from_lon, v.lat, v.lon], [v.lat, v.lon, v.lat, v.lon], [v.lat, v.lon, t.to_lat, t.to_lon]].forEach((s, i) => {
      la.push(i === 1 ? v.lat : ((s[0] + s[2]) / 2).toFixed(3)); lo.push(i === 1 ? v.lon : ((s[1] + s[3]) / 2).toFixed(3));
    });
  });
  const pts = await wx(la, lo, hh);
  const base = risk(directPts, P);
  let best = null;
  cands.forEach((v, i) => {
    const sc = risk(pts.slice(i * 3, i * 3 + 3), P);
    if (!best || sc < best.sc) best = { v, sc };
  });
  if (!best || base <= 0 || best.sc > base * 0.6) return null;          // only if clearly better
  const why = directPts.some((p) => p.vis < P.fog) ? 'less fog' : directPts.some((p) => p.rain >= 1) ? 'less rain' : 'calmer wind';
  return 'Try ' + B + ' via ' + best.v.name + ' instead of the direct way: ' + why + ' (estimate, may take longer).';
}

async function tripAlert(t, P) {
  const la = [], lo = [];
  for (let i = 0; i < 5; i++) {
    const x = i / 4;
    la.push((t.from_lat + (t.to_lat - t.from_lat) * x).toFixed(3));
    lo.push((t.from_lon + (t.to_lon - t.from_lon) * x).toFixed(3));
  }
  let R = await j('https://api.open-meteo.com/v1/forecast?latitude=' + la.join(',') + '&longitude=' + lo.join(',') +
    '&timezone=auto&forecast_days=1&hourly=apparent_temperature,precipitation,weather_code,wind_gusts_10m,visibility');
  if (!Array.isArray(R)) R = [R];
  const hh = parseInt(String(t.depart_time).slice(0, 2), 10);
  const S = R.map((r) => KEYS.reduce((o, key) => { o[key] = (r.hourly[key] || []).slice(hh, hh + 3).filter((v) => v != null); return o; }, {}));
  const first = S[0], last = S[S.length - 1];
  const rainH = hourly(R, 'precipitation'), visH = hourly(R, 'visibility', 'min');

  const f = fmt(P), A = short(t.from_name), B = short(t.to_name), modes = t.modes || [];
  const exposed = modes.some((m) => EXPOSED.indexOf(m) >= 0);
  const drive = modes.indexOf('driving') >= 0 || modes.indexOf('twowheeler') >= 0;
  const vis = min(flat(S, 'visibility'), 99999);
  const gust = max(flat(S, 'wind_gusts_10m'), 0);
  const rain = max(flat(S, 'precipitation'), 0);
  const feels = max(flat(S, 'apparent_temperature'), 0);
  const storm = flat(S, 'weather_code').some((c) => c === 95 || c === 96 || c === 99);
  const dGust = max(last.wind_gusts_10m, 0) - max(first.wind_gusts_10m, 0);
  const dTemp = avg(last.apparent_temperature) - avg(first.apparent_temperature);

  const issues = [], tips = [];
  let level = 'watch';
  if (storm) { level = 'warn'; issues.push('Thunderstorm on your route. ' + (modes.indexOf('transit') >= 0 && !drive && !exposed ? 'Expect delays.' : 'Delay the trip if you can.')); }
  if (vis < P.fog) {
    issues.push((P.id === 'india' ? 'Dense fog' : 'Fog') + ' on your trip, visibility ' + f.v(vis) + '. ' +
      (drive ? 'Drive slowly and use fog lights.' : exposed ? 'Wear bright clothes and stay visible.' : 'Expect delays.'));
    for (let h = hh + 1; h <= Math.min(hh + 5, 23); h++) if (visH[h] >= P.fog * 2) { tips.push('Fog clears around ' + hr12(h) + '. Leaving then is clearer.'); break; }
  }
  if (rain >= P.heavyHr) {
    if (level !== 'warn') level = 'warn';
    issues.push('Heavy rain on your route. ' + (drive ? 'Slow down and avoid flooded roads.' : exposed ? 'Wait it out if you can.' : 'Expect delays and carry an umbrella.'));
    for (let h = hh + 1; h <= Math.min(hh + 6, 23); h++) if (rainH[h] < 1) { tips.push('It eases around ' + hr12(h) + '. Leaving then is drier.'); break; }
  } else if (rain >= 1) {
    issues.push('Rain on your route. ' + (exposed ? 'Carry rain gear.' : 'Carry an umbrella.'));
  }
  // Rain that has not started yet: tell them when to leave.
  if (rain < 1 && !storm) {
    for (let h = hh + 1; h <= Math.min(hh + 8, 23); h++) {
      if (rainH[h] >= 1) {
        tips.push(h === hh + 1 ? 'Rain starts around ' + hr12(h) + '. Leave 20 minutes earlier to stay ahead of it.'
                               : 'Rain likely from ' + hr12(h) + '. Plan to be done or home before then.');
        break;
      }
    }
  }
  if (gust >= (exposed ? P.gust * 0.75 : P.gust)) {
    issues.push('Strong gusts on your route, up to ' + f.s(gust) + '. ' + (exposed ? 'Take extra care.' : 'Grip the wheel and watch for debris.'));
  } else if (dGust >= 20 && max(last.wind_gusts_10m, 0) >= 30) {
    issues.push(B + ' is windier than ' + A + ' today, gusts up to ' + f.s(max(last.wind_gusts_10m, 0)) + '. Carry a jacket.');
  }
  if (dTemp <= -6) issues.push(B + ' is about ' + f.d(-dTemp) + ' colder than ' + A + '. Carry a jacket.');
  else if (dTemp >= 8) issues.push(B + ' is about ' + f.d(dTemp) + ' hotter than ' + A + '. Carry water.');
  if (exposed && feels >= P.heat) {
    issues.push('Hot on your route (feels like ' + f.t(feels) + '). Carry water.');
    if (hh >= 11 && hh <= 16) tips.push('If you can, travel before 10am or after 5pm.');
  }

  // A better way to go (Bay Area only, when the direct way has fog, rain or strong wind).
  if (P.id === 'bay' && (drive || modes.indexOf('transit') >= 0) && (vis < P.fog || rain >= 1 || gust >= P.gust)) {
    try {
      const pts = R.map((r) => ({
        vis: min((r.hourly.visibility || []).slice(hh, hh + 3).filter((v) => v != null), 99999),
        rain: max((r.hourly.precipitation || []).slice(hh, hh + 3).filter((v) => v != null), 0),
        gust: max((r.hourly.wind_gusts_10m || []).slice(hh, hh + 3).filter((v) => v != null), 0)
      }));
      const alt = await betterWay(t, P, hh, pts, A, B);
      if (alt) tips.unshift(alt);
    } catch (e) { console.error('route check failed', e && e.message); }
  }

  if (!issues.length && !tips.length) {
    const allTemps = flat(S, 'apparent_temperature');
    const temp = allTemps.length ? f.t(avg(allTemps)) : null;
    const dry = rain < 0.2 ? 'no rain' : 'only light rain';
    const wish = modes.indexOf('transit') >= 0 && !drive && !exposed ? 'Have a smooth trip.' : 'Have a safe trip.';
    return {
      title: 'All set for your ' + A + ' to ' + B + ' trip',
      body: 'Weather looks good on your way' + (temp ? ': about ' + temp + ', ' + dry : ', ' + dry) + ', no strong wind or fog. ' + wish,
      ok: true, level: 'ok'
    };
  }
  const body = issues.slice(0, 1).concat(tips.slice(0, 2)).concat(issues.length ? issues.slice(1, 2) : []).join(' ');
  return { title: A + ' to ' + B + ' trip', body, ok: false, level };
}

module.exports = { tripAlert };
