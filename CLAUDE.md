# Hyper: how the app works

Read this before changing anything. It describes the code as it stands, the decisions behind it, and how the
owner wants changes made and shipped. Keep it current: when you change how something works, update the matching
section in the same commit.

## What it is

Hyper is a hypertrophy coach for one person training in a home gym. It is a static web app (plain ES modules, no
build step, no framework, no dependencies beyond the vendored RNNoise) that also ships as an iPhone app: GitHub
Actions wraps the same files in a Capacitor 9 shell and publishes an unsigned `Hyper.ipa`. The owner sideloads the
IPA and uses the iPhone app day to day. Treat the iPhone (WKWebView) as the real target; Chromium is only the test
bench.

The repo is named `acnhpoker` for historical reasons; it holds only Hyper.

## The owner and how they want work done

- **Releases.** Standing instruction: when a change is finished and tested, release it to the IPA without asking
  (see "Release" below). Report when the new IPA is actually on the release page, not before.
- **The coach model.** They run DeepSeek (`deepseek/deepseek-v4.1-flash-1017`) as the coach because it follows
  their standing instructions; stronger models refused or watered some of them down. The code default is still
  `anthropic/claude-sonnet-5.5`; their pick lives in their phone's saved state. They plan to audit progress with a
  stronger model every few weeks via the playbook (see "Playbook").
- **Their instructions win.** Their standing instructions outrank the app's own coaching defaults (see "Precedence").
  Do not add prompt rules that override what the athlete asked for, and do not prescribe mantra wording styles:
  mantra content comes from their instructions.
- **Tone.** The coach's default tone is blunt: a friend who lifts, no cheerleading, no lectures about rest or
  bedtime. Keep it that way.
- **Verify before claiming.** They test on the phone and notice when something "works" only on paper. Test
  changes in a real browser with Playwright (see "Testing"), with real model calls where the change touches the
  coach.

## Layout

```
index.html              shell: <main id="app">, <nav id="tabs">, <div id="sheet">, <div id="toast">; loads js/app.js
css/app.css             all styles
sw.js                   service worker, network-first; CACHE name must be bumped every release
manifest.webmanifest, icon.svg
js/data.js              static data: MUSCLES (with weekly set targets), EQUIPMENT, SESSION_TYPES, EXERCISES, guessers
js/store.js             state S (localStorage), save/load/migrations, and every analytic the rest reads
js/engine.js            offline training logic: today's call, progression, load guard, quick builder, progress flags
js/ai.js                OpenRouter: chat(), the coach's prompt and context, AI builds, live coach, playbook
js/app.js               all UI: views, sheets, actions, workout and cardio flow, mantra flow, events, SW reload
js/mantra.js            mantra lines, I/You conversion, mic recording with voice detection, transcription, matching
js/voice.js             RNNoise clean-up, echo playback (looping <audio>), chime, audio unlock
js/tone.js              mantra voice: sound (tone) and delivery (confidence) measures from the raw clip; felt-vs-read
js/gaze.js              eye log while a mantra picture holds: sorts Face ID camera readings, keeps look-aways/closes
js/photos.js            mantra pictures in IndexedDB; shuffled deck so none repeats before all are shown
js/native.js            Capacitor bridges: Apple Health, local notifications, haptics, share sheet. No-ops in a browser
js/nutrition.js         read-only bridge to the owner's separate Nutrition web app (same github.io origin)
js/importers.js         Strong CSV and Withings CSV import
js/charts.js            one-hue charts: line chart (new-best dots), sparkline, rep ladder; tap/hover readout
js/vendor/rnnoise/      RNNoise WebAssembly (Apache-2.0)
native/                 Capacitor project inputs: package.json, capacitor.config.json, App.entitlements, icon
native/plugins/hyper/   Hyper's own Capacitor plugins (Swift): Gaze (ARKit face tracking, feeds js/gaze.js), HyperMic
.github/workflows/ios.yml   builds and publishes the IPA
```

## State

Everything lives in one object, `S`, saved as JSON in localStorage under `hyper.v1` (`js/store.js`).
`defaults()` lists every top-level key with a comment; read it first. Key parts:

- `profile` (units, experience, `daysPerWeek` = weekly lift target, `sessionMin`, body `notes`), `equipment`,
  `gear` (bar weights, plates like `45x2`, dumbbell step), `equipInfo` (per-equipment `max` load and quirks).
- `ai`: OpenRouter `key`, `model` (the coach), `tone`, `instructions` (standing instructions, up to 4000 chars),
  `live` (set-by-set mode: off/button/auto), `liveModel`, `playbook`, `playbookAt`, `bookModel`, `spend`, `since`
  (the last "new direction", see below; 0 = none).
- `mantra`: `on`, `text` (default line), `auto` (listen when rest ends), `model` (transcription override),
  `imgs` (photo ids), `seen` (deck state), `echo`, `gap`, `cardioGap`, `voice` (`'i'` or `'you'`), `eyes` (eye log on).
- `exInfo[exId]`: `note` (standing per-lift note every model reads), `avoid` (ruled out), `muscles` (the owner's
  correction of primary/secondary muscles, applied everywhere).
- `today` (today's check-in: energy, sleep, time, focus, sore, note, `food` {kcal, p, c, f, lastAteAt, fasted}),
  `draft` (built, not started), `active` (workout in progress), `activeCardio`, `nextCardio`.
- `workouts` (finished, ascending by start; lifts have `exercises`, cardio has `cardio`), `templates`,
  `customExercises`, `body`, `sleepLog`, `foodLog` (one entry per day, last 120 days), `vitals`, `chat`.

`load()` merges saved state over `defaults()` one level deep: a new nested key in an existing object (e.g.
`S.mantra.voice`) gets its default only if you add it to `defaults()`. Migrations go at the end of `load()`
(there is one already: folding the removed `voiceInstructions` back into `instructions`). Never lose the owner's
data in a migration; their log is the whole value of the app.

`S.workouts` items: `{ id, title, source ('coach'|'quick'|'template'|'custom'|'cardio'), rationale, start, end,
checkin (snapshot), planned, warmup?, exercises: [{ exId, name, repRange, rir, restSec, note, hint, plan, mantra, ramp,
sets: [{ w, r, t, rir, rl, rr, done, said, line, img, mantra, tone, felt, tries, gaze, note }] }], post: { effort, tags, notes }, deload?, cardio? }`.
`warmup` is the general warm-up as planned plus what happened (`done` seconds, `skipped`, or `unmarked`; `lines`, the
coach's line count; `mantra: { said, skipped, tones }` like cardio's); while it runs, its mantra state is
`S.active.warmup.tm` (kept off the warm-up itself because `skipped`/`end` mean other things there); `ramp` is
how many ramp-up sets the lift asked for. `finish()` copies sets field by field: a new per-set field must be added
there or it is lost when the workout is logged (this once dropped `tone`/`felt`/`tries`). `set.note` is the owner's note
on that set; `set.gaze` the eye log of the rest after its line passed (see "Mantra system"). An exercise's `comment` is
the old one-note-per-lift field, still read for old logs and still shown if set; the UI now writes notes per set.
`set.said` is the heard text, or `'skipped'`; `set.line` is the line that was asked (voiced), stored when it is said or skipped. While active, `set.mantra` is the coach's line for the set; once logged it is only a `'said'`/`'skipped'` flag, so `said` and `line` are copied too (they once were not, and the coach and the count lost every lift line after a finish; `load()` restores `said` from the flag and `line` from `tone.line` for old logs). `set.tone` is the measured voice of the line that passed (with the line's
text), `set.felt` the owner's tag (`'felt'`/`'read'`) and `set.tries` how many checks it took; for cardio the same objects (with `felt` inside) are in `activeCardio.tones`, then
`cardio.mantra.tones` once logged. Per-side reps `rl`/`rr`: the weaker side becomes `r`.

## Exercises and muscles

- `EXERCISES` rows are `[name, primary, secondary[], equipment[], kind ('c'|'i'), pattern, load ('bb'|'db'|'machine'|'bw')]`.
  Order within a muscle is the quick builder's preference order.
- **Ids are `slug(name)`**: `Bench Press (Barbell)` becomes `bench-press-barbell`. An unknown id falls back to
  primary `back`, which silently miscounts volume. When writing tests or seed data, use real ids.
- The coach can invent exercises: `planToWorkout` makes a custom exercise with the muscles the model gave
  (`muscle`, `also`), falling back to `guessMuscle`/`guessLoad`. Each exercise shows a small muscles line; tapping
  it lets the owner correct the muscles, stored in `exInfo[id].muscles`, which bumps `musVer` so cached lookups
  and past volume recount.
- Weekly volume (`muscleVolume`) counts primary sets as 1 and secondary as 0.5. `lastHit` uses the same rule.
  Targets are in `MUSCLES`. `loadCap(ex)` is the heaviest load the owner's gear allows.

## The week

The week is **rolling, in whole days**: today and the 6 days before it (`weekFrom(k)` in `js/store.js`; week k runs
to `weekFrom(k - 1)`; `dayStart(t, n)` is DST-safe midnight). There are no Mondays and no fixed training days: the
owner's schedule is irregular, and hypertrophy tracks sets per muscle over the last 7 days, not a
calendar week. Whole days, not hours, so a lift counts until its 7th day is over and the answer doesn't flip between
morning and evening (the old `now - 7 * DAY` did). Everything uses it: lift count, sets per muscle, needMap, the
deload's weekly blocks and its 7-day block (calendar days), sleep averages, the hero and Progress. Do not reintroduce
`now - 7 * DAY` windows. `weekPace()` (engine) turns it into something to act on: `n/goal lifts in the last 7 days,
last one X days ago`, and once the target is met, the day another lift counts again (when the oldest one drops out).
The Today header and the coach both get it. Labels say "last 7 days", never "this week".

## The training engine (`js/engine.js`, offline)

- `needMap(checkin)`: per muscle, sets done in the rolling week against target, hours since last hit, recovery, priority.
- `recommend(checkin)`: the Today header (its detail always carries `weekPace` text). Order of checks: already lifted today; short sleep (<5 h; walk/rest if
  the weekly goal is met, else light lift or walk); deload with the goal met (walk); goal met (5+ days: walk; else
  bonus session or walk, under 6 h sleep says walk); energy 1 and lifted yesterday (walk); deload week in progress
  or due (lighter week); otherwise the focus furthest behind.
- `progression(exId, repRange)`: double progression against the last time the lift was done. `beat` (all top sets
  at the top of the range or easy) adds one load step; `met` asks for one more rep than the weakest set, on every
  set; `short` holds or drops. **Targets are the same on every set** (the owner's rule): 5 then 7 reps means 6 on
  both next time, not 6 then 8. Extra reps on one set feed the load decision and the RIR read, not the set shape. At
  failure (average RIR under 1) the target is the weakest set, held.
- `makeExercise(...)`: builds a planned lift with loads, hint text and warm-ups. **Weight guard:** a coach-supplied
  load above what the last session earned is held at the earned load (last load after a short session, last +
  one step after met/beat), and the hint says why.
- `generateLocal(checkin)`: the offline "Quick build". Sizes the session from time, energy, sleep, the owner's real
  pace and completion rate, and the last session rating; picks staples first; avoids maxed-out and stalled lifts;
  halves volume at RIR 3 during a deload. Gives the first loaded compound 2 ramp sets and later ones 1.
- Warm-ups: `warmups(work, isBarbell, n)` gives n (0–4) ramp-up sets at fixed percentages of the working load.
  `changeover(from, to, bar)` estimates seconds between two lifts: plates off and on (both sides, only the plates
  that differ when both use the same bar weight, about 6 s each), 30 s to set up a barbell (20 s otherwise), 45 s per
  ramp set of the next lift, capped at 5 min. `estMinutes` counts sets plus rest, ramp sets, and a minute between lifts.
- `trainingFlags()`: what a coach watching the log would notice, computed from data so no model has to:
  - `stalls`: a lift done 3+ times in 8 weeks (last within 3) with no better top set in its last 3 sessions.
  - `capped`: at the equipment's top load with sets past max(20, top of range + 5) reps.
  - `deload`: 5+ straight full weeks with 2+ lifts slipping or 3 of the last 4 sessions rated hard/crushed, or 8
    weeks regardless. Once a deload session is logged (`workout.deload`, or a title matching deload/lighter) it
    runs as a 7-day block (`{active, day}`) and the streak restarts after it.
- `liveAdjust`/`offTarget`: the offline set-by-set fallback.

## The coach (`js/ai.js`)

All model calls go through `chat(messages, { json, model, kind, quick, onToken, signal })` to OpenRouter. `kind`
labels the spend (`build`, `chat`, `call`, `live`, `book`, `vision`, `mantra`) shown under You → Coach. `quick`
turns extended thinking off (or low) for the between-set calls.

### Prompt structure and precedence

`systemPrompt(checkin)` is, in order:
1. `rulesTop()`: the athlete's standing instructions, verbatim, stated to outrank everything else in the prompt
   (the app's principles, tone and mantra defaults, and the model's own preferences). Only equipment limits,
   injuries in the body notes, and the reply format override them. They sit at the top, not in the data: models
   treat instruction-like text inside data as something to be wary of.
2. Identity, then the training principles paragraph (volume, frequency, RIR, double progression, calibrate to
   what was actually done, nutrition read, equipment limits, rest/cardio days are legitimate, act on lines marked
   "computed by the app").
3. Tone, mantra paragraph (mantra wording comes from their standing instructions), the workout JSON format.
4. `--- ATHLETE DATA ---` then `buildContext(checkin)`.

With a "new direction" set, `rulesTop()` also says so, right under the instructions (see "New direction").

Effective precedence: **standing instructions > today's note > playbook > the app's principles.** A set note the
owner asks the set-by-set coach to act on wins for the rest of that session (see `liveCoach`).
`liveCoach` uses the same `rulesTop()` at the top of its system message.

### What the coach sees (`buildContext`)

Now; athlete profile; body notes; the playbook; per-lift standing notes; lifts ruled out; equipment with limits;
today's check-in including food eaten so far and hours since last ate; the rolling-week line (`THE WEEK IS ROLLING`,
lifts n/target, last lift, when another counts); sets per muscle (last 7 days / the 7 before / target, sessions that
hit it with 2+ sets, hours since hit); the last 10 sessions with prescription vs what was done, RIR, ratings, conditions
and notes, food before each; cardio sessions including post-cardio ratings and mantra counts; strength trends;
the computed flags (`STALLED`, `AT THE EQUIPMENT'S HEAVIEST LOAD`, `DELOAD SIGNAL` / `DELOAD WEEK IN PROGRESS`);
left/right gaps; bodyweight, sleep, Apple Health vitals; 14 days of the food log; capacity (real minutes per set,
completion rate); mantras (`mantraTxt()`, last 28 days): felt/read counts, how sets went after felt vs read lines and
after lines above vs below the owner's usual tone/confidence, which measures separate felt from read, per-session
averages, and the last 24 lines with text, tag, scores, tries, start delay and the set that followed. The prompt there
asks the coach to read it like a coach who heard every line and let it shape the lines it writes next, with the line
wording still coming from the standing instructions.

### Calls

- `generateAI(checkin, force)`: "Build with coach". The model first decides the day: `lift`, `cardio`, `both`, or
  `rest` (short sleep, weekly target met, soreness, food all count; it must not default to lifting). `force` (the
  "Train anyway" button after a rest call) removes rest. A rest answer returns `{ rest: true, ... }` and Today
  shows a rest card. Then **week check** (`weekGap`): if the plan gives 2+ sets to a muscle already past target
  (ending above 130%) while a recovered big muscle is under half its target with 0 sets, the coach gets one retry
  with the numbers. Titles matching deload/lighter mark the plan `deload: true`.
- `planToWorkout(j)`: turns the model's JSON into a workout (finds or creates exercises, clamps numbers, keeps
  per-lift and per-set mantras and `ramp`, normalises cardio with `normCardio` and the general warm-up with
  `normWarmup`).
- **Warm-ups:** the plan JSON has a top-level `warmup` (null, or a few easy minutes on a machine/outside and drills,
  with `mantras`: lines for its clock, one every `cardioGap` seconds, like cardio's)
  and a per-lift `ramp` (0–4). The principles paragraph tells the coach to decide them every time from conditions
  (early, cold, heavy lower-body opener, stiffness or soreness, low energy, long sitting) and to count warm-up,
  ramp sets and changeovers against the time available. Tested on DeepSeek: a cold 6 am legs day got an 8 min walk
  plus drills and 3/2/0/0 ramp sets; a warm evening arm pump after a walk got none.
- `dayCall(checkin)`: quick lift/cardio/rest answer (kept for the API; the Today screen uses `generateAI`).
- `liveCoach(w, ei, si, note)`: set-by-set (messages built by `livePrompt`). Small prompt (instructions, playbook, equipment, check-in, this session
  with every set note, last time on this lift, the set just logged, the mantra before it and this session's earlier
  lines) so it is fast and cheap enough for every set; returns what to say and new targets for the remaining sets and
  later lifts, and may give a remaining set a new `mantra` line, which Apply writes onto the set. Runs on
  `ai.liveModel` if set.
- **Set notes** (`note` = `{ text, scope: 'lift' | 'all' }`): the owner writes a note on a set and taps "Rest of this
  lift" or "Rest of the workout". The same call then also returns `lift: { rest, count, mantra }` and, for `all`,
  later lifts with `rest`, `count` (0 drops a lift not started) and one `mantra` for all their sets; a note that bears
  on the lines rewrites every remaining line in scope. The note is the owner speaking now: for that session it wins
  over the standing instructions where they conflict (the owner asked for this). Apply (`liveApply`) never removes a
  set that is done or already said. Applied notes are kept in `e.coached` (`note`, `scope`), and every later live call
  that session lists them so their changes hold. With no key, the note is just logged (the app's math can't read it).
  Tested on DeepSeek: "elbow aches, make every line about slow breathing" rewrote all 11 remaining lines across four
  lifts; "one more set, 3 min rest" changed only that lift; "out of time, drop pushdowns" dropped it and cut sets.
- `writePlaybook()`: see below. Runs on `ai.bookModel` if set.
- `readCardioImage()`: reads a treadmill/rower screenshot into a cardio log.

### Playbook

`ai.playbook`: at most 14 short, checkable bullets of standing rules about the owner's body (staples, what to avoid
and its replacement, left/right handling, recoverable volume, what to do when a load is capped). Written by hand or
by "Write it from my log", which sends the whole context to `bookModel` (meant to be the strongest model, since it
runs rarely). Revising keeps rules the owner evidently wrote. It rides along in every coach call (builds, chat,
debriefs, set-by-set). Nothing rewrites it automatically.

### New direction (`S.ai.since`)

When the owner changes goal or mantra style, old words kept pulling the coach back (old lines, session titles and
notes, its own mid-set comments, chat, per-lift notes, the playbook, names of exercises it invented). You → Coach →
"New direction" (`dirSheet()` in `js/app.js`) sets `S.ai.since` to now. Before that time the coach gets the
**numbers only**: `isOld(t)`, `wTitle(w)` ("Lift"/"Cardio"), `eName` (the exercise's current name) in `js/ai.js`;
recent sessions drop athlete notes, coach comments and post-session notes; `mantraTxt()` keeps old lines in the
counts and voice stats but drops their words; chat messages without `at` or older than `since` stay on screen,
dimmed under a divider, and are not sent. `rulesTop()` tells the model the date and to take goals, tone and line
wording only from the instructions and what came after. Nothing is deleted, and Undo sets `since` back to 0. Also hidden from before `since`: warm-up names, cardio plan names
and prescriptions, set notes (also in "last time on this lift" in the set-by-set prompt). `mantraTxt` tells the coach
the listed lines show how each landed and are not wording to reuse.
The same sheet lists every saved text the coach still reads, to keep, edit or clear by hand: instructions, playbook,
default mantra, per-lift notes, template lines, invented exercise names (rename keeps the id; `addCustomExercise`
also matches by id so the old name maps to the renamed one; `exercisesChanged()` refreshes the lookup cache), and a
built draft or planned cardio, body notes, and a workout in progress built before the cut-off (Clear lines). **Find it**
(`dirFind`) takes a few words of a line the owner keeps seeing and searches exactly what the coach is sent now
(`systemPrompt`, `livePrompt` for the workout in progress, the chat that is sent), naming the prompt section, and
everything saved on the phone, saying whether the coach reads each one. The leak probe that found the gaps above:
seed old sessions with a marker word in every text field, set `since`, capture every request body (fetch override)
from `generateAI`, `dayCall`, `writePlaybook`, chat and `liveCoach`, and search them. Nothing is cleared automatically: one note can mix setup worth keeping with an old
instruction. Tested on DeepSeek: with "warrior" sessions before the reset and calm instructions after, none of the
old words reached the prompt and the new lines were all calm.

### Removed on purpose: split numbers/words coach

A "model for the numbers" (strong model builds sets and loads) plus the coach model writing the words and
mantras was built and then removed. The numbers model could not program things only the voice instructions asked
for (e.g. an ab focus with a particular way of doing crunches), so one model must read everything. Do not bring it
back without the owner asking.

## Mantra system

Before each set the owner says a line out loud; the set stays locked until the phone hears it.

- **Which line:** `mantraFor(e, s)` = the set's own line, else the lift's, else `S.mantra.text`, then `voiced()`
  converts to second person when `S.mantra.voice === 'you'` (I→you, I'm→you're, my→your, me→you, ...). The coach
  writes lift/set lines and cardio lines from the owner's standing instructions. Nothing stored is converted.
- **Listening:** `record()` in `js/mantra.js`. Phases: `opening` ("Opening mic…") until the mic is actually live
  (`onReady`), then `listening` ("Listening, go" + a short vibration), `checking`, then `ok`/`miss`/`error`.
  Voice detection learns the room's floor, then ends after `quietMs` (1200) of quiet once speech lasted at least
  `400 + words*380` ms; hard cap `max(9000, 2500 + words*900)`. Slow, paused delivery must not be cut off.
  Dead mic detection (no signal after 1.2 s, or ended tracks) retries once. Aborting releases the mic at once.
  `navigator.audioSession.type` is `play-and-record` while listening and `playback` after.
- **Checking:** `transcribe()` sends the clip to OpenRouter's transcription endpoint (`qwen/qwen3-asr-0.6b`, backup
  `openai/whisper-large-v3-turbo`), deliberately without the expected line as a prompt. `matches()` normalises
  contractions and allows about one word error per five words of the target.
- **Picture:** with mantra pictures added, each set fills the screen with one (`randomPhoto()`: a shuffled deck
  persisted in `S.mantra.seen`, no repeats until all are shown, none back to back). On success the words disappear,
  the picture holds for one playback of the owner's own clip, then fades (`holdThenFade`, `.mframe.fade`). Said
  while the rest timer is running, it holds (phase `rest`) until the rest is over or skipped, then fades; since it
  covers the rest dock, a strip on it (`restStrip`) carries the rest clock, Felt/Read and Skip rest.
- **Echo:** the clip that passed is cleaned with RNNoise and loops every `gap` seconds through the set
  (`echoPlayer`: an `<audio>` element looping a WAV with the gap baked in, so it keeps playing when the app is in the
  background; `UIBackgroundModes audio` is set in the IPA). A chime plays when a mantra is due.
- **Count:** the mantra box shows whether this exact line is new or how often it was said before (`saidLines()`, matched with `normalize()` on the first 160 characters, since `tone.line` keeps 160), then the total of all mantras said across sets, warm-ups and cardio. Keep the two apart: the coach writes a new line most sets, and a bare total next to a new line reads as that line's count.
- **Tone (felt or read).** The owner wants to learn to tell a line that was felt from one that was only read, by
  ear, the way they listen to mantras in their sangha: the sound and its harmonics, not the words. After a line passes,
  `measureTone()` (`js/tone.js`) analyses the *raw* clip (not the RNNoise one, which strips harmonics) at 16 kHz.
  Pitch, clarity and wobble use 32 ms frames every 10 ms and only the held core of the vowels (autocorrelation r ≥ 0.8),
  because the coach writes a new line every set and consonant edges depend on the words: clarity (harmonics-to-noise,
  dB), richness (share of harmonics up to 4 kHz standing 8 dB clear of their valleys, from 64 ms windows; 4 kHz because
  the owner uses Bluetooth headphones, Sony XM6), wobble (median pitch deviation from its own 5-frame smoothed contour,
  cents) and sounding (`snd`: voiced share of the line divided by `exp`, the voiced share its letters predict,
  `voicedShare()`). On 30 coach-style lines read the same way, raw voiced share tracked the words at r 0.88 and the
  ratio halved its spread; the other three tracked the words at only r 0.25–0.33 and adjusting them did not help on
  held-out lines, so they are left raw. A second group, **delivery** (`g: 'conf'`), holds the cues research ties to
  sounding sure and committed: end fall (semitones over the last 0.6 s of voicing; falling = commitment), start delay
  (`lat`, from "Listening, go" to first sound, measured by `record()`), pace (syllables/s from the line's text), pitch
  level (lower = surer), pitch range and loudness swing (overall level is flattened by the mic's auto-gain; the swing
  mostly survives). Research basis: Jiang & Pell 2017, Brennan & Williams 1995, Goupil et al. 2021 (confidence and
  commitment); Jürgens 2011 and Anikin & Lima 2018 (authentic vs acted). No study measures belief in self-statements,
  and these cues can be performed, so the owner's tag outranks them. Each record carries `mic` (the
  input's name, `'phone'` for the built-in), and every comparison stays within one mic. While the echo plays, a
  Felt/Read toggle sits under the lift (or the cardio mantra card); the numbers show only after tagging so they can't
  steer the ear. `toneVsUsual` ranks a rep 0–100 per measure against the last 80 on that mic (50 = usual; needs 8)
  and averages each group into a Tone and a Confidence index (shown once half the group's measures are calibrated).
  Progress → Mantra voice compares felt vs read per measure (pooled-SD gap) and, with 5+ of each, a leave-one-out
  nearest-centroid check of whether the sound alone sorts them the way the owner did. **The coach sees all of it**
  (the owner asked for this): `mantraTxt()` in `js/ai.js` (see "What the coach sees").
- **Eye log** (`S.mantra.eyes`, iPhone app only): while a lift's picture holds after its line passed (`holdThenFade`,
  through the rest), `watchEyes()` (`js/gaze.js`) runs the Face ID camera through Hyper's own Capacitor plugin
  (`native/plugins/hyper`, ARKit face tracking, ~10 readings/s, lowest frame rate). Each reading is sorted by
  `classify()`: eyes closed (both lids past ~0.6), out of view (no face), on the picture (line of sight crosses the
  screen's plane inside a generous oval round the screen; face gaze is only good to a few cm, a look away lands tens of
  cm out) or away. A state counts as a moment only after `GAZE_MIN` (away 0.7 s, closed 0.5 s, gone 1 s), so blinks and
  glances stay "on". The log on the set (`set.gaze`): `{ sec, on (%), away/closed/gone: { n, sec }, ev: [{ k, at, sec }] }`.
  The camera starts only once the mic is closed and stops when the picture fades (a second camera/mic capture is what
  breaks the mic on iOS). No image is kept. Shown under the set and in History; the coach reads it per line and as a
  summary (`mantraTxt`), with a note that closed eyes may be deliberate listening. You → Mantra → "Test it" shows the
  live reading (state, gaze point in cm, lids) for checking on the phone. Not on cardio/warm-up pictures yet.
- **Skips** are logged (`said: 'skipped'`) and the coach sees them. Skipping must leave the mic usable next time.
- **Timed cardio and the warm-up:** a running clock; the mantra comes up every `cardioGap` seconds or before each hard
  interval, without stopping the clock; a miss keeps listening hands-free until said or skipped. The general warm-up
  before lifting runs the same loop (the owner asked for it to match cardio): `tmc()` in `js/app.js` is whichever is
  running (`S.activeCardio`, or `S.active.warmup.tm`), and `promptCardio`/`cardioAttempt`/`tmTick`/`tmBox`/`cframeHtml`/
  `cardioAway` serve both. Lines are the coach's `warmup.mantras`, else the default; first line at the start, none in
  the last 10 s (`WU_LAST`); when its clock runs out mid-line, that line finishes first. `wuEnd()` ends it (Done, Skip,
  time, first set) and drops any line in progress. The workout view has its own `#cframe` beside `#mframe`.

## Food

The iPhone app cannot open the Nutrition web app, so the check-in has "Eaten so far today" (kcal, optional protein,
carbs, fat) and "Last ate" chips. `syncFood()` keeps one `foodLog` entry per day. The coach reads today's intake,
hours since eating, food before each past session, and 14 days of food against training, as a trainer would.
In a browser the Nutrition bridge (`js/nutrition.js`) still works when both apps share the origin.

## Cardio

Logged from the timed clock, by hand, from a screenshot, or from Apple Health. The coach plans cardio from the
owner's own numbers (`CARDIO_RULES`): steady incline walk, steady or long run, run/walk or hard/easy intervals
with segments. Treadmill limits in equipment notes are hard ceilings. After cardio there is a post-session sheet
(rating, conditions, notes), and debriefs include cardio.

## UI conventions (`js/app.js`)

- `render()` rebuilds `#app` with `innerHTML` for the current view: `onboard`, `workout`, `cardio`, or a tab
  (`today`, `history`, `progress`, `coach`, `you`). Views are `vToday()`, `vWorkout()`, etc. Tabs are hidden
  during a workout or cardio.
- **Actions:** one click listener finds the nearest `[data-a]` and calls `A[name](el)`. Add new actions to `A`.
- **Binding:** `data-bind="path"` writes the input's value into `S` (or `ui.` paths) on input; `data-num` makes it
  a number; `data-render="1"` re-renders on input, `"blur"` on change. `chips(path, options, current)` renders
  choice chips (`data-a="set"`).
- `ui` holds transient, unsaved UI state. `openSheet(html)`/`closeSheet()` show the bottom sheet; `toast(msg)`.
- `save()` writes now, `saveSoon()` debounces.
- **Haptics:** always `haptic(kind)` from `js/native.js` (`set`, `ok`, `listen`, `alert`), never `navigator.vibrate`:
  the iPhone's web view ignores the Vibration API, so earlier vibrations never buzzed there. Native uses
  `@capacitor/haptics`.
- **Set rows:** the set to do now is outlined (`.cur`, its tick outlined too), done sets fold to a slim filled row
  (`.done`), later sets of the current lift are dimmed (`.up`), and a tick pops (`ui.pop`) with `haptic('set')`. A
  filled check means done and nothing else.
- **Progress → Lifts:** one row per lift, most recent first, with a sparkline of each session's estimated 1RM (best
  reps when the lift is never loaded), the 8-week change and a tag (New best / Stalled / At max load from
  `trainingFlags`). Tapping one opens `liftSheet`: best and 8-week tiles, the progress line (filled dots = a new
  all-time best that session, hollow = the rest, with a key), and the rep ladder (`ladder()` in `js/charts.js`): one
  column per session, each set's reps shaded by where they landed in that day's range, the load on top with ▲/▼
  where it stepped. Data comes from `liftHistory(exId)` in `js/store.js`. Charts follow one hue (the accent), 2px
  lines, hairline grid, clean ticks, the latest value labelled at the line's end. Chart points use class `pt`:
  `.dot` is the blinking recording dot.
- The mantra frame and cardio frame paint separately (`paintFrame`, `paintCframe`) so the clock and meter do not
  re-render the page.
- **Set notes:** under each lift's sets, one box for the note on the last set done (before any, the next set);
  tapping a set's number puts it on that set (`ui.nsi`), and a dot marks sets with a note. The re-plan buttons show on
  the lift being done now and on any lift whose note box has text. Note boxes grow as you type (`grow`).
- **Workout timer:** `S.active.timer = { end, total, change?, chEnd? }`. After a set the rest is the lift's
  `restSec`; after the last set of a lift, `changeover()` seconds come first (the dock reads "Setup m:ss, then
  rest") and the lift's rest follows. A coach-planned warm-up shows as a card at the top of the workout with its own
  clock and the timed mantra (`wuStart`/`wuDone`/`wuSkip`, ended by `tick()` through `wuEnd`); the first logged set closes a running warm-up. Ramp sets
  show as a "Warm up:" line on the lift until its first set is done.
- Escape all user and model text with `esc()` before putting it in HTML.
- **Never chop what a model wrote.** Models can't count characters, so a fixed `slice()` cut notes, rationales and
  mantra lines mid-sentence. `prose(x, max)` in `js/ai.js` keeps text whole and only trims a runaway answer at a
  sentence end (mantra lines up to `LINE_MAX` 400). Long text is shown with `fold(html, cls)`: three lines with
  More/Less, open state kept in `ui.open` across re-renders. Mantra lines (`.say`) are never clamped: `fitText()`
  shrinks the type until a line fits (3 lines in a card, 4 on the picture, floors 15/18 px), then lets it wrap. A
  MutationObserver re-runs it when elements are added.

## Service worker and updates

`sw.js` is network-first with `cache: 'no-cache'` and falls back to cache offline. **Bump `CACHE` (`hyper-vNN`)
in every release**: a changed `sw.js` is how open copies learn to reload. New files must be added to `SHELL`.
The app reloads itself on a controller change once idle (not mid-mantra, mid-build, or while typing). The cache
version is shown under You.

## iPhone build

`.github/workflows/ios.yml` runs on `macos-latest` for pushes to `claude/**` touching `js/`, `css/`, `index.html`,
`icon.svg`, `native/` or the workflow (docs-only commits do not build). It copies the web files into
`native/www`, injects `capacitor.js` and `window.HYPER_BUILD`, adds the Health, microphone, camera and background-audio
entries to Info.plist, builds unsigned, ad-hoc signs with the HealthKit entitlement, and uploads `Hyper.ipa`.
**Only the run on the default branch publishes** to the `ios-latest` release.

`js/native.js` (`isNative`) adds Apple Health (weight, sleep, cardio, resting HR, HRV; read-only), lock-screen
rest and cardio alerts, share-sheet backup export, and the eye log (`gazeStart`/`gazeStop`). Every function is a no-op
in a browser. Hyper's own plugins live in `native/plugins/hyper` (package.json with a `capacitor.ios` field, a
Package.swift, Swift under `ios/Sources/HyperPlugins`: `GazePlugin` (JS name `Gaze`) and `MicPlugin` (`HyperMic`));
`native/package.json` depends on it as `file:./plugins/hyper`, and `npx cap sync` adds it to the generated SPM package
and lists every `@objc(...)` plugin class in `packageClassList`. `native/.gitignore` ignores `/ios/` (the generated
project) only: an unanchored `ios/` once kept the plugin's Swift out of git. Swift can't be built in the cloud
container: only the macOS CI run proves it compiles.

iOS WKWebView quirks this code already handles; keep them in mind:
- MediaRecorder `onstop` may never fire; waits are capped.
- Leaving the app can leave the mic dead on return (with Bluetooth headphones, until the headset was reconnected).
  On leaving, `micAway()` releases a lift listen in progress and `markAway()` flags it; the next `record()` first calls
  `micReset()` (the `HyperMic` plugin: app audio session up as play-and-record with Bluetooth mics, prefer the headset's
  mic, then deactivate with notifyOthersOnDeactivation, what a reconnect does), and a capture that still comes back
  dead is reset and reopened once, then reported as a silent mic, not "didn't catch anything". Whether the native
  reset is what revives it could only be checked on the phone.
- A second `getUserMedia` mutes the previous track; a mic can come back dead. Hence the dead-mic retry and
  releasing the stream immediately on abort.
- Audio must be unlocked by a user gesture (`unlockAudio` on pointerdown). Web Audio stops in the background;
  media elements keep playing with the background-audio mode, which is why echo and chime use `<audio>`.
- The IPA's data is separate from the website's (backup/restore moves it).

## Release

Develop on the session's own `claude/...` branch (it changes per session; recent ones: `claude/vigilant-edison-tqhpku`,
`claude/inspiring-bardeen-mp823a`). The default branch, which publishes the IPA, is `claude/focused-allen-leiree`. To release:

1. Syntax-check changed modules (copy to a `.mjs` file and run `node --check`), test (below), bump `CACHE` in
   `sw.js`.
2. Commit on the development branch and push it.
3. Fast-forward the default branch:
   `git fetch origin claude/focused-allen-leiree && git merge-base --is-ancestor FETCH_HEAD HEAD && git push origin HEAD:claude/focused-allen-leiree`
4. Find the default-branch run of `ios.yml`
   (`gh api "repos/antiadvocate/acnhpoker/actions/workflows/ios.yml/runs?per_page=2"`). macOS runners are often
   scarce: a run can sit queued or end `cancelled`/`failure` with zero steps. That is not a code failure: rerun it
   (`gh api -X POST .../actions/runs/<id>/rerun-failed-jobs`). A failure with steps is real: read the log.
5. If an older run is still queued, cancel it, or it can finish later and overwrite the new IPA with older code.
6. Confirm `gh api repos/antiadvocate/acnhpoker/releases/tags/ios-latest` shows a fresh `Hyper.ipa` timestamp
   before telling the owner to install.

Never put model identifiers in commits or code comments beyond the model ids the app itself uses.

## Testing

- Serve the repo: `python3 -m http.server 8765`, then drive it with Playwright (Chromium is preinstalled in the
  cloud environment). Import modules inside the page with `await import('/js/store.js')` etc. and seed `S`
  directly; clear localStorage in an init script.
- Fake microphone for mantra tests: launch Chromium with `--use-fake-ui-for-media-stream`,
  `--use-fake-device-for-media-stream` and `--use-file-for-fake-audio-capture=<wav>` (a spoken clip, padded).
  Pad with a faint noise floor, never digital silence: `record()` treats a perfectly silent first 1.2 s as a dead mic
  and gives up, which looks like a bug in the app. A clip can be made through the proxy with `openai/gpt-audio-mini`
  (chat completions, `modalities: ["text","audio"]`, `audio: {format: "pcm16"}`, streamed; 24 kHz s16le); tell it to
  read the quoted text verbatim or it answers the line instead of saying it.
- Real coach calls: in the cloud environment the proxy authenticates `openrouter.ai`, so set `S.ai.key` to a dummy
  like `sk-or-v1-dummy`. DeepSeek costs fractions of a cent per build; test coach changes on it, since it is what
  the owner runs.
- A useful audit pattern: simulate 14 days (check-in → build → a simulated lifter performs it from an estimated
  max with fatigue, sleep and food effects → log → next day), then grade sets landing in range, progression
  direction, weekly sets per muscle, equipment and constraint violations, and day calls on hard days (short sleep,
  underfed, sore, short on time, a cranky joint). Remember the simulated lifter keeps repping past the target on
  lighter loads, which inflates "too light" on deload days.
- Eye log in a browser: `setGazeSource({ start, stop })` from `js/gaze.js` feeds made-up readings
  (`{ face, blink: [l, r], hit: [x, y] }`) in place of the camera.
- Fake time by overriding `Date` in an init script when a test needs days to pass. For the rolling week, check the same
  log at a morning and an evening hour: the counts must not change.

## Known weak spots

- DeepSeek tends to prescribe loads too heavy on a first guess and to lift more often than the weekly target
  (6 vs 4 in the audit), and once lifted on a very underfed day where a stronger model rested. App-side checks
  (weight guard, week check, flags) catch part of this; a deterministic guard for lift count and food is a
  possible next step.
- The offline quick builder always builds a lift if pressed; the header can still say walk.
- `dayCall` is unused by the UI.

## Practice and set lines

Custom exercises with kind `practice` are completion-only. The coach can create them with `type: "practice"`. A completed round stores r=1 with no load for log compatibility. lifts() excludes them from strength metrics. exInfo.frequency and rounds control automatic additions at the start of nonempty lifting plans. practiceWeek counts sessions with completed sets over seven local dates. Templates keep lines by index. History reuses line, never the said/skipped status, and respects the direction cutoff. mantra.unique checks the voiced, normalized lines before recording and logging. Test with `node tests/practice.mjs` using Node 24 and simulated browser controls.
