// Pure forecast logic: no DOM, no network. All speeds are m/s, all times are unix seconds.
export const HOUR = 3600;

// Width in hours of each ring, centre outwards. Totals 48. Fine detail first, then longer blocks.
export const BAND_HOURS = [3, 3, 6, 12, 12, 12];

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
    values: main.time.map((t, i) => {
      const j = index.get(t), all = [main.wind_gusts_10m[i], ...(j === undefined ? [] : series.map(s => s[j]))].filter(x => x != null);
      return all.length ? Math.max(...all) : null;
    }),
  };
}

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

// Turn hourly arrays into rings starting at the current hour. Rings the data cannot fill are dropped.
export function buildBands(hourly, now) {
  const start = Math.floor(now / HOUR) * HOUR;
  const index = new Map(hourly.time.map((t, i) => [t, i]));
  const bands = [];
  let offset = 0;
  for (const hours of BAND_HOURS) {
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
    bands.push({
      offset, hours, start: start + offset * HOUR, end: start + (offset + hours) * HOUR,
      avg, gust, localGust, ...directionStats(samples),
    });
    offset += hours;
  }
  return bands;
}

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

// Centre of the widest arc no wedge covers, so ring labels stay clear of the data.
export function quietAngle(wedges) {
  let best = 20, score = -Infinity;
  for (let a = 5; a < 365; a += 5) {
    if (a % 45 < 15 || a % 45 > 30) continue; // keep off the compass letters
    let s = 0;
    for (const w of wedges) {
      const d = Math.abs(((a - w.mid + 540) % 360) - 180) - w.width / 2;
      s += Math.min(d, 40) - (d < 12 ? 200 : 0);
    }
    if (s > score) { score = s; best = a % 360; }
  }
  return best;
}

// Refresh policy, in seconds. Warnings can appear at any moment; forecast models change about hourly.
const MAX_AGE = { wind: 15 * 60, alerts: 2 * 60, trend: 3 * 3600 };
const RETRY_AFTER = 60;
// How old a check may be and still support the statement that no warning is in effect.
export const ALL_CLEAR_AGE = 10 * 60;
export function isDue(kind, fetchedAt, failedAt, now) {
  if (failedAt) return now - failedAt >= RETRY_AFTER;
  return !fetchedAt || now - fetchedAt >= MAX_AGE[kind] || fetchedAt > now + 60; // the last part covers a corrected clock
}
