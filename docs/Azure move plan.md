# Moving the Master Budget app to Microsoft Azure

Agreed with Rishabh on 2026-12-01: a **full move** (hosting, database, files and sign-in all on NeoLiv's Azure).
Sign-in on Azure: **"Sign in with Microsoft" for NeoLiv staff, email and password for people without a NeoLiv
Microsoft account** (consultants, contractors).

The work is split in two:

1. **Now, before Azure access (stages 1–6):** rework the app so that each outside service sits behind one small
   file, and the database is reached by a normal Postgres address. The app **keeps running on Supabase and Vercel
   the whole time**; every stage is tested and committed on its own, with Rishabh's OK before it starts.
2. **Move day, once Azure access arrives:** IT creates the Azure services, we copy the data and files, change the
   settings and switch over. Supabase and Vercel stay untouched until the new site is checked, so going back is
   just using the old address again.

## What changes

| Part | Today | On Azure | Where it lives in the code |
|---|---|---|---|
| Website | Vercel | **Azure App Service** (Linux, Node) | `next.config.ts` (standalone build), a deploy workflow |
| Database | Supabase Postgres | **Azure Database for PostgreSQL** (Flexible Server) | one database file (`lib/server/db.ts`) |
| Who may see what | Database rules (RLS) on Supabase's sign-in | The same rules in the app's own code, in one place | `lib/roles.ts`, `lib/server/data.ts` (already the API's gate) |
| Files, templates, frozen revisions | Supabase Storage (3 private buckets) | **Azure Blob Storage** (3 private containers) | one storage file (`lib/server/storage.ts`) |
| Sign-in | Supabase Auth (password, Microsoft, invite and reset links) | **Auth.js**: Microsoft (Entra ID) + email/password, the app's own invite and reset links | one sign-in file (`lib/server/auth.ts`) |
| Live updates (who's here, held boxes, live typing, instant refresh) | Supabase Realtime: private channels, presence, broadcast; the database announces changes (migration 0010) | **Azure Web PubSub**: the same two channels as groups; the app hands out a join token after checking who may see the project, keeps who-is-in-which-box itself, and announces after each save | `lib/live.ts`, `components/use-project-live.ts`, `components/live-refresh.tsx` |
| Email | Microsoft 365 / Power Automate / Resend | **Unchanged** | `lib/server/mailer.ts` |

**Passwords carry over.** Supabase keeps each password only as a one-way code (bcrypt). Those codes move into the new
database, so nobody has to set a new password on move day. Nobody, including us, ever sees a password.

**Email wording doesn't change.** Only the address inside the invite and reset links changes (it points at the app's
own page instead of Supabase's). Per the email rule, Rishabh sees an example of each link email before it goes live.

## Stages before Azure access (each one: tested, logged, committed, Rishabh's OK first)

| # | Stage | What it does | Size |
|---|---|---|---|
| 1 | **Files behind one door** ✅ done 2026-12-01 (`scripts/check-storage.mjs`: 14/14) | Every upload, download and delete goes through `lib/server/storage.ts`; the browser uploads with a plain one-time link. Today it talks to Supabase Storage, on Azure to Blob Storage. | ~1 day |
| 2 | **Live updates without Supabase** | Since 2026-12-04 the app edits like a shared Google doc (presence, held boxes, live typing, autosave) on Supabase Realtime, so a few-second check is no longer enough. On Azure: Azure Web PubSub (a join-token route that applies `can_see_project`'s rule, presence kept by the app, an announcement after each save in place of the database triggers). All of it sits behind `lib/live.ts` and `components/use-project-live.ts`. | ~2–3 days |
| 3 | **Browser talks only to the app** | Profile, password, sign-out, file and template uploads stop calling Supabase from the browser; they go through the app's API. | ~2 days |
| 4 | **Database by Postgres address** | The 182 database queries move from Supabase's library to a normal Postgres library (Kysely), using `DATABASE_URL`. It points at Supabase's database now and at Azure's later. The visibility rules (who sees which project) move from the database rules into one function in the app, and `check-access.mjs` is rewritten to test that function and the API. | ~1–2 weeks |
| 5 | **Own sign-in (Auth.js)** | Email and password with the carried-over password codes, the app's own invite and reset links, sign-in sessions, and "Sign in with Microsoft" through Entra ID. Email/password is tested here; the Microsoft part is finished once IT registers the app in Entra ID. | ~1 week |
| 6 | **Ready to ship to Azure** | Standalone build for App Service, a GitHub Actions deploy workflow (switched off until Azure details exist), scripts to copy the database and the files, and a rehearsal of the copy. | ~2 days |

After stage 4, the app needs one new secret in `.env.local` and Vercel: **`DATABASE_URL`**, Supabase's database
connection string (Supabase → Project Settings → Database → Connection string, "Transaction pooler"). It is a
secret like the others: never in chat or git.

## Move day (once Azure access arrives)

1. IT creates the Azure services (checklist below). About half a day.
2. Short pause: tell the team no edits for about an hour.
3. Copy the database (export from Supabase, import into Azure PostgreSQL) and the files (script, bucket by bucket).
4. Put the settings into App Service (database address, storage account, Entra ID app, email settings, `APP_URL`).
5. Deploy from GitHub to App Service.
6. Run the checks against the new site: `check-db`, `check-access`, `check-api-access`, a sign-in with password and with
   Microsoft, open a project, download a revision, upload a file, a test email to Rishabh's +tag address.
7. Switch the team to the new address. Keep Supabase and Vercel as they are for two weeks, then close them.

**Going back:** if anything is wrong on move day, the team keeps using the old Vercel address; nothing there changed.

## What IT needs to set up in Azure

- A **subscription** and a **resource group** for the app, in **Central India** (close to the team, data stays in India).
- **App Service**: a Linux plan (B2 or P0v3 to start) and one Web App, Node 22 or newer.
- **Azure Database for PostgreSQL – Flexible Server**: Postgres 16 or newer, Burstable B1ms/B2s to start, automatic
  backups on (7–35 days), access only from the Web App (and, during the move, from the PC doing the copy).
- **Storage account** (Blob): three **private** containers, `files`, `templates`, `versions`; no public access.
- **Entra ID app registration** for "Sign in with Microsoft": single tenant (NeoLiv), redirect address
  `https://<app address>/api/auth/callback/microsoft-entra-id`, and its client ID, tenant ID and a client secret.
- The **Microsoft 365 email** app from `docs/IT request - Microsoft 365 email.md` (if not done yet), for sending as
  `budget@neoliv.in`.
- Optional: **Key Vault** for the secrets, a **custom address** such as `budget.neoliv.in` with its certificate, and
  **Application Insights** for error logs.
- Access for Rishabh (Contributor on the resource group) so the move can be done and checked.

## Rough monthly cost on Azure

App Service ~$15–75, PostgreSQL ~$15–50 plus storage, Blob Storage a few dollars, so about **$50–150 a month**
depending on sizes. Today's equivalent (Supabase Pro + Vercel Pro) is about $45.

## Open decisions

- Size of the App Service plan and database (IT, with the cost above).
- The final address (`budget.neoliv.in`?) and whether old Vercel links should forward to it.
- Whether the Power Automate email route is still needed once the Microsoft 365 email app exists.
