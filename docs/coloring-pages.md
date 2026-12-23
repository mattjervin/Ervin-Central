# Print Station — plan and status

A girl types what she wants to color ("a unicorn on a skateboard eating pizza"). AI draws it as
black-and-white line art, she sees a preview, taps Print, and it comes out of the home printer.

Status: **live since 2026-12-22 (v38).** It grew into Print Station
(`#/print`): AI drawings, dot pictures and fourteen ready-made sheets, plus a three-button front door. The
printer (Brother HL-L3220CDW) is bought. The database part is on (2026-12-22); Print Center is on the PC and checking in. Since 1.1.0 it takes settings from the Mac and updates itself (proven on the PC: 1.1.0 → 1.1.1 → 1.1.2).
Where the code differs from the plan below, the code wins: finished PNGs go through the database
(`print_jobs`), so there's no Storage bucket; the PC has its own key that opens only the print queue;
its key is stored with Windows DPAPI; the drawing is made by Print Center on the PC, not in Supabase,
so drawings need the PC awake; the image model is `gpt-image-2.6-flare`.

**Color (2026-12-22, v39 / Print Center 1.2.0):** pages with color print in color, pages without print with black toner
only. Margins are ¼". "Color anything" makes coloring pages, full-color pictures and dot pictures; the card front,
mini book cover and story paper can use a described picture too. Notes below about black-only printing are the original plan.

**Since v42 (2026-12-23):** four levels everywhere (Easy, Medium, Hard, Expert; `LEVELS` in `js/sheets.js`), with a prompt
for each on coloring pages. Words can be lettered into a picture (`p_words`): card fronts, book covers, bookmarks, comics,
posters. A finished picture can be changed ("Change it" → `ec_draw` with `p_from` → OpenAI's image edits) or redone with a
new idea, with "Go back". The girls can also ask for a whole comic page, bookmarks, and the words for a word search, silly story or
fortune teller (styles `words`, `story`, `fortunes`: answers in words from the check model, up to 60 a day, not counted
as drawings). A change counts as a drawing.

No names (Matt, 2026-12-21): Print Station never asks for or stores who drew or printed something. Any
`kid` column or per-girl limit in the old plan below is out.

## See it
Run the dev server and open `http://localhost:8765/?preview`: family pages from `private/data`, sample
drawings, a pretend printer, and no connection to the real data. It works only on a local address.

## Still Matt's call
Limits (now 20 drawings and 30 pages a day for the whole family, in `print_config`),
whether pages cost coins, whether a parent OKs them.

# The original plan (2026-12; the notes above win where they differ)

## Decisions so far
- **Claude doesn't draw the picture.** Claude can't generate images (Claude Design makes layouts,
  not drawings). The drawing comes from an image API: OpenAI `gpt-image-1` first choice, Google
  Gemini's image model as the alternative. This needs its own pay-as-you-go API account; a ChatGPT
  login can't be automated. Expect a few cents a page (check current prices).
- **Claude cleans up the prompt** (cheap Haiku call, `claude-haiku-5-5`) before the image call:
  rewrite the kid's words into a coloring-page prompt (thick clean outlines, no shading, no gray,
  white background, simple shapes), drop names, and turn down anything inappropriate. The image
  API's own moderation is a second check.
- **The drawing is made in Supabase; the home PC only prints.** The preview works even when the PC
  is asleep, and the AI keys live server-side next to the push config. The always-on Windows PC
  polls for jobs (outbound only, no port forwarding) and holds only a printer device key.
- **There's a preview before printing.** AI line art sometimes has gray fills, stray text or odd
  hands; "Try again" saves paper and toner.
- **Brother has no print-by-email on this model**, so the Windows worker is needed. The printer is
  on Wi-Fi, so it doesn't have to sit next to the PC.

## Flow
```
Phone (kid types idea)
  → rpc ec_coloring_request (require_key, like every ec_* function)
  → ervin_central.coloring_jobs, status 'queued'
  → Edge Function ervin-central-coloring: Haiku prompt cleanup → image API
  → PNG in a private Storage bucket, status 'ready'
Phone shows the preview (signed URL via an ec_* rpc) → 🖨️ Print or 🔄 Try again
  → status 'print'
Windows worker (polls every ~15 s through ec_print_* functions)
  → downloads the PNG, prints it fit to one page, status 'printed'
Phone: "Printed! Go get it 🖍️"   (printer off → "Waiting for the printer…", prints later)
```

## Pieces
### Database (`supabase/ervin_central.sql`)
- Table `coloring_jobs`: `id, kid, house, entered_by, device_name, prompt, clean_prompt, status
  ('queued' | 'ready' | 'failed' | 'print' | 'printed' | 'rejected'), image_path, error, created_at,
  updated_at`.
- Its own table, NOT the `ops` log: every phone replays the ops log, so jobs would only bloat it.
- Changed only by `security definer set search_path = ''` functions that call `require_key` first,
  revoked from public and granted to anon. No table grants.
  - `ec_coloring_request(prompt, kid)`: checks the daily limit, inserts, kicks the Edge Function
    (pg_net, like `push_send()`).
  - `ec_coloring_jobs()`: recent jobs for the picker + signed preview URLs.
  - `ec_coloring_print(id)` / `ec_coloring_retry(id)`.
  - `ec_print_next()` / `ec_print_done(id, ok, error)`: only for a device key whose role is
    `printer` (new device kind, set up and revoked with `scripts/devices.mjs`).
- Private Storage bucket `coloring`; delete images after ~30 days.

### Edge Function `supabase/functions/ervin-central-coloring/`
- Called by the database, not by phones. Secrets (Anthropic + OpenAI keys) in function secrets,
  never in the repo.
- Haiku: kid text → `{ ok, prompt }` (or a friendly "let's try something else").
- Image call: portrait, about letter-size proportions, returns a PNG; store it, mark job `ready`
  (or `failed` with a kid-friendly message).
- Run the work in the background (`EdgeRuntime.waitUntil`); image calls can take 10–60 s.

### Windows print worker (`scripts/print-worker/`, PowerShell, no installs)
- Loop: `ec_print_next` → download → turn every pixel pure black or white → print → `ec_print_done`.
- Print with .NET `System.Drawing.Printing`: no window, fit to page, small margins,
  **`Color = false`** so the color laser uses only black toner (faint gray pixels otherwise pull in
  all four).
- Its device key sits in Windows Credential Manager, not in a file.
- Start it from Task Scheduler at user logon. Run it as the signed-in user: a service account may
  not see a Wi-Fi printer added for one user.

### Site
- New route `#/color` (`js/views/color.js`): kid tabs like Chores, a big text box, idea chips
  ("dinosaur", "mermaid castle", …), preview card, Print / Try again, status of recent pages.
- Way in: a Home tile or a third big nav button on phones (Matt to pick).
- Bump every `?v=` + `version.json`; add the module to the import map.

## Guardrails (Matt to decide)
- Daily limit per girl, counted across both houses like chore limits (enforced server-side in
  `ec_coloring_request`).
- Coin cost? e.g. 1 coin a page, spent through the normal ledger op so balances stay derived. Or
  free with the daily cap.
- Parent OK before printing? Could reuse the request + Web Push path.
- At Mom's house: she can still make and save a page; Print queues it for when she's back at Dad's.

## Build order
1. **Picture quality:** Edge Function + a hidden test page; compare OpenAI vs Gemini on real kid
   prompts. (No printer needed.)
2. **Printing:** Windows worker printing a test PNG pulled from Supabase. (Any printer; switch to
   the Brother when it arrives.)
3. **Kid page:** text box, preview, Try again, Print, status.
4. **Guardrails:** limits, optional coins, optional parent OK.

Steps 1 and 2 answer the only real unknowns (picture quality, unattended printing) and are about an
evening each; the rest reuses device keys, `ec_*` functions, push and the house rules.
