# Arqade — by Meteor

Free browser games. One account for every game — no downloads, just play.

**Play:** [arqade-0n43.onrender.com](https://arqade-0n43.onrender.com) · [miner-cat-2.onrender.com](https://miner-cat-2.onrender.com)

## Games

- **City Pursuit 3D** — GTA-style open city: steal cars, drift through traffic, and lose the cops to drop your wanted stars
- **Mining Simulator** — dig through 100 stages, collect coins and gems, buy enchants, and mine in a shared multiplayer world
- **Comet Driver** — watch Comet learn to drive: 20 AI cars evolve on Rookie Arch, best brain mutates each generation, live brain panel, or drive yourself
- **Turbo Racer 3D** — sunset highway in full 3D; chain near-miss combos into RUSH ×2, outrun 4 rivals, garage with 20 cars
- **Bloxcraft** — a 3D voxel Earth you can mine and build on: landmarks, animals, day & night, Creative and Survival
- **Clicker Simulator** — click the big coin, buy upgrades, and rebirth for a multiplier that doubles every time
- **Meteor AI** — Arqade's own AI: chat help, a bot player in the multiplayer games, and a Code mode that builds playable games
- Plus the classics: Snake, Breakout, Flappy, Memory Match, 2048, Coin Clicker, Pong, Minesweeper, Space Invaders, Lunar Lander, Word Guess

## Apps

- **Orb Shop** — earn Orbs from daily and weekly tasks, spend them on name colors and titles
- **Arqade Chat** — text + voice chat rooms, including player-created servers
- **Web Browser** — browse the web from inside Arqade
- **Settings** — one place controls every game's settings, plus site backgrounds, colors, and Dark/Light mode
- **Feedback** — send bugs and ideas straight to Dylan

## Features

- One account across the whole site, with per-game leaderboards and portal likes
- **Orbs** — a global currency earned from tasks and spent in the Orb Shop on name colors and titles that show in chat
- **Controller support** — pair an Xbox, PlayStation, or standard controller and play every game with it
- Multiplayer worlds in Mining Simulator and City Pursuit 3D, with a bot player named Meteor
- Works on iPad, phone, and computer

## Latest updates

- **2026-12-24** — White-screen speed fixes (Elliot searched the code, Dylan approved): pages no longer wait on a session database lookup before serving (only `/api/*` checks sign-in), new DB-free `/healthz` for keep-awake pings, Postgres pool timeouts, and cache headers (HTML 60s + stale-while-revalidate, JS/CSS 300s, images a day) so Safari can show the cached portal while the free server wakes. Keep-awake pings every 5 minutes, 6 AM–9 PM Pacific (Dylan's window)

- **2026-12-23** — Fixed the white **“Cannot POST /”** page: a stray form POST to the portal (Safari resubmit/restore) now bounces back to the same page instead of the error screen. API routes untouched

- **2026-12-22** — City Pursuit 3D **sound**: engine hum that follows speed, wind, tire skid, crash thud, start beeps, busted/wrecked stings, and a police siren that gets louder as cops close in, with a 🔊 mute button (remembered). Same sound in the CrazyGames package, ready for the Jan 10 submission reopening

- **2026-12-19** — Admin players list fix: a bad save can no longer break admin commands, and a players-query failure now shows the real error instead of “That did not work.”

- **2026-12-14** — **Comet Driver** new Featured game (Dylan video: AI learning to drive, use Comet): Rookie Arch track, 20 neural-net cars with sensor rays, generation/best-time HUD, live BRAIN panel (sees→thinks→does), best brain saved + mutated each generation, FOLLOW/MAP, 1-8x speed, DRIVE mode (arrows/WASD/touch)

- **2026-12-13** — Turbo Racer 3D **v7.6 + CrazyGames resubmission**: roadside rebuilt from Dylan's iPad screenshots (sidewalks, curbs, storefronts, billboards clear of buildings, parked cars, hedges), ultra-realistic rendering, road dots scroll with speed, realistic buildings, grass everywhere (no sand/water), cross roads only between the side buildings and never across the main road; garage fits the whole screen with 2x car tabs, sharp spinning car, cost hidden once bought, engine upgrades only once owned; touch controls raised and 2x size, fullscreen keeps the GUI, Fullscreen/Orbs/2X buttons above the steering controls. Old rejected CrazyGames submission deleted at Dylan's order and v7.6 resubmitted as **Game ID 225768 — AWAITING REVIEW** (Basic Launch, Driving, real-gameplay covers + previews, no exclusivity, no bank/tax; no Orbs on CrazyGames). Orb Shop header verified live showing 250 / 100 Orbs

- **2026-12-12** — Turbo Racer 3D **v6: 20 cars, no emojis, note-layout garage** (Dylan sketch): left car list with mini car images, big 3D car preview center, Stats panel right with **Test drive** (free 60 seconds, no coins earned) + **Buy/Select**; 14 new cars (Beach Buggy → Crown Hyperion, 5,000–52,000 coins), paints still free, engine 10→208 coins. Emoji-free GUI throughout. Arqade + CrazyGames package

- **2026-12-12** — Turbo Racer 3D **v4 GUI + realistic-graphics pass** (Dylan: "Make the gui nicer" / "graphics more realistic" / "look like gta 6" — golden-hour pastel-city look, no Rockstar assets): premium glass GUI (gradient title, pill PLAY, segmented mode picker, glass HUD/garage cards/pause/game-over/tutorial), clearcoat car paint + reflective glass/chrome, alloy wheel faces, contact shadows, traffic tail/headlights, glossy wet-sheen asphalt, framed lit tower windows, textured concrete barriers, soft sun glow + long shadows, soft smoke/spark particles. Arqade + CrazyGames package; covers/previews recaptured from real v4/v5 gameplay; v5 realism push (hero-car LED/diffuser/vents/handles, traffic mirrors/skirts + tail-light road streaks, drooping 8-frond palms, neon tower signs + rooftops, urban ground aprons, tire tread, road bump, post grade overlay). pushed to Arqade; CrazyGames resubmit waiting on Dylan

- **2026-12-12** — Turbo Racer 3D **v3 quality rebuild** after the second CrazyGames rejection: full-frame game (no more boxed canvas/HUD bar), clean left-panel menu with one big PLAY button + mode descriptions, minimal in-game HUD (score left, speed/turbo bottom-right), garage with stat bars + round free-paint swatches that fits small screens, **RUSH ×2** combo tier at 5 near misses, rotating road events (Traffic Surge / Coin Rain / Rival Sprint), synth music loop, best-score + next-car goal on the game-over screen, R/Space restart, sunset-city art coherence pass (textured towers fixed — they were rendering blank white), and a big performance cut (~1,100 → ~560 draw calls: single-mesh wheels, lite traffic cars, fewer props). Same build in the CrazyGames package with honest real-gameplay covers/previews (the old glossy art didn't match the game). **Not yet pushed/submitted — waiting on Dylan**

- **2026-12-11** — Turbo Racer 3D glow fix (Dylan screenshot: pink/white rectangles): the radial glow texture was defined after the player car used it, so underglow/headlight glow rendered as hard solid rectangles — texture now defined before the car, underglow is a soft elliptical gradient and headlight beams/glow are fainter with no hard edges. Arqade + CrazyGames package (zip rebuilt)
- **2026-12-11** — Turbo Racer 3D **GARAGE** (Dylan): tap 🔧 GARAGE for cars + paint + engine in one place — **6 different cars** (Starter Sedan FREE, Sports Coupe 400, Taxi Turbo 900, Muscle Beast 1,500, Police Pursuit 2,500, Meteor Supercar 4,000 coins; distinct looks — taxi sign/police light bar/hood scoop/big wing — and speed/grip/turbo stats, owned + selected saved), **all paint colors still FREE**, and **engine upgrades now COST coins** (Dylan reversed free tune: Lv0→1 = 10 coins scaling to Lv99→100 = 208, +1/+10 buttons show total cost, clear need-coins message). Arqade + CrazyGames package (zip rebuilt)
- **2026-12-11** — Turbo Racer 3D rule (Dylan): **3 cars can not block the road** — spawns (incl. double-spawns and starting scatter) check all lanes in a 30 m window and skip/re-lane if they'd wall the road, lane-changers may not complete a wall, and a wall-breaker staggers any full wall that forms from converging speeds. Always one open lane. Arqade + CrazyGames package (zip rebuilt)
- **2026-12-11** — Turbo Racer 3D: **100 different crashes** (Dylan) — 10 styles (Barrel Roll, End-over-End Flip, Flat Spin, Corkscrew, Roof Slide, Side Slam, Cartwheel, Bounce Flip, Backwards Slide, Pancake Landing) x 10 variants (Left/Right/Double/Triple/Slow-Mo/Violent/Sky-High/Lowrider/Smoky/Sparky), each with its own roll/pitch/yaw, bounce, slide, final pose (side/roof/backwards/upright), smoke/sparks/fire, shake and sound pitch; seeded by impact speed/angle/distance, never the same crash twice in a row; popup + game-over show "Crash #N — name (x/100 seen)". Arqade + CrazyGames package (zip rebuilt)
- **2026-12-11** — Turbo Racer 3D tune-ups now go to **Level 100, still 100% FREE** (+1 or +10 per tap, Lv x/100 shown, MAX TUNE Lv100; diminishing-returns scaling so Lv100 is fast but controllable; visible build marker "v2026.12.11 · Tune Lv100 FREE" in the garage so a cached old page is obvious). Arqade + CrazyGames package (zip rebuilt)
- **2026-12-11** — Turbo Racer 3D traffic fairness fix (Dylan: "cars switch lanes but drive right into you"): traffic checks player position/speed/steering before AND during lane changes, blinkers warn first, and a car aborts back to its lane if the player arrives — no unavoidable crashes; AI rivals also never drift into the player. Arqade + CrazyGames package
- **2026-12-11** — Turbo Racer 3D: **every garage paint color AND tune-ups are FREE** (all 6 paints + tune to Lv 10, no coins, no not-enough-money messages; coins are collectible score only) in Arqade + CrazyGames package (zip rebuilt)
- **2026-12-11** — Turbo Racer 3D MEGA upgrade after CrazyGames quality rejection: city highway (skyline towers, overhead gantry signs, streetlights, palm rows, concrete barriers, billboards, grandstand), glossy reflective paint + underglow/headlights, crash flip/roll with smoke + visible damage, **live multiplayer** (lobby, ready-up, first to 3,000 m, live rival cars with name tags, results) plus AI rivals solo, 3 modes (Cruise/Pro/Time Trial), garage (6 free paints + free tune-ups), coin/nitro pickups, turbo meter, missions, daily challenge, checkpoint arches, weather (rain), 3 cameras, engine/near-miss/crash sound design with mute, quality auto-scaling (Q key). CrazyGames standalone rebuilt with same upgrade (AI rivals there; live multiplayer is Arqade-only per portal rules)
- **2026-12-10** — Turbo Racer 3D iPad fixes (from Dylan's own test video): tutorial step 5 card now auto-dismisses after 4 seconds instead of blocking the view, the PIT STOP pause screen renders cleanly above the tutorial card (card returns on resume), and Safari pinch/double-tap zoom is blocked during gameplay. Same fixes in the CrazyGames standalone package (zip rebuilt)
- **2026-12-10** — Turbo Racer 3D quality upgrade (Dylan: "make turbo racer 3d a high quality game that looks nice and has a tutorial"): interactive 5-step hands-on tutorial on the first run (steer → TURBO → brake → near misses → lives/biomes; skippable, remembered, replayable from 🎓 How to play), 3-2-1-GO countdown, pause (button/P/Esc/auto-pause when the tab hides), navy/gold HUD and start/game-over screens, boost flames, near-miss/crash flashes, biome-change popups, more scenery (windmill, sailboats, beach umbrellas), fairer traffic (a lane always stays open) and an auto quality fallback for weaker devices. Same upgrade in the CrazyGames standalone package; pushed live Dec 10
- **2026-12-10** — Sign in to Comet with your Arqade account: signed-in players get a **☄️ Comet code** button in the portal account bar — a one-time 8-character code (10-minute expiry) to type into Comet — **or Option 2:** Comet shows you a code and you enter it in that same Arqade popup to approve. Signing in on Comet with email + password pops up **“Was it you?”** here on Arqade — it's a warning — sign-in already finished; ✅ Yes just closes it, 🚫 No just says change your password
- **2026-12-10** — 2X gamepass prices raised (Dylan: "all you have to do is enter the game claim the reward and get 2x"): **Featured passes 250 Orbs, every other game 100** (was 10/2). Daily tasks pay 100/day, so a regular pass now costs a full day of tasks and a Featured pass about 2.5 days. Orb money packs also rebalanced the same day (4 packs, more Orbs each, same prices): 200 Orbs $0.99 · 1,200 $4.99 · 3,000 $9.99 · 7,500 $19.99 — money purchases still inert until a parent-held Stripe account is connected
- **2026-12-10** — Error codes for the white-page hunt (Dylan's ask): if the portal starts loading but never finishes, it now shows a dark error screen with a code instead of sitting white — **ARQ-LOAD-01** (stuck loading 8s+) or **ARQ-JS-01** (script crash before load), with Try again + backup-address link. Pure white with no code = **ARQ-NET-00**, the page never arrived (connection/host)
- **2026-12-10** — Logo has no background now (Dylan's call): just the gold controller, slightly bigger, transparent everywhere it shows — portal header and browser tab icon
- **2026-12-10** — 👥 Players list for admins: the admin panel (portal + every game, plus Mining Simulator's own panel) now lists every account — display name, username, tags, online dot, coins, Orbs, join date, and banned status — with search and a Refresh button. Tapping a player fills their username into the gift / Orbs / ban / tag boxes. Emails in the list are owner-only; other tag-holders never see them, and password hashes are never sent
- **2026-11-29** — Embed sign-in fix #2 (Dylan: "even if i sign in it will sign me out" inside the Squarespace Portal page): the sign-in response's session token was saved asynchronously and the page navigated away before it landed — and Safari discards iframe storage between loads anyway. The token is now saved synchronously from the sign-in response, rides in the URL hash across the post-sign-in navigation (and across in-embed link taps), and every page adopts it from the hash on load and scrubs the address bar; token storage also mirrors to sessionStorage
- **2026-11-29** — The official Meteor company logo was chosen by Dylan (the METEOR wordmark with the ☄️ fireball as the O, the emoji's original tail; `public/meteor-logo.svg`). It briefly sat next to "by Meteor" in the portal header — Dylan marked it with a red X on his screenshot, so it came back out the same day; the Arqade gamepad logo (`favicon.svg`) now sits left of the ARQADE wordmark in the header instead
- **2026-11-28** — The blocking "Add your email" popup is gone (Dylan's call): accounts made before emails existed are no longer stopped by it. New accounts still give an email at sign-up, and anyone can add or change theirs anytime in Settings
- **2026-11-28** — Everything now saves to your account: backgrounds, theme color, Dark/Light mode, Settings, City Pursuit garage and mode, Clicker Simulator progress, Bloxcraft worlds, Meteor notes and to-dos — sign in on any device and they're all there. (Mining Simulator progress already saved to accounts.) Games still keep a copy on the device, and the two copies sync automatically, newest wins
- **2026-11-28** — Sign-in now works inside the Squarespace Portal page: some browsers block the sign-in cookie inside an embedded page, so Arqade also keeps a session token on the device and sends it with each request, and the sign-in form asks the browser to allow its cookie there. Once Dylan signs in inside the Portal page, his tags and the admin panel show there like everywhere else
- **2026-11-28** — Safety fix: Delete ALL accounts is now owner-only everywhere (the button only shows for the owner, and the server refuses it for everyone else — before, any player with an admin/mod/dev tag could have wiped every account)
- **2026-11-28** — Sign-in is now an exact copy of Squarespace's Create Account form: First Name + Last Name side by side, Email, Create Password + Re-type Password, underline fields, no labels or helper text — and clicking Play Now as a guest pops that form up immediately on the portal, then takes you straight into the game you tapped. No username field anymore: your account signs in with its email and the server makes a username from it
- **2026-11-28** — New Backup button in the admin panel (owner only, Danger zone): downloads every account, save, score and Orb balance as one file, so wiping is never forever
- **2026-11-28** — Sign-in takes an email now: new accounts must enter a valid email (saved in the database), you can sign in with your email or your username, and an account without an email is asked to add one before playing. Signing in also works inside the Squarespace embed now.
- **2026-11-28** — Sign-in is now a copy of Squarespace's: "Welcome to Arqade", minimal fields, black button, small links underneath — on the account screen and every game's gate; the portal's sign-in also moved to the top-right of the header, in the same spot as Squarespace's Login (it shows your name there when you're signed in)
- **2026-11-28** — Sign-in cards are white now: a clean white sign-in card (Squarespace-style) on the account screen and on every game's sign-in gate, replacing the dark navy card
- **2026-11-28** — New site logo: a gold gamepad tab icon on every page (before this, Arqade tabs showed the generic globe)
- **2026-11-28** — Sign-in is Arqade-branded now: the account screen says Arqade (not Mining Simulator), and creating an account or signing in lands you on the portal instead of inside Mining Simulator
- **2026-11-24** — Controller support across the whole site; Orb Shop became its own app in Featured; Orbs balance pill in the portal account bar and on every game page; new Orb coin logo; Orbs controls in the admin panel (set/give any player's balance); every game now has a 2X gamepass bought with Orbs (10 in Featured games, 2 in the rest)
- **2026-11-23** — Orbs currency launched with harder tasks and the cosmetics shop; Bloxcraft 4.0 (landmarks, animals, world map, day & night, pickaxe, fast travel); Mining Simulator rethemed to Arqade navy and gold
- **2026-11-22** — Bloxcraft launched: a 600×300-block Earth with chunk streaming, home screen, Creative/Survival, and multiple saved worlds

## Tech

Node + Express server, Postgres database, vanilla JS front end, Three.js for the 3D games. See `HANDOFF.md` for the full project handoff.

## Rules for working on Arqade

Dylan's standing rules — they apply to anyone (human or AI) changing this project:

1. **Update this README and `HANDOFF.md` every time** work ships: a dated line in Latest updates here, and the handoff kept current there.
2. **The project handoff lives in `HANDOFF.md` only** — never paste it into chat with Dylan.
3. **Every game is individually built** with its own look, feel, and mechanics. Reskins and remix packs don't count.
4. **No monsters in Bloxcraft.** Nights stay safe — no hostile mobs, ever.
5. **An account is required to play every game.** The portal itself stays open for browsing.
6. **The company is Meteor** (final). Arqade is branded "Arqade by Meteor". Retired names — Auric Interactive, Orbit, Rafter Studios — must not be used.
7. **Don't revive removed designs:** the portal arcade/neon theme, the redrawn portal covers, and the gold coin logo were all removed at Dylan's direction.
8. **Money stays off until a parent-held Stripe account is connected.** Never ask Dylan for passwords, tokens, or keys in chat — secrets go in the server's environment only.
9. **Push files one at a time** — pushing files in parallel races and fails.
10. **Dylan's iPad is the real test.** A desktop check passing doesn't prove a game works for him; verify changes live.
