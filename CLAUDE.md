@AGENTS.md

# NeoLiv Master Budget (web app)

A login-based replacement for the old single-HTML Master Budget app that ran from a shared OneDrive folder
(`D:\OneDrive - NeoLiv\Rishabh\Project\NeoLiv Project Master Budget`). Data is dummy for now. Owner: Rishabh
(GitHub `Rishabh-neoliv`, `Rishabh.soni.ext@neoliv.in`). See [README.md](README.md) for setup and tabs, and
[docs/WORKLOG.md](docs/WORKLOG.md) for what has been built, fixed and left to do.

**Keep the work log current:** after any change that lands (a feature, a fix, a setup step, a decision the user
makes), add a dated line to `docs/WORKLOG.md` and update its "Open items". Update this file when a rule,
command or structure below changes.

## Hard rules

- **Email wording and recipients are approved by Rishabh** (docs/Email templates.md, 2026-11-16). Don't change any
  email without showing him the draft first, one by one, template then example.
- **Real master rates never go into git.** They live in `_legacy/` (extracted from the old app; git-ignored) and in
  Supabase Storage behind the login. Before any commit, check that nothing from `_legacy/`, no `.xlsx`/`.pdf`,
  and no `.env.local` is staged.
- **Secrets only in `.env.local` (and Vercel env vars).** Never print, commit or paste key values in chat.
  `.env.example` holds names only.
- **Uploads/tests with real documents only in a throwaway project**, with the user's OK, and delete it afterwards
  (project, storage copies, any local copies).
- **New projects start with the master template's sample values** (`startInputs`, as v37/v58 did; the user
  chose this on 2026-11-12, reversing the earlier "start blank"). The rates location comes from the region.
- **Don't edit `lib/engine/` casually.** It is the old app's `BudgetEngine` and Excel builder, verified line by
  line against the 10 legacy frozen versions (`scripts/check-engine.mjs`). Rerun that check after touching it.
- Never force-push. Commit only when the user asks.

## Stack

Next.js 16 (App Router, Turbopack, `cacheComponents`), React 19, TypeScript, Tailwind v4, shadcn/ui (base-ui).
Supabase: Auth (email/password, invite and recovery links), Postgres with RLS, Storage, Realtime. Hosting: Vercel
(deployed from GitHub `main`; settings in Vercel's Environment Variables). AI reading: `@anthropic-ai/sdk`, model `claude-opus-5-5`.

## Commands

```bash
npm run dev                                   # http://localhost:3000
npx tsc --noEmit; npx eslint .; npm run build # checks before committing
npx next typegen                              # after adding or renaming routes
node scripts/check-engine.mjs "D:\OneDrive - NeoLiv\Rishabh\Project\NeoLiv Project Master Budget"
npx jiti scripts/check-template-import.mts    # template upload reader vs the 16 legacy templates (after touching lib/template-import.ts; needs _legacy/)
npx jiti scripts/check-template-v2.mts "<v2 master .xlsx>"  # a version-2 workbook offline: labels, recalc, units, totals, moving a draft, Excel export
node --env-file=.env.local scripts/check-db.mjs       # tables and buckets exist
node --env-file=.env.local scripts/check-access.mjs   # RLS (Live/Test, roles, regions) + sign-ups off: 26 checks must pass (makes and removes its own test accounts)
node --env-file=.env.local scripts/check-storage.mjs     # with npm run dev running: uploads, downloads, deletes in all three stores: 16 checks (own test accounts and Demo project)
npx jiti scripts/check-live.mts                       # with npm run dev running: live channels, presence, typing, save announcements, parallel autosaves, history merge: 19 checks (own test accounts)
node --env-file=.env.local scripts/check-api-access.mjs  # with npm run dev running: API routes refuse outsiders, view-only, other regions, non-master admins on templates: 41 checks (own test accounts; don't pipe it into head, or its clean-up is cut off)
node --env-file=.env.local scripts/check-removal.mjs     # with npm run dev running: remove → signed out → password refused → access request → approve/decline → delete permanently: 30 checks (own test accounts)
node --env-file=.env.local scripts/check-move-kind.mjs   # with npm run dev running: Move to Live/Demo: master admins only, password, both ways, who sees it: 14 checks (own test accounts and project)
node --env-file=.env.local scripts/delete-user.mjs <email>
node --env-file=.env.local scripts/make-admin.mjs <email> --only  # change who the admin is (also: Admin panel → Make admin)
node --env-file=.env.local scripts/test-email.mjs
```

## Access model and workflow

- **Roles and project kinds** (`lib/roles.ts`, migrations 0006/0007/0009; README has the full table). Screen names
  (user, 2026-12-03): **Master admin**, **Admin**, **Regional admin** (code: `subadmin`, `profiles.is_subadmin`),
  **Member**. Admin = `profiles.is_admin` (several allowed, at least one kept). **Master admin** = an admin with
  `profiles.is_master` (migration 0009, constraint: master ⇒ admin; `isMasterOf`, `me.is_master`): the only people who
  see/upload/download/make current master templates, after re-entering their sign-in password (`lib/server/master.ts`:
  `requireMaster` on every template route, signed httpOnly cookie `nl_master_unlock`, 15 min, 423 = locked;
  `masterOrRedirect` for the page). Only a master admin gives or removes master admin (with their password; at least
  one kept); Rishabh is the first. Projects are **Live** or **Demo** (`projects.kind` = "live" / "test"; screens say
  Demo, `KIND_NAME`; URLs stay /admin/test), set at creation; only master admins move one
  between them, both ways, with their password (project header → Move to Live/Demo projects, `/api/projects/[id]/kind`,
  the same 15-minute unlock; a line in Activity; user, 2026-12-04; `scripts/check-move-kind.mjs`, 14 checks); only admins create Demo, admins and regional admins
  create Live; only Demo can be deleted (admins). People who aren't admins see Demo projects apart: menu item
  "Demo projects" (`/projects?show=demo`, when they're on one), a Demo tab on Projects, a section on My overview;
  emails as on Live.
- **Who sees a project** is RLS (`can_see_project`): admins all; sub-admins the Live projects of **their region**
  (one each, picked when an admin makes them sub-admin; `profiles.regions`, migration 0007, 2026-11-26) + any project they're on; members
  only projects they're on. `requireViewer` applies the same rule (404 otherwise). A project's region (NCR, MMR,
  Alibaug, Nagpur) is picked at creation and never changes (the Location input only picks rates).
- **Who acts for every department without being on the team** (`actsForAll`): admins on any project, sub-admins on
  Live ones of their region (recorded as "Admin" / "Regional admin"; rows before 2026-12-03 say "Sub-admin"). Sub-admins create Live projects only in their region. Everyone else acts as their own departments on their team.
- **One sidebar on every page** (`components/side-bar.tsx`, `side-nav.tsx`; user, 2026-11-27: no separate "app" and
  "Admin panel"): **My work** (My overview, Projects, My profile) for everyone, and **Administration**
  (`app/(admin)/admin/`) for staff: admins see Admin dashboard (`/admin`, was "Overview"), Members (was "Team members"; + a page per
  member, `members/[id]`), Live projects, Demo projects, Master templates (master admins only), Reports (Live projects only: Budget summary + Workflow; Demo projects have
  their own Report view on the Demo projects page, `test/demo-report.tsx`, a separate file sharing nothing with Reports;
  no rates report since 2026-12-03), Roles & access, Settings (Security
  and setup + app info); sub-admins see Admin dashboard (Live only), Members, Live projects, Reports (their
  region's Live projects), Roles & access (`staffOrRedirect` / `adminOrRedirect` in `lib/server/admin-guard.ts`).
  **My overview** (`/overview`) is everyone's landing page. Every top bar has a search box (`/api/search`) and a bell
  (`/api/notifications`, from activity; "seen" is remembered per browser, no table: user, 2026-11-27).
  Master templates shows only to master admins.
- **Who appears on Members** (user, 2026-12-03; `canSeePerson`/`canSeeProfile` in lib/roles.ts, applied on the
  server in `listMembers(viewer)`, member pages, search, the dashboard card, the Settings export and every API acting on
  one person, which answers 404): master admins see everyone, admins everyone but master admins, regional admins only
  regional admins and members. A project's Team tab and history are not affected.
- **Only admins and sub-admins invite people** (user, 2026-11-27, reversing "any member can add people" of
  2026-11-18): Administration → Team members (`UsersAdmin`); `POST /api/admin/users` and the "link" action refuse
  ordinary members; `/members` forwards staff to Team members and everyone else to My overview. They get the sign-up
  link back (a link signs whoever opens it in). Sub-admins get links for (⋯ → Reset password) and
  remove/restore ordinary members only (no edit pop-up on the list since 2026-12-03, user; the PATCH route stays); admin and sub-admin roles are
  changed by admins only. The invite form can also set the department (anyone), the role (admins), the projects
  and their department on each (admins any project, sub-admins Live ones of their region: `actsForAll`), and skip the
  email (admins and sub-admins; the approved wording never changes).
- **Removing someone** (Members → Remove…; user, 2026-12-04, migration 0011): bans them in Supabase, sets
  `profiles.removed_at` and ends their sign-ins (`end_sessions`). `proxy.ts` checks `removed_at` on every page and API
  call (one profile read per request) and signs them out (`/login?error=removed`, API 401); `requireUser` refuses too.
  Their password sign-in shows `REMOVED_SIGNIN` ("Invalid email…", `lib/access.ts`). A refused Microsoft sign-in
  (removed or never added) offers **Ask an admin for access** (`access_requests`, server-only, `@neoliv.in` only, no
  email); staff answer it on Members (Restore / Invite / Close / Decline, `/api/admin/access-requests/[id]`) and see it
  in the bell. **Delete permanently…** (⋯ on a removed member; admins only, typed email, user 2026-12-04) deletes
  the sign-in and profile; their work stays without a name ("Former member"), role activity keeps the record.
  `scripts/check-removal.mjs` tests all of it (30 checks).
- **Sign-in:** email + password, and "Sign in with Microsoft" (Supabase Azure provider, single-tenant NeoLiv,
  shown when `NEXT_PUBLIC_MICROSOFT_SIGNIN=on`; docs/Microsoft sign-in.md). Only people the admin added can get
  in: Supabase's "Allow new users to sign up" must stay **off** (check-access.mjs checks it).
- **Departments are per project** (`project_members.dept`), set by Base Line, an admin or (Live) a sub-admin.
- **Access levels per project and department** (`project_members.access`, migration 0008, agreed 2026-11-27):
  **edit** (default, as before), **view** (sees and downloads, changes nothing, takes no steps), **manage** (edit +
  changes the team, like Base Line). `requireMember` counts only edit/manage rows (`canManageTeam` = Base Line, manage,
  `actsForAll`); every department keeps at least one edit/manage person; workflow emails are unchanged (view-only
  people still get them); "waiting for you" ignores view rows. Set on a project's Team tab or Team members → ⋯ →
  Project access… (`/api/admin/users/[id]/projects`). `accessOf` reads a missing column as edit.
- **Role activity** (`audit_log`, migration 0008): every role change (`set_role` and the older actions), project
  access change, invite, member edit and remove/restore, refused attempts too, with before/after, actor, reason. Written
  only by `lib/server/audit.ts` (best effort), read by admins (Administration → Roles & access → Role activity);
  database triggers refuse any update or delete. Roles are changed in one pop-up with a permission preview
  (`components/member-access-dialogs.tsx`, `PERMISSIONS` in lib/roles.ts); no role-change email (user, 2026-11-27).
- Changes need a place on the team or `actsForAll` (`requireMember`): anyone on the team, any department, can edit the open draft,
  rates and files at any stage (`canEditDraft`); Submit and workflow steps stay with whose turn it is (`canSubmit`,
  `ACTIONS`). User's decision, 2026-11-13. The screen sends only changed fields, so parallel edits don't clash.
- **Live editing, like a shared Google doc** (user, 2026-12-04: autosave, lock a box while someone is in it, everything
  live). Project Inputs and Rates save by themselves ~1 s after typing stops (`components/use-autosave.ts`; no Save
  button); the draft and rates routes lay the changed fields over the latest saved copy, guarded by `updated_at` +
  status + template, and redo it if someone saved in between. Quick saves by one person are one history line
  (`lib/server/history.ts`, 10 minutes). Private Realtime channels (migration 0010, RLS on `realtime.messages` with
  `can_see_project`): `project:<id>` (presence: who's here and which box, `data-cell` on every input; first one in holds
  the box, others read-only until they leave or 2 min idle; broadcast of typed values) and `app` ("something changed",
  no ids). Database triggers (`announce_change`) announce every change on 8 tables; `components/live-refresh.tsx` (both
  layouts) and the project page refresh through `refreshSoon()` (lib/live.ts: at most every 2.5 s, not while hidden).
  Open channels only with `openChannel()` (Supabase hands back a closing channel otherwise). Every save must keep
  recording its field changes (who changed what).
- **Master templates** (Admin panel): master admins upload a new master .xlsx; the model is built in the app
  (`lib/template-import.ts`, matches the old exporter on all 16 legacy templates) and refused unless every formula
  recalculates exactly like Excel and the input sheets' labels are unchanged. The input form (sections, options)
  and the rate tables' columns are hand-made and carried over from the current template: new input rows need a
  developer. Rate columns are picked by name (NCR / ALL), since jsonb doesn't keep key order.
- **Two input layouts** (`model.sheetLayout`): "V1" (inputs on Assumptions, all templates up to 2026-11-02) and
  "V2" (master of 25 Nov 2026: inputs on **Project Inputs**, notes on Assumptions, Roadwork → Roadworks, Master
  Budget amounts in ₹ Cr). A plain input key ("C8") means the model's `inputSheet` (`inputSheetOf`/`inputKey` in
  lib/budget.ts); never hard-code "Assumptions". The first V2 workbook is built on the form in
  `lib/template-forms.ts` (follows the workbook's colour key; labels match V1 so drafts move by name; anchors =
  labels that must sit beside the inputs); V2 drop-down choices come from the workbook's lists. TRANSPOSE spills
  become plain formulas at import (the engine has no TRANSPOSE). `model.amounts = "crore"`: snapshot() turns
  line amounts into rupees (the app's unit), and the upload refuses lines mixing rupees and crores.
  `SHEET_RENAMES` carries project rates across renamed sheets. Check a V2 workbook offline with check-template-v2.
  V2 has two Project Inputs revisions (`model.formRev`): 1 = 25 Nov, 2 = 3 Dec 2026 (Subgrade, Soil Reusage, Shoulder
  at rows 34-36, rows below +3); the upload picks one by the labels (`pickV2Form`). A new row layout needs a new revision there.
- **Who changed what** (`lib/changes.ts`): each person a colour (`--who-1..8` in globals.css); inputs, road cells
  and rates changed in the shown revision are tinted by whoever changed them last. Derived from `activity.details`
  (saves carry `rev`; rate changes by time), so every save must keep recording its field changes.
  **Base Line's work on R0 is never shown** (no names, changes or tints; user, 2026-11-26): pages filter activity with
  `afterBaseLine` / `withoutBaseLine`, so the history starts with Design.
- Workflow: **Base Line → Design → Operations → Management**. R0 freezes when Base Line submits; R1+ freeze on
  Management approval; Delta is always against R0. Rules live in `lib/workflow.ts`.

## Code conventions

- **All writes go through API routes** using the secret key (`createAdminClient`). RLS policies are select-only;
  the browser can never write. Check access with `requireUser` / `requireViewer` / `requireMember` / `requireAdmin` /
  `requireStaff` in `lib/server/`, and the role rules in `lib/roles.ts` (never `me.is_admin` directly).
- Next 16 specifics: `proxy.ts` replaces middleware; use `RouteContext<"/path">`, `PageProps`, `LayoutProps`;
  session reads need `connection()` plus `<Suspense>` / `loading.tsx`; route files must not export arbitrary
  constants. Read `node_modules/next/dist/docs/` before using an unfamiliar API.
- **Dates:** always format with `lib/dates.ts` (hand-built, India time). `toLocaleString` causes hydration errors.
- Database changes: add a numbered file in `supabase/migrations/`; the user runs it in the Supabase SQL Editor.
- Emails (`lib/server/email.ts`): workflow steps send ONE email: the department that acts next in To (approval: whole
  team), only the person who took the step in Cc. No email at project creation or when someone joins a team
  (2026-11-18). Sign-in link emails go one per person. Outbox `to`/`cc` hold ";"-separated addresses.
- **Email tests use Rishabh's own address** with a +tag per role (`rishabh.soni.ext+design@neoliv.in` …), never
  fake domains, and leave the queued emails so he receives them (his instruction, 2026-11-18).
- Email (`lib/server/mailer.ts`) picks the first configured: Microsoft 365 Graph (`MS_*` + `MAIL_FROM`), then
  Power Automate (outbox table + private RSS feed, `POWER_AUTOMATE_FEED_TOKEN`), then Resend. With none, emails
  are logged as skipped.
- **File storage only through `lib/server/storage.ts`** (Azure move stage 1): never `db.storage` elsewhere; browser
  uploads PUT to the link the API hands out (`lib/upload.ts`). See docs/Azure move plan.md.
- **Uploads** take only the types in `lib/file-types.ts`, and the contents must match the name; downloads always
  save as a file (`lib/server/download.ts`). Security headers live in `next.config.ts`.
- UI: clicking anywhere on a list row opens it (`ClickableRow`); theme colours are tokens in `app/globals.css`.

## Map

```
app/(app)/overview             My overview: everyone's landing page (waiting for you, my projects, recent changes)
app/(app)/projects/...         member app: list, project page (project-view.tsx holds the tabs)
app/(app)/profile, members     My profile (name, department, password, my projects); /members only forwards (see above)
components/side-bar.tsx        the one sidebar (My work + Administration), used by both layouts
lib/departments.ts             company departments for My profile (PROVISIONAL list until the user confirms it)
lib/roles.ts                   master admin / admin / regional admin (subadmin) / member, Live / Demo (test): who sees, creates, deletes, acts for all
app/(admin)/admin/...          admin panel: overview, members (+ [id]), live/ and test/ (lists + new), templates,
                               reports, access (roles explained), settings
app/api/...                    projects, drafts, actions, team, rates, files, extract, admin users, auth, email feed,
                               search, notifications
lib/members.ts                 a member as the people pages show them (status, link expiry); lib/server/members.ts builds it
components/member-access-dialogs.tsx  Change role (preview) and Manage project access pop-ups
lib/server/audit.ts            writes the read-only role activity log
lib/server/master.ts           master admin lock: password re-check, 15-minute unlock cookie, requireMaster
lib/rate-analysis.ts           the Rate analysis tab's calculation (pairs lines by row on the same layout)
lib/budget.ts, lib/workflow.ts shared logic (browser and server)
lib/live.ts, components/use-project-live.ts, use-autosave.ts, live-refresh.tsx  live editing (see Access model)
lib/server/history.ts          one history line for a person's quick autosaves
lib/template-import.ts         reads a master .xlsx into a model (Admin panel → Master templates); lib/server/templates.ts checks it
lib/template-forms.ts          the version-2 input form (Project Inputs), its expected labels and rate tables
lib/sheet-links.ts             from the template's formulas: what each input feeds (form descriptions), Consideration per rate line
lib/server/                    data access, freeze, workbook, extract (Excel exact read + Claude), email
lib/engine/                    original engine (see hard rules)
supabase/migrations/           0001–0011 run (0010 live updates, 0011 removed members + access requests: 2026-12-04)
scripts/                       setup, checks, test helpers
docs/                          email guides, WORKLOG.md
```

## Environment quirks (this PC)

- **GitHub is blocked for processes Claude starts** ("Could not resolve host: github.com", even in the app's
  terminal). Commit here; the user runs `git push` from their own terminal.
- The Semgrep plugin is turned off (its hook blocked every write). The Remember plugin's saves fail
  (`call-haiku` not found), so don't rely on it; use this file and the work log.
- No standing test logins (the dummy accounts were deleted on 2026-11-17). Tests make throwaway accounts on
  Rishabh's address with a +tag (`rishabh.soni.ext+…@neoliv.in`) and random passwords, and delete them afterwards,
  as check-access.mjs does. scripts/setup.mjs would
  recreate admin@neoliv.test: only run it on a fresh database.
