// Morning voice brief. Returns a 30 to 60 second script (about 85 to 135 words) in English, Hindi or Spanish.
//   GET /api/voice?t=<your id>&lang=en|hi|es            -> JSON { text, lang, speechLang, words, seconds }
//   GET /api/voice?t=<your id>&lang=hi&format=text      -> plain text (for a phone shortcut that speaks it)
const cors = require('./_cors');
const { db } = require('./_lib');
const { PROFILES, detectProfile } = require('./_profiles');
const { getContext, clock } = require('./_engine');

const UUID = /^[0-9a-f-]{36}$/i;
const SPEECH = { en: 'en-US', hi: 'hi-IN', es: 'es-ES' };
const WPS = 2.4;                                  // spoken words per second, a calm pace
const MIN_W = 85, MAX_W = 135;                    // keeps the brief between roughly 35 and 56 seconds

const DAYS = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  hi: ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'],
  es: ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
};
const MONTHS = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  hi: ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'],
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
};

const h12 = (h) => (h % 12) || 12;
const mm = (m) => (m ? ':' + String(m).padStart(2, '0') : '');
const TIME = {
  en: (h, m) => h12(h) + mm(m) + ' ' + (h < 12 ? 'AM' : 'PM'),
  hi: (h, m) => (h < 4 ? 'रात' : h < 12 ? 'सुबह' : h < 16 ? 'दोपहर' : h < 20 ? 'शाम' : 'रात') + ' ' + h12(h) + mm(m) + ' बजे',
  es: (h, m) => (h12(h) === 1 ? 'a la 1' : 'a las ' + h12(h)) + mm(m) + ' ' + (h < 12 ? 'de la mañana' : h < 19 ? 'de la tarde' : 'de la noche')
};
const DEG = (lang, P, c) => {
  const us = P.units === 'us', v = Math.round(us ? c * 9 / 5 + 32 : c);
  const u = { en: us ? 'degrees Fahrenheit' : 'degrees Celsius', hi: us ? 'डिग्री फ़ारेनहाइट' : 'डिग्री सेल्सियस', es: us ? 'grados Fahrenheit' : 'grados Celsius' }[lang];
  return v + ' ' + u;
};
const SPD = (lang, P, kmh) => {
  const us = P.units === 'us', v = Math.round(us ? kmh * 0.621371 : kmh);
  const u = { en: us ? 'miles per hour' : 'kilometres per hour', hi: us ? 'मील प्रति घंटा' : 'किलोमीटर प्रति घंटा', es: us ? 'millas por hora' : 'kilómetros por hora' }[lang];
  return v + ' ' + u;
};

const TXT = {
  en: {
    hello: (hr) => (hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening'),
    intro: (g, wd, d, m) => g + '. This is your Cloude weather brief for ' + wd + ', ' + d + ' ' + m + '.',
    temp: (hi, lo) => 'Expect a high of ' + hi + ' and a low of ' + lo + '.',
    storm: (t) => 'Thunderstorms are possible around ' + t + '. Stay indoors when they start.',
    heavy: () => 'Heavy rain is likely today. Avoid low roads and drive slowly.',
    rain: (t) => 'Rain is likely around ' + t + '. Carry an umbrella.',
    heat: (f, t) => 'It will feel like ' + f + ' by ' + t + '. Carry water and avoid the midday sun.',
    cold: () => 'It will feel cold this morning. Wear warm layers.',
    wave: () => 'A cold wave is on the way. Wear layers and cover your head and ears.',
    wind: (s) => 'Strong gusts are expected, up to ' + s + '. Secure loose items.',
    fog: () => 'There is fog this morning. Drive slowly and keep your lights on.',
    uv: (u, t) => 'UV will reach ' + u + ' around ' + t + '. Wear sunscreen.',
    air: ['Air quality is good.', 'Air quality is moderate.', 'Air is unhealthy for sensitive people, so go easy on hard outdoor exercise.',
      'Air is unhealthy. Limit outdoor exercise and consider wearing a mask.', 'Air is very unhealthy. Stay indoors if you can.'],
    trip: (a, b, t) => 'You have a trip from ' + a + ' to ' + b + ' at ' + t + '. Cloude will check the route and message you before you leave.',
    calm: () => 'Nothing unusual in the weather today.',
    fill: ['Drink water regularly through the day.', 'Open Cloude any time for fresh updates.', 'If you travel often, save your trips in Cloude and we will watch the route for you.', 'A good habit: look at the sky before you step out, and carry a light layer just in case.'],
    bye: () => 'Have a calm and safe day.'
  },
  hi: {
    hello: (hr) => (hr < 12 ? 'सुप्रभात' : hr < 17 ? 'नमस्कार' : 'शुभ संध्या'),
    intro: (g, wd, d, m) => g + '। यह आपका Cloude मौसम सारांश है, ' + wd + ', ' + d + ' ' + m + ' के लिए।',
    temp: (hi, lo) => 'आज अधिकतम तापमान ' + hi + ' और न्यूनतम ' + lo + ' रहेगा।',
    storm: (t) => t + ' के आसपास आंधी-तूफ़ान के साथ बिजली गिरने की संभावना है। जब शुरू हो, तो घर के अंदर रहें।',
    heavy: () => 'आज भारी बारिश की संभावना है। निचली सड़कों से बचें और धीरे गाड़ी चलाएँ।',
    rain: (t) => t + ' के आसपास बारिश की संभावना है। छाता साथ रखें।',
    heat: (f, t) => t + ' तक गर्मी ' + f + ' जैसी महसूस होगी। पानी साथ रखें और दोपहर की धूप से बचें।',
    cold: () => 'आज सुबह ठंड महसूस होगी। गर्म कपड़े पहनें।',
    wave: () => 'शीत लहर आ रही है। कई परतों में कपड़े पहनें और सिर और कान ढककर रखें।',
    wind: (s) => 'तेज़ हवा के झोंके चल सकते हैं, ' + s + ' तक। ढीला सामान संभालकर रखें।',
    fog: () => 'आज सुबह कोहरा है। धीरे चलें और गाड़ी की लाइट जलाए रखें।',
    uv: (u, t) => t + ' के आसपास यूवी इंडेक्स ' + u + ' तक पहुँचेगा। सनस्क्रीन लगाएँ।',
    air: ['हवा की गुणवत्ता अच्छी है।', 'हवा की गुणवत्ता सामान्य है।', 'संवेदनशील लोगों के लिए हवा ठीक नहीं है, इसलिए बाहर भारी कसरत से बचें।',
      'हवा खराब है। बाहर कसरत कम करें और मास्क लगाने पर विचार करें।', 'हवा बहुत खराब है। हो सके तो घर के अंदर रहें।'],
    trip: (a, b, t) => 'आपकी ' + a + ' से ' + b + ' की यात्रा ' + t + ' है। निकलने से पहले Cloude रास्ता जाँचकर आपको संदेश भेजेगा।',
    calm: () => 'आज मौसम में कुछ असामान्य नहीं है।',
    fill: ['दिन भर नियमित रूप से पानी पीते रहें।', 'ताज़ा जानकारी के लिए कभी भी Cloude खोलें।', 'अगर आप अक्सर सफ़र करते हैं, तो अपनी यात्राएँ Cloude में सेव करें, हम आपके रास्ते पर नज़र रखेंगे।', 'एक अच्छी आदत: बाहर निकलने से पहले आसमान देख लें और एहतियात के लिए हल्का कपड़ा साथ रखें।'],
    bye: () => 'आपका दिन शांत और सुरक्षित रहे।'
  },
  es: {
    hello: (hr) => (hr < 12 ? 'Buenos días' : hr < 20 ? 'Buenas tardes' : 'Buenas noches'),
    intro: (g, wd, d, m) => g + '. Este es tu resumen del clima de Cloude para el ' + wd + ' ' + d + ' de ' + m + '.',
    temp: (hi, lo) => 'Se espera una máxima de ' + hi + ' y una mínima de ' + lo + '.',
    storm: (t) => 'Hay posibilidad de tormentas eléctricas ' + t + '. Quédate en casa cuando empiecen.',
    heavy: () => 'Se esperan lluvias fuertes hoy. Evita las calles bajas y conduce despacio.',
    rain: (t) => 'Es probable que llueva ' + t + '. Lleva un paraguas.',
    heat: (f, t) => 'La sensación térmica llegará a ' + f + ' ' + t + '. Lleva agua y evita el sol del mediodía.',
    cold: () => 'Hará frío esta mañana. Abrígate bien.',
    wave: () => 'Se acerca una ola de frío. Usa varias capas y cúbrete la cabeza y las orejas.',
    wind: (s) => 'Se esperan ráfagas fuertes de hasta ' + s + '. Asegura los objetos sueltos.',
    fog: () => 'Hay niebla esta mañana. Conduce despacio y mantén las luces encendidas.',
    uv: (u, t) => 'El índice UV llegará a ' + u + ' ' + t + '. Usa protector solar.',
    air: ['La calidad del aire es buena.', 'La calidad del aire es moderada.', 'El aire no es saludable para personas sensibles, así que evita el ejercicio intenso al aire libre.',
      'El aire no es saludable. Limita el ejercicio al aire libre y considera usar mascarilla.', 'El aire es muy poco saludable. Quédate en casa si puedes.'],
    trip: (a, b, t) => 'Tienes un viaje de ' + a + ' a ' + b + ' ' + t + '. Cloude revisará la ruta y te avisará antes de salir.',
    calm: () => 'No hay nada fuera de lo normal en el clima hoy.',
    fill: ['Bebe agua con regularidad durante el día.', 'Abre Cloude cuando quieras para ver novedades.', 'Si viajas seguido, guarda tus viajes en Cloude y vigilaremos la ruta por ti.', 'Un buen hábito: mira el cielo antes de salir y lleva una capa ligera por si acaso.'],
    bye: () => 'Que tengas un día tranquilo y seguro.'
  }
};
// Spanish needs "a las 6 de la tarde" after the verb in some sentences; hi/en use plain time words.
const at = (lang, h, m) => TIME[lang](h, m);
const words = (s) => s.trim().split(/\s+/).filter(Boolean).length;
const nums = (a) => (a || []).filter((v) => v != null);

// Builds the script from the same forecast the app uses. trips = [{from_name, to_name, depart_time}] for today.
function buildScript(P, ctx, k, lang, trips) {
  lang = TXT[lang] ? lang : 'en';
  const T = TXT[lang], H = ctx.W.hourly, D = ctx.W.daily;
  const di = D.time.indexOf(k.today), ti = H.time.indexOf(k.today + 'T00:00');
  if (di < 0 || ti < 0) return null;
  const val = (key, h) => (H[key] || [])[ti + h];
  const from = Math.min(k.hour, 23);
  const parts = [];                                  // {s, rank}: higher rank is dropped first when the brief is too long
  const add = (s, rank) => parts.push({ s, rank });

  const dt = new Date(k.today + 'T00:00:00Z');
  add(T.intro(T.hello(k.hour), DAYS[lang][dt.getUTCDay()], dt.getUTCDate(), MONTHS[lang][dt.getUTCMonth()]), 0);
  add(T.temp(DEG(lang, P, D.temperature_2m_max[di]), DEG(lang, P, D.temperature_2m_min[di])), 0);

  let any = false, rainH = -1, stormH = -1, heavy = 0;
  for (let h = from; h < 24; h++) {
    if (rainH < 0 && val('precipitation_probability', h) >= P.rainSoon && val('precipitation', h) >= 0.2) rainH = h;
    if (stormH < 0 && [95, 96, 99].indexOf(val('weather_code', h)) >= 0) stormH = h;
    heavy = Math.max(heavy, val('precipitation', h) || 0);
  }
  if (stormH >= 0) { add(T.storm(at(lang, stormH)), 1); any = true; }
  if (heavy >= P.heavyHr) { add(T.heavy(), 1); any = true; }
  else if (rainH >= 0) { add(T.rain(at(lang, rainH)), 1); any = true; }

  let hot = { h: from, v: -1e9 };
  for (let h = from; h < 24; h++) { const x = val('apparent_temperature', h); if (x != null && x > hot.v) hot = { h, v: x }; }
  if (hot.v >= P.heat) { add(T.heat(DEG(lang, P, hot.v), at(lang, hot.h)), 2); any = true; }
  const coldMin = Math.min.apply(null, nums(H.apparent_temperature.slice(ti + from, ti + from + 7)).concat([99]));
  if (P.cold != null && coldMin <= P.cold) { add(T.cold(), 3); any = true; }
  const tMin = Math.min.apply(null, nums(H.temperature_2m.slice(ti + from, ti + from + 7)).concat([99]));
  if (P.coldWave != null && tMin <= P.coldWave) { add(T.wave(), 2); any = true; }
  const gust = Math.max.apply(null, nums(H.wind_gusts_10m.slice(ti + from, ti + 24)).concat([0]));
  if (gust >= P.gust) { add(T.wind(SPD(lang, P, gust)), 2); any = true; }
  const vis = Math.min.apply(null, nums(H.visibility.slice(ti + from, ti + from + 5)).concat([99999]));
  if (vis < P.fog) { add(T.fog(), 1); any = true; }

  const c = ctx.A && ctx.A.current;
  if (c) {
    let lv = null;
    if (P.air === 'us' && c.us_aqi != null) lv = c.us_aqi <= 50 ? 0 : c.us_aqi <= 100 ? 1 : c.us_aqi <= 150 ? 2 : c.us_aqi <= 200 ? 3 : 4;
    else if (P.air === 'in' && c.pm2_5 != null) lv = c.pm2_5 <= 30 ? 0 : c.pm2_5 <= 90 ? 1 : c.pm2_5 <= 120 ? 2 : c.pm2_5 <= 250 ? 3 : 4;
    if (lv != null) { add(T.air[lv], lv >= 2 ? 1 : 4); if (lv >= 2) any = true; }
  }
  let uvP = { h: 0, v: -1 };
  for (let h = 0; h < 24; h++) { const x = val('uv_index', h); if (x != null && x > uvP.v) uvP = { h, v: x }; }
  if (uvP.v >= 3) add(T.uv(Math.round(uvP.v), at(lang, uvP.h)), 5);

  (trips || []).slice(0, 2).forEach((t) => add(T.trip(String(t.from_name || '').split(',')[0], String(t.to_name || '').split(',')[0], at(lang, parseInt(String(t.depart_time).slice(0, 2), 10), parseInt(String(t.depart_time).slice(3, 5), 10) || 0)), 3));
  if (!any) add(T.calm(), 2);

  // Fit between MIN_W and MAX_W words: drop the least important parts when long, add friendly lines when short.
  const total = () => parts.reduce((n, p) => n + words(p.s), 0) + words(T.bye());
  while (total() > MAX_W) {
    let ix = -1, best = 0;
    parts.forEach((p, i) => { if (p.rank > best) { best = p.rank; ix = i; } });
    if (ix < 0) break; parts.splice(ix, 1);
  }
  T.fill.forEach((f) => { if (total() < MIN_W) add(f, 6); });
  const text = parts.map((p) => p.s).concat([T.bye()]).join(' ');
  const w = words(text);
  return { text, lang, speechLang: SPEECH[lang], words: w, seconds: Math.round(w / WPS) };
}

module.exports = async (req, res) => {
  if (cors(req, res)) return;
  if (req.method !== 'GET') return res.status(405).end();
  res.setHeader('Cache-Control', 'no-store');
  try {
    const q = req.query || {};
    if (!UUID.test(q.t || '')) return res.status(400).json({ error: 'bad link' });
    const lang = TXT[q.lang] ? q.lang : 'en';
    const rows = await db('subscriptions?select=id,lat,lon&id=eq.' + q.t);
    const me = rows && rows[0];
    if (!me || me.lat == null) return res.status(404).json({ error: 'not_subscribed' });
    const P = PROFILES[detectProfile(me.lat, me.lon)];
    const r2 = (x) => Math.round(x * 100) / 100;
    const ctx = await getContext(r2(me.lat), r2(me.lon), P);
    const k = clock(ctx.W);
    const trips = ((await db('trips?select=from_name,to_name,depart_time,days,paused&sub_id=eq.' + me.id).catch(() => [])) || [])
      .filter((t) => !t.paused && (t.days || []).indexOf(k.dow) >= 0)
      .sort((a, b) => String(a.depart_time).localeCompare(String(b.depart_time)));
    const out = buildScript(P, ctx, k, lang, trips);
    if (!out) return res.status(502).json({ error: 'forecast unavailable' });
    if (q.format === 'text') { res.setHeader('Content-Type', 'text/plain; charset=utf-8'); return res.status(200).send(out.text); }
    res.json(out);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'server error' });
  }
};
module.exports.buildScript = buildScript;
