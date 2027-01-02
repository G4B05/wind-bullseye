import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReports, pickReports, reportBox, reportQuery, inBox, parseArea, STATES, headline, outlook, whenWords, momentName, directionWord, STRONG, exampleForecast, pastDays, measuredDay, isDead, forecastDay, verdict, median, likelyGust, hourlyGusts, distanceKm, nearbyStations, parseObservation, isCurrent, pastWindows, usualDirections, isUnusual, arcName, agreement, pairGusts, gustChange, archiveDay, isDue, highestGusts, HOURS, dayParts, partName, HOUR, buildBands, directionStats, compass, parseAlerts, liveAlerts, alertsDuring, unwrap, statedGust, parseCoords, labelAngle, stepOf, stepEdges, forceName, UNITS } from '../wind.js';

const T0 = 1798416000; // on the hour
const series = (n, f) => {
  const h = { time: [], wind_speed_10m: [], wind_gusts_10m: [], wind_direction_10m: [] };
  for (let i = 0; i < n; i++) { const [s, g, d] = f(i); h.time.push(T0 + i * HOUR); h.wind_speed_10m.push(s); h.wind_gusts_10m.push(g); h.wind_direction_10m.push(d); }
  return h;
};

test('rings cover exactly 48 contiguous hours from the current hour', () => {
  const b = buildBands(series(60, () => [5, 8, 90]), T0 + 2 * HOUR + 1700);
  assert.ok(b.length >= 5);
  assert.equal(b[0].start, T0 + 2 * HOUR);
  assert.equal(b.at(-1).end - b[0].start, 48 * HOUR);
  b.slice(1).forEach((x, i) => assert.equal(x.start, b[i].end));
});
test('a gust stamped at an hour belongs to the hour before it', () => {
  const b = buildBands(series(60, i => [5, i === 1 ? 20 : 8, 90]), T0);
  assert.equal(b[0].gust, 20);
  assert.equal(b[1].gust, 8);
});
test('max gust takes the highest model and keeps the local figure', () => {
  const h = series(60, () => [5, 8, 90]), none = h.time.map(() => null);
  const g = highestGusts(h, { time: h.time.slice(0, 40), wind_gusts_10m_a: h.time.slice(0, 40).map((_, i) => (i === 1 ? 18 : null)), wind_gusts_10m_b: none });
  assert.equal(g.models, 1);
  h.gust_high = g.values;
  const b = buildBands(h, T0);
  assert.equal(b[0].gust, 18); assert.equal(b[0].localGust, 8);
  assert.ok(b.length >= 5); assert.equal(b.at(-1).gust, 8);
});
test('rings without data are dropped, not invented', () => {
  assert.equal(buildBands(series(13, () => [5, 8, 90]), T0).length, 2);
  assert.equal(buildBands(series(13, () => [5, 8, 90]), T0 + 90 * HOUR).length, 0);
});
test('direction averages across north', () => {
  const d = directionStats([{ speed: 5, dir: 350 }, { speed: 5, dir: 10 }]);
  assert.ok(d.mean < 0.01 || d.mean > 359.99);
  assert.ok(Math.abs(d.scatter - 10) < 0.2);
});
test('steady and opposing winds', () => {
  const steady = directionStats([{ speed: 5, dir: 90 }, { speed: 5, dir: 90 }]);
  assert.ok(steady.scatter < 0.01 && !steady.variable);
  assert.ok(directionStats([{ speed: 5, dir: 0 }, { speed: 5, dir: 180 }]).variable);
});
test('compass and colour steps', () => {
  assert.deepEqual([0, 359, 225, 11.3].map(compass), ['N', 'N', 'SW', 'NNE']);
  const mph = [0, 12, 13, 24, 25, 38, 39, 54, 55, 72, 73].map(v => v / UNITS.mph.k);
  assert.deepEqual(mph.map(v => stepOf(v, 'mph')), [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5]);
  assert.deepEqual([0, 12, 41, 60, 80].map(v => forceName(v / UNITS.mph.k, 'mph')), ['Calm', 'Gentle breeze', 'Gale', 'Storm', 'Hurricane force']);
  assert.deepEqual(stepEdges('kn'), [0, 11, 22, 34, 48, 64]);
});
test('alerts: finished ones go, most severe first', () => {
  const mk = (event, severity, onset, ends) => ({ properties: { id: event, event, severity, onset, ends, expires: '2026-12-27T00:00:00Z' } });
  const a = parseAlerts({ features: [mk('Old', 'Extreme', '2026-12-27T00:00:00Z', '2026-12-27T10:00:00Z'), mk('Adv', 'Moderate', '2026-12-28T00:00:00Z', '2026-12-29T00:00:00Z'), mk('Warn', 'Severe', '2026-12-28T10:00:00Z', '2026-12-28T20:00:00Z')] });
  const now = Date.parse('2026-12-28T02:00:00Z') / 1000, live = liveAlerts(a, now);
  assert.deepEqual(live.map(x => x.event), ['Warn', 'Adv']);
  assert.deepEqual(alertsDuring(live, now, now + HOUR).map(x => x.event), ['Adv']);
});
test('a wind alert outranks another of equal severity', () => {
  const mk = event => ({ event, severity: 'Moderate', start: 0, end: null });
  assert.equal(liveAlerts([mk('Special Weather Statement'), mk('Wind Advisory')], 1)[0].event, 'Wind Advisory');
});
test('gust figure is read from alert text', () => {
  const near = (t, v) => assert.ok(Math.abs(statedGust(t) - v) < 0.05, t);
  near('East winds 20 to 30 mph with gusts up to\n45 mph expected.', 20.12);
  near('Gusts to 55 kt. Later gusts up to 35 kt.', 28.29);
  near('gusts 45 to 60 mph', 26.82);
  assert.equal(statedGust('Higher gusts out of passes. Seas 9 ft, winds 30 kt.'), null);
});
test('unwrap keeps bullets and paragraphs', () => {
  assert.equal(unwrap('* WHAT...West winds\n25 mph.\n\n* WHERE...Bay\narea.'), '* WHAT...West winds 25 mph.\n\n* WHERE...Bay area.');
});
test('ring names avoid the wedges and never lie so flat that they overlap', () => {
  const widths = [85, 100, 60, 60, 70], off = a => Math.min(a, 360 - a, Math.abs(a - 180));
  assert.equal(labelAngle(widths.map(() => ({ mid: 200, width: 60 })), widths, 40, 186), 0);
  assert.equal(labelAngle(widths.map(() => ({ mid: 0, width: 140 })), widths, 40, 186), 180);
  for (let mid = 0; mid < 360; mid += 7) assert.ok(off(labelAngle(widths.map((_, i) => (i ? { mid: mid + 20 * i, width: 50 } : null)), widths, 40, 186)) <= 40);
});
const local = shift => t => (((Math.floor(t / HOUR) + shift) % 24) + 24) % 24, dayAt = t => Math.floor(t / (24 * HOUR));
test('parts of the day cover 48 hours whatever the time', () => {
  const midnight = Math.ceil(T0 / 864e2) * 864e2, name = t => 'SunMonTueWedThuFriSat'.slice(new Date(t * 1000).getUTCDay() * 3).slice(0, 3);
  const at = h => { const now = midnight + h * HOUR; let t = now; return dayParts(now, local(0)).map(n => [n, partName({ start: t, end: t += n * HOUR }, now + 600, local(0), dayAt, name)]); };
  for (let h = 0; h < 24; h++) {
    const p = at(h), names = p.map(x => x[1]);
    assert.equal(p.reduce((a, x) => a + x[0], 0), HOURS);
    assert.ok(p.length >= 5 && p.length <= 6, `${h}: ${names}`);
    assert.equal(new Set(names).size, names.length, `${h}: ${names}`);
    assert.ok(p.every(x => x[0] >= 1 && x[0] <= 12));
  }
  const d = i => name(midnight + i * 864e2 + HOUR);
  assert.deepEqual(at(8), [[4, 'This morning'], [6, 'This afternoon'], [12, 'Tonight'], [12, `${d(1)} day`], [12, `${d(1)} night`], [2, `${d(2)} morning`]]);
  assert.deepEqual(at(2).map(x => x[1]), ['Overnight', 'This morning', 'This afternoon', 'Tonight', `${d(1)} day`, `${d(1)} night`]);
  assert.deepEqual(at(18).map(x => x[1]), ['Tonight', `${d(1)} morning`, `${d(1)} afternoon`, `${d(1)} night`, `${d(2)} day`]);
  assert.deepEqual(at(5)[0], [1, 'Overnight']); assert.deepEqual(at(17)[0], [1, 'This afternoon']);
});
test('every hour goes by the name of its ring', () => {
  const midnight = Math.ceil(T0 / 864e2) * 864e2, name = t => 'SunMonTueWedThuFriSat'.slice(new Date(t * 1000).getUTCDay() * 3).slice(0, 3);
  for (let h = 0; h < 24; h++) {
    const start = midnight + h * HOUR, now = start + 600; let t = start;
    for (const n of dayParts(start, local(0))) {
      const ring = partName({ start: t, end: t + n * HOUR }, now, local(0), dayAt, name);
      for (const end = t + n * HOUR; t < end; t += HOUR) {
        const hour = momentName(t, now, local(0), dayAt, name);
        assert.ok(hour === ring || (/ day$/.test(ring) && hour.replace(/ (morning|afternoon)$/, ' day') === ring), `${h}: ${hour} in ${ring}`);
      }
    }
  }
});
test('ring names stay distinct when the clocks change', () => {
  for (const [timeZone, from] of [['Australia/Adelaide', Date.UTC(2027, 3, 2)], ['America/New_York', Date.UTC(2027, 2, 12)], ['America/New_York', Date.UTC(2027, 10, 5)]]) {
    const f = (l, o) => { const x = new Intl.DateTimeFormat(l, { timeZone, ...o }); return t => x.format(t * 1000); };
    const h = f('en-US', { hour: 'numeric', hourCycle: 'h23' }), d = f('en-CA'), name = f('en-US', { weekday: 'short' });
    const place = [t => +h(t), t => Date.parse(d(t)) / 864e5, name];
    for (let k = 0; k < 72; k++) {
      const start = from / 1000 + k * HOUR; let t = start;
      const names = dayParts(start, place[0]).map(n => partName({ start: t, end: t += n * HOUR }, start + 60, ...place));
      assert.equal(new Set(names).size, names.length, `${timeZone} ${k}: ${names}`);
    }
  }
});
test('parts of the day survive a clock change', () => {
  for (const shift of [1, -1]) for (let h = 0; h < 48; h++) { // clocks change at 2 AM, h hours from now
    const p = dayParts(T0 - h * HOUR, t => local(t >= T0 + 2 * HOUR ? shift : 0)(t));
    assert.equal(p.reduce((a, b) => a + b), HOURS); assert.ok(p.length <= 7);
  }
});
test('coordinates', () => {
  assert.deepEqual(parseCoords('38.98, -76.49'), { lat: 38.98, lon: -76.49 });
  assert.equal(parseCoords('21401'), null); assert.equal(parseCoords('99, 10'), null);
});

test('refresh policy', () => {
  const now = 1e6;
  assert.ok(isDue('wind', undefined, 0, now));
  assert.ok(!isDue('wind', now - 600, 0, now)); assert.ok(isDue('wind', now - 900, 0, now));
  assert.ok(!isDue('alerts', now - 60, 0, now)); assert.ok(isDue('alerts', now - 120, 0, now));
  assert.ok(!isDue('alerts', now - 9999, now - 30, now)); assert.ok(isDue('alerts', now - 10, now - 60, now));
  assert.ok(isDue('wind', now + 3600, 0, now));
});

test('gust change compares each hour with a forecast from about a day ago', () => {
  assert.deepEqual([1, 12, 13, 36, 37, 48].map(archiveDay), [1, 1, 2, 2, 3, 3]);
  const time = Array.from({ length: 49 }, (_, i) => T0 + i * HOUR), all = v => time.map(() => v);
  const h = { time,
    wind_gusts_10m_a: all(15), wind_gusts_10m_previous_day1_a: all(12), wind_gusts_10m_previous_day2_a: all(20), wind_gusts_10m_previous_day3_a: all(15),
    wind_gusts_10m_b: all(30), wind_gusts_10m_previous_day1_b: all(null), wind_gusts_10m_previous_day2_b: all(null), wind_gusts_10m_previous_day3_b: all(null) };
  const t = pairGusts(h, T0), band = (from, hours) => ({ start: T0 + from * HOUR, end: T0 + (from + hours) * HOUR, hours });
  assert.equal(gustChange(t, band(0, 12)), 3); // model b has no past, so its 30 must not count
  assert.equal(gustChange(t, band(12, 12)), -5);
  assert.equal(gustChange(t, band(36, 12)), 0);
  assert.equal(gustChange(t, band(44, 12)), null); // mostly past the end of the data
  assert.equal(gustChange(undefined, band(0, 3)), null);
});

const year = dirs => ({ time: dirs.map((_, i) => i * 6 * HOUR), wind_gusts_10m: dirs.map(d => (d == null ? 5 : 15)), wind_direction_10m: dirs.map(d => d ?? 90) });
const mix = (...parts) => parts.flatMap(([d, n]) => Array.from({ length: n }, (_, i) => (d == null ? null : (d + (i % 3) * 8 - 8 + 360) % 360)));

test('usual directions cover the same season in past years', () => {
  const w = pastWindows(Date.UTC(2026, 11, 28) / 1000);
  assert.equal(w.length, 10);
  assert.deepEqual(w[0], ['2025-11-28', '2026-01-27']);
  assert.equal(pastWindows(Date.UTC(2028, 1, 29) / 1000)[0].length, 2);
});

test('usual directions find one or two arcs, across north too', () => {
  const two = usualDirections([year(mix([115, 100], [205, 60], [330, 5], [null, 300]))]);
  assert.equal(two.arcs.length, 2);
  assert.ok(two.share > .8 && !isUnusual(two, 115) && !isUnusual(two, 205) && isUnusual(two, 330) && isUnusual(two, 160));
  assert.match(arcName(two.arcs[0]), /ESE/);
  const north = usualDirections([year(mix([0, 200]))]);
  assert.equal(north.arcs.length, 1);
  assert.ok(!isUnusual(north, 355) && !isUnusual(north, 5) && isUnusual(north, 180));
});

test('no usual direction without enough strong wind, or when it comes from everywhere', () => {
  assert.equal(usualDirections([year(mix([115, 40]))]).arcs.length, 0);
  assert.equal(usualDirections([year(Array.from({ length: 720 }, (_, i) => i % 360))]).arcs.length, 0);
  assert.equal(isUnusual({ arcs: [] }, 90), false);
});

test('model gusts are kept per ring, and disagreement is named', () => {
  const h = series(60, () => [5, 8, 90]), n = h.time.length;
  h.gust_models = [Array(n).fill(9), h.time.map((_, i) => (i === 0 ? 40 : 12)), h.time.map((_, i) => (i === 2 ? null : 20))];
  const b = buildBands(h, T0);
  assert.deepEqual(b[0].models, [9, 12]); // first stamp belongs to the hour before; a gap drops the model
  assert.deepEqual(b[1].models, [9, 12, 20]);
  assert.equal(agreement([10, 12, 13, 18]), 'lone');
  assert.equal(agreement([10, 12, 13]), 'close');
  assert.equal(agreement([10, 14, 17]), 'wide');
  assert.equal(agreement([10, 18]), null);
});

test('likely gust is the middle model, and never below the average wind', () => {
  assert.equal(median([1, 2, 9]), 2);
  assert.equal(median([1, 2, 4, 9]), 3);
  assert.equal(median([]), null);
  assert.equal(likelyGust({ avg: 5, models: [6, 8, 20] }), 8);
  assert.equal(likelyGust({ avg: 9, models: [6, 8, 20] }), 9);
  assert.equal(likelyGust({ avg: 5, models: [6, 20] }), null);
});

test('hourly gusts line up with the rings', () => {
  const h = series(60, i => [5, 8 + (i === 7 ? 10 : 0), 90]), hours = hourlyGusts(h, T0 + 600);
  assert.equal(hours.length, 48);
  assert.equal(hours[0].start, T0);
  const at = hours.find(x => x.high === 18), band = buildBands(h, T0 + 600).find(b => b.gust === 18);
  assert.ok(at.start >= band.start && at.start + HOUR <= band.end);
  assert.equal(at.start, h.time[7] - HOUR); // a stamp covers the hour before it
  assert.equal(at.likely, null);
});

test('stations are sorted by distance and readings are checked', () => {
  assert.ok(Math.abs(distanceKm(41, -87, 42, -87) - 111.2) < 0.5);
  const f = (id, lat) => ({ geometry: { coordinates: [-87, lat] }, properties: { stationIdentifier: id, name: id } });
  assert.deepEqual(nearbyStations({ features: [f('B', 41.2), f('far', 43), f('A', 41.05)] }, 41, -87).map(s => s.id), ['A', 'B']);
  const now = Date.UTC(2026, 0, 1, 12) / 1000, q = (value, qualityControl = 'V', unitCode = 'wmoUnit:km_h-1') => ({ value, qualityControl, unitCode });
  const obs = (p, min = 30) => ({ properties: { timestamp: new Date((now - min * 60) * 1000).toISOString(), windDirection: { value: 90 }, windGust: q(null), ...p } });
  const good = parseObservation(obs({ windSpeed: q(36), windGust: q(54) }), now);
  assert.deepEqual([good.speed, good.gust, good.dir], [10, 15, 90]);
  assert.equal(parseObservation(obs({ windSpeed: q(0) }), now).dir, null);
  assert.equal(parseObservation(obs({ windSpeed: q(null, 'Z') }), now), null);
  assert.equal(parseObservation(obs({ windSpeed: q(36, 'X') }), now), null);
  assert.equal(parseObservation(obs({ windSpeed: q(36, 'V', 'wmoUnit:other') }), now), null);
  assert.equal(parseObservation(obs({ windSpeed: q(36) }, 200), now), null);
  assert.equal(parseObservation({}, now), null);
  assert.equal(isCurrent(good, now), true);
  assert.equal(isCurrent({ at: now }, now), false);
});

test('past days are compared with the forecast made the day before', () => {
  const DAY = 24 * HOUR, days = pastDays(T0, T0 + 3 * DAY + 5 * HOUR);
  assert.equal(days.length, 6);
  assert.equal(days.at(-1), T0 + 2 * DAY);
  const ob = (h, speed, gust = null, qualityControl = 'V') => ({ properties: { timestamp: new Date((T0 + h * HOUR + 60) * 1000).toISOString(),
    windSpeed: { value: speed, unitCode: 'wmoUnit:km_h-1', qualityControl }, windGust: { value: gust, unitCode: 'wmoUnit:km_h-1', qualityControl } } });
  const full = Array.from({ length: 24 }, (_, h) => ob(h, 18, h === 5 ? 54 : null));
  assert.deepEqual(measuredDay({ features: full }, T0), { gust: 15, speed: 5 });
  assert.deepEqual(measuredDay({ features: [...full, ob(7, 300, 300, 'X'), ob(30, 200, 200)] }, T0), { gust: 15, speed: 5 });
  assert.equal(measuredDay({ features: full.slice(0, 12) }, T0), null);
  const zero = measuredDay({ features: full.map((_, h) => ob(h, 0, 0)) }, T0);
  assert.equal(zero.gust, null);
  assert.equal(isDead([zero, zero, zero, null]), true);
  assert.equal(isDead([zero, zero, { gust: 3, speed: 1 }]), false);
  assert.equal(isDead([zero, null]), false);

  const h = { time: Array.from({ length: 49 }, (_, i) => T0 + i * HOUR) };
  [10, 12, 20].forEach((v, i) => { h['wind_gusts_10m_previous_day1_m' + i] = h.time.map((_, k) => (k === 24 ? v : k === 25 ? 99 : 1)); });
  assert.deepEqual(forecastDay(h, T0), { likely: 12, worst: 20 }); // the last hour belongs to this day, the next one does not
  delete h.wind_gusts_10m_previous_day1_m0;
  assert.equal(forecastDay(h, T0), null);

  const d = (gust, likely = 10, worst = 14) => ({ gust, likely, worst });
  assert.equal(verdict([d(11), d(12), d(null)]), null);
  assert.deepEqual(verdict([d(11), d(12), d(18), d(null)]), { days: 3, above: 1, bias: 2 });
  assert.equal(verdict([d(11), d(12), d(14.3)], Math.round).above, 0);
  assert.equal(verdict([d(11), d(12), d(14.6)], Math.round).above, 1);
});

test('the example on the start screen is a complete forecast', () => {
  const bands = buildBands(exampleForecast(T0 + 900).hourly, T0 + 900);
  assert.ok(bands.length >= 5);
  assert.ok(bands.some(b => b.gust > STRONG) && bands.every(b => b.models.length === 6));
});

test('the answer in words', () => {
  assert.deepEqual([[5, 8], [8, 13], [12, 20], [18, 22], [25, 30], [null, 13], [null, 5]].map(a => outlook(...a)), [0, 1, 2, 3, 4, 2, 0]);
  const midnight = Math.ceil(T0 / 864e2) * 864e2, name = t => 'SunMonTueWedThuFriSat'.slice(new Date(t * 1000).getUTCDay() * 3).slice(0, 3);
  const w = (now, h) => whenWords(midnight + h * HOUR, midnight + now * HOUR + 60, local(0), dayAt, name), d = i => name(midnight + i * 864e2);
  assert.equal(w(14, 14), 'right now');
  assert.equal(w(14, 16), 'later this afternoon'); assert.equal(w(20, 26), 'later tonight');
  assert.equal(w(10, 17), 'this afternoon'); // not "this evening": the ring is called "This afternoon"
  assert.equal(w(14, 22), 'tonight'); assert.equal(w(14, 26), 'tonight');
  assert.equal(w(1, 4), 'overnight'); assert.equal(w(1, 20), 'tonight');
  assert.equal(w(22, 32), `${d(1)} morning`);
  assert.equal(w(23, 49), `${d(1)} night`); // 1 AM two days on belongs to the night before
  assert.deepEqual([0, 117, 359, 200].map(directionWord), ['north', 'southeast', 'north', 'south']);
});

test('models only "agree" when they are close', () => {
  assert.equal(agreement([10, 11, 12, 13]), 'close');
  assert.equal(agreement([10, 12, 13, 15]), 'some');
  assert.equal(agreement([10, 13, 15, 17]), 'wide'); // 22 to 38 mph
  assert.equal(agreement([10, 11, 12, 20]), 'lone');
});

test('the headline never hides strong wind that comes before the peak', () => {
  const say = t => (t <= T0 ? 'right now' : `h${(t - T0) / HOUR}`);
  const run = (gust, force, likely = 0.9, weakPeak = false) => {
    const hours = Array.from({ length: 48 }, (_, i) => ({ start: T0 + i * HOUR, high: gust(i), likely: gust(i) * (i === 40 && weakPeak ? 0.6 : likely) }));
    const top = hours.reduce((a, h) => (h.high > a.high ? h : a));
    return headline(hours, { start: top.start, force }, T0 + 60, say);
  };
  // strong now, calm, then a little stronger
  assert.equal(run(i => (i < 4 ? 25 : i > 40 && i < 45 ? 26 + (i === 42) : 5), 3), 'Very strong gusts now, and again h42');
  // strong all the way, peaking later
  assert.equal(run(i => 22 + (i === 30), 3), 'Very strong gusts from now, peaking h30');
  // builds up, with another strength at the start
  assert.equal(run(i => (i < 20 ? 14 : i < 30 ? 22 : 5) + (i === 25), 3), 'Strong gusts now, very strong from h20');
  assert.equal(run(i => (i < 20 ? 12 : i < 30 ? 14 : 5) + (i === 25), 2, 0.85), 'Strong gusts possible now, likely from h20');
  // stronger by the likely gust now than at the peak
  assert.equal(run(i => (i < 4 ? 14 : i === 40 ? 15 : 5), 1, 0.9, true), 'Strong gusts now, possible again h40');
  // one spell, or the peak right now
  assert.equal(run(i => (i === 10 ? 20 : 5), 3), 'Very strong gusts h10');
  assert.equal(run(i => 20 - i / 4, 3), 'Very strong gusts right now');
  // a strong spell between now and the peak, after a lull or in the middle of weaker wind
  assert.equal(run(i => (i < 3 ? 12 : i > 11 && i < 16 ? 23.2 : i > 39 && i < 44 ? 24.4 + (i === 42) / 10 : 5), 3), 'Very strong gusts h12, and again h42');
  assert.equal(run(i => (i > 3 && i < 10 ? 23.2 : i > 38 && i < 42 ? 24 + (i === 40) / 10 : 12), 3), 'Very strong gusts h4, and again h40');
  // another one after the peak
  assert.equal(run(i => (i < 3 ? 24.5 : i > 39 && i < 44 ? 23.2 : 5), 3), 'Very strong gusts now, and again h40');
  // just under the peak's strength still counts, and the peak always reaches its own
  assert.equal(run(i => (i === 5 ? 24.2 : i === 40 ? 24.6 : 5), 4, 1), 'Storm-force gusts h5, and again h40');
  assert.equal(run(i => (i === 40 ? 18 : 5), 3), 'Very strong gusts h40');
  // "from overnight" is not English
  const night = Array.from({ length: 48 }, (_, i) => ({ start: T0 + i * HOUR, high: i > 3 && i < 12 ? 20 + (i === 9) : 5, likely: null }));
  assert.equal(headline(night, { start: T0 + 9 * HOUR, force: 3 }, T0, t => (t < T0 + 6 * HOUR ? 'overnight' : 'tomorrow morning')), 'Very strong gusts overnight, peaking tomorrow morning');
  // spells in the same part of the day are named once
  const coarse = (gust, force = 3) => { const hours = Array.from({ length: 48 }, (_, i) => ({ start: T0 + i * HOUR, high: gust(i), likely: null })); return headline(hours, { start: hours.reduce((a, h) => (h.high > a.high ? h : a)).start, force }, T0 + 60, t => (t < T0 + 20 * HOUR ? 'tonight' : 'Tue day')); };
  assert.equal(coarse(i => (i === 5 || i === 15 ? 20 + i / 100 : 5)), 'Very strong gusts tonight');
  assert.equal(coarse(i => (i === 5 || i === 10 || i === 15 ? 20 + i / 100 : 5)), 'Very strong gusts on and off tonight');
  assert.match(headline(night, { start: T0 + 9 * HOUR, force: 3 }, T0, t => (t < T0 + 6 * HOUR ? 'later tonight' : 'Tue morning')), /^Very strong gusts later tonight, peaking Tue morning$/);
  // more than two
  assert.equal(run(i => (i % 12 === 5 ? 20 + i / 100 : 5), 3), 'Very strong gusts on and off from h5 until h41');
  // a lull of two hours is still the same spell
  assert.equal(run(i => (i < 2 ? 20 : i < 4 ? 5 : i < 9 ? 20 + (i === 8) : 5), 3), 'Very strong gusts from now, peaking h8');
});

test('the office and state behind the storm report and road links', () => {
  const point = (cwa, county, state) => parseArea({ properties: { cwa, county, relativeLocation: { properties: { state } } } });
  assert.deepEqual(point('PQR', 'https://api.weather.gov/zones/county/ORC051', 'WA'), { office: 'PQR', state: 'OR' });
  assert.deepEqual(point('LWX', null, 'DC'), { office: 'LWX', state: 'DC' });
  assert.deepEqual(point('GUM', 'https://api.weather.gov/zones/county/GUC010', 'GU'), { office: 'GUM', state: null });
  assert.deepEqual(point(null, null, undefined), { office: null, state: null });
  assert.equal(Object.keys(STATES).length, 52);
  assert.equal(STATES.WV, 'West Virginia');
});

test('storm reports: wind only, near only, nearest first, in the original words', () => {
  const at = h => new Date((T0 - h * HOUR) * 1000).toISOString();
  const rep = (typetext, lat, lon, h, o = {}) => ({ properties: { typetext, lat, lon, valid: at(h), remark: null, magf: null, unit: null, qualifier: null, source: 'Public', ...o } });
  const list = parseReports({ features: [
    rep('NON-TSTM WND DMG', 45.2, -100, 5, { remark: 'Tree down. &&' }),
    rep('NON-TSTM WND DMG', 45.2, -100, 5, { remark: 'Tree down on wires.  Road closed.' }), // a correction
    rep('NON-TSTM WND GST', 45, -100.1, 2, { magf: 60, unit: 'mph', qualifier: 'M', remark: 'Elevation: 0 feet Observation Site ID: X Data Provider: Y (Z)' }),
    rep('TORNADO', 45, -99.8, 60), rep('SNOW', 45, -100, 1, { magf: 3, unit: 'inch' }), rep('EXTREME WIND CHILL', 45, -100, 1), rep('TSTM WND DMG', 46, -100, 1),
  ] }, 45, -100);
  assert.deepEqual(list.map(r => r.kind), ['Wind gust', 'Tornado', 'Wind damage']);
  assert.ok(Math.abs(list[0].gust - 26.8) < 0.1); assert.equal(list[0].text, ''); assert.equal(compass(list[0].dir), 'W');
  assert.equal(list[2].text, 'Tree down on wires. Road closed.'); assert.equal(compass(list[2].dir), 'N');
  const p = pickReports(list, T0);
  assert.equal(p.total, 2); // the tornado is older than two days
  assert.deepEqual(p.shown.map(r => r.kind), ['Wind damage', 'Wind gust']);
});

test('many gust readings do not push damage reports out, nor the other way round', () => {
  const list = Array.from({ length: 30 }, (_, i) => ({ kind: i === 27 ? 'Tornado' : 'Wind', km: i, time: T0, gust: i % 3 ? 20 : null }));
  const kinds = pickReports(list, T0).shown.map(r => (r.gust === null ? 'd' : 'g')).join('');
  assert.equal(kinds, 'ddddgg');
  assert.deepEqual(pickReports(list, T0).shown.map(r => r.km), [27, 0, 3, 6, 1, 2]); // a tornado comes first, even far away
  assert.equal(pickReports(list.filter(r => r.gust), T0).shown.length, 6);
  assert.equal(pickReports(list.filter(r => !r.gust), T0).shown.length, 6);
});

test('the report request names only whole degrees', () => {
  const box = { south: 45, north: 47, west: -101, east: -99 };
  assert.deepEqual(reportBox(45.678, -100.123), box);
  assert.deepEqual(reportQuery(45.678, -100.123, T0 + 100), { ...box, sts: new Date((T0 - 48 * HOUR) * 1000).toISOString().slice(0, 16) + 'Z', ets: new Date((T0 + HOUR) * 1000).toISOString().slice(0, 16) + 'Z' });
  const at = (lat, lon) => ({ properties: { lat, lon } });
  assert.ok(inBox({ features: [] }, box)); assert.ok(inBox({ features: [at(46, -100)] }, box));
  assert.ok(!inBox({ features: [at(46, -100), at(39, -77)] }, box)); assert.ok(!inBox({}, box));
});
