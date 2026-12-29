# HevyLoad

Your training in one place: a dated plan with goals, your Hevy workouts, your runs and your Garmin recovery. It shows
what is next and how close you are. Runs in the browser, in English and Portuguese.

- **Plan and goals:** import a plan written by Claude. Finished workouts tick off their session, and test days become goals.
- **Workouts:** from Hevy (CSV) or Strava (CSV, GPX, TCX, XLSX), without paying for either.
- **Progress:** best lifts, records, DOTS, weekly work and your year.
- **Optional:** runs and recovery from Garmin, and a connector so your own Claude can read your training and suggest changes.

## Run your own copy

You need [Node.js](https://nodejs.org) 22.18 or newer, [Git](https://git-scm.com) and a free
[Supabase](https://supabase.com) account. Supabase keeps your data and sign-in; nothing is shared with other copies.

### 1. Get the code

```bash
git clone https://github.com/PedroTorrado/HevyLoad.git
cd HevyLoad
npm ci
```

### 2. Make the database

Create a new project in Supabase and keep its database password. Its id is the part after `/project/` in the address bar.

```bash
npx supabase@3 login
npx supabase@3 link --project-ref YOUR-PROJECT-ID
npx supabase@3 db push --remote
```

The last command creates every table. Use it only for a new, empty project.

### 3. Make your account

In Supabase, after step 2:

1. **Authentication > Sign In / Providers:** turn off new user sign-ups, so nobody else can join.
2. **Authentication > Users > Add user:** enter your email and a password, and confirm the email automatically.
   The first account becomes the owner, who can invite other people.
3. **Authentication > URL Configuration:** set the site URL to `http://localhost:8081` and add
   `http://localhost:8081/auth/reset-password` as a redirect URL, so password resets work.

### 4. Connect the app

Copy `.env.example` to `.env` and fill in the project's address and **publishable** key (Supabase > Connect). Never put
a secret key there: everything in `.env` ends up in the app.

```bash
npm run check
npm run web
```

`check` says what is still missing. Then open http://localhost:8081 and sign in.

### 5. Add your training

- **Workouts:** History > Add a workout. Adding a newer export later only adds what is new.
- **Plan:** Plan > Import a plan > Copy instructions for Claude. Paste them to Claude and import the file you get back.

## Garmin (optional)

Runs, sleep, heart rate and more, read with your own Garmin sign-in, which stays encrypted on your computer. Needs
[Python](https://www.python.org/downloads) 3.12 or newer. Your account id is in Supabase under Authentication > Users > your user.

```bash
npm run garmin:setup -- YOUR-ACCOUNT-ID
npm run build:web
npm run serve
```

Open http://localhost:8090 (not 8081) and connect under Profile > Garmin. After changing the code or `.env`, build again.

## Other devices, other people, and Claude (optional)

A copy on localhost only opens on that computer. [server/README.md](server/README.md) explains how to give it an
address, which the Claude connector and invites also need. For invites, also publish their function:

```bash
npx supabase@3 functions deploy join
```

## Working on the code

| Command | What it does |
| --- | --- |
| `npm run web` | Starts the app and reloads it as you edit |
| `npm run typecheck`, `npm run lint`, `npm test` | The checks that also run on GitHub |
| `npm run build:web`, `npm run serve` | Builds the app into `dist`, and serves it on port 8090 |

| Folder | What is in it |
| --- | --- |
| `app`, `components`, `lib` | The app: screens, shared parts, and the logic behind them |
| `supabase` | The database, one file per change, and the invites function |
| `scripts` | The local server and the Garmin connection |
| `cloudflare`, `server` | Hosting: the website with the Claude connector, and a server for Garmin |

`npm test` builds the whole database from `supabase/migrations` in memory, so it needs no Supabase project. For a database
change, add a new file there with a later date in its name; never edit one that has been applied.
