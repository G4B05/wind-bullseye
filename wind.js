// Pure forecast logic: no DOM, no network. All speeds are m/s, all times are unix seconds.
export const HOUR = 3600;

// Width in hours of each ring, centre outwards. Totals 48. Fine detail first, then longer blocks.
export const HOURS = 48;

export const UNITS = {
  mph: { label: 'mph', k: 2.236936 },
  kmh: { label: 'km/h', k: 3.6 },
  kn: { label: 'kn', k: 1.943844 },
  ms: { label: 'm/s', k: 1 },
};
export const conv = (v, unit) => Math.round(v * UNITS[unit].k);

// Beaufort scale: lowest whole number of each force from 1 to 12, in each unit.
const BEAUFORT = {
  mph: [1, 4, 8, 13, 19, 25, 32, 39, 47, 55, 64, 73],
  kmh: [2, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118],
  kn: [1, 4, 7, 11, 17, 22, 28, 34, 41, 48, 56, 64],
  ms: [1, 2, 3, 6, 8, 11, 14, 17, 21, 25, 29, 33],
};
const FORCE_NAMES = ['Calm', 'Light air', 'Light breeze', 'Gentle breeze', 'Moderate breeze', 'Fresh breeze', 'Strong breeze',
  'Near gale', 'Gale', 'Strong gale', 'Storm', 'Violent storm', 'Hurricane force'];

// The six colors: first Beaufort force of each, and what the group is called.
const STEP_FORCES = [0, 4, 6, 8, 10, 12];
export const STEP_NAMES = ['Calm to gentle breeze', 'Moderate to fresh breeze', 'Strong breeze to near gale',
  'Gale to strong gale', 'Storm to violent storm', 'Hurricane force'];
export const stepEdges = unit => STEP_FORCES.map(f => (f ? BEAUFORT[unit][f - 1] : 0));

// Classified by the rounded number on screen, so color, name and number always agree.
export const forceOf = (v, unit) => BEAUFORT[unit].filter(t => conv(v, unit) >= t).length;
export const forceName = (v, unit) => FORCE_NAMES[forceOf(v, unit)];
export const stepOf = (v, unit) => STEP_FORCES.filter(f => forceOf(v, unit) >= f).length - 1;

const NAMES = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compass = d => NAMES[Math.round((((d % 360) + 360) % 360) / 22.5) % 16];

const norm = d => ((d % 360) + 360) % 360;

// Speed-weighted mean direction and scatter, so near-calm hours barely count.
// `scatter` is the circular standard deviation in degrees.
export function directionStats(samples) {
  let x = 0, y = 0, total = 0;
  for (const s of samples) {
    const w = Math.max(s.speed, 0.01), r = s.dir * Math.PI / 180;
    x += w * Math.sin(r); y += w * Math.cos(r); total += w;
  }
  const steadiness = Math.min(1, Math.hypot(x, y) / total);
  return {
    mean: norm(Math.atan2(x, y) * 180 / Math.PI),
    scatter: Math.sqrt(-2 * Math.log(Math.max(steadiness, 1e-6))) * 180 / Math.PI,
    variable: steadiness < 0.6,
  };
}

// Highest gust per hour across every model that has a value, falling back to the main forecast.
export function highestGusts(main, others) {
  const series = Object.entries(others).filter(([k, v]) => k.startsWith('wind_gusts_10m') && v.some(x => x != null)).map(e => e[1]);
  const index = new Map(others.time.map((t, i) => [t, i]));
  return {
    models: series.length,
    series: series.map(s => main.time.map(t => s[index.get(t)] ?? null)), // each model on the main time axis
    values: main.time.map((t, i) => {
      const j = index.get(t), all = [main.wind_gusts_10m[i], ...(j === undefined ? [] : series.map(s => s[j]))].filter(x => x != null);
      return all.length ? Math.max(...all) : null;
    }),
  };
}

// ---------- usual direction of strong wind ----------
// Gusts from here on count as strong: 25 mph once rounded.
export const STRONG = 11;
const turn = (a, b) => Math.abs(((a - b + 540) % 360) - 180); // smallest angle between two directions

// The same 61 days around today's date in each of the past ten years, as [first, last] dates.
export function pastWindows(now, years = 10) {
  const date = d => d.toISOString().slice(0, 10);
  return Array.from({ length: years }, (_, i) => [-30, 30].map(days => {
    const d = new Date(now * 1000); d.setUTCFullYear(d.getUTCFullYear() - i - 1); d.setUTCDate(d.getUTCDate() + days);
    return date(d);
  }));
}

// Directions most strong wind comes from: { arcs: [{ from, width }], share, hist }, with an empty list
// of arcs when there is too little strong wind to tell, or when it comes from everywhere.
export function usualDirections(windows) {
  const hist = Array(36).fill(0), days = new Set();
  let n = 0;
  for (const h of windows) h.time.forEach((t, i) => {
    const g = h.wind_gusts_10m[i], a = h.wind_direction_10m[i];
    if (g == null || a == null || g < STRONG) return;
    hist[Math.floor(a / 10) % 36]++; n++; days.add(Math.floor(t / 86400));
  });
  const none = { arcs: [], share: 0, hist, n };
  if (n < 60 || days.size < 10) return none;
  // Take the most common 10 degree steps, lightly smoothed, until they hold 80 percent of the hours.
  const smooth = hist.map((v, i) => hist[(i + 35) % 36] + 2 * v + hist[(i + 1) % 36]);
  const on = Array(36).fill(false);
  let held = 0;
  for (const i of smooth.map((_, i) => i).sort((a, b) => smooth[b] - smooth[a])) {
    if (held >= 0.8 * n) break;
    on[i] = true; held += hist[i];
  }
  // Close gaps of up to 20 degrees, then drop slivers.
  const closed = on.map((v, i) => v || (on[(i + 35) % 36] && (on[(i + 1) % 36] || on[(i + 2) % 36])) || (on[(i + 1) % 36] && on[(i + 34) % 36]));
  if (closed.every(Boolean)) return none;
  const arcs = [];
  closed.forEach((v, i) => {
    if (!v || closed[(i + 35) % 36]) return;
    let w = 1; while (closed[(i + w) % 36]) w++;
    let hours = 0; for (let k = 0; k < w; k++) hours += hist[(i + k) % 36];
    if (w >= 2 && hours >= 0.1 * n) arcs.push({ from: i * 10, width: w * 10, hours });
  });
  if (!arcs.length || arcs.reduce((s, a) => s + a.width, 0) > 140) return none; // wider than that says little
  arcs.sort((a, b) => b.hours - a.hours);
  return { arcs: arcs.map(({ from, width }) => ({ from, width })), share: arcs.reduce((s, a) => s + a.hours, 0) / n, hist, n };
}

// Clearly outside every usual arc, with some slack because neither side is exact to the degree.
export const isUnusual = (usual, dir) => usual.arcs.length > 0 && usual.arcs.every(a => turn(dir, a.from + a.width / 2) > a.width / 2 + 15);

export const arcName = a => [...new Set([compass(a.from + 5), compass(a.from + a.width - 5)])].join(' to ');

// The archive's "previous day N" is the forecast made at least N days before each HOUR, not N days
// before today: for hours over a day ahead, day 1 is simply the latest forecast. Going further back
// for later hours keeps every comparison with a forecast made 12 to 36 hours ago.
export const archiveDay = leadHours => (leadHours <= 12 ? 1 : leadHours <= 36 ? 2 : 3);

// Highest gust per hour, now and about a day ago, counting only models that have both.
export function pairGusts(h, now) {
  const models = Object.keys(h).filter(k => k.startsWith('wind_gusts_10m_previous_day1')).map(k => k.slice('wind_gusts_10m_previous_day1'.length));
  const out = { time: [], now: [], before: [] };
  h.time.forEach((t, i) => {
    const lead = (t - now) / HOUR;
    if (lead < -1 || lead > 72) return;
    const pairs = models.map(m => [h['wind_gusts_10m' + m]?.[i], h[`wind_gusts_10m_previous_day${archiveDay(lead)}${m}`]?.[i]])
      .filter(([a, b]) => a != null && b != null);
    if (!pairs.length) return;
    out.time.push(t);
    out.now.push(Math.max(...pairs.map(p => p[0])));
    out.before.push(Math.max(...pairs.map(p => p[1])));
  });
  return out;
}

// Change in a ring's max gust in m/s, or null when too few hours can be compared.
export function gustChange(trend, band) {
  const at = (trend?.time || []).map((t, i) => i).filter(i => trend.time[i] > band.start && trend.time[i] <= band.end);
  if (at.length < band.hours * 0.75) return null;
  return Math.max(...at.map(i => trend.now[i])) - Math.max(...at.map(i => trend.before[i]));
}
// Smaller changes are ordinary forecast noise and stay unmentioned: 5 mph.
export const NOTABLE_CHANGE = 2.2;

// The next 48 hours cut into the parts of the day people think in: morning from 6, afternoon from noon,
// night from 6 PM. After the third part a day is one piece, so there are five or six. Pieces too short to
// matter join their neighbor. Returns the length of each in hours; `hourOf` gives the local hour of a time.
export function dayParts(start, hourOf) {
  const parts = [];
  for (let at = 0, n; at < HOURS; at += n) {
    const isCut = h => h === 6 || h === 18 || (h === 12 && parts.length < 3);
    n = 1;
    while (at + n < HOURS && !isCut(hourOf(start + (at + n) * HOUR))) n++;
    parts.push(n);
  }
  if (parts[0] < 2) parts.splice(0, 2, parts[0] + parts[1]);
  if (parts.at(-1) < 3) parts.splice(-2, 2, parts.at(-2) + parts.at(-1));
  return parts;
}
export const isNight = hour => hour >= 18 || hour < 6;
// "Tonight", "Tue afternoon". `dayOf` counts local days, `weekday` names the day of a time.
export function partName({ start, end }, now, hourOf, dayOf, weekday) {
  const mid = (start + end) / 2, hours = (end - start) / HOUR, from = hourOf(start);
  if (isNight(hourOf(mid))) { // a night belongs to the evening it begins with
    const eve = mid - 6.5 * HOUR, days = dayOf(eve) - dayOf(now);
    return days < 0 ? 'Overnight' : days === 0 ? 'Tonight' : `${weekday(eve)} night`;
  }
  const today = dayOf(mid) === dayOf(now), part = from < 12 && from + hours <= 13 ? 'morning' : from >= 10 ? 'afternoon' : 'day';
  return today ? (part === 'day' ? 'Today' : `This ${part}`) : `${weekday(mid)} ${part}`;
}
const utcHour = t => Math.floor(t / HOUR) % 24;

// Turn hourly arrays into rings starting at the current hour. Rings the data cannot fill are dropped.
export function buildBands(hourly, now, hourOf = utcHour) {
  const start = Math.floor(now / HOUR) * HOUR;
  const index = new Map(hourly.time.map((t, i) => [t, i]));
  const bands = [];
  let offset = 0;
  for (const hours of dayParts(start, hourOf)) {
    const samples = [];
    for (let h = 0; h <= hours; h++) {
      const i = index.get(start + (offset + h) * HOUR);
      if (i === undefined) return bands;
      const s = { speed: hourly.wind_speed_10m[i], dir: hourly.wind_direction_10m[i], local: hourly.wind_gusts_10m[i] };
      s.gust = hourly.gust_high?.[i] ?? s.local;
      if (s.speed == null || s.dir == null || s.gust == null) return bands;
      samples.push(s);
    }
    const avg = samples.reduce((a, s) => a + s.speed, 0) / samples.length;
    // Each hourly gust is the maximum over the hour BEFORE its timestamp, so skip the first.
    const gust = Math.max(avg, ...samples.slice(1).map(s => s.gust));
    const localGust = Math.max(avg, ...samples.slice(1).map(s => s.local ?? 0));
    // Each model's own max gust; a model with missing hours could look too calm, so it is left out.
    const from = start + offset * HOUR;
    const models = (hourly.gust_models || []).map(s => Array.from({ length: hours }, (_, h) => s[index.get(from + (h + 1) * HOUR)]))
      .filter(v => v.every(x => x != null)).map(v => Math.max(...v)).sort((a, b) => a - b);
    bands.push({
      offset, hours, start: start + offset * HOUR, end: start + (offset + hours) * HOUR,
      avg, gust, localGust, models, ...directionStats(samples),
    });
    offset += hours;
  }
  return bands;
}

// The middle of the models: a typical expectation, where the highest is the worst case.
export function median(sorted) {
  const n = sorted.length;
  return n ? (sorted[(n - 1) >> 1] + sorted[n >> 1]) / 2 : null;
}
export const likelyGust = b => (b.models.length > 2 ? Math.max(b.avg, median(b.models)) : null);

// Gusts hour by hour over the dial's 48 hours. Each entry covers `start` to one hour later.
export function hourlyGusts(hourly, now) {
  const first = Math.floor(now / HOUR) * HOUR, total = HOURS;
  const index = new Map(hourly.time.map((t, i) => [t, i])), out = [];
  for (let h = 1; h <= total; h++) {
    const i = index.get(first + h * HOUR);
    const high = i === undefined ? null : hourly.gust_high?.[i] ?? hourly.wind_gusts_10m[i];
    if (high == null) break;
    const all = (hourly.gust_models || []).map(s => s[i]).filter(x => x != null).sort((a, b) => a - b);
    out.push({ start: first + (h - 1) * HOUR, high, likely: all.length > 2 ? median(all) : null });
  }
  return out;
}

// ---------- measured wind ----------
export function distanceKm(aLat, aLon, bLat, bLon) {
  const r = Math.PI / 180, x = (bLon - aLon) * r * Math.cos((aLat + bLat) / 2 * r), y = (bLat - aLat) * r;
  return Math.hypot(x, y) * 6371;
}
// A station this close may speak for the place itself; a farther one is only shown by name.
export const NEAR_KM = 10;
const FAR_KM = 40, OLDEST = 90 * 60;
const METERS_PER_SECOND = { 'wmoUnit:km_h-1': 1 / 3.6, 'wmoUnit:m_s-1': 1 };

export const nearbyStations = (geojson, lat, lon) => geojson.features
  .map(f => ({ id: f.properties.stationIdentifier, name: f.properties.name, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], km: distanceKm(lat, lon, f.geometry.coordinates[1], f.geometry.coordinates[0]) }))
  .filter(s => s.km <= FAR_KM).sort((a, b) => a.km - b.km).slice(0, 6);

// One reading in m/s. Values rejected by quality control are left out.
function readObservation(o) {
  const p = o?.properties || {}, time = Date.parse(p.timestamp) / 1000;
  const read = q => (q?.value == null || /[XQ]/.test(q.qualityControl || '') || !METERS_PER_SECOND[q.unitCode] ? null : q.value * METERS_PER_SECOND[q.unitCode]);
  const speed = read(p.windSpeed);
  return { time, speed, gust: read(p.windGust), dir: speed > 0 ? p.windDirection?.value ?? null : null };
}
// The current reading, or null when it is old or has no wind.
export function parseObservation(o, now) {
  const r = readObservation(o);
  return r.speed === null || !(now - r.time <= OLDEST) || r.time > now + 600 ? null : r;
}

// ---------- how good was the forecast ----------
const DAY = 24 * HOUR;
export const CHECK_DAYS = 6; // the weather service keeps about a week of readings
// Starts of the past full days, oldest first. `midnight` is any local midnight of the place.
export function pastDays(midnight, now) {
  const today = midnight + Math.floor((now - midnight) / DAY) * DAY;
  return Array.from({ length: CHECK_DAYS }, (_, i) => today - (CHECK_DAYS - i) * DAY);
}
// A station's day: its strongest gust and wind in m/s, or null when too many hours are missing.
// Many stations report a gust only when it is gusty, so `gust` can be null on a complete day.
export function measuredDay(geojson, start) {
  const all = (geojson.features || []).map(readObservation).filter(r => r.time > start && r.time <= start + DAY && (r.speed !== null || r.gust !== null));
  if (new Set(all.map(r => Math.floor((r.time - start) / HOUR))).size < 18) return null;
  const top = k => { const v = all.map(r => r[k]).filter(x => x !== null); return v.length ? Math.max(...v) : null; };
  return { gust: top('gust') || null, speed: top('speed') ?? 0 };
}
// A sensor that never moves for days is broken, not calm.
export const isDead = days => { const d = days.filter(Boolean); return d.length >= 3 && d.every(x => !x.gust && !x.speed); };

// What the forecasts made about a day earlier said for one day: the middle and the highest model.
export function forecastDay(hourly, start) {
  const at = hourly.time.map((t, i) => i).filter(i => hourly.time[i] > start && hourly.time[i] <= start + DAY);
  const peaks = Object.keys(hourly).filter(k => k.startsWith('wind_gusts_10m_previous_day1'))
    .map(k => at.map(i => hourly[k][i]).filter(x => x != null)).filter(v => v.length >= 20).map(v => Math.max(...v)).sort((a, b) => a - b);
  return peaks.length < 3 ? null : { likely: median(peaks), worst: peaks.at(-1) };
}
// Only days with a measured gust count, and fewer than three of them prove nothing.
// `shown` rounds a speed the way the table does, so the count always matches the numbers on screen.
export function verdict(days, shown = x => x) {
  const d = days.filter(x => x.gust !== null);
  if (d.length < 3) return null;
  return { days: d.length, above: d.filter(x => shown(x.gust) > shown(x.worst)).length, bias: median(d.map(x => x.gust - x.likely).sort((a, b) => a - b)) };
}
export const isCurrent = (obs, now) => Number.isFinite(obs?.speed) && now - obs.time <= OLDEST;

// Do the models agree on a ring's max gust? 'lone' = one stands far above the rest, 'wide' = 15 mph or
// more apart, 'close' = within 8 mph, 'some' = in between.
export function agreement(models) {
  if (models.length < 3) return null;
  const top = models.at(-1), next = models.at(-2);
  if (top - next >= 3.5) return 'lone';
  const apart = top - models[0];
  return apart >= 6.7 ? 'wide' : apart < 3.6 ? 'close' : 'some';
}

// ---------- the answer in words ----------
// 0 nothing strong, 1 strong gusts possible, 2 strong, 3 gale force, 4 storm force. By the likely gust,
// so one pessimistic model alone can only make strong gusts "possible".
export function outlook(likely, worst) {
  const g = likely ?? worst;
  return g >= 24.5 ? 4 : g >= 17.2 ? 3 : g >= STRONG ? 2 : worst >= STRONG ? 1 : 0;
}
// When, in words. Hours are local to the place, `days` is the number of midnights in between.
export function whenWords(nowHour, days, hour, weekday) {
  if (days === 0 && hour <= nowHour) return 'right now';
  if (hour < 5) return days === 0 ? 'early this morning' : days === 1 ? 'overnight' : `early ${weekday}`;
  const part = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 21 ? 'evening' : 'night';
  if (days === 0) return part === 'night' ? 'tonight' : `this ${part}`;
  return `${days === 1 ? 'tomorrow' : weekday} ${part}`;
}
// The headline. `hours` come from hourlyGusts, `peak` is { start, force } of the strongest period, and
// `say` turns a time into words. It names when gusts first reach the top strength and when they return to
// it, before or after the peak: a reader who only hears about Thursday would think tonight is fine.
const FORCE = ['', 'Strong gusts possible', 'Strong gusts', 'Very strong gusts', 'Storm-force gusts'];
export function headline(hours, peak, now, say) {
  // The peak's strength comes from its whole period, so its own hour counts as reaching it.
  const level = h => Math.max(outlook(h.likely, h.high), h.start === peak.start ? peak.force : 0);
  const force = Math.max(...hours.map(level)), peakHigh = Math.max(...hours.map(h => h.high));
  // 5% short of a strength counts as reaching it: 54 mph must not go unmentioned because the peak is 55.
  const near = h => level(h) >= force || outlook(h.likely && h.likely * 1.05, h.high * 1.05) >= force;
  // Spells at that strength. A new one starts only after more than two hours below it and a real drop.
  const spells = [];
  let low = Infinity;
  for (const h of hours) {
    if (!near(h)) { low = Math.min(low, h.high); continue; }
    const last = spells.at(-1);
    if (last && (h.start - last.at(-1).start <= 3 * HOUR || low >= peakHigh * 0.75)) last.push(h); else spells.push([h]);
    low = Infinity;
  }
  const has = s => s.some(h => h.start === peak.start), when = t => (t <= now ? 'now' : say(t));
  const from = w => (w === 'overnight' ? w : `from ${w}`), until = w => (w === 'overnight' ? 'through the night' : `until ${w}`);
  const first = spells[0], begin = when(first[0].start), peakWhen = say(peak.start), name = FORCE[force];
  if (spells.length > 2) return `${name} on and off ${begin === 'now' ? '' : `${from(begin)} `}${until(say(spells.at(-1).at(-1).start))}`;
  if (spells.length === 2) {
    const again = has(spells[1]) ? peakWhen : say(spells[1][0].start);
    return `${name} ${begin}${again === begin ? '' : `, and again ${again}`}`;
  }
  // The highest gust can be a single model's, at a lower strength than the likely gusts of another time.
  if (!has(first) && peak.start > first[0].start) return `${name} ${begin}, ${['', 'possible', 'strong', 'very strong'][peak.force]} again ${peakWhen}`;
  const steady = !has(first) || begin === peakWhen || peakWhen === 'right now';
  const before = hours.filter(h => h.start < first[0].start && level(h) > 0);
  if (before.length) { // weaker, but sooner
    const top = Math.max(...before.map(level)), sooner = when(before.find(h => level(h) === top).start);
    if (sooner !== begin) return `${FORCE[top]} ${sooner}, ${['', '', top === 1 ? 'likely' : 'strong', 'very strong', 'storm-force'][force]} ${steady ? begin : from(begin)}`;
  }
  return `${name} ${!steady ? `${from(begin)}, peaking ${peakWhen}` : has(first) ? peakWhen : begin}`;
}
const WORDS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
export const directionWord = d => WORDS[Math.round((((d % 360) + 360) % 360) / 45) % 8];

const RANK = { Extreme: 4, Severe: 3, Moderate: 2, Minor: 1 };
export const isWind = a => /wind|gale|storm warning|storm watch|hurricane|tropical|tornado|thunderstorm|small craft/i.test(a.event);
// Highest gust the alert text mentions, in m/s, or null. Alerts carry no structured field for this.
const GUST = /gusts?\b[^.\d]{0,40}?(\d{2,3})(?:\s*(?:to|-)\s*(\d{2,3}))?\s*(mph|kts?|knots?)\b/gi;
export function statedGust(text) {
  const found = [...(text || '').replace(/\s+/g, ' ').matchAll(GUST)]
    .map(m => Math.max(+m[1], +(m[2] || 0)) / (/mph/i.test(m[3]) ? UNITS.mph.k : UNITS.kn.k));
  return found.length ? Math.max(...found) : null;
}

const secs = s => (s ? Date.parse(s) / 1000 : null);

export function parseAlerts(geojson) {
  return (geojson.features || []).map(f => {
    const p = f.properties;
    return {
      id: p.id, event: p.event, severity: p.severity, urgency: p.urgency, certainty: p.certainty,
      response: p.response, headline: p.headline, nwsHeadline: p.parameters?.NWSheadline?.join(' ') || '',
      area: p.areaDesc, description: p.description, instruction: p.instruction, sender: p.senderName,
      sent: secs(p.sent), start: secs(p.onset || p.effective || p.sent), end: secs(p.ends || p.expires),
      openEnded: !p.ends, gust: isWind(p) ? statedGust(p.description) : null,
    };
  });
}

// Drop finished alerts; most severe first, wind-related ahead of others, then those already in effect, then earliest.
export const liveAlerts = (alerts, now) => alerts
  .filter(a => !a.end || a.end > now)
  .sort((a, b) => (RANK[b.severity] || 0) - (RANK[a.severity] || 0)
    || isWind(b) - isWind(a)
    || (a.start > now) - (b.start > now) || a.start - b.start);

export const alertsDuring = (alerts, from, to) =>
  alerts.filter(a => a.start < to && (!a.end || a.end > from));

// NWS text is hard-wrapped at ~69 columns. Rejoin lines but keep paragraphs and bullets.
export const unwrap = t => (t || '').replace(/\r/g, '').replace(/([^\n])\n(?![\n*.\-])/g, '$1 ').trim();

export function parseCoords(q) {
  const m = q.trim().match(/^(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = +m[1], lon = +m[2];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

// Angle of the line the ring names sit on: near the top, or the bottom, where they cover the least data.
// `wedges` has one { mid, width } per ring (null for none), `widths` the width of each name.
export function labelAngle(wedges, widths, r0, r1) {
  const step = (r1 - r0) / wedges.length;
  let best = 0, least = Infinity;
  for (const base of [0, 180]) for (let off = -40; off <= 40; off += 5) { // flatter, and the names would overlap
    const a = (base + off) * Math.PI / 180;
    let cost = base / 60 + Math.abs(off) / 20;
    widths.forEach((w, i) => {
      const r = r0 + (i + .5) * step, x = r * Math.sin(a), y = -r * Math.cos(a);
      for (let u = -4; u <= 4; u++) for (const v of [-8, 0, 8]) {
        const px = x + u * (w + 6) / 8, py = y + v, hit = wedges[Math.floor((Math.hypot(px, py) - r0) / step)];
        if (hit && Math.abs(((Math.atan2(px, -py) * 180 / Math.PI - hit.mid + 540) % 360 + 360) % 360 - 180) < hit.width / 2) cost += 1;
      }
    });
    if (cost < least) { least = cost; best = (base + off + 360) % 360; }
  }
  return best;
}

// The weather office and state of a US place, from the weather service's point data. The county code
// ("ORC051") gives the state the place is in; the nearest town can be across a border.
export function parseArea(point) {
  const p = point.properties, state = (/\/county\/([A-Z]{2})C\d+$/.exec(p.county || '') || [])[1] || p.relativeLocation?.properties?.state;
  return { office: /^[A-Z]{3}$/.test(p.cwa || '') ? p.cwa : null, state: STATES[state] ? state : null };
}
export const STATES = Object.fromEntries(('AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia,FL Florida,GA Georgia,HI Hawaii,ID Idaho,'
  + 'IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,'
  + 'NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,PR Puerto Rico,RI Rhode Island,SC South Carolina,'
  + 'SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming').split(',').map(s => [s.slice(0, 2), s.slice(3)]));

// ---------- storm reports ----------
// Wind-related reports near a place from the past two days. The text is the reporter's own; only station
// details ("Elevation: 12 feet ...") are cut off.
export const REPORT_KM = 48, REPORT_HOURS = 48;
const WINDY = /\bWI?ND\b|\bWINDS\b|TORNADO|FUNNEL|SPOUT|DUST|DOWNBURST|HURRICANE|TROPICAL/, KIND = {
  'NON-TSTM WND GST': 'Wind gust', 'TSTM WND GST': 'Thunderstorm gust', 'MARINE TSTM WIND': 'Thunderstorm gust', 'HIGH SUST WINDS': 'Steady wind',
  'NON-TSTM WND DMG': 'Wind damage', 'TSTM WND DMG': 'Thunderstorm wind damage' };
export function parseReports(geojson, lat, lon) {
  const seen = new Map();
  for (const { properties: p } of geojson.features || []) {
    if (!WINDY.test(p.typetext) || /CHILL/.test(p.typetext)) continue;
    const km = distanceKm(lat, lon, p.lat, p.lon), time = secs(p.valid);
    if (!(km <= REPORT_KM) || !time) continue;
    const y = p.lat - lat, x = (p.lon - lon) * Math.cos(lat * Math.PI / 180);
    const speed = p.magf > 0 ? p.magf * ({ mph: 0.44704, kts: 0.514444, kt: 0.514444 }[(p.unit || '').toLowerCase()] ?? NaN) : NaN;
    const text = (p.remark || '').replace(/\s+/g, ' ').replace(/\s*(Elevation: |Observation Site ID: |Data Provider: ).*$/, '').replace(/&&/g, '').trim();
    // A corrected report repeats the time and spot of the first one; the later one counts.
    seen.set([p.typetext, p.valid, p.lat, p.lon].join(), {
      kind: KIND[p.typetext] || p.typetext[0] + p.typetext.slice(1).toLowerCase(), gust: Number.isNaN(speed) ? null : speed, estimated: p.qualifier === 'E',
      time, km, dir: norm(Math.atan2(x, y) * 180 / Math.PI), text, source: { 'Department of Hig': 'Department of Highways', 'Emergency Mngr': 'Emergency Manager', Mesonet: 'Weather station', 'ASOS/AWOS': 'Airport weather station' }[p.source] || p.source || '' });
  }
  return [...seen.values()].sort((a, b) => a.km - b.km);
}
// The few to show: tornadoes, then damage, then plain gust readings, each nearest first.
export function pickReports(list, now, max = 6) {
  const recent = list.filter(r => r.time <= now + 600 && now - r.time <= REPORT_HOURS * HOUR), isGust = r => r.gust !== null;
  const other = recent.filter(r => !isGust(r)), isTornado = r => /tornado/i.test(r.kind);
  const harm = [...other.filter(isTornado), ...other.filter(r => !isTornado(r))], gusts = recent.filter(isGust), few = Math.max(max - harm.length, Math.min(2, gusts.length));
  return { shown: [...harm.slice(0, max - few), ...gusts.slice(0, few)], total: recent.length };
}
// Whole degrees around the place, so the request does not give away where it is. The window is spelled out
// because the service's shorter "hours=48" returns one cached answer for every area.
export function reportQuery(lat, lon, now) {
  const hour = Math.floor(now / HOUR) * HOUR, iso = t => new Date(t * 1000).toISOString().slice(0, 16) + 'Z';
  return { ...reportBox(lat, lon), sts: iso(hour - REPORT_HOURS * HOUR), ets: iso(hour + HOUR) };
}
// An answer about another area must count as a failure, never as "no reports here".
export const inBox = (geojson, b) => Array.isArray(geojson.features) && geojson.features.every(({ properties: p }) =>
  p.lat >= b.south - 0.1 && p.lat <= b.north + 0.1 && p.lon >= b.west - 0.1 && p.lon <= b.east + 0.1);
export function reportBox(lat, lon) {
  const y = REPORT_KM / 111, x = y / Math.max(0.2, Math.cos(lat * Math.PI / 180));
  return { south: Math.floor(lat - y), north: Math.ceil(lat + y), west: Math.max(-180, Math.floor(lon - x)), east: Math.min(180, Math.ceil(lon + x)) };
}

// Refresh policy, in seconds. Warnings can appear at any moment; forecast models change about hourly.
const MAX_AGE = { wind: 15 * 60, alerts: 2 * 60, trend: 3 * 3600, usual: 14 * 86400, obs: 10 * 60, check: 12 * 3600, area: 90 * 86400, reports: 15 * 60 };
const RETRY_AFTER = 60, RETRY_USUAL = 3600; // the history is optional and heavier to load
// How old a check may be and still support the statement that no warning is in effect.
export const ALL_CLEAR_AGE = 10 * 60;
export function isDue(kind, fetchedAt, failedAt, now) {
  if (failedAt) return now - failedAt >= (kind === 'usual' || kind === 'check' || kind === 'area' ? RETRY_USUAL : RETRY_AFTER);
  return !fetchedAt || now - fetchedAt >= MAX_AGE[kind] || fetchedAt > now + 60; // the last part covers a corrected clock
}

// A made-up storm for the start screen: calm at first, a peak tomorrow, then the wind turns and eases.
export function exampleForecast(now) {
  const first = Math.floor(now / HOUR) * HOUR, hourly = { time: [], wind_speed_10m: [], wind_gusts_10m: [], wind_direction_10m: [], gust_high: [], gust_models: [[], [], [], [], [], []] };
  for (let h = 0; h <= 60; h++) {
    const bump = (at, wide) => Math.exp(-(((h - at) / wide) ** 2));
    const speed = 2.5 + 8 * bump(17, 7) + 3 * bump(38, 8), gust = speed * 1.75;
    hourly.time.push(first + h * HOUR);
    hourly.wind_speed_10m.push(speed);
    hourly.wind_gusts_10m.push(gust);
    hourly.wind_direction_10m.push(150 + 85 / (1 + Math.exp((20 - h) / 5)));
    const all = [0.86, 0.94, 0.98, 1, 1.05, 1.22].map(f => gust * f);
    all.forEach((g, i) => hourly.gust_models[i].push(g));
    hourly.gust_high.push(all[5]);
  }
  return { hourly };
}
