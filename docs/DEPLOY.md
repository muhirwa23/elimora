# Running Algojua on your own server (Stretch Cloud or any Ubuntu VPS)

Everything runs in Docker on one server: the database (Postgres with pgvector), the web app, a background worker that reads uploads and makes study sets, Caddy for HTTPS, and a nightly database backup.

## 1. What to buy
- A VPS with **2 vCPU, 4 GB RAM, 40 GB+ SSD**, Ubuntu 24.04 LTS. (Stretch Cloud's 2 CPU / 4 GB plan fits a pilot of a few hundred students.)
- A domain or subdomain, for example `learn.example.rw`. Add a DNS **A record** pointing it at the server's public IP.

## 2. Give access with an SSH key (no passwords)
On the server provider's panel, add your SSH **public** key when creating the server. To let someone help you deploy, add their public key to `/home/<user>/.ssh/authorized_keys` and remove it afterwards. Never share a password or private key in chat.

## Quick setup (one command)
After DNS points at the server, connect with SSH and run:
```bash
curl -fsSL https://raw.githubusercontent.com/muhirwa23/elimora/elimora-app/deploy/install.sh | bash -s -- learn.example.rw
```
(replace `learn.example.rw` with your domain). It installs Docker, opens ports 22/80/443, generates the passwords into `.env` and starts everything. The steps below do the same by hand.

## 3. Install Docker (once)
```bash
sudo apt update && sudo apt -y upgrade
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER   # log out and in again
sudo ufw allow OpenSSH && sudo ufw allow 80 && sudo ufw allow 443 && sudo ufw --force enable
```

## 4. Get the code and configure
```bash
git clone -b elimora-app https://github.com/muhirwa23/elimora.git
cd elimora
cp .env.example .env
nano .env    # set DOMAIN, and generate POSTGRES_PASSWORD and APP_SECRET with: openssl rand -base64 32
```
Keep `.env` safe: `APP_SECRET` encrypts the saved AI key; if it changes, re-enter the key in Settings.

## 5. Start
```bash
docker compose up -d --build
docker compose ps          # all services "running"/"healthy"; migrate shows "exited (0)"
docker compose logs -f app worker
```
Open `https://<your domain>` and choose **Get started > My school or university**. The first account becomes the admin.

## 6. Connect the AI model
DeepSeek for text: with `DEEPSEEK_API` (or `DEEPSEEK_API_KEY`) set, DeepSeek writes chat answers, quizzes, lessons, exams and adaptive steps (`DEEPSEEK_MODEL`, default `deepseek-flash`; `DEEPSEEK_REASONING_EFFORT`, default `none`, thinking off). Gemini stays for the voice, YouTube videos, images and search embeddings (DeepSeek has no embeddings model), and takes over any text request DeepSeek fails (a refused key, an outage, a timeout); DeepSeek gets 60% of the time budget so Gemini has time to answer. Without `DEEPSEEK_API` everything runs on Gemini as below.

The simplest way is one server-wide Google Gemini key: put `GEMINI_API_KEY` in `.env` (or in Vercel's environment settings) and restart. Optional: `GEMINI_MODEL` (default `gemini-3.8-flash`), `GEMINI_EMBEDDING_MODEL` (default `gemini-embedding-001`, or `none`), `GEMINI_REASONING_EFFORT` (`minimal`, `low` default, `medium`, `high`). `GEMINI_FALLBACK_MODEL` (default `gemini-3.5-flash-lite`, or `none`) is tried when the main model is busy; every AI call gives up within about 90 seconds (45 seconds for a chat answer to start). On Vercel, `vercel.json` runs the functions in Frankfurt (`fra1`), next to the database. The tutor's voice uses the same key: Gemini TTS (`GEMINI_TTS_MODEL`, default `gemini-3.8-flash-lite-tts`; `GEMINI_TTS_VOICE`, default `Iapetus`). The app asks for about three board steps per voice request and cuts the audio at the pauses between them, then keeps each step's audio as MP3 (about 5 KB a second, 40 kbit/s at 24 kHz) in the `tts_audio` table (migration 0007; the app also creates the table itself if that migration hasn't run), so each lesson's voice is made once and shared by every student. When Google answers "too many requests", every server instance waits as long as Google asks, and lessons use the device's own voice meanwhile; `GEMINI_TTS_RPM` can space requests below a known limit. A free Gemini tier allows only a few voice requests a minute and a day (community reports for Gemini 3.8 Flash TTS: 3 a minute, 10 a day), so a class needs billing on the key, or ElevenLabs. The MP3 encoder is lamejs (LGPL-3.0), used unchanged on the server. To check the live key, sign in and open `/api/health/ai`: it tests a short answer, an embedding and one spoken sentence, and reports times and models only. The key stays on the server: it is never sent to the browser or written to logs. A school that saves its own provider below uses that one instead.

In the app: **Settings > AI model**. Pick DeepSeek or OpenRouter, paste your API key, choose the default model, then **Test connection**. Without a model the app still works: answers quote the notes and study sets are built from the notes' own sentences.

## Updating
```bash
cd elimora && git pull && docker compose up -d --build
```
Migrations run automatically before the app starts.

## Backups
`backups/` gets a compressed dump every night at 01:30 Kigali time (kept 14 days by default). Copy them off the server regularly (for example `scp` or `rclone` to another location). Restore:
```bash
gunzip -c backups/elimora-YYYY-MM-DD-0130.sql.gz | docker compose exec -T db psql -U elimora -d elimora
```

## Data protection notes (Rwanda)
- Personal data stays on this server. Register as a data controller/processor with NCSA before the pilot.
- Students under 16 need a parent's or guardian's consent: Algojua blocks its AI features for them until a lecturer or admin records the consent (Teach dashboard or Settings > People).
- What goes to the AI providers (DeepSeek, Google Gemini), and what is removed first (emails, phone numbers, ID and card numbers): see docs/DATA-MAP.md. Legal steps: docs/PHASE0-LEGAL-STEPS.md. Breach steps: docs/BREACH-RESPONSE.md. Set PRIVACY_CONTACT_EMAIL to show your data protection contact on /privacy.
- Breaches must be reported within 48 hours; keep `docker compose logs` and the `audit_log` table for investigations.

## Sizing and limits
- Uploads up to 50 MB (`MAX_UPLOAD_MB`). Scanned PDFs without a text layer are not read yet (text recognition is planned).
- One worker handles jobs one at a time; add more with `docker compose up -d --scale worker=2` if study sets queue up.

## Algojua team access (licences and institutions)
The team console is at `/platform`. Access is granted only on the server, never through the website:

```
docker compose run --rm migrate node_modules/.bin/tsx scripts/platform-admin.ts grant you@example.com
docker compose run --rm migrate node_modules/.bin/tsx scripts/platform-admin.ts revoke someone@example.com
```

The person must have signed up and confirmed their email first. They then sign in at `/platform/login`.

## Organisations that buy Algojua (Dec 26)
There are no payments in the app yet. The flow is:

1. The organisation fills in the request form at `/organisations`. The Algojua team gets an email, and the request shows under "New organisations" in the team console. The person who asked gets a fixed receipt (it repeats nothing they typed).
2. Once a purchase is agreed outside the app, someone on the team presses "Set up" on the request (or "Set up an organisation" without one). This creates the organisation, its licence (pilot or standard, places and dates) and an invitation for its administrator, all at once.
3. The administrator gets an email with a link. They create their own account with that address (no password is ever sent), confirm their email, accept, and land in the organisation portal at `/institution`. Later they sign in at `/institution/login`.
4. If the email didn't arrive or the address was wrong, the organisation's page in the console has "Send the invitation again", with an optional corrected address. The old link stops working.

5. Who gets the "new request" email: the addresses in `TEAM_EMAIL` (comma-separated, optional), plus the newest Algojua team accounts. With neither, it goes to the mailbox Algojua sends from (`MAIL_FROM` or `SMTP_USER`), so a request on a fresh install still reaches a person. Every request is also listed in the console.
6. To remove a test organisation, open it in the console and use "Delete organisation", typing its name to confirm. Its courses, material, codes, licences and memberships are deleted for good; people keep their own accounts. The deletion stays in the audit log.

Migration `0012_organisations.sql` (the requests table, and the `owner` role for invitations) is applied at runtime by `ensureOrganisationSchema`, so Vercel needs no manual step; on Stretch Cloud the normal migrate step runs it.

Students then sign up on their own and enter the organisation's enrollment code on the welcome step after confirming their email (or later with "Join with a code" on their home page). The self-serve institution sign-up at `/institution/signup` (60-day trial) still works but is no longer linked from the site.

## Email (sign-up confirmations, invitations, password resets)
Set either one address or separate settings. Without either, emails are kept in the `mail_outbox` table and not sent.

- `SMTP_URL`: for example `smtps://you%40gmail.com:APP_PASSWORD@smtp.gmail.com:465` (write `@` in the user name as `%40`).
- Or, used when `SMTP_URL` is empty or not a valid `smtp://`/`smtps://` address:
  `SMTP_HOST` (e.g. `smtp.gmail.com`), `SMTP_PORT` (`465` or `587`), `SMTP_SECURE` (`true` for 465, `false` for 587; defaults from the port),
  `SMTP_USER` (the full email address), `SMTP_PASSWORD` (for Gmail, a 16-character app password; spaces are fine).
- `MAIL_FROM`: the sender, e.g. `Algojua <you@gmail.com>`. Gmail sends from the signed-in address.

None of these values are ever written to logs, errors or the database; a failed send records only a cleaned message.

## YouTube videos

Students and lecturers can add a YouTube link as material. The video plays in YouTube's privacy-enhanced embedded
player (youtube-nocookie.com); nothing is downloaded or stored but the transcript. The transcript comes from a pasted
copy of YouTube's "Show transcript" panel, or, with `GEMINI_API_KEY` set, from Gemini watching the public video by
its link (Gemini API video understanding; public videos only; Google's free tier allows 8 hours of video a day).
Optional: `GEMINI_VIDEO_MODEL` (default: `GEMINI_MODEL`, then `gemini-3.8-flash`). Migration 0008 adds the `video`
kind; a host that hasn't run it gets the same change from the app the first time someone adds a video.


## Labs in lessons (Dec 26)

- Python for the code lab is served from `/pyodide/` (about 13 MB, copied from `node_modules/pyodide` by `postinstall`;
  the folder is not in git). If the copy fails during install, the code lab says Python didn't start and JavaScript
  labs still work. Check after a deploy: `https://<site>/pyodide/pyodide.asm.wasm` answers 200 with
  `Content-Type: application/wasm` and `Access-Control-Allow-Origin: *`.
- Migration 0010 widens the learner memory event kinds; the app applies it by itself at first use if it hasn't run.

## Adaptive next step (Dec 26)

- Migration `0011_adaptive.sql`. It is applied at runtime by `ensureMemorySchema`, so Vercel needs no manual step; on Stretch Cloud the normal migrate step runs it.
- No new environment variables. No AI calls: choosing a step uses the database only.
- Existing students' answers are replayed into the model on their next answer, so nobody starts again from zero.

