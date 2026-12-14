# data/expedities

![data/expedities](assets/og-image.png)

Journalistieke hackathons met CBS data. Een initiatief van Momus Media, Open State Foundation en het CBS.

## Project overview

Two hackathons bringing together 35 journalists, developers and CBS experts to find stories in public data. This website provides event information, registration, and programme details.

**Stack:** Jekyll (static site generation) + Express.js (form API with NocoDB) + Tailwind CSS (CDN)

## Structure

```
_config.yml              # Jekyll configuration
_data/expeditie.json     # ONE place for dates, times, deadlines, limits, contact address, publication URL
                         # (read by Jekyll as site.data.expeditie and by api/server.js)
_data/events.yml         # Event bars; new editions point to expeditie.json via `config:`
_data/navigation.yml     # Menu and footer links
_layouts/                # Page templates (default, page, hackathon, form)
_includes/               # Components (header, footer, event-bar, aanmeldformulier, vul = placeholder filler)
api/server.js            # Express: static site, redirects, /api/aanmelden
api/aanmelden.js         # Registration logic (validation, counting, waitlist, duplicates, deadlines)
api/bevestiging.js       # Confirmation mail text (subject + plain text per status)
api/mail.js              # Sends it via the SendGrid v3 Mail Send API when SENDGRID_API_KEY is set
api/test/                # node --test integration tests against a fake NocoDB
assets/                  # Logos, photos, OG images
```

### Pages

| Page | Layout | Description |
|------|--------|-------------|
| `index.html` | default | Agenda: upcoming events, then "Geweest" (placement decided at build time from the dates) |
| `hackathon-2.html` | hackathon | Expedition 2 with the registration form (`#aanmelden`) |
| `hackathon-1.html` | hackathon | Expedition 1 (past), photos, results block when `publicatie_url` is set |
| `workshop.html` | page | Workshop; programme blocks shift with the start time in the config |
| `info.html` | page | About the project |

Redirects (301, in `api/server.js`): `/hackathon-3` → `/hackathon-2`; `/vooraanmelding`, `/aanmeldformulier`, `/aanmelden` → `/hackathon-2#aanmelden`.

### Registration (`/api/aanmelden`)

- One NocoDB row per submission in table `NOCODB_AANMELD_TABLE_ID`, with `editie` = `expeditie.editie` from the config.
- `expeditie_status` = `aangemeld` while the number of `aangemeld` rows for this edition is below `expeditie.limiet`, else `wachtlijst`.
  `workshop_status` (only when the box is ticked) = `aangemeld` if the workshop is below `workshop.limiet` and the expedition status is `aangemeld`, else `wachtlijst`.
- Duplicate e-mail (case and spaces ignored) within the edition: no new row, nothing overwritten.
- Deadlines are enforced server-side; `/api/aanmelden/status` only says what is open, never counts.
- Column names live in `KOLOM` in `api/aanmelden.js`.
- Honeypot field `website`; submissions that fill it are acknowledged but not stored.

## Local development

### Prerequisites

- Ruby 3.0+ with Bundler
- Node.js 18+

### Setup

```bash
# Install Jekyll
bundle install

# Build the site
bundle exec jekyll build

# Install API dependencies
cd api && npm install && cd ..

# Start the server
PORT=3000 node api/server.js

# Tests (registration flow, redirects, mail text)
cd api && npm test
```

The site will be available at `http://localhost:3000`.

For live-reload during development, run `bundle exec jekyll build --watch` in a separate terminal.

### Environment variables

Copy `.env.example` to `.env` and fill in:

| Variable | Description |
|----------|-------------|
| `NOCODB_API_TOKEN` | NocoDB API token for registration storage |
| `NOCODB_BASE_URL` | NocoDB instance URL (required) |
| `NOCODB_AANMELD_TABLE_ID` | NocoDB table for expedition 2 registrations (default `ma5b5zahs12zyh2`, view `vw1hha8mkdy52hm6`) |
| `SENDGRID_API_KEY` | SendGrid API key with only the "Mail Send" permission; turns the confirmation mail on (empty = no mail, and the form promises none) |
| `SENDGRID_BASE_URL` | Optional, default `https://api.sendgrid.com` (EU-pinned subuser: `https://api.eu.sendgrid.com`) |
| `MAIL_FROM` | Optional, `Name <address>` or an address; default from the config: `Brechje Huisma <brechje@openstate.eu>`. The sender must be verified in SendGrid (domain authentication for openstate.eu, or single sender). Reply-To is always the contact address |
| `TEST_NOW` | Tests only: simulate the current time (ISO with offset). Never set in production |
| `PORT` | Server port (default: 3000) |
| `SHOW_LAUNCH_PAGE` | Set to `ON` to show splash page with OG image only |

## Docker deployment

```bash
docker compose up --build
```

The multi-stage Dockerfile builds the Jekyll site with Ruby, then serves it with Node.js. Configure environment variables in `docker-compose.yml` or via your deployment platform (e.g. Coolify).

## Schrijfregels (alle Nederlandse tekst op de site en in mails)

- Schrijf **data/expeditie** en **data/expedities**, met een schuine streep, nooit "data-expeditie". Alleen de domeinnaam `dataexpedities.nl` en technische namen (zoals het attribuut `data-expeditie-deadline`) blijven zoals ze zijn.
- Zakelijk en journalistiek, geen uitroeptekens.
- Geen em-dashes of en-dashes: gebruik een dubbele punt of komma, en een gewoon koppelteken tussen tijden (09:00-18:00).
- Koppen en labels in zinsopbouw: alleen het eerste woord met een hoofdletter.
- "Demo's", niet "pitches". Er is geen jury.
- Jan van der Burgt is "datajournalist en trainer", zonder organisatie. De workshop wordt gegeven door datajournalisten Jan van der Burgt en Jeremy Crowlesmith.
- Schrijf **Momus Media**, niet "Stichting Momus".
- De bevestigingsmail komt van Brechje Huisma <brechje@openstate.eu> en is ondertekend door Jan van der Burgt, namens Momus Media, Open State Foundation en het CBS. Vragen over AI en datajournalistiek gaan naar jan@casus.org, organisatorische vragen naar brechje@openstate.eu.

## Editing content

- **Dates, times, deadlines, limits, contact, publication link**: `_data/expeditie.json` only. Change both the ISO value and the text variants.
  Placeholders such as `[datum]` and `[thema]` in page front matter (titles, descriptions) are filled from it by `_includes/vul.html`.
- **Event bars**: `_data/events.yml`; **navigation**: `_data/navigation.yml`; **page text**: the `.html` files.
- After an event date has passed, rebuild/redeploy so it moves to "Geweest". Deadline-dependent buttons and the form switch by themselves.
