import { parseReports, pickReports, reportQuery, inBox, REPORT_KM, parseArea, STATES, headline, outlook, whenWords, momentName, directionWord, exampleForecast, CHECK_DAYS, pastDays, measuredDay, isDead, forecastDay, verdict, likelyGust, hourlyGusts, nearbyStations, parseObservation, isCurrent, NEAR_KM, STRONG, pastWindows, usualDirections, isUnusual, arcName, agreement, pairGusts, gustChange, NOTABLE_CHANGE, HOURS, isNight, partName, isDue, ALL_CLEAR_AGE, highestGusts, UNITS, STEP_NAMES, stepEdges, forceName, stepOf, conv, compass, buildBands, parseAlerts, liveAlerts, alertsDuring, isWind, unwrap, parseCoords, labelAngle } from './wind.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, text) => {
  const n = document.createElementNS(NS, tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (text != null) n.textContent = text;
  return n;
};
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('wb.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('wb.' + k, JSON.stringify(v)); } catch { /* storage full or blocked: app still works */ } },
};

const region = (navigator.language.split('-')[1] || '').toUpperCase();
const state = {
  place: store.get('place', null), places: store.get('recents', []),
  unit: store.get('unit', region === 'US' || region === 'GB' ? 'mph' : 'kmh'),
  bands: [], live: [], sel: 0,
  picked: false, // false: show the peak period; true: the reader chose one
  // Everything about the open place lives in its own entry, so places can never mix.
  get entry() { return this.place ? entryOf(this.place) : {}; },
  get data() { return this.place ? this.entry.data : EXAMPLE; },
  get alerts() { return this.entry.alerts; },
};
if (!UNITS[state.unit]) state.unit = 'mph';
const EXAMPLE = { ...exampleForecast(Date.now() / 1000), tz: Intl.DateTimeFormat().resolvedOptions().timeZone, models: 6 };
const nowS = () => Date.now() / 1000;
const keyOf = p => `${p.lat},${p.lon}`;
const samePlace = (a, b) => !!a && !!b && keyOf(a) === keyOf(b);

// key -> { data, alerts, windBusy, windFailed, alertsBusy, alertsFailed }
const entries = store.get('cache', {});
const entryOf = p => (entries[keyOf(p)] ??= {});
function saveEntries() {
  const keep = new Set([state.place, ...state.places].filter(Boolean).map(keyOf)), out = {};
  for (const k in entries) if (keep.has(k)) out[k] = { data: entries[k].data, alerts: entries[k].alerts, trend: entries[k].trend, usual: entries[k].usual, stations: entries[k].stations, obs: entries[k].obs, check: entries[k].check, area: entries[k].area, reports: entries[k].reports };
  store.set('cache', out);
}
if (state.place && !state.places.some(p => samePlace(p, state.place))) state.places.push(state.place);

// ---------- data ----------
async function getJSON(url, ms = 15000) {
  const get = () => fetch(url, { signal: AbortSignal.timeout(ms) });
  const r = await get().catch(get); // one immediate retry for a dropped connection
  if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status, body: await r.json().catch(() => null) });
  return r.json();
}

// Average and direction use the best local model. Gusts take the highest of these, because one
// model alone can miss the peak. Models that do not cover a place are left out by the service.
const GUST_MODELS = 'best_match,ncep_nbm_conus,gfs_global,ecmwf_ifs025,gem_seamless,icon_seamless';

async function fetchWind(p) {
  const v = 'wind_speed_10m,wind_gusts_10m,wind_direction_10m';
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&wind_speed_unit=ms&timezone=auto&timeformat=unixtime&forecast_days=4`;
  const [d, g] = await Promise.all([
    getJSON(`${url}&current=${v}&hourly=${v}`),
    getJSON(`${url}&hourly=wind_gusts_10m&models=${GUST_MODELS}`).catch(() => null), // the main forecast still works alone
  ]);
  const high = g && highestGusts(d.hourly, g.hourly);
  if (high) { d.hourly.gust_high = high.values; d.hourly.gust_models = high.series; }
  return { hourly: d.hourly, current: d.current, tz: d.timezone, at: nowS(), models: high?.models || 1, partial: !g };
}

// The archive holds no ECMWF gusts, so that model is left out on both sides of the comparison.
const TREND_MODELS = 'best_match,ncep_nbm_conus,gfs_global,gem_seamless,icon_seamless';
async function fetchTrend(p) {
  const v = ['', '_previous_day1', '_previous_day2', '_previous_day3'].map(d => 'wind_gusts_10m' + d).join();
  const d = await getJSON(`https://previous-runs-api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&hourly=${v}&models=${TREND_MODELS}&wind_speed_unit=ms&timezone=auto&timeformat=unixtime&forecast_days=4`);
  return { ...pairGusts(d.hourly, nowS()), at: nowS() };
}

// Where strong wind usually comes from at this time of year, from the past ten years at this spot.
async function fetchUsual(p) {
  const got = await Promise.allSettled(pastWindows(nowS()).map(([a, b]) =>
    getJSON(`https://archive-api.open-meteo.com/v1/archive?latitude=${p.lat}&longitude=${p.lon}&start_date=${a}&end_date=${b}&hourly=wind_gusts_10m,wind_direction_10m&wind_speed_unit=ms&timezone=GMT&timeformat=unixtime`)));
  const years = got.filter(r => r.status === 'fulfilled').map(r => r.value.hourly);
  if (years.length < 7) throw Error('too few years');
  return { ...usualDirections(years), at: nowS() };
}

// Weather stations around a place. United States only.
async function stationsOf(p) {
  const e = entryOf(p);
  if (!e.stations || e.stations.some(s => s.lat === undefined)) { // saved by an older version
    try { e.stations = nearbyStations(await getJSON(`https://api.weather.gov/points/${p.lat},${p.lon}/stations`), p.lat, p.lon); }
    catch (err) { if (err.status !== 404 && err.status !== 400) throw err; e.stations = []; } // not covered
  }
  return e.stations;
}

// The nearest station with a recent, valid wind reading.
async function fetchObs(p) {
  const stations = (await stationsOf(p)).filter(s => !s.dead);
  const all = await Promise.all(stations.map(s => getJSON(`https://api.weather.gov/stations/${s.id}/observations/latest`).then(o => parseObservation(o, nowS()), () => null)));
  const i = all.findIndex(Boolean);
  return i < 0 ? { at: nowS() } : { ...all[i], id: stations[i].id, name: stations[i].name, km: stations[i].km, at: nowS() };
}

// The past days at the nearest station that works: measured gusts next to what was forecast there a day before.
async function fetchCheck(p) {
  const now = Math.floor(nowS()), clockThere = new Intl.DateTimeFormat('en-GB', { timeZone: entryOf(p).data.tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(now * 1000);
  const [h, m, sec] = clockThere.split(':').map(Number), starts = pastDays(now - h * 3600 - m * 60 - sec, now), iso = t => new Date(t * 1000).toISOString().slice(0, 19) + 'Z';
  for (const s of (await stationsOf(p)).slice(0, 4)) {
    const got = await Promise.all(starts.map(t => getJSON(`https://api.weather.gov/stations/${s.id}/observations?start=${iso(t)}&end=${iso(t + 86400)}&limit=500`)));
    const measured = got.map((g, i) => measuredDay(g, starts[i]));
    s.dead = isDead(measured);
    if (s.dead || measured.filter(m => m?.gust).length < 2) continue;
    const f = await getJSON(`https://previous-runs-api.open-meteo.com/v1/forecast?latitude=${s.lat.toFixed(3)}&longitude=${s.lon.toFixed(3)}&hourly=wind_gusts_10m_previous_day1&models=${TREND_MODELS}&wind_speed_unit=ms&timeformat=unixtime&past_days=${CHECK_DAYS + 1}&forecast_days=2`);
    const days = starts.map((start, i) => ({ start, ...measured[i], ...forecastDay(f.hourly, start), ok: !!measured[i] })).filter(d => d.ok && d.worst !== undefined);
    return { at: nowS(), name: s.name, km: s.km, days };
  }
  return { at: nowS(), days: [] };
}

// Which official pages cover this place. Places outside the US have none.
async function fetchArea(p) {
  try { return { ...parseArea(await getJSON(`https://api.weather.gov/points/${p.lat},${p.lon}`)), at: nowS() }; }
  catch (e) { if (e.status === 404) return { at: nowS() }; throw e; }
}

// What spotters, police and road crews reported to the weather service, collected by Iowa State University.
async function fetchReports(p) {
  const query = reportQuery(p.lat, p.lon, nowS()), got = await getJSON(`https://mesonet.agron.iastate.edu/geojson/lsr.geojson?${new URLSearchParams(query)}`);
  if (!inBox(got, query)) throw new Error('reports for another area');
  return { list: parseReports(got, p.lat, p.lon), at: nowS() };
}

async function fetchAlerts(p) {
  try {
    const list = parseAlerts(await getJSON(`https://api.weather.gov/alerts/active?point=${p.lat},${p.lon}`));
    return { covered: true, list, at: nowS() };
  } catch (e) {
    if (e.status === 400 && /out of bounds/i.test(e.body?.detail || '')) return { covered: false, list: [], at: nowS() };
    throw e;
  }
}

// Wind and warnings load separately: a slow forecast must never hold back a warning.
// A reply is filed under the place it was requested for, even if another place is open by then.
async function load(p, kind) {
  const e = entryOf(p), wind = kind === 'wind', busy = kind + 'Busy', failed = kind + 'Failed';
  if (e[busy]) return;
  e[busy] = true;
  if (samePlace(p, state.place)) render();
  try {
    const got = await { wind: fetchWind, alerts: fetchAlerts, trend: fetchTrend, usual: fetchUsual, obs: fetchObs, check: fetchCheck, area: fetchArea, reports: fetchReports }[kind](p);
    if (wind) {
      // Other models missing this time: keep their last gusts rather than let the peak drop, and retry soon.
      const old = e.data?.hourly;
      if (got.partial && old?.gust_high) {
        got.hourly.gust_high = highestGusts(got.hourly, { time: old.time, wind_gusts_10m: old.gust_high }).values;
        got.models = e.data.models;
        const at = new Map(old.time.map((t, i) => [t, i]));
        got.hourly.gust_models = old.gust_models?.map(s => got.hourly.time.map(t => s[at.get(t)] ?? null));
      }
      e.windRetry = got.partial ? nowS() : 0;
      e.data = got;
    } else e[kind] = got;
    e[failed] = 0;
  } catch {
    e[failed] = nowS();
  }
  e[busy] = false;
  saveEntries();
  if (samePlace(p, state.place)) { render(); if (!e[failed]) loadExtras(p); }
  if (kind === 'check' && e.stations?.some(s => s.dead && s.id === e.obs?.id)) load(p, 'obs'); // that reading came from a broken sensor
}

// The usual direction and the model dots only appear, and only load, when strong gusts are ahead.
const windy = bands => bands.some(b => b.gust >= STRONG);
const isWindy = p => { const d = entryOf(p).data; return !!d && windy(buildBands(d.hourly, nowS())); };

// The heavier, optional parts wait for the forecast itself.
function loadExtras(p) {
  const e = entryOf(p);
  if (e.area?.office && isDue('reports', e.reports?.at, e.reportsFailed, nowS())) load(p, 'reports');
  if (!e.data) return;
  if (isWindy(p) && isDue('usual', e.usual?.at, e.usualFailed, nowS())) load(p, 'usual');
  if (isDue('check', e.check?.at, e.checkFailed, nowS())) load(p, 'check');
}

// Refreshes whatever is due for the open place. `now` ignores the schedule.
function refresh(now = false) {
  const p = state.place;
  if (!p || document.hidden) return;
  const e = entryOf(p);
  // A forecast saved by an older version lacks the gusts per model: load it again right away.
  const old = e.data?.models > 1 && !e.data.hourly.gust_models;
  if (now || isDue('wind', old ? 0 : e.data?.at, e.windFailed || e.windRetry, nowS())) load(p, 'wind');
  if (now || isDue('alerts', e.alerts?.at, e.alertsFailed, nowS())) load(p, 'alerts');
  if (now || isDue('obs', e.obs?.at, e.obsFailed, nowS())) load(p, 'obs');
  if (isDue('trend', e.trend?.at, e.trendFailed, nowS())) load(p, 'trend'); // optional: silent when unavailable
  if (isDue('area', e.area?.at, e.areaFailed, nowS())) load(p, 'area'); // optional too
  loadExtras(p);
  if (p.unnamed) nameIt(p);
  render();
}

const savePlaces = () => { store.set('place', state.place); store.set('recents', state.places); };
// The app may be open twice (a tab and the installed app). Start every change from the stored list,
// so an old window can never overwrite places added in a newer one.
function syncPlaces() {
  const saved = store.get('recents', null);
  if (Array.isArray(saved)) state.places = saved;
}
addEventListener('storage', e => {
  if (e.key !== 'wb.recents') return;
  syncPlaces();
  if ($('placeDlg').open) drawPlaces();
});

function choose(p) {
  p = { ...p, lat: +(+p.lat).toFixed(3), lon: +(+p.lon).toFixed(3) };
  syncPlaces();
  // The order of saved places stays put, so switching is always the same tap.
  const known = state.places.find(x => samePlace(x, p));
  if (!known) state.places.push(p);
  state.place = known || p;
  state.picked = false;
  savePlaces();
  if ($('placeDlg').open) $('placeDlg').close();
  scrollTo(0, 0);
  load(state.place, 'alerts'); // always recheck warnings on a switch, whatever the schedule says
  refresh();
}

function removePlace(p) {
  syncPlaces();
  const at = state.places.findIndex(x => samePlace(x, p)), wasOpen = samePlace(p, state.place);
  if (at < 0) return;
  state.places.splice(at, 1);
  if (wasOpen) { state.place = state.places[Math.min(at, state.places.length - 1)] || null; state.picked = false; }
  savePlaces(); saveEntries(); refresh(); render();
  return () => { // undo
    syncPlaces();
    if (state.places.some(x => samePlace(x, p))) return;
    state.places.splice(at, 0, p);
    if (wasOpen) state.place = p;
    savePlaces(); refresh(); render();
  };
}

// Coordinates have no name; the weather service can supply the nearest US town.
const naming = new Set();
async function nameIt(p) {
  const key = keyOf(p);
  if (naming.has(key)) return;
  naming.add(key);
  let name;
  try {
    const r = (await getJSON(`https://api.weather.gov/points/${p.lat},${p.lon}`)).properties.relativeLocation.properties;
    name = `${r.distance?.value > 8000 ? 'Near ' : ''}${r.city}, ${r.state}`;
  } catch (e) {
    if (e.status !== 404) return naming.delete(key); // try again at the next refresh
  }
  syncPlaces();
  for (const x of [state.place, ...state.places]) if (samePlace(x, p)) { if (name) x.name = name; delete x.unnamed; }
  savePlaces(); render();
  if ($('placeDlg').open) drawPlaces();
}

// ---------- formatting ----------
const tz = () => state.data?.tz;
const fmt = (s, o) => new Intl.DateTimeFormat(undefined, { timeZone: tz(), ...o }).format(s * 1000);
const clock = s => fmt(s, { hour: 'numeric', minute: '2-digit' }).replace(/:00(?=\s?[AP]M)/i, '');
const day = s => fmt(s, { weekday: 'short' });
const stamp = s => `${day(s)} ${clock(s)}`;
// When the app last fetched something: the reader's own clock, not the place's.
const fetched = s => {
  const d = new Date(s * 1000), today = d.toDateString() === new Date().toDateString();
  return d.toLocaleString(undefined, { ...(today ? {} : { weekday: 'short' }), hour: 'numeric', minute: '2-digit' });
};
// Local hour and day number of the place.
const hourOf = t => +new Intl.DateTimeFormat('en-US', { timeZone: tz(), hour: 'numeric', hourCycle: 'h23' }).format(t * 1000);
const dayOf = t => Date.parse(new Intl.DateTimeFormat('en-CA', { timeZone: tz() }).format(t * 1000)) / 864e5;
const nameOf = b => partName(b, nowS(), hourOf, dayOf, day);
const dayName = t => ['Today', 'Tomorrow'][dayOf(t) - dayOf(nowS())] || fmt(t, { weekday: 'long' });
const span = (a, b) => `${stamp(a)} – ${day(a) === day(b) ? clock(b) : stamp(b)}`;
const unitLabel = () => UNITS[state.unit].label;
const sp = v => conv(v, state.unit);
const from = b => (b.variable ? 'Variable' : compass(b.mean));

// ---------- dial ----------
const C = 210, R0 = 40, R1 = 186;
const rAt = i => R0 + (R1 - R0) * i / state.bands.length;
const pt = (r, a) => [C + r * Math.sin(a * Math.PI / 180), C - r * Math.cos(a * Math.PI / 180)];
function sector(r0, r1, a0, width) {
  const f = p => p.map(n => n.toFixed(2)).join(' ');
  if (width >= 359.9) return `${sector(r0, r1, a0, 180)}${sector(r0, r1, a0 + 180, 180)}`;
  const a1 = a0 + width, big = width > 180 ? 1 : 0;
  return `M${f(pt(r1, a0))}A${r1} ${r1} 0 ${big} 1 ${f(pt(r1, a1))}L${f(pt(r0, a1))}A${r0} ${r0} 0 ${big} 0 ${f(pt(r0, a0))}Z`;
}
// A wedge covers one standard deviation either side of the mean, never thinner than 32 degrees.
const wedge = b => ({ mid: b.mean, width: Math.max(32, 2 * b.scatter) });

const usualArcs = () => (windy(state.bands) && state.entry.usual?.arcs) || [];
// A band outside the rim, with its label following the curve and always reading left to right.
function drawUsual(d, { from, width }, i) {
  d.append(svg('path', { d: sector(R1 + 3, R1 + 17, from, width), class: 'usual' }));
  const mid = (from + width / 2) % 360, low = mid > 90 && mid < 270, r = R1 + (low ? 13.8 : 6.2);
  const [a, b] = low ? [from + width, from] : [from, from + width], [x1, y1] = pt(r, a), [x2, y2] = pt(r, b);
  d.append(svg('path', { id: 'usual' + i, d: `M${x1} ${y1}A${r} ${r} 0 ${width > 180 ? 1 : 0} ${low ? 0 : 1} ${x2} ${y2}`, fill: 'none' }));
  const t = svg('text', { 'font-size': 11, 'font-weight': 700, 'text-anchor': 'middle', class: 'usualText' });
  t.append(svg('textPath', { href: '#usual' + i, startOffset: '50%' }, width >= 40 ? 'Usual strong wind' : 'Usual'));
  d.append(t);
}

function drawDial() {
  const d = $('dial'); d.replaceChildren();
  const arcs = usualArcs(), pad = arcs.length ? 14 : 0; // room for the band outside the rim
  d.setAttribute('viewBox', `${-pad} ${-pad} ${420 + 2 * pad} ${420 + 2 * pad}`);
  d.append(svg('circle', { cx: C, cy: C, r: R1, class: 'face' }));
  // Shade the whole ring of any period a wind alert touches, colored by the most severe one.
  const windy = state.live.filter(isWind);
  let shaded = false;
  state.bands.forEach((b, i) => {
    const on = alertsDuring(windy, b.start, b.end);
    if (!on.length) return;
    shaded = true;
    d.append(svg('circle', { cx: C, cy: C, r: rAt(i + .5), 'stroke-width': rAt(1) - rAt(0), class: 'tint ' + level(on[0].severity) }));
  });
  $('tintKey').hidden = !shaded;
  const ringOf = (i, cls) => svg('circle', { cx: C, cy: C, r: rAt(i + .5), 'stroke-width': rAt(1) - rAt(0), class: cls });
  state.bands.forEach((b, i) => { if (isNight(hourOf(b.start))) d.append(ringOf(i, 'night')); });
  d.append(svg('g', { id: 'selG' })); // a soft shade behind everything drawn on the ring
  for (let a = 0; a < 360; a += 45) {
    const [x1, y1] = pt(R0, a), [x2, y2] = pt(R1, a);
    d.append(svg('line', { x1, y1, x2, y2, class: 'spoke' }));
    const [x, y] = pt(R1 + 13 + (pad && pad + (a % 90 ? 8 : 0)), a);
    d.append(svg('text', { x, y: y + 5, 'text-anchor': 'middle', 'font-size': a % 90 ? 11 : 15, 'font-weight': a % 90 ? 400 : 700 }, compass(a)));
  }
  for (let i = 1; i <= state.bands.length; i++) d.append(svg('circle', { cx: C, cy: C, r: rAt(i), class: 'ring' }));

  arcs.forEach((a, i) => drawUsual(d, a, i));

  const wedges = state.bands.map(wedge);
  state.bands.forEach((b, i) => {
    const r0 = rAt(i) + .75, r1 = rAt(i + 1) - .75, cut = r0 + (r1 - r0) * 0.6;
    if (b.variable) { // no steady direction: thin full rings, so they do not outweigh real wind
      const thin = (r, v) => d.append(svg('circle', { cx: C, cy: C, r, class: `thin t${stepOf(v, state.unit)}` }));
      thin(r0 + (r1 - r0) * .35, b.avg); thin(r0 + (r1 - r0) * .75, b.gust);
      return;
    }
    const { mid, width } = wedges[i], a0 = mid - width / 2;
    d.append(svg('path', { d: sector(r0, cut, a0, width), class: `w s${stepOf(b.avg, state.unit)}` }));
    d.append(svg('path', { d: sector(cut + .75, r1, a0, width), class: `w s${stepOf(b.gust, state.unit)}` }));
    const [x1, y1] = pt(r0, mid), [x2, y2] = pt(cut, mid);
    d.append(svg('line', { x1, y1, x2, y2, class: 'mean' }));
  });

  // A triangle on the strongest wedge; the bars below carry the same one and say when.
  const top = peakIndex();
  if (!state.bands[top].variable) {
    const [cx, cy] = pt(rAt(top) + (rAt(1) - rAt(0)) * .8, wedges[top].mid);
    d.append(svg('path', { d: `M${cx} ${cy - 6}l6 10.5h-12z`, class: 'peakMark' }));
  }

  // Every ring carries the name of its part of the day.
  const labels = state.bands.map(nameOf), widths = labels.map(t => t.length * 6.3 + 9);
  const qa = labelAngle(wedges.map((w, i) => (state.bands[i].variable ? null : w)), widths, R0, R1);
  labels.forEach((text, i) => {
    const [x, y] = pt(rAt(i + .5), qa);
    d.append(svg('rect', { x: x - widths[i] / 2, y: y - 8, width: widths[i], height: 16, rx: 4, class: 'plate' }));
    d.append(svg('text', { x, y: y + 4.2, 'text-anchor': 'middle', 'font-size': 12 }, text));
  });

  d.append(svg('circle', { cx: C, cy: C, r: R0 - 2, class: 'hub' }));
  // "Now" is only true of a recent reading; otherwise show the first forecast hour.
  const cur = state.data.current, fresh = cur && Math.abs(nowS() - cur.time) < 5400;
  const b0 = state.bands[0];
  // A station close by is the best answer; otherwise the model's value, marked as an estimate.
  const obs = state.entry.obs, near = isCurrent(obs, nowS()) && obs.km <= NEAR_KM;
  const nowWind = near ? { s: obs.speed, d: obs.dir } : fresh ? { s: cur.wind_speed_10m, d: cur.wind_direction_10m } : b0 && { s: b0.avg, d: b0.mean };
  if (nowWind) {
    d.append(svg('text', { x: C, y: C - 13, 'text-anchor': 'middle', 'font-size': 10 }, !state.place ? 'Example' : near ? 'Now' : 'Now, est.'));
    d.append(svg('text', { x: C, y: C + 9, 'text-anchor': 'middle', 'font-size': 23, 'font-weight': 700 }, sp(nowWind.s)));
    d.append(svg('text', { x: C, y: C + 22, 'text-anchor': 'middle', 'font-size': 10 }, unitLabel()));
    if (nowWind.s >= 0.5 && nowWind.d != null) d.append(svg('path', { d: `M${C - 6} ${C - R0 + 1}L${C + 6} ${C - R0 + 1}L${C} ${C - R0 + 11}Z`, class: 'arrow', transform: `rotate(${nowWind.d} ${C} ${C})` }));
  }
}

// A badge like "↑ Gusts up 6 mph since yesterday", or nothing when the change is small or unknown.
function changeBadge(b) {
  const t = state.entry.trend;
  if (!t || nowS() - t.at > 6 * 3600) return [];
  const c = gustChange(t, b);
  if (c === null || Math.abs(c) < NOTABLE_CHANGE) return [];
  const up = c > 0, arrow = svg('svg', { width: 14, height: 14, viewBox: '0 0 14 14', 'aria-hidden': 'true' });
  arrow.append(svg('path', { d: up ? 'M7 12.5V2M2.5 6.5 7 2l4.5 4.5' : 'M7 1.5V12M2.5 7.5 7 12l4.5-4.5' }));
  return [el('span', { className: 'change' + (up ? ' up' : '') }, arrow, `Gusts ${up ? 'up' : 'down'} ${sp(Math.abs(c))} ${unitLabel()} since yesterday`)];
}

// One dot per model over the color scale, for the selected period.
function drawDots(b) {
  const edges = stepEdges(state.unit), show = windy(state.bands) && b.models.length > 2;
  $('dots').hidden = $('models').hidden = $('dotsKey').hidden = !show;
  if (!show) return;
  $('dots').replaceChildren(...b.models.map(m => {
    const v = conv(m, state.unit), i = edges.findLastIndex(e => v >= e), wide = (edges[i + 1] ?? 2 * edges[5] - edges[4]) - edges[i];
    const dot = el('i'); dot.style.left = `${Math.min(99, (i + (v - edges[i]) / wide) / 6 * 100)}%`;
    return dot;
  }));
}

function modelNote(b) {
  const n = b.models.length, kind = agreement(b.models), u = unitLabel();
  const range = (a, z) => (sp(a) === sp(z) ? `${sp(a)} ${u}` : `${sp(a)}–${sp(z)} ${u}`);
  if (kind === 'lone') return [el('b', { textContent: `Only one of ${n} models expects ${sp(b.models.at(-1))}` }), `, the others ${range(b.models[0], b.models.at(-2)).replace(' ' + u, '')}`];
  if (kind === 'some') return [el('b', { textContent: `Models range from ${sp(b.models[0])} to ${sp(b.models.at(-1))} ${u}` })];
  return [el('b', { textContent: kind === 'wide' ? 'Models disagree' : 'Models agree' }), `: ${n} of them say ${range(b.models[0], b.models.at(-1))}`];
}

function unusualNote(b) {
  const u = state.entry.usual;
  // Every period says something, so there is no blank space where another period has a note.
  if (!usualArcs().length) return null;
  if (b.gust < STRONG) return ['No strong gusts in this period'];
  if (b.variable) return ['No steady direction in this period'];
  if (!isUnusual(u, b.mean)) return ['Usual direction for strong wind here'];
  return [el('b', { textContent: 'Unusual direction' }), `, strong wind is mostly ${u.arcs.map(arcName).join(' or ')}`];
}

// The notes of every period share one spot and only the selected ones show. The spot is always as
// tall as the longest of them, so nothing below moves while sliding through the periods.
function drawNotes() {
  const several = b => windy(state.bands) && b.models.length > 2;
  const para = parts => (parts ? [el('p', {}, ...parts)] : []);
  const badges = state.bands.map(changeBadge), some = badges.some(x => x.length);
  const same = b => (some ? [el('p', { className: 'quiet', textContent: gustChange(state.entry.trend, b) === null ? 'No comparison with yesterday for this period' : 'About the same as yesterday’s forecast' })] : []);
  $('notes').replaceChildren(...state.bands.map((b, i) => el('div', {}, ...para(several(b) && modelNote(b)), ...(badges[i].length ? badges[i] : same(b)))));
  $('unusual').replaceChildren(...state.bands.map(b => el('div', {}, ...para(unusualNote(b)))));
}

function drawReports() {
  const a = state.place && state.entry.area;
  $('reports').hidden = !a?.office;
  if (!a?.office) return;
  $('stormLink').href = `https://forecast.weather.gov/product.php?site=${a.office}&issuedby=${a.office}&product=LSR`;
  $('roadItem').hidden = !a.state;
  if (a.state) { $('roadLink').href = `https://www.fhwa.dot.gov/trafficinfo/${a.state.toLowerCase()}.htm`; $('roadLink').textContent = `Road conditions in ${a.state === 'DC' ? 'the ' : ''}${STATES[a.state]}`; }
  const e = state.entry, r = e.reports, { shown, total } = r ? pickReports(r.list, nowS()) : { shown: [], total: 0 }, near = away(REPORT_KM).replace(' away', '');
  // An old count would look like news.
  $('reportCount').textContent = total && nowS() - r.at < 3600 ? `${total} nearby` : '';
  const ago = s => { const m = Math.max(1, Math.round((nowS() - s) / 60)), h = Math.round(m / 60); return m < 60 ? `${m} min ago` : h === 1 ? '1 hour ago' : `${h} hours ago`; };
  $('reportList').replaceChildren(...shown.map(x => el('li', {},
    el('b', { textContent: x.kind + (x.gust === null ? '' : ` ${sp(x.gust)} ${unitLabel()}${x.estimated ? ', estimated' : ''}`) }),
    ` ${away(x.km).replace(' away', '')} ${compass(x.dir)}, ${ago(x.time)}`,
    ...(x.text ? [el('p', { textContent: x.text })] : []),
    ...(x.source ? [el('small', { textContent: `Source: ${x.source}` })] : []))));
  const rest = total - shown.length;
  $('reportNote').textContent = !r ? (e.reportsFailed ? 'The reports could not be loaded.' : 'Checking for reports…')
    : `${!total ? `No wind reports found within ${near} in the past two days. ` : rest ? `${rest} more within ${near} in the past two days. ` : ''}Checked ${fetched(r.at)}. Reports can be late, incomplete or wrong. They come from the National Weather Service, through Iowa State University.`;
}

// The whole 48 hours in a headline and one sentence.
function drawAnswer() {
  $('answer').hidden = !state.place;
  if (!state.place) return;
  const b = state.bands[peakIndex()], likely = likelyGust(b), u = unitLabel(), hours = hourlyGusts(state.data.hourly, nowS());
  const top = hours.filter(h => h.start >= b.start && h.start < b.end).reduce((a, h) => (h.high > a.high ? h : a));
  const say = t => whenWords(t, nowS(), hourOf, dayOf, day), when = say(top.start);
  const force = outlook(likely, b.gust), from = b.variable ? 'from changing directions' : `from the ${directionWord(b.mean)}`;
  const at = when === 'right now' ? 'now' : `around ${clock(top.start)} ${day(top.start)}`, alert = state.live.find(isWind);
  if (force) {
    $('answerTitle').textContent = headline(hours, { start: top.start, force }, nowS(), say);
    $('answerText').textContent = (likely === null || sp(likely) === sp(b.gust) ? `Up to ${sp(b.gust)} ${u}` : `Likely ${sp(likely)} ${u}, up to ${sp(b.gust)}`) + `, ${from}. ${when === 'right now' ? 'The peak is now.' : `Peak ${at}.`}`;
  } else if (alert) { // the alert comes first, whatever this forecast says
    $('answerTitle').textContent = alert.start > nowS() ? `${alert.event} starts ${say(alert.start)}` : `${alert.event} in effect`;
    $('answerText').textContent = `This forecast shows gusts only up to ${sp(b.gust)} ${u} here, but gusts can be stronger in the alert area.`;
  } else {
    $('answerTitle').textContent = `No strong gusts in the next ${hours.length} hours`;
    $('answerText').textContent = `Highest gust ${sp(b.gust)} ${u} ${at}, ${from}.`;
  }
  const n = state.data.models;
  $('caution').hidden = n > 2;
  $('caution').textContent = n > 2 ? '' : `Only ${n === 1 ? 'one weather model' : 'two weather models'} could be loaded, so gusts may be stronger than shown.`;
}

const peakIndex = () => state.bands.reduce((m, b, i) => (b.gust > state.bands[m].gust ? i : m), 0);

// 48 hours of gusts on an even time axis: the dial shows from where, this shows exactly when.
const SW = 366, SH = 92, TOP = 23, BASE = 63;
const stripStart = () => Math.floor(nowS() / 3600) * 3600;
function drawStrip() {
  const s = $('strip'), hours = hourlyGusts(state.data.hourly, nowS()), t0 = stripStart(), x = t => Math.max(0, Math.min(SW, (t - t0) / 3600 * SW / 48));
  s.replaceChildren();
  if (!hours.length) return;
  s.append(svg('rect', { x: 0, y: 0, width: hours.length * SW / 48, height: BASE, class: 'stripFace' }));
  for (const a of state.live.filter(isWind)) {
    const from = x(a.start ?? t0), to = x(a.end ?? t0 + 48 * 3600);
    if (to > from) s.append(svg('rect', { x: from, y: 0, width: to - from, height: BASE, class: 'tintBlock ' + level(a.severity) }));
  }
  hours.forEach((h, i) => { // nights, each as one block
    if (!isNight(hourOf(h.start)) || (i && isNight(hourOf(hours[i - 1].start)))) return;
    let n = 1;
    while (hours[i + n] && isNight(hourOf(hours[i + n].start))) n++;
    s.append(svg('rect', { x: x(h.start), y: 0, width: n * SW / 48, height: BASE, class: 'nightBlock' }));
  });
  s.append(svg('rect', { id: 'stripSel', y: 0, height: BASE, class: 'stripSel' }));
  const top = Math.max(STRONG, ...hours.map(h => h.high)), y = v => BASE - v / top * (BASE - TOP), w = SW / 48;
  hours.forEach(h => s.append(svg('rect', { x: x(h.start) + .4, y: y(h.high), width: w - .8, height: BASE - y(h.high), class: 's' + stepOf(h.high, state.unit) })));
  let d = '';
  for (const h of hours) d += h.likely === null ? '' : `${d ? 'L' : 'M'}${x(h.start).toFixed(1)} ${y(h.likely).toFixed(1)}H${(x(h.start) + w).toFixed(1)}`;
  if (d) s.append(svg('path', { d, class: 'likelyHalo' }), svg('path', { d, class: 'likely' }));
  s.append(svg('line', { x1: 0, x2: SW, y1: BASE, y2: BASE, class: 'base' }), svg('rect', { id: 'stripMark', y: BASE - 1, height: 3, class: 'stripMark' }));
  const text = (at, y, size, weight, t, more) => svg('text', { x: at, y, 'text-anchor': 'middle', 'font-size': size, 'font-weight': weight, ...more }, t);
  const midnights = [];
  for (const h of hours) {
    const hour = hourOf(h.start), at = x(h.start);
    if (hour === 0 && at > 0) midnights.push(h.start);
    if (!hour || hour % 6) continue;
    s.append(svg('line', { x1: at, x2: at, y1: BASE, y2: BASE + 4, class: 'base' }));
    if (at > 12 && at < SW - 14) s.append(text(at, BASE + 14, 10.5, 400, hour === 12 ? 'Noon' : clock(h.start)));
  }
  // The days: a line at each midnight and the name below.
  const cuts = [t0, ...midnights, t0 + hours.length * 3600];
  for (const m of midnights) s.append(svg('line', { x1: x(m), x2: x(m), y1: 0, y2: SH, class: 'midnight' }));
  cuts.slice(0, -1).forEach((from, i) => {
    const wide = x(cuts[i + 1]) - x(from), long = dayName(from), short = day(from), both = `${long}, ${short}`;
    const name = [long === 'Tomorrow' ? both : long, long, short].find(t => t.length * 7.2 + 4 < wide);
    if (name) s.append(text(x(from) + wide / 2, SH - 2, 12, 700, name));
  });
  const p = hours.reduce((a, b) => (b.high > a.high ? b : a)), px = x(p.start) + w / 2, say = `${momentName(p.start, nowS(), hourOf, dayOf, day)}, ${clock(p.start)}: ${sp(p.high)} ${unitLabel()}`;
  const words = svg('text', { y: 12.7, 'font-size': 11.5, 'font-weight': 700, class: 'tagText' }, say);
  s.append(words); // measured in place: the box has to fit the words in any unit and language
  const wide = (words.getComputedTextLength() || say.length * 7) + 29, left = Math.max(0, Math.min(SW - wide, px - wide / 2)), tip = Math.max(6, Math.min(SW - 6, px));
  words.setAttribute('x', left + 21);
  s.append(svg('rect', { x: left, y: 0, width: wide, height: 17, rx: 5, class: 'tagBox' }), svg('path', { d: `M${tip - 4.5} 16.5h9l-4.5 5z`, class: 'tagBox' }), svg('path', { d: `M${left + 12} 4l5 8.8h-10z`, class: 'tagText' }), words);
}

const niceName = n => (n === n.toUpperCase() ? n.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()) : n);
function away(km) {
  const miles = state.unit === 'mph' || state.unit === 'kn';
  return `${Math.max(1, Math.round(miles ? km / 1.609 : km))} ${miles ? 'mi' : 'km'} away`;
}

// Past days: a bar from the likely to the worst-case gust, and a dot for the gust that was measured.
function drawCheck() {
  const c = state.entry.check, days = c?.days || [];
  $('check').hidden = !state.place || days.length < 3 || nowS() - c.at > 36 * 3600; // the rows only name weekdays, so old ones would mislead
  if ($('check').hidden) return;
  const v = verdict(days, sp), u = unitLabel(), n = v?.days;
  const near = v && Math.abs(v.bias) < 1.35; // 3 mph
  $('verdict').replaceChildren(...(!v ? ['Too few gusty days lately to judge.'] : [
    el('b', { textContent: v.above ? `Gusts went above the worst case on ${v.above} of ${n} gusty days` : `Gusts stayed within the worst case on all ${n} gusty days` }),
    near ? '. The likely gust was about right.' : `. They were typically ${sp(Math.abs(v.bias))} ${u} ${v.bias > 0 ? 'stronger' : 'weaker'} than the likely gust.`]));
  const top = Math.max(...days.map(d => Math.max(d.worst, d.gust || 0))) * 1.05, W = 120, x = s => 5 + s / top * (W - 10);
  $('checkRows').replaceChildren(...days.map(d => {
    const g = svg('svg', { viewBox: `0 0 ${W} 16`, 'aria-hidden': 'true' });
    g.append(svg('line', { x1: 5, x2: W - 5, y1: 8, y2: 8, class: 'track' }),
      svg('rect', { x: x(d.likely), y: 3, width: Math.max(2, x(d.worst) - x(d.likely)), height: 10, rx: 3, class: 'span' }));
    if (d.gust) g.append(svg('circle', { cx: x(d.gust), cy: 8, r: 4.5, class: 'hit' }));
    const a = sp(d.likely), b = sp(d.worst);
    return el('tr', {}, el('td', { textContent: fmt(d.start + 43200, { weekday: 'short' }) }), el('td', { className: 'plot' }, g),
      el('td', { textContent: a === b ? String(a) : `${a}–${b}` }), el('td', {}, d.gust ? el('b', { textContent: sp(d.gust) }) : 'no gusts'));
  }));
  $('checkNote').textContent = `Peak gusts in ${u}, measured at ${niceName(c.name)}, ${away(c.km)}, next to the forecast for that spot from about a day before. “No gusts” means the station reported none. Your spot can differ, and past days do not promise the next one.`;
}

function drawMeasured() {
  const o = state.entry.obs, box = $('measured');
  box.hidden = !isCurrent(o, nowS());
  if (box.hidden) return;
  const calm = o.speed < 0.3, wind = calm ? 'calm' : `${o.dir == null ? '' : compass(o.dir) + ' '}${sp(o.speed)} ${unitLabel()}${o.gust && sp(o.gust) > sp(o.speed) ? `, gusts ${sp(o.gust)}` : ''}`;
  box.replaceChildren(el('b', { textContent: `Measured: ${wind}` }), ` at ${niceName(o.name)}, ${away(o.km)}, ${Math.max(1, Math.round((nowS() - o.time) / 60))} min ago`);
}

function drawKey() {
  const s = $('sample');
  // Miniature of one ring: average inside, gust outside.
  const mini = (r0, r1, c) => {
    const p = (r, a) => `${(32 + r * Math.sin(a)).toFixed(1)} ${(62 - r * Math.cos(a)).toFixed(1)}`, a = .5;
    return svg('path', { d: `M${p(r1, -a)}A${r1} ${r1} 0 0 1 ${p(r1, a)}L${p(r0, a)}A${r0} ${r0} 0 0 0 ${p(r0, -a)}Z`, class: 'w ' + c });
  };
  s.replaceChildren(mini(34, 47, 's1'), mini(48.5, 58, 's4'));
  const worst = state.live.find(isWind);
  if (worst) $('tintSample').setAttribute('class', 'tintFill ' + level(worst.severity));
  const edges = stepEdges(state.unit);
  $('usualKey').hidden = !usualArcs().length;
  $('forces').replaceChildren(...edges.map((e, i) => {
    const sw = svg('svg', { width: 14, height: 14, 'aria-hidden': 'true' }); sw.append(svg('rect', { width: 14, height: 14, rx: 3, class: 'w s' + i }));
    return el('li', {}, sw, el('span', { className: 'range', textContent: i === 5 ? `${e}+` : `${e}–${edges[i + 1] - 1}` }), STEP_NAMES[i]);
  }));
  for (const scale of document.querySelectorAll('.scale')) scale.replaceChildren(...edges.map((e, i) => {
    const sw = svg('svg', { 'aria-hidden': 'true' }); sw.append(svg('rect', { width: '100%', height: '100%', class: 's' + i }));
    return el('div', {}, sw, i === 5 ? `${e}+` : i ? String(e) : `0 ${unitLabel()}`);
  }));
}

function select(i) {
  if (!state.bands.length) return;
  state.sel = i = Math.max(0, Math.min(state.bands.length - 1, i));
  const b = state.bands[i];
  $('selG').replaceChildren(svg('circle', { cx: C, cy: C, r: rAt(i + .5), 'stroke-width': rAt(1) - rAt(0), class: 'selRing' }), ...[i, i + 1].map(k => svg('circle', { cx: C, cy: C, r: rAt(k), class: 'selEdge' })));
  const peak = peakIndex();
  $('when').replaceChildren(nameOf(b), el('span', { textContent: `${clock(b.start)} – ${clock(b.end)}` }));
  $('peakTag').hidden = i !== peak; $('toPeak').hidden = i === peak;
  const w = SW / 48;
  for (const mark of [$('stripSel'), $('stripMark')]) { mark?.setAttribute('x', b.offset * w); mark?.setAttribute('width', b.hours * w); }
  const likely = likelyGust(b);
  const unit = () => el('small', { textContent: unitLabel() });
  $('avg').textContent = sp(b.avg); $('gust').replaceChildren(String(sp(b.gust)), ...(likely === null ? [unit()] : [])); $('dir').textContent = b.variable ? 'Var.' : from(b);
  $('likelyBox').hidden = likely === null;
  if (likely !== null) $('likely').replaceChildren(String(sp(likely)), unit());
  $('gustLabel').textContent = likely === null ? 'Max gust' : 'Worst case';
  $('dirLabel').textContent = b.variable ? 'From' : `From ${Math.round(b.mean) % 360}°`;
  drawDots(b);
  for (const box of [$('notes'), $('unusual')]) [...box.children].forEach((n, k) => n.classList.toggle('on', k === i));
  [...$('rows').children].forEach((r, k) => { r.classList.toggle('on', k === i); r.querySelector('button').setAttribute('aria-pressed', k === i); });
  const d = $('dial');
  d.setAttribute('aria-valuemin', 1); d.setAttribute('aria-valuemax', state.bands.length); d.setAttribute('aria-valuenow', i + 1);
  d.setAttribute('aria-valuetext', `${nameOf(b)}, ${span(b.start, b.end)}, from ${from(b)}, average ${sp(b.avg)} ${unitLabel()}, ${forceName(b.avg, state.unit)}, ${likely === null ? '' : `likely gusts ${sp(likely)}, `}gusts up to ${sp(b.gust)}`);
}

// A period the reader chose stays open through refreshes; otherwise the peak is shown. It is remembered
// by its time, because the rings move on with the clock.
const pickPeriod = i => { select(i); const b = state.bands[state.sel]; state.picked = b ? (b.start + b.end) / 2 : false; };
const pickedIndex = () => { const i = state.bands.findIndex(b => state.picked < b.end); return i < 0 ? state.bands.length - 1 : i; };

function drawRows() {
  const swatch = v => { const s = svg('svg', { 'aria-hidden': 'true' }); s.append(svg('rect', { width: 10, height: 10, rx: 2, class: 'w s' + stepOf(v, state.unit) })); return el('span', { className: 'sw' }, s); };
  $('rows').replaceChildren(...state.bands.map((b, i) => {
    const tr = el('tr', {},
      el('td', {}, el('button', { type: 'button' }, nameOf(b), el('small', { textContent: `${clock(b.start)} – ${clock(b.end)}` }))),
      el('td', { textContent: b.variable ? 'Var.' : from(b) }),
      el('td', {}, swatch(b.avg), String(sp(b.avg))),
      el('td', {}, swatch(b.gust), likelyGust(b) === null || sp(likelyGust(b)) === sp(b.gust) ? String(sp(b.gust)) : `${sp(likelyGust(b))}–${sp(b.gust)}`));
    tr.onclick = () => pickPeriod(i);
    return tr;
  }));
}

// ---------- warnings ----------
const level = s => (s === 'Extreme' ? 'extreme' : s === 'Severe' ? 'severe' : 'minor');
const phase = a => {
  if (!tz()) return a.start > nowS() ? 'Starts later' : 'In effect now'; // no local clock until the forecast arrives
  const end = a.end ? stamp(a.end) : null;
  if (a.start > nowS()) return `Starts ${stamp(a.start)}${end ? `, ends ${end}` : ''}`;
  return end ? `In effect until ${end}` : 'In effect now';
};
function drawAlerts() {
  const box = $('alerts'), a = state.alerts, e = state.entry;
  state.live = a ? liveAlerts(a.list, nowS()) : [];
  const quiet = t => box.replaceChildren(el('p', { className: 'quiet', textContent: t }));
  if (!state.place) return box.replaceChildren();
  if (state.live.length) {
    const top = state.live[0], more = state.live.length - 1;
    const icon = svg('svg', { width: 28, height: 28, viewBox: '0 0 28 28', 'aria-hidden': 'true' });
    icon.append(svg('path', { d: 'M14 4 25 24H3Z' }), svg('path', { d: 'M14 11v6M14 20.6v.1' }));
    const btn = el('button', { type: 'button', className: 'banner ' + level(top.severity) }, icon,
      el('span', {}, el('b', { textContent: top.event + (more ? ` + ${more} more` : '') }),
        el('small', { textContent: (top.gust ? `Gusts up to ${sp(top.gust)} ${unitLabel()}, ` : '') + (top.gust ? phase(top).replace(/^In effect /, '').replace(/^S/, 's') : phase(top)) }),
        ...(e.alertsFailed ? [el('small', { textContent: `Could not check for changes since ${fetched(a.at)}` })] : [])),
      el('span', { className: 'more', textContent: 'Details' }));
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.onclick = openAlerts;
    return box.replaceChildren(btn);
  }
  if (a && !a.covered) return quiet('Warnings are not available here. They cover the United States only.');
  if (e.alertsFailed && !e.alertsBusy) return quiet('Warnings could not be checked. There may be one in effect.');
  // Only a recent check may claim there is nothing; an old one waits for the new reply.
  if (!a || nowS() - a.at > ALL_CLEAR_AGE) return quiet('Checking for warnings…');
  quiet('No warnings in effect');
}
function openAlerts() {
  const row = (k, v) => (v ? [el('dt', { textContent: k }), el('dd', { textContent: v })] : []);
  const part = (h, t) => (t ? [el('h4', { textContent: h }), el('p', { className: 'txt', textContent: unwrap(t) })] : []);
  $('alertTitle').textContent = state.live.length === 1 ? 'Weather alert' : `${state.live.length} weather alerts`;
  $('alertBody').replaceChildren(...state.live.map(a => el('article', { className: 'alert' },
    el('h3', { textContent: a.event }),
    el('span', { className: 'tag ' + level(a.severity), textContent: phase(a) }),
    el('p', { textContent: a.headline || a.nwsHeadline || '' }),
    ...part('What to do', a.instruction), ...part('Details', a.description),
    el('dl', {}, ...row('Severity', a.severity), ...row('Certainty', a.certainty), ...row('Urgency', a.urgency), ...row('Response', a.response),
      ...row('Starts', a.start && stamp(a.start)), ...row(a.openEnded ? 'Expires' : 'Ends', a.end && stamp(a.end)),
      ...row('Issued', a.sent && stamp(a.sent)), ...row('Issued by', a.sender), ...row('Area', a.area)))),
    el('p', {}, el('a', { href: `https://forecast.weather.gov/MapClick.php?lat=${state.place.lat}&lon=${state.place.lon}`, target: '_blank', rel: 'noopener', textContent: 'Open the National Weather Service page for this place' })));
  $('alertDlg').showModal(); $('alertDlg').scrollTop = 0;
}

// ---------- page ----------
function render() {
  const p = state.place;
  $('placeName').textContent = p ? p.name : 'Choose a place';
  document.title = p ? `${p.name} wind` : 'Wind Bullseye';
  $('empty').hidden = !!p;
  state.bands = state.data ? buildBands(state.data.hourly, nowS(), hourOf) : [];
  drawAlerts();
  const e = state.entry, d = state.data;
  let note = '';
  if (d && !state.bands.length) note = `The saved forecast from ${fetched(d.at)} has run out. Connect to load a new one.`;
  else if (e.windBusy) note = d ? '' : 'Loading the forecast…';
  else if (e.windFailed && d) note = `${navigator.onLine ? 'The forecast could not be updated.' : 'You are offline.'} Showing the one from ${fetched(d.at)}.`;
  else if (e.windFailed) note = `${navigator.onLine ? 'The forecast could not be loaded.' : 'You are offline and this place has no saved forecast.'} Trying again shortly.`;
  drawFreshness();
  $('notice').hidden = !note; $('notice').textContent = note;
  $('forecast').hidden = !state.bands.length;
  $('forecast').classList.toggle('example', !p);
  $('exampleTitle').hidden = !!p;
  $('limits').hidden = !p;
  if (!state.bands.length) { $('answer').hidden = true; return; }
  drawAnswer(); drawDial(); drawStrip(); drawMeasured(); drawNotes(); drawReports(); drawRows(); drawCheck(); drawKey();
  $('sure').hidden = $('check').hidden && ![$('notes'), $('unusual')].some(n => n.textContent);
  $('sureBtn').disabled = $('check').hidden && $('models').hidden && !$('unusual').textContent; // nothing to open
  select(state.picked ? pickedIndex() : peakIndex());
  $('source').replaceChildren('Forecast by ', el('a', { href: 'https://open-meteo.com/', target: '_blank', rel: 'noopener', textContent: 'Open-Meteo' }), `, wind at 10 m. ${state.data.models > 1 ? `Worst case is the highest of ${state.data.models} models, likely is the middle one.` : 'Other models could not be loaded, so max gust comes from one model and may be low.'} ${isCurrent(state.entry.obs, nowS()) ? 'Measured wind from the US National Weather Service. ' : ''}${state.entry.trend ? 'Changes since yesterday compare gusts with forecasts made about a day ago. ' : ''}Times are local to the place.`);
}

function drawFreshness() {
  const e = state.entry, busy = !!(e.windBusy || e.alertsBusy);
  $('fresh').hidden = !state.place;
  $('windAt').textContent = e.data ? `Forecast ${fetched(e.data.at)}` : 'No forecast yet';
  $('alertsAt').textContent = !e.alerts ? 'Warnings not checked yet' : e.alerts.covered ? `Warnings ${fetched(e.alerts.at)}` : '';
  $('dialAt').hidden = !state.place || !e.data;
  $('dialAt').replaceChildren('Updated', el('br'), e.data ? fetched(e.data.at) : '');
  $('refresh').classList.toggle('busy', busy);
  $('refresh').setAttribute('aria-disabled', busy);
  $('refreshText').textContent = busy ? 'Updating…' : e.data && !e.windFailed && !e.alertsFailed ? `Refresh, updated ${fetched(e.data.at)}` : 'Refresh';
  $('refresh').hidden = !state.place;
}
for (const a of document.querySelectorAll('a[href="#terms"]')) a.onclick = e => { e.preventDefault(); $('menuDlg').showModal(); $('terms').open = true; $('terms').scrollIntoView(); };
$('menuBtn').onclick = () => { $('shareMsg').textContent = ''; $('menuDlg').showModal(); $('menuDlg').scrollTop = 0; };

// Sections stay the way the reader left them.
const keepOpen = (id, open) => store.set('open', [...store.get('open', []).filter(x => x !== id), ...(open ? [id] : [])]);
for (const d of document.querySelectorAll('details.fold')) {
  d.open = store.get('open', []).includes(d.id);
  d.addEventListener('toggle', () => keepOpen(d.id, d.open));
}
// These two are not details elements: one shows its notes even when closed, the other sits in a heading.
function folding(id, btn, more) {
  const show = open => { btn.setAttribute('aria-expanded', open); more.hidden = !open; };
  show(store.get('open', []).includes(id));
  btn.onclick = () => { const open = more.hidden; show(open); keepOpen(id, open); };
}
folding('sure', $('sureBtn'), $('sureMore'));
folding('answer', $('answerBtn'), $('answerText'));

// The page must not scroll behind an open dialog. iPhones also need the body pinned (style.css).
let pageY = 0;
const lock = new MutationObserver(() => {
  const root = document.documentElement, open = !!document.querySelector('dialog[open]');
  if (open === root.classList.contains('locked')) return;
  if (open) {
    pageY = scrollY;
    root.style.setProperty('--pageY', `${-pageY}px`);
    root.style.paddingRight = `${innerWidth - root.clientWidth}px`; // where the scrollbar was
  }
  root.classList.toggle('locked', open);
  if (!open) { root.style.paddingRight = ''; scrollTo(0, pageY); }
});
for (const d of document.querySelectorAll('dialog')) lock.observe(d, { attributeFilter: ['open'] });
$('refresh').onclick = () => refresh(true);

// Shares the app's own address only, never the open place.
$('share').onclick = async () => {
  const url = new URL('./', location.href).href;
  if (navigator.share) {
    try { return await navigator.share({ title: 'Wind Bullseye', text: '48 hours of wind on one dial', url }); }
    catch (e) { if (e.name === 'AbortError') return; } // closed without sharing
  }
  try { await navigator.clipboard.writeText(url); $('shareMsg').textContent = 'Link copied'; }
  catch { $('shareMsg').textContent = url; }
};

// Home screen steps: only for the reader's own phone when it is known, and none in the installed app.
{
  const ua = navigator.userAgent, android = /Android/.test(ua);
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1); // iPads call themselves Macs
  $('install').hidden = !!navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  $('stepsIos').hidden = android;
  $('stepsAndroid').hidden = ios;
}

for (const k in UNITS) $('unit').append(el('option', { value: k, textContent: UNITS[k].label }));
$('unit').value = state.unit;
$('unit').onchange = e => { state.unit = e.target.value; store.set('unit', state.unit); render(); };

$('theme').value = windTheme.get();
$('theme').onchange = e => { windTheme.set(e.target.value); store.set('theme', e.target.value); };

const dial = $('dial');
function pick(e) {
  const r = dial.getBoundingClientRect(), k = dial.viewBox.baseVal.width / r.width;
  const q = Math.hypot(e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2) * k; // the dial is centered in its box
  if (q > R1 + 6) return;
  pickPeriod(Math.floor((q - R0) / ((R1 - R0) / state.bands.length)));
}
function pickHour(e) {
  const r = $('strip').getBoundingClientRect(), hour = (e.clientX - r.left) / r.width * 48;
  const i = state.bands.findIndex(b => hour < b.offset + b.hours);
  pickPeriod(i < 0 ? state.bands.length - 1 : i);
}
$('toPeak').onclick = () => { state.picked = false; select(peakIndex()); };
// Tap, or slide a finger across, to go through the periods.
for (const [graph, onSlide] of [[dial, pick], [$('strip'), pickHour]]) {
  graph.addEventListener('pointerdown', onSlide);
  graph.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' || e.buttons) onSlide(e); });
}
dial.addEventListener('keydown', e => {
  const to = { ArrowRight: state.sel + 1, ArrowUp: state.sel + 1, ArrowLeft: state.sel - 1, ArrowDown: state.sel - 1, Home: 0, End: 99 }[e.key];
  if (to !== undefined) { e.preventDefault(); pickPeriod(to); }
});

// ---------- place picker ----------
const msg = t => { $('searchMsg').textContent = t; };
function placeButton(p) {
  const b = el('button', { type: 'button', className: 'go' }, el('span', { textContent: p.name }), ...(p.detail ? [el('small', { textContent: p.detail })] : []));
  b.onclick = () => choose(p);
  return b;
}
const listResults = found => $('results').replaceChildren(...found.map(p => el('li', {}, placeButton(p))));

function drawPlaces() {
  $('saved').replaceChildren(...state.places.map(p => {
    const go = placeButton(p), del = el('button', { type: 'button', className: 'del', textContent: 'Remove' });
    if (samePlace(p, state.place)) go.setAttribute('aria-current', 'true');
    del.setAttribute('aria-label', `Remove ${p.name}`);
    const row = el('li', { className: 'saved' }, el('div', { className: 'slide' }, go, del));
    del.onclick = () => drop(p);
    go.onkeydown = e => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); drop(p); } };
    swipeable(row, () => drop(p));
    return row;
  }));
  $('swipeHint').hidden = !state.places.length;
}

// Drag a row sideways past a third of its width, or flick it, to remove it.
function swipeable(row, done) {
  const slide = row.firstChild;
  let x0, y0, t0, dx = 0, on = false, moved = false;
  slide.addEventListener('pointerdown', e => { if (e.button) return; x0 = e.clientX; y0 = e.clientY; t0 = e.timeStamp; dx = 0; on = true; moved = false; });
  slide.addEventListener('pointermove', e => {
    if (!on) return;
    dx = e.clientX - x0;
    if (!moved) {
      if (Math.abs(e.clientY - y0) > 10 && Math.abs(dx) < 10) { on = false; return; }
      if (Math.abs(dx) < 10) return;
      moved = true; slide.setPointerCapture(e.pointerId); row.classList.add('moving');
    }
    row.classList.toggle('right', dx > 0);
    slide.style.transform = `translateX(${dx}px)`;
  });
  const end = e => {
    if (!on) return;
    on = false;
    if (!moved) return;
    const w = row.clientWidth, fast = Math.abs(dx) > 40 && Math.abs(dx) / Math.max(1, e.timeStamp - t0) > 0.6;
    row.classList.remove('moving');
    if (e.type === 'pointerup' && (Math.abs(dx) > w / 3 || fast)) {
      slide.style.transform = `translateX(${dx > 0 ? w : -w}px)`;
      setTimeout(done, 160);
    } else slide.style.transform = '';
  };
  slide.addEventListener('pointerup', end);
  slide.addEventListener('pointercancel', end);
  // A drag must not also count as a tap on the place.
  slide.addEventListener('click', e => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
}

function drop(p) {
  const undo = removePlace(p);
  if (!undo) return;
  drawPlaces();
  if (!state.places.length) expandSearch(true);
  const b = el('button', { type: 'button', textContent: 'Undo' });
  b.onclick = () => { undo(); drawPlaces(); $('undo').hidden = true; expandSearch(false); };
  $('undo').replaceChildren(el('span', { textContent: `${p.name} removed` }), b);
  $('undo').hidden = false;
}

function expandSearch(open, focus = false) {
  $('searchPanel').hidden = !open;
  $('searchToggle').setAttribute('aria-expanded', open);
  $('searchToggle').hidden = !state.places.length;
  if (!open) return;
  $('q').value = ''; msg(''); listResults([]);
  if (focus) $('q').focus();
}
$('searchToggle').onclick = () => expandSearch($('searchPanel').hidden, true);

function openPicker() {
  syncPlaces();
  $('undo').hidden = true;
  drawPlaces();
  expandSearch(!state.places.length);
  $('placeDlg').showModal();
  ($('saved').querySelector('[aria-current]') || $('q')).focus();
}
$('place').onclick = $('emptySearch').onclick = openPicker;

const { PR, ...stateName } = STATES; // the place search lists Puerto Rico as a country
const stateCode = Object.fromEntries(Object.entries(stateName).map(([k, v]) => [v, k]));
// "chicago il" and "chicago illinois" become "chicago, il".
const stateTail = new RegExp(`^(.*\\S)\\s+(${Object.entries(stateName).flat().join('|')})$`, 'i');
const splitState = q => (q.includes(',') ? q : q.replace(stateTail, '$1, $2'));
let searchId = 0;
$('searchForm').onsubmit = async e => {
  e.preventDefault();
  const q = $('q').value.trim(), id = ++searchId;
  if (!q) return;
  $('q').blur(); // close the keyboard now, so the results are not moving when they are tapped
  const c = parseCoords(q);
  if (c) return choose({ ...c, name: `${c.lat.toFixed(3)}, ${c.lon.toFixed(3)}`, unnamed: true });
  msg('Searching…'); $('results').replaceChildren();
  // The search service matches the town only, so "Chicago, IL" is filtered here.
  const [town, ...rest] = splitState(q).split(',').map(s => s.trim()).filter(Boolean);
  try {
    const d = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(town || q)}&count=${rest.length ? 50 : 8}&language=en&format=json`);
    if (id !== searchId) return;
    let found = d.results || [];
    if (rest.length) {
      const want = rest.map(r => (stateName[r.toUpperCase()] || r).toLowerCase());
      const hits = found.filter(r => want.every((w, i) => [r.admin1, r.country, r.country_code, rest[i].toUpperCase() === 'USA' ? 'usa' : ''].some(x => x?.toLowerCase().startsWith(w))));
      if (hits.length) found = hits;
    }
    // The service also returns former or alternative names: drop them when real matches exist.
    const named = found.filter(r => r.name.toLowerCase().includes(town.toLowerCase()));
    if (named.length) found = named;
    listResults(found.slice(0, 8).map(r => ({ name: stateCode[r.admin1] && r.country_code === 'US' ? `${r.name}, ${stateCode[r.admin1]}` : r.name, detail: [r.admin1, r.country].filter(Boolean).join(', '), lat: r.latitude, lon: r.longitude })));
    msg(found.length ? '' : `No place called "${q}". Check the spelling or enter coordinates like 41.88, -87.63.`);
  } catch {
    if (id === searchId) msg('Place search could not be reached. You can still enter coordinates like 41.88, -87.63.');
  }
};

// Asks the browser for a position and opens it. `say` shows progress wherever the person is looking.
function locate(say) {
  if (!navigator.geolocation) return say('This browser cannot share your location. Search for a place instead.');
  say('Finding your location…');
  const before = state.place;
  navigator.geolocation.getCurrentPosition(
    g => {
      if (state.place !== before) return; // a place was picked while waiting
      say('');
      // GPS drifts a little each time: reuse a saved place within about 2 km instead of adding another.
      const near = state.places.find(p => Math.hypot(p.lat - g.coords.latitude, (p.lon - g.coords.longitude) * Math.cos(p.lat * Math.PI / 180)) < 0.02);
      if (near) return choose(near);
      choose({ lat: g.coords.latitude, lon: g.coords.longitude, name: 'My location', unnamed: true });
    },
    e => say(e.code === 1 ? 'Location access is off for this site. Turn it on in your browser settings, or search for a place.' : 'Your location could not be found. Search for a place instead.'),
    { timeout: 15000, maximumAge: 300000 });
}
const emptyMsg = t => { $('emptyMsg').textContent = t; };
$('emptyGps').onclick = () => locate(emptyMsg);
$('gps').onclick = () => locate(msg);

for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', e => {
  if (e.target.closest('[data-close]')) return d.close();
  const r = d.getBoundingClientRect(); // clicks on the backdrop report the dialog as target
  if (e.target === d && (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right)) d.close();
});

// ---------- lifecycle ----------
// Ticks while the app is on screen. isDue() in wind.js decides what is old enough to fetch again.
document.addEventListener('visibilitychange', () => refresh());
addEventListener('pageshow', e => { if (e.persisted) refresh(); });
addEventListener('online', () => { const e = state.entry; if (e.windFailed || e.alertsFailed) refresh(true); else refresh(); });
addEventListener('offline', () => render());
setInterval(() => refresh(), 30000);

// A load that was cut off by closing the app must not look busy or failed now.
for (const e of Object.values(entries)) for (const k in e) if (/(Busy|Failed|Retry)$/.test(k)) delete e[k];
refresh(); render();
if ('serviceWorker' in navigator) watchForUpdates().catch(() => { /* no offline copy, app still works */ });

async function watchForUpdates() {
  const sw = navigator.serviceWorker;
  const reg = await sw.register('sw.js', { updateViaCache: 'none' });
  // A worker only counts as an update if an older version is already running this page.
  const offer = () => { $('update').hidden = !(reg.waiting && sw.controller); };
  const follow = w => w?.addEventListener('statechange', offer);
  follow(reg.installing);
  reg.addEventListener('updatefound', () => follow(reg.installing));
  offer();

  let accepted = false;
  $('updateBtn').onclick = () => {
    if (!reg.waiting) return location.reload();
    accepted = true;
    $('updateBtn').disabled = true; $('updateBtn').textContent = 'Updating…';
    reg.waiting.postMessage('update');
  };
  sw.addEventListener('controllerchange', () => { if (accepted) location.reload(); });

  let checked = nowS();
  const check = () => {
    if (document.hidden || nowS() - checked < 300) return;
    checked = nowS();
    reg.update().catch(() => {});
  };
  document.addEventListener('visibilitychange', check);
  setInterval(check, 60000);
}
