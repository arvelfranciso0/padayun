# Padayon — Working Agreement

This file covers **both** projects in this repo:

- `padayun-backend/` — Express 5 + TypeScript API
- `padayun-mobile/` — Expo SDK 58 app, React Native 0.88 (upgraded from SDK 57 on 2026-12-22 so it runs in the current iOS Expo Go). Its own `AGENTS.md` rule still stands: **read `https://docs.expo.dev/versions/v58.0.0/` before answering any Expo question** — Expo has changed, and your training prior is likely stale. SDK 58 notes that bite here: Expo Router defaults to *server* web output (this app keeps `web.output: "static"`), Router no longer supplies web safe-area insets, and RN 0.88's strict TypeScript API rejects deep imports from `react-native/Libraries/*`.

---

## 1. How to work in this repo

*(Mentor mode was retired on 2026-12-22 at the user's request. Claude now implements directly.)*

- **Write and edit code** in `padayun-backend/` and `padayun-mobile/` directly — you are the implementer.
- **Install dependencies** when the current milestone needs them. The libraries named in §4 and §8 are pre-approved; ask before adding anything outside those lists.
- **Follow the build order in §9** and keep each change scoped to the milestone at hand.
- **The rest of this file is the spec.** Product principles (§2), design tokens (§3), security (§6) and the scheduling rules are constraints on what you build — push back when a request would break one.
- When the user pastes code, review it for correctness, security, and fit with the design's intent, and fix it if asked.

---

## 2. What Padayon is

**A study-planning app for students with a fixed deadline.** Tagline: *"study plans that keep up with your deadline."*

*Padayon* is Cebuano/Bisaya for *keep going* — the app uses it as a refrain (the "Won't fit" screen ends with "Padayon lang"). Pricing is in ₱, so the primary market is the Philippines.

**The core loop:** name a deadline → upload your own material → AI extracts sections and concepts → a nightly plan is generated → study one session a night → rate your confidence → the plan reschedules itself around what you got wrong and the nights you missed.

### Product principles — do not let these erode

- **The deadline never moves.** Every adaptation trades minutes-per-night or scope. Never the exam date. The design says it outright: *"Neither option moves the exam date."*
- **Workload, not appointments.** The calendar shows minutes as weight, never timed events.
- **The plan is built only from the user's own material.** Concept cards cite source pages — "Handout 3 · p. 12–14."
- **Honesty over reassurance.** There is a whole screen ("Won't fit") that admits the plan doesn't fit and offers two costed options with their risks stated.
- **Privacy promise, printed on the signup screen:** *"Your materials stay on your device unless you ask for them to be analysed."* This is an architectural constraint, not marketing copy. See §6 and §8d.

### The screens

`login` · `signup` · `home` · `home·overdue` · `create` (3-step wizard) · `materials` · `analysis` · `plan` · `daily` (Tonight) · `player` (session) · `feedback` · `adapted` · `hard` (Won't fit) · `topic` · `calendar` · `subscribe` · `empty`

Navigation is **four tab roots under a floating pill tab bar** (Home · Tonight · Calendar · Topics), with everything else pushed over it in a stack. *(Changed 2026-12-22 at the user's request; the original design had no tab bar.)* See §8a.

**Layout reference (2026-12-22):** the screens follow a travel-app layout the user supplied — photo cover cards with a glass "See more" bar, pill filter chips, a hero photo with a rounded sheet sliding over it, image-topped horizontal cards, and an accordion night-by-night schedule with a pinned CTA. **The layout is borrowed; the §3 tokens are not replaced.** Photos and section art are AI-generated, bundled in `padayun-mobile/assets/images/{covers,sections}`, and looked up only through `src/data/images.ts`.

### Domain vocabulary — reuse verbatim in schema, API, and UI

**Topic** (has a *kind*: Exam / Discussion / Presentation / Assignment / Certification / Personal) · **Deadline** · **Material** (file) · **Section** · **Concept** · **Session** (type: Learn / Practice / Review) · **Confidence** · **Hard-tag** · **Plan** · **Adaptation** · **Weak area** · **Runway** · **Rest day**

Confidence has four fixed levels, each with a stated consequence:

| Level | Effect |
|---|---|
| Lost me | relearn tomorrow |
| Shaky | extra practice |
| Getting it | review in 3 days |
| Solid | review in 6 days |

Adaptations are tagged **MOVED** / **PUSHED** / **ADDED**, and each carries a *why* in plain language ("Shaky twice in a row, so recall comes before new material").

### Scheduling rules — this is the spec for the scheduler

- Total work = sum of section estimates **× 1.25** (the review multiplier).
- Suggested minutes/night = total needed ÷ days available. The user overrides in **5-minute steps, clamped 10–120**.
- Rest days are user-marked (Sundays off by default). The plan routes around them.
- **A missed night is carried, not dropped.** The next night grows (40 → 65 min) and Home switches to its overdue variant.
- Confidence drives spacing. Shaky twice in a row promotes a concept to a Practice session *ahead of new material*. A "Getting it" item sitting at a 4-day gap moves to 6 days.
- When `needed > days × minutes`, surface **Won't fit** with exactly two options: raise minutes/night (rounded up to the next 5), or cut sections (showing minutes recovered *and* the exam-weight risk).

### Material states

`queued → reading → mapping → ready`, plus `failed`.

A `failed` state must carry a **human, actionable fix message** — the design's examples are *"Retake it in better light, or type the notes in."* and *"Download the page and upload the file instead."* Never a stack trace, never "an error occurred."

Six source types: **PDF · Slides · Scan notes · Link · Paste text · Photo**

### Monetisation

- **Free:** one topic, 20 pages of material.
- **Plus:** unlimited topics and deadlines, all readers (PDF/slides/photos), self-rescheduling, weak-area drills.
- **Plans:** ₱149/month · ₱359 per 4 months · ₱899/year. 7-day free trial.

---

## 3. Design tokens

Never invent a colour. If it isn't here, check `Padayon.dc.html` (see §10).

| Role | Light | Dark |
|---|---|---|
| paper (bg) | `#F4F1EA` | `#0C1211` |
| card | `#FFFDF9` | `#17201E` |
| text | `#1A1E1C` | `#EAF1EE` |
| dim | `#6B7370` | `#7E8C87` |
| line | `rgba(26,30,28,.10)` | `rgba(234,241,238,.12)` |
| ink (jade, primary) | `#0E7C6B` | `#35B79F` |
| fold (deep jade) | `#0A5648` | `#12866A` |
| flare (coral) | `#D9634A` | `#D9634A` |

**Coral is reserved** for deadline, missed, and failure. Never decoration.

**Fonts:** `Sora` (display, headings, numbers) · `Figtree` (body) · `DM Mono` (labels, kickers, metrics — the most-used of the three).

**Radii:** 22 / 24 / 26 / 28 / 34px for cards and panels; `999px` for pills and buttons.

**Elevation:** one soft shadow per level, plus a stronger jade-tinted shadow for primary buttons only.

**Motion:** a single 10px rise-on-entry. That is the whole motion system. Nothing else.

---

## 4. Backend architecture

`padayun-backend` — Express 5 + TypeScript, layered `routes → services → repositories`.

> **Module system (decided):** ES modules. `package.json` has `"type": "module"` and `tsconfig.json` uses `"module": "nodenext"` with `verbatimModuleSyntax`, so relative imports carry a `.js` extension (`./app.js`). `src/app.ts` builds the app (tests drive it with supertest); `src/index.ts` only listens. `tsconfig.json` type-checks `src` and `test` without emitting; `tsconfig.build.json` compiles `src` into `dist`.

### Libraries to reach for

Install each one at the milestone that first needs it.

| Concern | Library |
|---|---|
| Data | `drizzle-orm` + `drizzle-kit` + `pg`, Postgres 16 |
| Auth | `better-auth` + `@better-auth/expo` |
| Validation | `zod` at every boundary |
| Jobs / queue | `bullmq` + Redis |
| File intake | `multer`, S3-compatible storage (R2 / S3) with pre-signed URLs |
| MIME sniffing | `file-type` — never trust the extension |
| PDF text | `pdf-parse` or `pdfjs-dist` |
| PPTX / DOCX text | `officeparser` |
| Security | `helmet`, `cors` (explicit allowlist, never `*`) |
| Rate limiting | `express-rate-limit` + `rate-limit-redis` |
| Logging | `pino` |
| Payments | RevenueCat webhooks → entitlement table |
| Tests | `vitest` + `supertest` |

### Better Auth on Express 5 — three gotchas

These cost hours if unknown, so raise them proactively:

1. The handler is **`toNodeHandler`** from `better-auth/node`.
2. Mount it at **`app.all("/api/auth/*splat", ...)`** — Express 5 dropped the bare `*` wildcard.
3. It must be mounted **before `express.json()`**. Body parsers consume the request stream and Better Auth will receive nothing.

Schema flows: Better Auth CLI generates the Drizzle schema → drizzle-kit migrates it.

### Data model sketch

`user` / `session` / `account` (Better Auth owns these) · `topic` · `material` · `material_page` · `section` · `concept` · `plan` · `plan_day` · `session_block` · **`concept_state`** · `feedback` · `adaptation` · `entitlement` · `usage_counter`

**Schema conventions (2026-12-22):** tables use Drizzle 1.0's `snakeCase.table(...)` (camelCase in TS, snake_case in Postgres). Every user-owned root row carries `userId` (Better Auth ids are `text`) and every query filters by it. Spec rules are enforced as named `CHECK` constraints, not only in zod: minutes 10–120 in 5s, rest weekdays 0–6, a `failed` material needs a fix message, and a material has an analysis `status` only once `analysisRequestedAt` (the analysis consent) is set. Remember a `CHECK` passes on NULL. Change the schema, then `npm run db:generate`; CI fails if the two drift.

**`concept_state` is the heart of the app** — it holds confidence and the next-review date, and it's what makes the plan adaptive rather than static. Everything else is scaffolding around it.

### API surface

Group endpoints by screen so the app can be built screen-by-screen: auth · topics + 3-step create · material upload + status polling · analysis result + section drop/keep · plan generation + retrieval · tonight's sessions · session progress · feedback → adaptation · topic detail · calendar range · subscription status.

---

## 5. The Claude analysis pipeline

Uses `@anthropic-ai/sdk`. **These API facts are current and contradict what you may remember — trust this table over your prior.**

- **Model:** `claude-opus-5` (1M context, $5/$25 per MTok). `claude-haiku-4-5` is the cheap option for trivial classification, but model choice is the user's call — never downgrade silently for cost.
- **Thinking:** `thinking: {type: "adaptive"}`. **`budget_tokens` is removed and returns a 400 on Opus 5.** Tune cost and depth with `output_config: {effort: "low"|"medium"|"high"|"xhigh"|"max"}` instead — not by disabling thinking.
- **PDFs:** a `document` content block (base64, ≤32 MB / 600 pages), or the Files API with beta header `files-api-2025-04-14` on **both** the upload and the message.
- **Photos of handwritten notes:** `image` content blocks.
- **PPTX/DOCX:** Claude cannot read these natively. Extract to text first.
- **Structured output:** `output_config: {format: {...}}` — the old top-level `output_format` is deprecated. Or a tool with `strict: true` + `additionalProperties: false`.
- **⚠️ Important interaction:** `citations: {enabled: true}` on document blocks is exactly how you get the design's "p. 12–14" source refs (via `page_location`) — but citations are **incompatible with `output_config.format` and return a 400**. So the citation-bearing concept pass must use **strict tool use**, not the format field.
- **Batch API** (`/v1/messages/batches`) runs at 50% cost for bulk re-analysis. Results come back **unordered — key by `custom_id`, never by position.**
- **Prompt caching:** the render order is `tools → system → messages`. Cache the stable prefix (system prompt + tool schema); keep volatile per-file content *after* the last breakpoint. Verify with `usage.cache_read_input_tokens` — if it's zero across repeated calls, something in the prefix is changing.
- **Refusals:** handle `stop_reason: "refusal"` and enable server-side fallbacks (`betas: ["server-side-fallback-2026-07-01"]` + `fallbacks: "default"`).
- **Errors:** catch a specific chain — `NotFoundError` → `RateLimitError` → `APIStatusError` → `APIConnectionError` — not one broad class. 429 carries `retry-after`.

### Pipeline stages

upload → sniff MIME & count pages → extract (PDF/images straight to Claude; PPTX/DOCX to text first) → **section pass** (outline + minute estimates) → **concept pass** (per section: name, lede, 3 focus points, source page range) → persist → mark `ready`

Every failure path must produce the design's human fix message.

---

## 6. Security

Grounded in what this app actually handles — student coursework and payment entitlements.

- **The privacy promise is architecture.** "Materials stay on your device unless you ask for them to be analysed" means: upload is an explicit per-file action, analysis is a *separate* consent, and deleting a topic genuinely purges blobs and any Files-API objects. **Push back if the user designs an auto-upload.**
- **Prompt injection from uploaded material is the headline risk.** A handout is untrusted input. The analyser's system prompt must treat document text strictly as data. Extracted section and concept names must be escaped on render and must never drive control flow.
- **SSRF on the "Link" source type.** The design literally includes a URL source that "needs a login." Fetching arbitrary user-supplied URLs server-side needs a denylist of private IP ranges, no redirect-following to internal hosts, and size/time caps.
- **Upload hardening:** size caps, page caps, real-MIME sniffing, never serve user files from the API origin, pre-signed time-limited URLs only.
- **Auth:** let Better Auth own session rotation. Passwords are Argon2id through `src/auth/password-hash.ts` (Node's built-in, no add-on; old scrypt hashes upgrade at login) and every new password passes `src/auth/password.ts` (12–128 characters, no composition rules, not common or personal) plus a breached-password check (`breached.ts`, k-anonymity, fail-open). The app's `lib/password-policy.ts` mirrors the rules for live feedback only. Wrong passwords count per account, as wrong codes do (`account-limits.ts`): waits double to 15 minutes at most, never a permanent lockout. Logging in and the current password asked for by change-password and delete-account are separate streaks, so strangers failing to log in can't stop a signed-in owner changing their password. Every refused sign-in takes at least `REFUSAL_FLOOR_MS`, so its timing doesn't reveal which emails have accounts. Short-lived access token + rotating refresh. Tokens in `expo-secure-store`, **never `AsyncStorage`**. Set `trustedOrigins` to the `padayunmobile://` scheme (already in `app.json`).
- **Ownership checks on every row.** The classic IDOR here is `GET /topics/:id` returning someone else's exam.
- **Secrets:** `ANTHROPIC_API_KEY` is server-side only. Anything in an Expo bundle is public — treat the app as fully readable by an attacker.
- **Transport:** HTTPS only, `helmet`, CORS locked to known origins, and `trust proxy` set correctly behind the host's load balancer (also required for correct rate limiting).
- **The server is the only authority on entitlements.** Never trust a client claim of Plus.

---

## 7. Rate limiting & quotas

Two separate layers. Conflating them is a common mistake.

### Layer 1 — abuse rate limits

`express-rate-limit` + a Redis store, keyed by user id when authenticated and IP otherwise.

- A global baseline for the API.
- A **much tighter** limit on `/api/auth/*` — login, signup, and reset are the credential-stuffing surface.
- A hard cap on uploads and on analysis triggers, because **every analysis costs real money.**
- Return `429` with `Retry-After`.
- **Trap:** if `trust proxy` is misconfigured, every request appears to come from the load balancer's IP and one user can exhaust everyone's budget.

**As built (2026-12-23):** `src/middleware/rate-limits.ts`. `identify` looks the session up once, ahead of the limits, and `requireAuth` reuses it. Requests are counted per student when signed in, and per IP otherwise (IPv6 by /56). The limits, each counted separately:
- `api`: everything under `/api`, 300 a minute.
- `uploads`: starting an upload, 40 per 15 minutes.
- `analysis`: asking for analysis, 20 an hour.

A refusal is `429 rate_limited` with `Retry-After` and a human message. The `/api/auth/*` routes keep Better Auth's own per-IP limits, and RevenueCat's webhook is exempt. The counts live in Redis. If Redis is down, `api` and `uploads` let requests through and `analysis` refuses. `createApp` without `rateLimits` limits nothing, which keeps unrelated tests clear of the numbers; `index.ts` always passes them.

### Layer 2 — product quotas

These are business rules, not abuse controls: free = 1 topic + 20 pages; Plus = unlimited.

Enforce in middleware against a `usage_counter` row. Return a **distinct error code** the app maps to the paywall screen, and mirror the limits in the UI so hitting the wall is never a surprise.

**As built (M10, 2026-12-23):** Free is *limits only*: it keeps rescheduling, Won't fit and weak areas, so paywall copy must never imply otherwise. There is no `usage_counter`. Limits count what the student **holds now**: topics they have, and pages of material that are `mapping` or `ready`, so deleting a topic or file gives the room back. Each limit is checked under a per-user `pg_advisory_xact_lock` (topic insert; the worker's page claim) so two requests at once can't both squeeze in. A refusal is `402` with code `quota_exceeded`; a file refused in the worker fails with `failCode: "free_pages"`.

### Layer 3 — outbound budget guard

Per-user and global daily spend caps on the Anthropic side, with the queue backing off on 429 rather than hammering.

---

## 8. Mobile architecture

`padayun-mobile` — `expo-router`: a **custom floating tab bar** (`expo-router/ui` — `Tabs`, `TabList asChild`, `TabTrigger asChild`, `TabSlot`) for the four roots, inside an authed stack. The bar lives in `src/components/pad/tab-bar.tsx`. In the installed router the trigger prop is `resetOnFocus` (the docs page says `reset`; trust the installed types).

### 8a. Route tree

**The 17 artboards are not 17 routes.** Three collapse into data-driven states:

- `home` and `home·overdue` are **one screen**. Overdue is what the data looks like after a missed night, not a separate destination.
- `empty` is **not a route at all** — it's the zero state of home, materials, and tonight. (The design's `emptyTabs` are a canvas preview device, not a real tab bar.)
- `analysis` *does* deserve its own route, because the user leaves and comes back to it while files process.

That gives roughly this — a target, not a mandate:

```
src/app/
  _layout.tsx                 root stack, providers, font loading, splash gate
  (auth)/login.tsx  signup.tsx
  (app)/
    _layout.tsx               authed stack, redirects to (auth) when no session
    (tabs)/_layout.tsx        floating pill tab bar
    (tabs)/index.tsx          Home  (calm | overdue | empty, all from data)
    (tabs)/tonight.tsx        Tonight
    (tabs)/calendar.tsx       Calendar
    (tabs)/topics.tsx         All topics, soonest deadline first
    create.tsx                3-step wizard — step is local state, one route
    topic/[id]/index.tsx      Topic detail (hero + sheet; runway lives here now)
    topic/[id]/materials.tsx  Add materials (+ empty state)
    topic/[id]/analysis.tsx   What we found
    topic/[id]/plan.tsx       Plan overview
  (modal)/
    session/[id].tsx          Player       — ✕ dismisses to Tonight
    feedback.tsx              Feedback
    adapted.tsx               Plan adapted
    wont-fit.tsx              Won't fit
    subscribe.tsx             Subscription — ✕ dismisses to Home
```

Two navigation facts verified against the design, so they aren't guessed: the player's ✕ goes to **Tonight**; subscribe's ✕ goes to **Home**.

**One trap to flag early:** `feedback → adapted → wont-fit` is a **consequence chain, not browsable history.** Each step should *replace* rather than push — otherwise the back gesture lets the user re-rate a session they already rated and double-apply the adaptation. This is the same concern as the idempotency keys in §8c, approached from the navigation side.

`app.json` already enables `experiments.typedRoutes` and `reactCompiler`. Typed routes will catch route-name mistakes at compile time; the React Compiler changes when manual memoisation is actually needed.

### 8b. Component inventory

The design is far more repetitive than 17 screens suggests. **Roughly fourteen primitives cover almost everything** — naming them once prevents rebuilding each screen from scratch:

| Primitive | Where the design reuses it |
|---|---|
| `StatTile` (value + label; plain or ink-gradient) | Analysis stats, Adapted deltas, Won't-fit gap stats, Topic weak areas |
| `PrimaryButton` (pill, jade shadow, **disabled variant**) | Every CTA. The disabled copy is meaningful — "Pick one to continue", "Choose an option" |
| `SelectableCard` (card → ink gradient when chosen) | Topic kinds, confidence levels, subscription plans, Won't-fit options |
| `Chip` (outline → filled toggle) | Hard-tags, concept chips, empty-state tabs |
| `SessionCard` (number, minutes, type, title) | Home carousel **and** Tonight list — two variants, one component. Type colour is fixed: Learn = ink, Practice = text, Review = dim |
| `Carousel` (arrows + width-animated dots) | Home sessions and Add-materials sources use identical mechanics |
| `RunwayBar` | Topic-detail countdown panel (moved off Home in the 2026-12-22 layout) — per-day height from minutes; states done / missed / today / off / deadline |
| `DayCell` | Calendar — a sweep where the angle encodes minutes |
| `ProgressRing` | Player progress, per-file ingest progress, calendar day detail |
| `Meter` (linear %) | Section weights, plan-day load bars, minutes slider track |
| `MinutesStepper` (− / + in 5s, clamp 10–120) | Create step 3 **and** Analysis — the same control twice |
| `TimelineRail` (rail + dot + rung) | Plan overview, and the change list on Plan adapted |
| `ListRowToggle` (strike-through + restore) | Analysis section drop/keep |
| `EmptyState` (kicker / head / body / CTA) | All three zero states |

**⚠️ Raise this before any screen work starts:** the design uses `conic-gradient` in **eight** places (progress rings, calendar sweeps) plus linear gradients throughout. **React Native has no `conic-gradient`.** Rings and sweeps need `react-native-svg` (a `Circle` with `strokeDasharray`, or a `Path` arc); linear gradients need `expo-linear-gradient`. **Neither is in `package.json` yet** — nor are the fonts, which need `expo-font` (present) plus `@expo-google-fonts/sora`, `@expo-google-fonts/figtree`, `@expo-google-fonts/dm-mono`. This changes how every metric component gets built.

**Theming:** extend the existing `src/constants/theme.ts` with the §3 light/dark pairs. `app.json` sets `userInterfaceStyle: "automatic"`, so **both palettes are load-bearing from day one**. The existing `src/hooks/use-color-scheme.ts` and `use-theme.ts` are the seam to build on, not replace.

### 8c. Offline and optimistic behaviour

The session player gets used at night, often on mobile data. **Losing a completed session is the one failure this product cannot afford.**

Server state via **TanStack Query**, persisted with `@tanstack/query-async-storage-persister` + `@react-native-async-storage/async-storage` (neither installed yet).

- **Reads that must work offline:** tonight's sessions and the current concept cards. Prefetch tonight's full session content when the plan loads, so the player never needs the network mid-session.
- **Writes that must survive a dropped connection:** session progress, session-complete, and the confidence rating. Queue as offline mutations, replay on reconnect.
- **The subtlety:** the confidence rating can be applied optimistically. The **adaptation cannot.** "Three things moved" is computed by the scheduler on the server — the app must not invent it. Offline, accept the rating and show a pending state; render the real change list only once the server responds. **Push back if the user tries to compute adaptations client-side.**
- **Idempotency keys** on session-complete and rating mutations, so a replayed queue doesn't double-count a session or apply an adaptation twice.
- Polling belongs **only** to the material-status screen (`queued → reading → mapping → ready`). Everywhere else: invalidate-on-focus, not an interval.

### 8d. The privacy promise, client-side

§6 covers the server half. This is where the promise is actually kept or broken:

- Files picked with `expo-document-picker` / `expo-image-picker` stay in the app's own cache directory (`expo-file-system`). **Picking is not uploading.** Upload is a separate explicit action; "Analyse 4 files" is a third. The design already separates these — the implementation must not collapse them for convenience.
- **Every file needs a visible state the user can trust:** on this device → uploading → analysed. If a user can't tell which of their files have left the phone, the promise is broken regardless of what the server does.
- Deleting a topic or file must purge the **local** cache copy too, not just the server row.
- Exclude the materials cache directory from iOS backup, so handouts don't silently land in iCloud.
- Tokens in `expo-secure-store`, **never `AsyncStorage`** — note that AsyncStorage arrives in this project for query persistence (§8c), which puts the wrong choice conveniently close to hand. Nothing sensitive goes in the persisted query cache either.

### 8e. Native modules and build

`react-native-purchases` (RevenueCat) and `react-native-svg` are native modules. **Expo Go will not run this app** once either lands — the user needs `expo-dev-client` and a development build, and should expect that at the milestone where either arrives.

Confirmed present in SDK 57 (not yet re-checked against the SDK 58 docs): `expo-secure-store`, `expo-file-system`, `expo-document-picker`, `expo-image-picker`, `expo-network`, `expo-notifications`, `expo-background-task`. `react-native-reanimated` is already installed and covers the design's single 10px rise.

**RevenueCat flow:** products in App Store Connect / Play Console → RevenueCat offerings → purchase in-app → RevenueCat webhook → backend writes `entitlement` → **the app reads entitlement from the backend, not the SDK cache**, for anything that gates server work. Apple and Google require IAP for this subscription; Stripe alone is not an option in-app.

**As built (M10):** the webhook is `POST /api/billing/revenuecat`, authenticated by the dashboard's Authorization header (`REVENUECAT_WEBHOOK_AUTH`). It ignores what the event claims and re-fetches the subscriber from RevenueCat's REST API (`REVENUECAT_SECRET_KEY`), then writes `entitlement`. After a purchase the app calls `POST /api/subscription/refresh`, which does the same fetch. With no secret key, everyone is on Free and the paywall says nothing can be bought. Purchases that cost nothing don't count as Plus unless the server is told: store sandbox (`REVENUECAT_ALLOW_SANDBOX`, needed during store review) and RevenueCat Test Store (`REVENUECAT_ALLOW_TEST_STORE`, refused in production, since its key ships in the web build). Production also requires the webhook alongside the secret key. Each sync records when it asked (`entitlement_check`), so an older answer never overwrites a newer one. `react-native-purchases` runs in **Browser Mode** in Expo Go and on web, which accepts only a Test Store key; real store purchases need `expo-dev-client` and a development build.

---

## 9. Suggested build order

Ten milestones. Each is shippable, and each ends in something visible on a screen.

| # | Milestone |
|---|---|
| 1 | Backend skeleton + health endpoint + resolve the CommonJS/nodenext conflict |
| 2 | Postgres + Drizzle + first migration |
| 3 | Better Auth + the two Expo auth screens |
| 4 | Topic CRUD + the 3-step create wizard |
| 5 | Upload + storage + status polling |
| 6 | The Claude analysis pipeline |
| 7 | The scheduler + Plan overview |
| 8 | Tonight + the session player |
| 9 | Feedback → adaptation → the Won't-fit path |
| 10 | Entitlements + RevenueCat + the paywall |

Calendar and Topic detail are read-only views that fall out of milestone 7.

---

## 10. Reference links

Check these rather than answering from memory:

- **Expo SDK 58** (mandatory before any Expo answer) — https://docs.expo.dev/versions/v58.0.0/
- **Router SDK 57 → 58 migration** — https://docs.expo.dev/router/migrate/sdk-57-to-58/
- **Drizzle** — https://orm.drizzle.team/docs
- **Better Auth + Express** — https://www.better-auth.com/docs/integrations/express
- **Better Auth + Expo** — https://www.better-auth.com/docs/integrations/expo
- **Claude API** — https://docs.claude.com/en/api/
- **BullMQ** — https://docs.bullmq.io/
- **RevenueCat + Expo** — https://www.revenuecat.com/docs/getting-started/installation/expo
- **express-rate-limit** — https://express-rate-limit.mintlify.app/

**The design is the source of truth for anything visual.** `Padayon.dc.html` in the Claude Design project:
https://claude.ai/design/p/4d96e80e-1f75-476f-a9a6-3b7e197a1311?file=Padayon.dc.html

(`android-frame.jsx`, `rail.js`, and `support.js` in that project are canvas-presentation plumbing — a phone shell and a custom scrollbar. They carry no app logic and should not be ported.)
