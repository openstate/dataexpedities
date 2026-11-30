const express = require('express');
const path = require('path');
const fs = require('fs');

// Laad .env uit de projectroot (indien aanwezig). dotenv is optioneel:
// bij deployment kunnen env-vars ook direct worden meegegeven (bv. docker-compose).
try {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
} catch (e) {
  console.warn('dotenv niet geladen (optioneel):', e.message);
}

const { verwerkAanmelding, isOpen } = require('./aanmelden');
const { mailInstellingen } = require('./mail');

// Eén bron voor data, deadlines, limieten en contactadres: _data/expeditie.json (ook gelezen door Jekyll).
// EXPEDITIE_CONFIG wijst alleen bij tests naar een kopie met andere waarden.
const CONFIG_PATH = process.env.EXPEDITIE_CONFIG || path.join(__dirname, '..', '_data', 'expeditie.json');
const CONFIG = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));

const app = express();
const PORT = process.env.PORT || 3000;
const SITE_DIR = process.env.SITE_DIR || path.join(__dirname, '..', '_site');

const NOCODB = {
  baseUrl: (process.env.NOCODB_BASE_URL || '').replace(/\/+$/, ''),
  token: process.env.NOCODB_API_TOKEN || '',
  // Tabel voor alle aanmeldingen van expeditie 2 en de workshop, inclusief wachtlijst
  // ("Inschrijvingen Hackathon november 2026 copy", standaardview vw1hha8mkdy52hm6).
  tableId: process.env.NOCODB_AANMELD_TABLE_ID || 'ma5b5zahs12zyh2',
};
const NOCODB_CONFIGURED = !!(NOCODB.baseUrl && NOCODB.token);
// Bevestigingsmail via Mailgun: alleen als MAILGUN_API_KEY en MAILGUN_DOMAIN zijn gezet (zie api/mail.js).
const MAIL = mailInstellingen(process.env, CONFIG);

// Alleen voor tests: simuleer de huidige tijd (ISO-tijdstip). Nooit zetten in productie.
function nu() {
  return process.env.TEST_NOW ? Date.parse(process.env.TEST_NOW) : Date.now();
}

app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

// Launch page: show only the OG image when SHOW_LAUNCH_PAGE=ON
if (process.env.SHOW_LAUNCH_PAGE === 'ON') {
  app.use((req, res, next) => {
    // Allow the image and favicon to be served normally
    if (req.path === '/assets/og-image.png' || req.path === '/assets/favicon.png') {
      return next();
    }
    res.send(`<!DOCTYPE html>
<html lang="nl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>data/expedities</title>
  <link rel="icon" type="image/png" href="/assets/favicon.png">
  <meta property="og:title" content="data/expedities">
  <meta property="og:description" content="Journalistieke hackathons met CBS data">
  <meta property="og:image" content="${process.env.SITE_URL || ''}/assets/og-image.png">
  <meta property="og:type" content="website">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:image" content="${process.env.SITE_URL || ''}/assets/og-image.png">
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #f2e9e7;
    }
    img {
      max-width: 40vw;
      height: auto;
    }
  </style>
</head>
<body>
  <img src="/assets/og-image.png" alt="data/expedities">
</body>
</html>`);
  });
}

// Permanente redirects voor oude en korte adressen.
const REDIRECTS = {
  '/hackathon-3': '/hackathon-2',
  '/vooraanmelding': '/hackathon-2#aanmelden',
  '/aanmeldformulier': '/hackathon-2#aanmelden',
  '/aanmelden': '/hackathon-2#aanmelden',
};
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const p = req.path.replace(/\/index\.html$/, '').replace(/\/+$/, '') || '/';
  if (REDIRECTS[p]) return res.redirect(301, REDIRECTS[p]);
  next();
});

// Serve Jekyll _site as static files
app.use(express.static(SITE_DIR));

// Staat aanmelden open? Geeft geen aantallen of resterende plekken prijs.
app.get('/api/aanmelden/status', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(isOpen(CONFIG, nu()));
});

app.post('/api/aanmelden', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { httpStatus, body } = await verwerkAanmelding(req.body, {
    config: CONFIG,
    nocodb: NOCODB_CONFIGURED ? NOCODB : null,
    nu: nu(),
    mail: MAIL,
  });
  res.status(httpStatus).json(body);
});

// Clean URLs: serve /pad/index.html, anders 404 met de homepage
app.get('*', (req, res) => {
  const reqPath = req.path.endsWith('/') ? req.path + 'index.html' : req.path + '/index.html';
  res.sendFile(reqPath, { root: SITE_DIR }, (err) => {
    if (err) {
      res.status(404).sendFile('index.html', { root: SITE_DIR });
    }
  });
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  if (NOCODB_CONFIGURED) {
    console.log(`NocoDB geconfigureerd (${NOCODB.baseUrl}). Aanmeldingen ${CONFIG.expeditie.editie} -> tabel ${NOCODB.tableId}.`);
  } else {
    console.warn('LET OP: NocoDB is NIET geconfigureerd (NOCODB_BASE_URL / NOCODB_API_TOKEN ontbreken). Aanmelden geeft een foutmelding.');
  }
  if (MAIL) console.log(`Bevestigingsmail aan: Mailgun ${MAIL.baseUrl}, domein ${MAIL.domain}, afzender ${MAIL.from}.`);
  else console.warn('Bevestigingsmail uit: MAILGUN_API_KEY / MAILGUN_DOMAIN niet gezet.');
  if (process.env.TEST_NOW) console.warn(`LET OP: TEST_NOW staat aan (${process.env.TEST_NOW}). Alleen voor tests.`);
});
