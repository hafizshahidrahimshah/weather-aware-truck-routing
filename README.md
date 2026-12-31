# Weather-aware truck routing

Compares three truck routes by the weather the driver will meet at each point of the trip, then recommends one. Built with Django and React.


## Live Demo

- **Live Application:** [Launch Weather-Aware Truck Routing](https://weather-aware-truck-routing-azure.vercel.app/)
- **Backend Health Check:** [Django API](https://weather-truck-api-nu.vercel.app/api/health)

**Walkthrough:** add your Loom link here

![Three routes from San Francisco to Salt Lake City, with the weather heatmap](docs/screenshot.jpg)

## What it does

1. Gets three truck routes for the origin, destination and load weight.
2. Places a checkpoint every 10, 25 or 50 miles and works out when the truck reaches it.
3. Reads the forecast for that place at that hour, and applies the risk and load rules.
4. Recommends a route and says which rule decided it.
5. Shows the routes, checkpoints and a weather heatmap with a 0 to 48 hour slider.

## Run it

You need Python 3.12 or newer and Node 22 or newer. No API keys are needed.

On Windows, double-click `start.bat`. It installs, tests, builds and starts the app at http://localhost:8000. Or run the two parts yourself:

```bash
# Terminal 1
cd backend
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
export DEBUG=1                   # Windows PowerShell: $env:DEBUG=1
python manage.py runserver

# Terminal 2
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. Run the tests with `python manage.py test` in `backend`.

## Deploy

`Dockerfile` builds React and serves it from Django, so there is one service and one URL. On Render, choose **New > Blueprint**, pick this repository, and set `CONTACT` to an email address or link. The free APIs ask apps to identify themselves.

## Where things are

| File | Job |
|---|---|
| `backend/planner/routing.py` | Three routes from Valhalla, with OSRM as backup |
| `backend/planner/checkpoints.py` | Checkpoint positions and arrival times |
| `backend/planner/weather.py` | Forecasts from Open-Meteo, with MET Norway as backup |
| `backend/planner/risk.py` | Risk rules, load rules and the recommendation |
| `backend/planner/heatmap.py` | Weather grid around the routes for 49 hours |
| `backend/planner/services.py` | Runs the steps above in order |
| `frontend/src/components/MapView.jsx` | Map, routes, checkpoints and popups |
| `frontend/src/lib/heatmap.js` | Draws the heatmap |

## Decisions where the brief was open

- **Shared limits.** Rain of 0.25 in/hr is in both Moderate and High. Shared limits take the riskier level. No Travel is strictly above 1.00 (rain) and 3.0 (snow), as written.
- **No Travel routes.** The ranking does not mention them. A route with any No Travel miles is never recommended. If all three have some, the app says to delay the trip.
- **Average risk** is compared to two decimals, so a tiny difference never sends the driver on a much longer route.
- **Wind** is sustained wind at 10 m, not gusts. The windier end of each hour is used.
- **Miles.** Each checkpoint stands for the road halfway to its neighbours, so the miles at each level add up to the route length.
- **Slider.** Hour 0 is the departure time.
- **Long trips.** The free Valhalla server refuses a request over 1,500 km. For longer trips OSRM picks the corridors, then Valhalla finds the truck route along each one in stages.
- **Fewer than three routes.** The app asks again for routes passing either side of the direct line. It drops copies and very slow detours, and says so if it still has fewer than three.

## Limits

- Arrival times are driving time only. Rest stops required by hours-of-service rules are not included, so later checkpoints on a long trip are optimistic.
- Places are cities, not street addresses.
- Checkpoints close together share a forecast. The area grows on very long trips to stay within the free limits, and the app shows its size.
- The backup weather source gives snow as water. It is converted at 7 mm of snow per 1 mm of water.
- The backup router only knows cars. The app warns the driver when it is used.
- Valhalla and OSRM run here on public demo servers. A real product would host its own or pay for one.

## Data

Routes: Valhalla (FOSSGIS) and OSRM, on OpenStreetMap data. Weather: Open-Meteo and MET Norway, CC BY 4.0. Map: OpenFreeMap.
