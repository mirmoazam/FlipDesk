# FlipDesk (Phase 1)

A mobile-first **Next.js (App Router) PWA** in TypeScript for a personal reselling experiment in **Canada (CAD)**. Built for **Vercel** deployment with **Supabase** Postgres and private photo storage.

> **Build status:** Phase 1 complete (foundation, PWA shell, Supabase 6-table schema, private storage, rate-limited `APP_PIN` auth, and iPhone-friendly photo capture screen). Phases 2–4 will be added one phase at a time after testing and go-ahead.

---

## Features in Phase 1

- **Mobile-first PWA:** Installable on iPhone via Safari → *Share* → *Add to Home Screen*. Minimal service worker (`public/sw.js`) caches only static icons/manifest — never private API responses or signed photo URLs.
- **PIN Protection + Rate Limiting:** All pages and APIs require `APP_PIN`. Exchanged for an HMAC-SHA256 signed `HttpOnly`, `SameSite=Lax`, `Secure` (prod) cookie using constant-time SHA-256 comparison. Failed attempts are rate-limited (persisted in Supabase `events` so limits hold across serverless cold starts).
- **Supabase Postgres (6 Tables):** `items`, `sources`, `claims`, `products`, `listings`, `events` — RLS enabled with default-deny for public/anon roles.
- **Private Photo Storage:** Photos live in the private `flipdesk-media` bucket and are served exclusively via short-lived signed URLs generated server-side.
- **iPhone Photo Capture (`/capture`):**
  - Take a photo directly or pick multiple photos from the library.
  - Client-side **HEIC/HEIF → JPEG** conversion (`heic2any`).
  - Automatic **EXIF orientation fix** (`createImageBitmap` `from-image` + EXIF fallback so photos stay upright).
  - Resizes to max 1600px long edge and compresses to JPEG (targeting ≤ 650 KB/photo so multiple photos stay well under Vercel's 4.5 MB request body limit).
  - Preview, reorder, remove, condition selector, notes, missing items, and optional product link (queued in `sources` with `capture_status = 'pending'`).
- **Captured Items & Detail View (`/`, `/items/[id]`):** Browse captured items, open full private photos via signed URLs, inspect details and queued links, and delete items (cleans up private storage objects too).

---

## Prerequisites

1. **Node.js 20+** (LTS recommended) and `npm`.
   - On Windows, install from [nodejs.org](https://nodejs.org/) or with `winget install OpenJS.NodeJS.LTS`.
2. A free **Supabase** account and project ([supabase.com](https://supabase.com/)).
3. A **Vercel** account ([vercel.com](https://vercel.com/)) for deployment and testing on iPhone over HTTPS.

---

## 1. Supabase Setup

1. Create a new Supabase project (pick a region close to you, e.g., `ca-central-1` Canada Central).
2. Go to **SQL Editor → New Query**.
3. Copy the entire contents of [`supabase/migrations/0001_init.sql`](./supabase/migrations/0001_init.sql) and run it.
   - This creates the 6 tables (`items`, `sources`, `claims`, `products`, `listings`, `events`), indexes, `updated_at` triggers, enables RLS, and attempts to create the private `flipdesk-media` storage bucket.
4. Verify Storage:
   - Open **Storage → Buckets**. Confirm `flipdesk-media` exists and **Public** is **OFF**.
   - If the SQL role didn't have permission to create the bucket, click **New bucket**, name it `flipdesk-media`, leave **Public bucket** unchecked, set max file size to `15 MB`, and save.
5. Copy your credentials from **Project Settings → API**:
   - **Project URL** → `SUPABASE_URL`
   - **`service_role` secret key** → `SUPABASE_SERVICE_ROLE_KEY` (keep strictly server-side — never expose to the browser!)

---

## 2. Environment Variables

Copy `.env.example` to `.env.local` inside `F:\MirX Trading\FlipDesk`:

```bash
cp .env.example .env.local
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env.local
```

Fill in:

| Variable | Description | Required |
| --- | --- | --- |
| `APP_PIN` | Your secret login PIN/passcode | Yes |
| `SESSION_SECRET` | Random secret (32+ chars) for signing session cookies | Yes |
| `SUPABASE_URL` | Your Supabase Project URL | Yes |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase `service_role` secret (server-only) | Yes |
| `SUPABASE_STORAGE_BUCKET` | Private bucket name (default: `flipdesk-media`) | No |
| `PIN_RATE_LIMIT_MAX_ATTEMPTS` | Failed PIN attempts before lockout (default: `5`) | No |
| `PIN_RATE_LIMIT_WINDOW_SECONDS` | Lockout window in seconds (default: `900`) | No |
| `SIGNED_URL_TTL_SECONDS` | Signed photo URL lifetime in seconds (default: `900`) | No |

Generate a strong `SESSION_SECRET`:

- **macOS/Linux/Git Bash:** `openssl rand -hex 32`
- **PowerShell:**
  ```powershell
  $bytes = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes); [Convert]::ToHexString($bytes).ToLower()
  ```

> **Never commit `.env.local`.** It is already ignored in `.gitignore`.

---

## 3. Run Locally

```bash
cd "F:\MirX Trading\FlipDesk"
npm install
npm run typecheck
npm run dev
```

Open `http://localhost:3000`. You will be redirected to `/login`.

---

## 4. Deploy to Vercel (for iPhone Testing)

1. Push the `FlipDesk` folder to a **private** GitHub repository (or deploy with `npx vercel`).
2. In Vercel: **Add New Project** → import the repository.
   - If `FlipDesk` is inside a parent repo, set **Root Directory** to `FlipDesk`.
   - Framework Preset: **Next.js**.
3. Under **Settings → Environment Variables**, add the same server-side variables from `.env.local` (`APP_PIN`, `SESSION_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`).
4. Deploy.
5. On your **iPhone**, open the Vercel HTTPS URL in Safari → sign in with `APP_PIN` → tap **Share → Add to Home Screen** to install FlipDesk as a PWA.

---

## 5. Phase 1 Testing Checklist

1. **Auth protection:**
   - Open `/` in a private/incognito tab → confirms redirect to `/login`.
   - Call `GET /api/items` without signing in → returns `401 Unauthorized`.
   - Call `GET /api/health` → returns `{ ok: true, configured: { auth: true, supabase: true } }` (no secrets leaked).
2. **Rate limiting:**
   - Enter the wrong PIN 5 times → 6th attempt returns `429 Too Many Requests` with a `Retry-After` message.
   - Verify a row exists in Supabase `events` with `type = 'auth_pin_failed'`.
3. **Valid sign-in:**
   - (After window expires or after deleting `auth_pin_failed` test rows in Supabase) enter the correct `APP_PIN` → unlocks `/`.
4. **iPhone HEIC photo capture & orientation:**
   - Tap **Capture**, add 2–3 iPhone HEIC photos (including a portrait shot and a landscape shot).
   - Confirm preview shows `HEIC→JPG`, upright orientation, compressed file size, and reordering works.
   - Select condition, enter notes, missing items, and an optional product URL (e.g., `https://www.amazon.ca/dp/B0863TXGM3`).
   - Tap **Save Captured Item**.
5. **Supabase persistence & privacy:**
   - Confirm the item appears in `items` with `status = 'captured'` and `currency = 'CAD'`.
   - Confirm photos are stored in the private `flipdesk-media` bucket (not publicly accessible) and load in the app via signed URLs.
   - Confirm the optional link appears in `sources` with `type = 'url'` and `capture_status = 'pending'`.
   - Confirm an `item_created` row exists in `events`.
6. **Cleanup:**
   - Tap the trash icon on your test item → confirms item row and private storage files are deleted cleanly.

Once Phase 1 passes your checks, give the go-ahead for **Phase 2** (`/api/capture`, Gemini structured extraction with verbatim quotes, and exact iOS Safari Shortcut instructions).
