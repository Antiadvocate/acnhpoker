# Hyper

A hypertrophy coach for a home gym. Static site, no build step, runs on GitHub Pages.

- **Today**: check in (energy, sleep, time, soreness) and get a session built for the equipment you own, either by the AI coach or by the offline quick builder.
- **Workout**: set logging with last-time values, double-progression targets, RIR, automatic rest timers, plate math and warm-up ramps.
- **Progress**: weekly hard sets per muscle against target, estimated-1RM trends, bodyweight and sleep.
- **Coach**: chat with any OpenRouter model; it reads your log, metrics and equipment and can hand back startable workouts.
- **Your rules**: standing instructions for the coach, a note for today, and per-equipment limits and quirks (a max load, plate counts like `45x2`) that both the coach and the offline builder treat as hard constraints.
- **Set-by-set coaching**: off, on tap, or automatic when a set lands off target; re-aims the remaining sets from what you just did. Works offline with the app's own math, and can run on its own cheaper model.
- **Playbook**: have your strongest model distil standing rules for your body from the whole log; it rides along in every call so a cheaper model can do the daily work. Per-lift standing notes, lifts you rule out, and a readout of what each kind of call costs.
- **Mantra**: a line you say out loud before every set (default "I will do this"). The set stays locked until the phone hears it; the coach can give a lift or a single set its own line. Checked by a speech-to-text model on OpenRouter (`qwen/qwen3-asr-0.6b`, about $0.00001 a set), and listening starts on its own when rest runs out. Add pictures from your phone and each set fills the screen with a random one while you say it; skipped mantras are logged and the coach sees them. The clip that passed replays in your own voice every few seconds through the set, with room noise stripped out on the phone by RNNoise (`js/vendor/rnnoise`, Apache-2.0). Timed cardio runs a clock for the treadmill, rower or a walk and brings up the picture and mantra every 30 s to 2 min without stopping the clock, with your voice replaying in between. The coach plans cardio from your log: steady incline walks, steady or long runs, and run/walk or hard/easy intervals with segment cues and the mantra before each hard interval; each session records how far through the plan you got.
- **Left and right**: any lift can log reps per side; the weaker side counts, and the coach sees the gap.
- **Lift, cardio or rest**: ask the coach to make today's call, including treadmill, rower or a walk.
- **Data**: import Strong CSV history and Withings weight/sleep CSV; JSON backup and restore.

Everything is stored in the browser's localStorage. The OpenRouter key never leaves the device except in requests to openrouter.ai.

## iPhone app

`.github/workflows/ios.yml` wraps these same files in a Capacitor shell on a GitHub Mac runner and publishes an unsigned `Hyper.ipa` to the `ios-latest` release. Sideload it with a tool that signs with your Apple ID. The app build adds what a web app cannot do: Apple Health (weight, sleep, cardio workouts, resting heart rate and HRV, read-only), rest-timer alerts on the lock screen, and backup export through the share sheet. Its data is separate from the website's: move it across with Export backup → Restore backup.

## Deploy

Repo Settings → Pages → Deploy from a branch → pick the branch, folder `/ (root)`.

## Run locally

    python3 -m http.server 8000

## Practice sets

In Today → Templates → New, add an exercise and choose **Practice** when creating it. Write instructions and one line per set. Tap the exercise’s ⋯ during a workout to automatically append two or three sets to lifting plans every time, or until you have logged two or three sessions in the last seven days. Existing entries in a plan take precedence. Empty workouts and cardio-only sessions stay manual.

Under You → Mantra, turn on **Require distinct lines** for lift and practice sets. Review set lines in the workout to fix missing or repeated prompts. Skip still records a skip. Warm-up and cardio use their own timed prompts. Progress shows practice attendance separately from lifting volume.

Names, notes, instructions and session data can be included in coach requests to OpenRouter. Voice checks send audio for transcription. Use manual logging with voice off and avoid coach calls for material you want to keep on-device.
