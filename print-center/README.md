# Print Center

The Windows program behind Print Station. It runs on the always-on PC, prints the pages the girls send,
has ChatGPT make their drawings, and gives Matt an admin window that looks like Ervin Central. Nothing in
it faces the kids. It only makes outgoing calls, so nothing on the home network is opened up.

## Put it on the PC
1. Add the printer in Windows (Settings → Bluetooth & devices → Printers & scanners).
2. Copy `PrintCenter.exe` to the PC and open it. Windows warns about any program that isn't signed by a
   company: choose **More info → Run anyway**. Then say Yes to installing.
3. Follow the three steps on its Home page: connect with a parent code, pick the printer and print a test
   page, add the OpenAI key. Fill in "Names to keep private" on the ChatGPT page too.

It starts by itself whenever you sign in to Windows. After a power cut the PC waits at the sign-in screen,
and so does printing. Closing the window doesn't stop it; the icon by the clock does (right-click → Quit).

- **Update:** by itself (below). By hand: open a newer `PrintCenter.exe`; settings stay.
- **Remove:** Settings page in Print Center, or Windows' Installed apps.
- **PC lost or stolen:** `node scripts/printer.mjs off` on the Mac, and delete the key on OpenAI's site.
- **Files:** settings and log in `%LOCALAPPDATA%\ErvinPrintCenter`, program in `%LOCALAPPDATA%\Programs\ErvinPrintCenter`.

## Change it from the Mac
- `node scripts/printer.mjs` shows how the PC is doing, its settings and log, and what was drawn and printed.
- `node scripts/printer.mjs set quality=high draws=10 promptPage=@words.txt` changes settings; the PC has them
  within seconds. Everything in the admin window can be set except the OpenAI key, which never leaves the PC.
  `null` puts a setting back to the built-in one. What isn't right for kids is fixed in `openai.go`.
- `node scripts/print-center-release.mjs` sends out a new version (bump `version` in `engine.go` first). The PC
  installs it by itself, only if it's signed with the key in this Mac's keychain
  (`ervin-central-print-center-signing`) and newer than what it runs. If it won't start, the old version comes
  back and the PC reports it. Lose that key and the next version has to be installed by hand.

## How it works
One Go program, standard library only: `engine.go` (checks in every 5 seconds through `ec_printer_next`),
`openai.go` (names swapped for "a kid" → idea check → picture), `page.go` (PNG → one bit per dot),
`platform_windows.go` (printing, tray icon, start at sign-in, encrypted keys, install), `sync.go` (shared settings), `update.go` (updating itself), `server.go` + `ui/`
(the admin window: a page served to this PC only, shown in an Edge window). `platform_other.go` pretends to
be Windows so it runs on the Mac.

- Keys are encrypted for the Windows user (DPAPI). They're never shown again, logged, or sent anywhere but
  OpenAI and Supabase. The OpenAI key never goes to Supabase.
- The printer key opens only Print Station's own tables.
- The spending count uses the prices at the top of `openai.go`; check them now and then.

Build on the Mac (Go 1.27+): `print-center/build.sh` → `dist/PrintCenter.exe`.
Run it on the Mac: `PC_DIR=/tmp/pc go run .`, then open the address it prints (good once, for a minute).
`PC_CLOUD` and `PC_OPENAI` point it at pretend servers.
