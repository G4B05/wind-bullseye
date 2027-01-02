# Wind Bullseye

[![Wind Bullseye on two phones, in light and dark: a dial with colored wedges for wind direction and strength over the next 48 hours, hourly bars and the likely and worst-case gusts](docs/screenshot.png)](https://g4b05.github.io/wind-bullseye/)

**[Open the app](https://g4b05.github.io/wind-bullseye/)**. It is free, needs no account and works on any phone or computer.

> **For general information only. Not for flying, boating or safety decisions.** Forecasts and warnings can be wrong or missing. The app and its code come as is, without warranty, and you use them at your own risk. Read the [full disclaimer](DISCLAIMER.md).

A static PWA showing 48 hours of wind on one dial. No build step, no API keys, no dependencies.

- **Angle**: where the wind blows from. A wedge is centered on the period's mean direction (the notch), and widens as direction varies. A thin full ring means no steady direction.
- **Rings**: parts of the day, center outwards from now: morning, afternoon and night, then whole days and nights, 48 hours in all. Night rings are darker. The cuts are at 6 AM, noon and 6 PM local time (`dayParts` in `wind.js`). A triangle marks the wedge with the strongest gusts. The headline and the peak label use the same names (`momentName`).
- **Color**: speed, in six groups of the Beaufort scale. The inner part of a wedge is the average, the outer edge the max gust, which is the highest of up to six models (`GUST_MODELS` in `app.js`). Average and direction come from the best local model.
- **Shaded ring**: a wind alert covers some or all of that period. The alert's own gust figure is read from its text.

Run it with `npm start` (http://localhost:8080). Test it with `npm test`.
After changing any app file, run `npm run stamp`. Installed apps then show an Update button. `npm test` fails if you forget.

Deploy by copying the folder to any HTTPS host. Installing and location access need HTTPS.

- **Since yesterday**: a change of 5 mph or more in max gust is noted, comparing the same hours and models with forecasts made about a day ago. ECMWF is not in that archive, so it is left out of the comparison.
- **Band outside the rim**: where strong wind (gusts of 25 mph or more) usually comes from, using the 61 days around today's date in the past ten years at that spot. There can be more than one band, or none if strong wind is rare or comes from everywhere. Shown only when such gusts are forecast.
- **Bars under the dial**: worst-case gust (highest model) for each of the 48 hours; the line is the likely gust (median of the models). Nights are shaded, lines mark midnights, and a label gives the day and hour of the peak.
- **Measured wind**: the nearest US station with a valid reading under 90 minutes old. Within 10 km it replaces the estimate in the center; farther away, up to 40 km, it is only listed with its name and distance.
- **How good was the forecast?**: for the past six days, the likely and worst-case gust forecast about a day ahead for the nearest working US station, next to the peak gust it measured. The forecast archive has no ECMWF gusts, so that model is left out. A verdict needs three days with measured gusts. Stations that read zero for days are skipped everywhere.
- **The sentence at the top** describes the peak of the 48 hours. Its strength follows the likely gust, so a single pessimistic model only makes strong gusts "possible" (`outlook` in `wind.js`). It also names other times, before or after the peak, when gusts get about as strong (`headline`). In a calm forecast an active wind alert takes over the headline.
- **Folded sections** stay the way the reader left them. The headline and the line under "How sure is this?" are always visible. Units, theme, feedback, sharing and the disclaimer are in the menu; failed updates and warnings never are.
- **Storm reports and roads** (US only): wind-related reports within 30 miles from the past two days, in the reporter's own words, and links to the weather office's latest report and the state's road pages.
- **Start screen**: a made-up storm (`exampleForecast` in `wind.js`), always labelled as an example.
- **Dots above the color bar**: each model's max gust for the selected period, also only when strong gusts are forecast.

## Updating

While the app is on screen it rechecks warnings every 2 minutes and the forecast every 15, and retries a failure after a minute. Opening the app fetches whatever is due, and switching places always rechecks warnings. The policy is `isDue` in `wind.js`.

## Feedback

Ideas and problems: [send feedback](https://docs.google.com/forms/d/e/1FAIpQLScmQLe2LhaE8HWJCf4yNIp506Ano9itZINFWaTOWx4WBsVwEw/viewform), no account needed. The app links to the same form and passes nothing to it.

## Privacy

The app asks for the visitor's location only when they tap "Use my location". Places and settings stay in their browser. The chosen place, rounded to about 100 m, is sent to the first two services below to get a forecast. The storm report service only gets a map square of whole degrees around it. There is no tracking.

## Data

- Forecast and place search: Open-Meteo, worldwide. Its free tier is for non-commercial use.
- Warnings and measured wind: US National Weather Service, United States and its waters only.
- Storm reports: made to the US National Weather Service, collected by the Iowa Environmental Mesonet of Iowa State University.

## Copyright and license

© 2026 Wind Bender (G4B05). All rights reserved.

This project has no open source license, on purpose. The app is free to use. You can view the code and fork it on GitHub, as GitHub's terms allow, but you may not otherwise copy, change, publish or sell it without written permission.

The B612 font is not included in this: it has its own license, in `fonts/LICENSE.txt`.
