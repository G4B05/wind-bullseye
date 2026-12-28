# Wind Bullseye

A static PWA showing 48 hours of wind on one dial. No build step, no API keys, no dependencies.

- **Angle**: where the wind blows from. A wedge is centered on the period's mean direction (the notch), and widens as direction varies. A thin full ring means no steady direction.
- **Rings**: time from now, center outwards: 3, 3, 6, 12, 12 and 12 h. Change `BAND_HOURS` in `wind.js`.
- **Color**: speed, in six groups of the Beaufort scale. The inner part of a wedge is the average, the outer edge the max gust, which is the highest of up to six models (`GUST_MODELS` in `app.js`). Average and direction come from the best local model. A toggle switches between a one-hue gradient and a multi-color scale.
- **Shaded ring**: a wind alert covers some or all of that period. The alert's own gust figure is read from its text.

Run it with `npm start` (http://localhost:8080). Test it with `npm test`.
After changing any app file, run `npm run stamp`. Installed apps then show an Update button. `npm test` fails if you forget.

Deploy by copying the folder to any HTTPS host. Installing and location access need HTTPS.

- **Since yesterday**: a change of 5 mph or more in max gust is noted, comparing the same hours and models with forecasts made about a day ago. ECMWF is not in that archive, so it is left out of the comparison.

## Updating

While the app is on screen it rechecks warnings every 2 minutes and the forecast every 15, and retries a failure after a minute. Opening the app fetches whatever is due, and switching places always rechecks warnings. The policy is `isDue` in `wind.js`.

## Privacy

On first run the app asks for the visitor's location. Places and settings stay in their browser. The chosen place, rounded to about 100 m, is sent to the two services below to get a forecast. There is no tracking.

## Data

- Forecast and place search: Open-Meteo, worldwide. Its free tier is for non-commercial use.
- Warnings: US National Weather Service, United States and its waters only.

The app is a planning aid and does not replace official forecasts.
