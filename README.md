# Hyper

A hypertrophy coach for a home gym. Static site, no build step, runs on GitHub Pages.

- **Today**: check in (energy, sleep, time, soreness) and get a session built for the equipment you own, either by the AI coach or by the offline quick builder.
- **Workout**: set logging with last-time values, double-progression targets, RIR, automatic rest timers, plate math and warm-up ramps.
- **Progress**: weekly hard sets per muscle against target, estimated-1RM trends, bodyweight and sleep.
- **Coach**: chat with any OpenRouter model; it reads your log, metrics and equipment and can hand back startable workouts.
- **Your rules**: standing instructions for the coach, a note for today, and per-equipment limits and quirks (a max load, plate counts like `45x2`) that both the coach and the offline builder treat as hard constraints.
- **Set-by-set coaching**: off, on tap, or automatic when a set lands off target; re-aims the remaining sets from what you just did. Works offline with the app's own math, and can run on its own cheaper model.
- **Playbook**: have your strongest model distil standing rules for your body from the whole log; it rides along in every call so a cheaper model can do the daily work. Per-lift standing notes, lifts you rule out, and a readout of what each kind of call costs.
- **Left and right**: any lift can log reps per side; the weaker side counts, and the coach sees the gap.
- **Lift, cardio or rest**: ask the coach to make today's call, including treadmill, rower or a walk.
- **Data**: import Strong CSV history and Withings weight/sleep CSV; JSON backup and restore.

Everything is stored in the browser's localStorage. The OpenRouter key never leaves the device except in requests to openrouter.ai.

## Deploy

Repo Settings → Pages → Deploy from a branch → pick the branch, folder `/ (root)`.

## Run locally

    python3 -m http.server 8000
