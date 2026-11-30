# Prague weather for painting variations

**Start with brighter and partly cloudy skies, a grey sky, ordinary rain, and ordinary winter snow.** Soft fog earns an autumn morning scene. Reserve dramatic thunder, heavy snowfall and very dense fog for matching conditions. These priorities come from ten years of half-hourly airport observations.

## What appears most often

Prague/Ruzyně reported no operationally significant cloud in about 47% of observations and a few or scattered clouds in 24%. Broken cloud or overcast accounted for 28%. Winter was much greyer than summer. The cloud categories describe the layers reported by the airport. High clouds can still be present when aviation reports say the sky has no significant cloud. [Met Office METAR decoding guide](https://docs.mavis.metoffice.gov.uk/guidance/metar-decode/) · [EASA reporting rules](https://www.easa.europa.eu/en/document-library/easy-access-rules/online-publications/easy-access-rules-for-atm-ans-regulation-eu?erules-id=ERULES-1963177438-3366)

| Season | Observations | No significant cloud | Few or scattered | Broken or overcast | Rain or drizzle | Falling snow | Fog | Thunder at airport |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Winter · Dec–Feb | 42,882 | 25% | 23% | 49% | 6.9% | 6.7% | 3.9% | 2 reports |
| Spring · Mar–May | 43,587 | 55% | 23% | 22% | 7.9% | 1.5% | 0.7% | 0.14% |
| Summer · Jun–Aug | 43,874 | 64% | 26% | 9% | 7.1% | 0 reports | 0.3% | 0.68% |
| Autumn · Sep–Nov | 43,144 | 43% | 24% | 31% | 9.0% | 0.9% | 5.0% | 0.06% |
| Year round | 173,487 | 47% | 24% | 28% | 7.7% | 2.3% | 2.5% | 0.22% |

Sky columns leave out 1.3% of reports overall with obscured or unclassified skies. Weather conditions can overlap. Rain and drizzle include light and mixed precipitation where the report names rain or drizzle. Falling snow includes snow showers and rain mixed with snow. Mist appeared in 4.4% of all reports and is counted separately from fog.

## How often the rare scenes fit

A day counts when the condition appeared in at least one routine observation. A brief event can make a whole day count, and an event between reports can be missed. Use the half-hour share for an approximate comparison with a single picture change.

| Observed condition | Half-hour share | Eligible days with the condition | Where it fits |
| --- | ---: | ---: | --- |
| Rain or drizzle | 7.7% | 1,681 of 3,577 · 47% | All seasons. This includes brief or light rain. |
| Falling snow | 2.3% | 410 · 11% | 288 of 888 winter days · 32%. |
| Airport fog | 2.5% | 412 · 12% | 191 of 882 autumn days · 22%. Includes freezing, patchy and shallow fog. |
| Airport thunderstorm | 0.22% | 198 · 5.5% | 148 of 904 summer days · 16%. |
| Thunderstorm at airport or nearby | 0.50% | 279 · 7.8% | 203 summer days · 22%. Includes `VCTS`, thunderstorm in the vicinity. |
| Heavy thunderstorm rain | 17 reports · 0.01% | 14 · 0.4% | `+TSRA`, including reports that also mention hail. |
| Heavy snowfall or heavy snow showers | 27 reports · 0.02% | 17 · 0.5% | `+SN` or `+SHSN`. This measures reported intensity at an instant. Snowstorm duration and snow on the ground need their own measurements. |
| Dense fog | 96 reports · 0.06% | 23 · 0.6% | Fog with prevailing visibility below 200 m, a threshold chosen for the painting. |
| Strong wind | 0.55% | 164 · 4.6% | Reported sustained wind or gust at least 34 knots, about 63 km/h. A starting point for a windy scene. |

About 20 observed days a year had airport thunder, compared with about two each for heavy snow or dense fog. Heavy thunderstorm rain occurred on about one or two days a year. These are ten-year averages of recorded days. A severe thunderstorm or a snowstorm would need a definition and additional evidence such as event duration, wind, accumulation or an official warning. [Met Office guidance on intensity and phenomena](https://docs.mavis.metoffice.gov.uk/guidance/metar-decode/) · [ČHMÚ Prague/Ruzyně snow and weather measurements](https://www.chmi.cz/w/p1pruz01-praha-ruzyne)

## Season and time of day

Use the season for landscape details, local light for the time-of-day variant, and the weather at the slot for the condition. The clock blocks below describe observations in Prague local time. The same evening hour may be dark in winter and sunlit in summer.

| Local window | Observations | Fog | Airport thunder | Implication for the frame |
| --- | ---: | ---: | ---: | --- |
| Morning · 06:00–12:00 | 43,464 | 3.2% | 0.06% | Autumn mornings had 7% fog. At the pilot’s 08:00 slot in autumn, fog was present in 81 of 903 observations, about 9%. |
| Afternoon · 12:00–18:00 | 43,349 | 0.9% | 0.37% | Few or scattered clouds are common. Summer afternoon thunder reached about 1.1% at the airport, or 2.6% including nearby. |
| Evening · 18:00–22:00 | 28,887 | 1.9% | 0.38% | Summer evening thunder also reached about 1.1%, or 2.4% including nearby. A summer thunder scene could fit the pilot’s evening slot. |
| Night · 22:00–06:00 | 57,787 | 3.3% | 0.16% | Night lighting can carry an evening image through quiet hours. Autumn nights often had fog (6.7%). |

Spring suits a mix of bright or partly cloudy scenes and rain. Summer suits the brightest weather assets with a shared thunder option for afternoons and evenings. Autumn supports grey rainy scenes and a foggy morning. Winter supports grey skies and falling snow. Use a recent observation or forecast valid at the scheduled time for a weather-specific selection. A daily thunder forecast can cover many dry slots. See the [local playback pilot](playback.md) for the schedule and the stale-weather fallback.

The [eleven-scene generation plan](generation/prague-coverage.json) combines these conditions in draft briefs for three eligible paintings. The rare scenes use precise weather tags. Mapping forecast inputs to those tags at a scheduled slot is future work.

## Source and reproduction

Analysis verified 2026-11-30. The station is **Prague/Ruzyně airport, LKPR / NOAA ISD 115180-99999**, roughly 10 km west of Prague Castle. The airport files report local conditions around the runways. Fog, snow and convective showers elsewhere in Prague can differ. [Czech aeronautical information publication](https://aim.rlp.cz/eaip/html/eAIP/LK-AD-2.LKPR-en-GB.html) · [ČHMÚ station](https://www.chmi.cz/w/p1pruz01-praha-ruzyne)

The analysis uses 1 January 2015 through 31 December 2024 in `Europe/Prague`. It reads NOAA’s archived routine METARs (FM-15) at UTC `HH:00` and `HH:30`. The 173,487 observations cover 98.9% of 175,344 scheduled half-hours. The daily table uses 3,577 of 3,653 calendar days whose records cover at least 90% of scheduled observations, including the shorter or longer local days at clock changes. The weakest year, 2024, had 95.5% half-hour coverage. Special aviation reports have inconsistent archive coverage across these years. The analysis uses routine observations throughout. Forecast trends and recent-weather groups are left out of the present-weather counts. A check against the Iowa Environmental Mesonet archive confirmed the observation section in 16,777 of 16,779 paired 2024 routine reports. The two differences were cloud groups. [NOAA Integrated Surface Database](https://www.ncei.noaa.gov/products/land-based-station/integrated-surface-database) · [NOAA record layout](https://www.ncei.noaa.gov/pub/data/noaa/isd-format-document.pdf) · [IEM LKPR archive](https://mesonet.agron.iastate.edu/sites/site.php?network=CZ__ASOS&station=LKPR)

With Node.js 22.18 or newer, run from the checkout. Download 2014 to include the first hour of 1 January 2015 in Prague.

```sh
weather_archive=$(mktemp -d)
for year in $(seq 2014 2024); do
  file="115180-99999-${year}.gz"
  curl -fLSs --retry 2 \
    "https://www.ncei.noaa.gov/pub/data/noaa/${year}/${file}" \
    -o "${weather_archive}/${file}" || exit 1
done
node scripts/prague-weather.mts "$weather_archive"
```

The output gives raw counts, denominators, season and daypart combinations, and the pilot’s 08:00, 13:00 and 20:00 example slots. [Analysis source](../scripts/prague-weather.mts)
