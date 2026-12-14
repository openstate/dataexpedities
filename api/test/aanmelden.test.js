// Integratietests voor /api/aanmelden tegen een nagebootste NocoDB (v2 records-API).
// Draaien: node --test api/test/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { bevestigingsmail } = require('../bevestiging');
const { KOLOM: K } = require('../aanmelden');

const ROOT = path.join(__dirname, '..', '..');
const BASIS_CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, '_data', 'expeditie.json'), 'utf8'));
const TABEL = 'mtesttabel000001';
const TOKEN = 'test-token';

// ---- Nagebootste NocoDB ----
const db = { rijen: [], volgendId: 1, faal: false };
let nocodb;
let nocodbUrl;

function startNocodb() {
  return new Promise((resolve) => {
    nocodb = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      const stuur = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (req.headers['xc-token'] !== TOKEN) return stuur(401, { msg: 'unauthorized' });
      if (db.faal) return stuur(500, { msg: 'kapot' });
      if (url.pathname !== `/api/v2/tables/${TABEL}/records`) return stuur(404, { msg: 'onbekende tabel' });
      if (req.method === 'GET') {
        const m = /^\((\w+),eq,(.*)\)$/.exec(url.searchParams.get('where') || '');
        let lijst = db.rijen.filter((r) => !m || String(r[m[1]]) === m[2]);
        const velden = (url.searchParams.get('fields') || '').split(',').filter(Boolean);
        const limit = Number(url.searchParams.get('limit') || 25);
        const offset = Number(url.searchParams.get('offset') || 0);
        const pagina = lijst.slice(offset, offset + limit).map((r) => (velden.length ? Object.fromEntries(velden.map((v) => [v, r[v]])) : r));
        return stuur(200, { list: pagina, pageInfo: { isLastPage: offset + limit >= lijst.length } });
      }
      if (req.method === 'POST') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const rij = { Id: db.volgendId++, CreatedAt: new Date().toISOString(), ...JSON.parse(body) };
          db.rijen.push(rij);
          stuur(200, { Id: rij.Id });
        });
        return;
      }
      stuur(405, {});
    });
    nocodb.listen(0, '127.0.0.1', () => {
      nocodbUrl = `http://127.0.0.1:${nocodb.address().port}`;
      resolve();
    });
  });
}

// ---- Nagebootste SendGrid (v3 Mail Send API) ----
const mg = { verzoeken: [], faal: false };
let sendgrid;
let sendgridUrl;
function startSendgrid() {
  return new Promise((resolve) => {
    sendgrid = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        mg.verzoeken.push({ pad: req.url, methode: req.method, auth: req.headers.authorization, type: req.headers['content-type'], json: JSON.parse(body || '{}') });
        if (mg.faal) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ errors: [{ message: 'The provided authorization grant is invalid, expired, or revoked' }] }));
        } else {
          res.writeHead(202, { 'X-Message-Id': 'testbericht123' });
          res.end();
        }
      });
    });
    sendgrid.listen(0, '127.0.0.1', () => { sendgridUrl = `http://127.0.0.1:${sendgrid.address().port}`; resolve(); });
  });
}
async function wachtOpMail(aantal) {
  for (let i = 0; i < 40 && mg.verzoeken.length < aantal; i++) await new Promise((ok) => setTimeout(ok, 50));
}

// ---- Site-server met eigen config (limieten) en gesimuleerde tijd ----
const servers = [];
async function startSite({ limiet, workshopLimiet, nu, mail } = {}) {
  const cfg = JSON.parse(JSON.stringify(BASIS_CONFIG));
  if (limiet !== undefined) cfg.expeditie.limiet = limiet;
  if (workshopLimiet !== undefined) cfg.workshop.limiet = workshopLimiet;
  const cfgPad = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'expeditie-test-')), 'expeditie.json');
  fs.writeFileSync(cfgPad, JSON.stringify(cfg));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const env = {
    ...process.env, PORT: String(port), EXPEDITIE_CONFIG: cfgPad,
    NOCODB_BASE_URL: nocodbUrl, NOCODB_API_TOKEN: TOKEN, NOCODB_AANMELD_TABLE_ID: TABEL,
    TEST_NOW: nu || '2026-12-01T12:00:00+01:00',
  };
  for (const k of ['SENDGRID_API_KEY', 'SENDGRID_BASE_URL', 'MAIL_FROM']) delete env[k];
  if (mail) Object.assign(env, { SENDGRID_API_KEY: 'SG.test-sleutel-123', SENDGRID_BASE_URL: sendgridUrl });
  const proc = spawn(process.execPath, [path.join(ROOT, 'api', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = [];
  proc.stderr.on('data', (d) => log.push(String(d)));
  await new Promise((resolve, reject) => {
    proc.stdout.on('data', (d) => { log.push(String(d)); if (String(d).includes('Server running')) resolve(); });
    proc.on('exit', (code) => reject(new Error(`server stopte (${code}): ${log.join('')}`)));
  });
  servers.push(proc);
  return { url: `http://127.0.0.1:${port}`, log };
}

function aanmelding(extra = {}) {
  return {
    naam: 'TEST Claude', email: 'test+1@example.org', organisatie: 'Testmedium', rol: 'Datajournalist',
    privacy_akkoord: true, workshop: false, website: '', ...extra,
  };
}

async function post(site, body) {
  const res = await fetch(`${site.url}/api/aanmelden`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { code: res.status, body: await res.json() };
}

before(async () => { await startNocodb(); await startSendgrid(); });
after(() => { servers.forEach((p) => p.kill()); nocodb.close(); sendgrid.close(); });

test('gewone aanmelding: aangemeld, één rij met systeemvelden', async () => {
  db.rijen = [];
  const site = await startSite();
  const r = await post(site, aanmelding());
  assert.deepEqual(r, { code: 200, body: { status: 'aangemeld', workshop: null, bevestiging: false } });
  assert.equal(db.rijen.length, 1);
  const rij = db.rijen[0];
  assert.equal(rij[K.editie], 'expeditie-2');
  assert.equal(rij[K.expeditie_status], 'aangemeld');
  assert.equal(rij[K.workshop_status], null);
  assert.equal(rij[K.workshop], false);
  assert.equal(rij[K.privacy_akkoord], true);
  assert.equal(rij[K.naam], 'TEST Claude');
  assert.equal(rij[K.hackathon], true);
});

test('aanmelding met workshop: beide aangemeld', async () => {
  db.rijen = [];
  const site = await startSite();
  const r = await post(site, aanmelding({ workshop: true, onderzoeksplan: 'Vraag', bron: 'CBS' }));
  assert.deepEqual(r.body, { status: 'aangemeld', workshop: 'aangemeld', bevestiging: false });
  assert.equal(db.rijen[0][K.workshop], true);
  assert.equal(db.rijen[0][K.workshop_status], 'aangemeld');
  assert.equal(db.rijen[0][K.bron], 'CBS');
});

test('dubbele aanmelding (hoofdletters en spaties): geen nieuwe rij, niets overschreven', async () => {
  db.rijen = [];
  const site = await startSite();
  await post(site, aanmelding({ workshop: true }));
  const r = await post(site, aanmelding({ email: ' TEST+1@Example.org ', naam: 'Ander', workshop: false }));
  assert.deepEqual(r.body, { status: 'al_aangemeld' });
  assert.equal(db.rijen.length, 1);
  assert.equal(db.rijen[0][K.naam], 'TEST Claude');
  assert.equal(db.rijen[0][K.workshop_status], 'aangemeld');
});

test('andere editie telt niet mee en blokkeert niet', async () => {
  db.rijen = [{ Id: 999, [K.editie]: null, [K.email]: 'test+1@example.org', [K.expeditie_status]: 'aangemeld' }];
  const site = await startSite({ limiet: 1 });
  const r = await post(site, aanmelding());
  assert.equal(r.body.status, 'aangemeld');
});

test('volle expeditie: wachtlijst, ook voor de workshop', async () => {
  db.rijen = [];
  const site = await startSite({ limiet: 1 });
  assert.equal((await post(site, aanmelding({ email: 'test+1@example.org' }))).body.status, 'aangemeld');
  const r = await post(site, aanmelding({ email: 'test+2@example.org', workshop: true }));
  assert.deepEqual(r.body, { status: 'wachtlijst', workshop: 'wachtlijst', bevestiging: false });
  assert.equal(db.rijen[1][K.expeditie_status], 'wachtlijst');
  assert.equal(db.rijen[1][K.workshop_status], 'wachtlijst');
});

test('volle workshop: expeditie aangemeld, workshop wachtlijst', async () => {
  db.rijen = [];
  const site = await startSite({ workshopLimiet: 1 });
  assert.equal((await post(site, aanmelding({ email: 'test+1@example.org', workshop: true }))).body.workshop, 'aangemeld');
  const r = await post(site, aanmelding({ email: 'test+2@example.org', workshop: true }));
  assert.deepEqual(r.body, { status: 'aangemeld', workshop: 'wachtlijst', bevestiging: false });
});

test('gelijktijdige aanmeldingen krijgen niet allebei de laatste plek', async () => {
  db.rijen = [];
  const site = await startSite({ limiet: 1 });
  const rs = await Promise.all([1, 2, 3].map((i) => post(site, aanmelding({ email: `test+${i}@example.org` }))));
  assert.equal(rs.filter((r) => r.body.status === 'aangemeld').length, 1);
  assert.equal(rs.filter((r) => r.body.status === 'wachtlijst').length, 2);
});

test('na de workshopdeadline: workshop genegeerd, status zegt workshop dicht', async () => {
  db.rijen = [];
  const site = await startSite({ nu: '2027-01-16T00:00:30+01:00' });
  const status = await (await fetch(`${site.url}/api/aanmelden/status`)).json();
  assert.deepEqual(status, { expeditie_open: true, workshop_open: false });
  const r = await post(site, aanmelding({ workshop: true }));
  assert.deepEqual(r.body, { status: 'aangemeld', workshop: null, bevestiging: false });
  assert.equal(db.rijen[0][K.workshop], false);
});

test('op de workshopdeadline zelf (23:59) nog open', async () => {
  const site = await startSite({ nu: '2027-01-15T23:59:00+01:00' });
  const status = await (await fetch(`${site.url}/api/aanmelden/status`)).json();
  assert.deepEqual(status, { expeditie_open: true, workshop_open: true });
});

test('na de expeditiedeadline: gesloten, niets opgeslagen', async () => {
  db.rijen = [];
  const site = await startSite({ nu: '2027-01-23T00:00:30+01:00' });
  const status = await (await fetch(`${site.url}/api/aanmelden/status`)).json();
  assert.deepEqual(status, { expeditie_open: false, workshop_open: false });
  const r = await post(site, aanmelding());
  assert.deepEqual(r, { code: 403, body: { status: 'gesloten' } });
  assert.equal(db.rijen.length, 0);
});

test('validatie: verplichte velden, e-mail, keuzelijsten en privacy server-side', async () => {
  db.rijen = [];
  const site = await startSite();
  const r = await post(site, { naam: ' ', email: 'geen-adres', organisatie: '', rol: 'Hacker', bron: 'Krant', privacy_akkoord: false });
  assert.equal(r.code, 400);
  assert.equal(r.body.status, 'ongeldig');
  assert.deepEqual(Object.keys(r.body.fouten).sort(), ['bron', 'email', 'naam', 'organisatie', 'privacy_akkoord', 'rol']);
  assert.equal(db.rijen.length, 0);
});

test('honeypot: lijkt gelukt, niets opgeslagen', async () => {
  db.rijen = [];
  const site = await startSite();
  const r = await post(site, aanmelding({ website: 'https://spam.example' }));
  assert.deepEqual(r.body, { status: 'aangemeld', workshop: null, bevestiging: false });
  assert.equal(db.rijen.length, 0);
});

test('NocoDB-fout: status fout en een logregel, geen token in de log', async () => {
  db.rijen = [];
  const site = await startSite();
  db.faal = true;
  const r = await post(site, aanmelding());
  db.faal = false;
  assert.deepEqual(r, { code: 500, body: { status: 'fout' } });
  await new Promise((ok) => setTimeout(ok, 50));
  const log = site.log.join('');
  assert.match(log, /Aanmelding mislukt: NocoDB 500/);
  assert.doesNotMatch(log, new RegExp(TOKEN));
});

test('status-endpoint geeft geen aantallen of resterende plekken', async () => {
  const site = await startSite();
  const status = await (await fetch(`${site.url}/api/aanmelden/status`)).json();
  assert.deepEqual(Object.keys(status).sort(), ['expeditie_open', 'workshop_open']);
});

test('oude endpoints bestaan niet meer', async () => {
  const site = await startSite();
  for (const pad of ['/api/register', '/api/preregister', '/api/waitlist']) {
    const res = await fetch(`${site.url}${pad}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 404, pad);
  }
});

test('redirects (301)', async () => {
  const site = await startSite();
  const verwacht = {
    '/hackathon-3': '/hackathon-2',
    '/hackathon-3/': '/hackathon-2',
    '/vooraanmelding': '/hackathon-2#aanmelden',
    '/vooraanmelding/': '/hackathon-2#aanmelden',
    '/aanmelden': '/hackathon-2#aanmelden',
    '/aanmeldformulier': '/hackathon-2#aanmelden',
  };
  for (const [van, naar] of Object.entries(verwacht)) {
    const res = await fetch(`${site.url}${van}`, { redirect: 'manual' });
    assert.equal(res.status, 301, van);
    assert.equal(res.headers.get('location'), naar, van);
  }
});

test('bevestigingsmail: varianten volgen de status', () => {
  const basis = { naam: 'TEST Claude', expeditie_status: 'aangemeld', workshop_status: null, onderzoeksplan: null };
  const a = bevestigingsmail(basis, BASIS_CONFIG);
  assert.equal(a.onderwerp, 'Je aanmelding voor de data/expeditie op 3 februari');
  assert.match(a.tekst, /Henri Faasdreef 312 in Den Haag/);
  assert.match(a.tekst, /Mail je plan vóór maandag 18 januari naar brechje@openstate\.eu/);
  assert.doesNotMatch(a.tekst, /workshop/i);
  const b = bevestigingsmail({ ...basis, workshop_status: 'aangemeld', onderzoeksplan: 'x' }, BASIS_CONFIG);
  assert.match(b.tekst, /workshop Bouwen met AI voor datajournalistiek op woensdag 20 januari, 10:00-14:00, bij Open State Foundation, Kattenburgerstraat 5 in Amsterdam/);
  assert.match(b.tekst, /We hebben je onderzoeksplan ontvangen/);
  assert.match(b.tekst, /De workshop wordt gegeven door datajournalisten Jan en Jeremy\./);
  assert.doesNotMatch(b.tekst, /laptop/);
  const c = bevestigingsmail({ ...basis, workshop_status: 'wachtlijst' }, BASIS_CONFIG);
  assert.match(c.tekst, /De workshop zit vol/);
  const d = bevestigingsmail({ ...basis, expeditie_status: 'wachtlijst' }, BASIS_CONFIG);
  assert.equal(d.onderwerp, 'Je staat op de wachtlijst voor de data/expeditie op 3 februari');
  for (const m of [a, b, c, d]) {
    assert.doesNotMatch(m.onderwerp + m.tekst, /[–—!]/);
    assert.doesNotMatch(m.onderwerp + m.tekst, /data-expeditie|Stichting Momus/);
    assert.match(m.tekst, /Vragen over AI en datajournalistiek kun je altijd mailen naar jan@casus\.org\. Voor organisatorische vragen kun je terecht bij brechje@openstate\.eu\./);
    assert.match(m.tekst, /Met vriendelijke groet,\nJan van der Burgt\nNamens Momus Media, Open State Foundation en het CBS$/);
  }
});

test('SendGrid ingesteld: bevestiging via de v3 API, met Reply-To en zonder tracking', async () => {
  db.rijen = []; mg.verzoeken = [];
  const site = await startSite({ mail: true });
  const r = await post(site, aanmelding({ workshop: true }));
  assert.deepEqual(r.body, { status: 'aangemeld', workshop: 'aangemeld', bevestiging: true });
  await wachtOpMail(1);
  assert.equal(mg.verzoeken.length, 1);
  const v = mg.verzoeken[0];
  assert.equal(v.methode, 'POST');
  assert.equal(v.pad, '/v3/mail/send');
  assert.equal(v.auth, 'Bearer SG.test-sleutel-123');
  assert.equal(v.type, 'application/json');
  const j = v.json;
  assert.deepEqual(j.personalizations, [{ to: [{ email: 'test+1@example.org' }] }]);
  assert.deepEqual(j.from, { email: 'brechje@openstate.eu', name: 'Brechje Huisma' });
  assert.deepEqual(j.reply_to, { email: 'brechje@openstate.eu' });
  assert.equal(j.subject, 'Je aanmelding voor de data/expeditie op 3 februari');
  assert.equal(j.content.length, 1);
  assert.equal(j.content[0].type, 'text/plain');
  assert.match(j.content[0].value, /^Hoi TEST Claude,/);
  assert.match(j.content[0].value, /Je bent ook aangemeld voor de workshop/);
  assert.deepEqual(j.categories, ['expeditie-2']);
  assert.equal(j.tracking_settings.click_tracking.enable, false);
  assert.equal(j.tracking_settings.open_tracking.enable, false);
  await new Promise((ok) => setTimeout(ok, 100));
  const log = site.log.join('');
  assert.match(log, /Bevestigingsmail aan: SendGrid .* afzender Brechje Huisma <brechje@openstate\.eu>/);
  assert.match(log, /Bevestigingsmail verstuurd \(aangemeld\) testbericht123/);
});

test('SendGrid: wachtlijstmail bij volle expeditie; geen mail bij dubbel, honeypot of gesloten', async () => {
  db.rijen = []; mg.verzoeken = [];
  const site = await startSite({ mail: true, limiet: 0 });
  const r = await post(site, aanmelding());
  assert.deepEqual(r.body, { status: 'wachtlijst', workshop: null, bevestiging: true });
  await wachtOpMail(1);
  assert.equal(mg.verzoeken[0].json.subject, 'Je staat op de wachtlijst voor de data/expeditie op 3 februari');
  await post(site, aanmelding());
  await post(site, aanmelding({ email: 'test+9@example.org', website: 'spam' }));
  const dicht = await startSite({ mail: true, nu: '2027-01-23T00:00:30+01:00' });
  await post(dicht, aanmelding({ email: 'test+8@example.org' }));
  await new Promise((ok) => setTimeout(ok, 300));
  assert.equal(mg.verzoeken.length, 1);
});

test('SendGrid-fout: aanmelding blijft staan, fout gelogd zonder sleutel', async () => {
  db.rijen = []; mg.verzoeken = []; mg.faal = true;
  const site = await startSite({ mail: true });
  const r = await post(site, aanmelding());
  await wachtOpMail(1);
  await new Promise((ok) => setTimeout(ok, 100));
  mg.faal = false;
  assert.deepEqual(r.body, { status: 'aangemeld', workshop: null, bevestiging: true });
  assert.equal(db.rijen.length, 1);
  const log = site.log.join('');
  assert.match(log, /Bevestigingsmail mislukt: SendGrid 401/);
  assert.doesNotMatch(log, /SG\.test-sleutel-123/);
});

test('zonder SendGrid-sleutel: geen mail en het formulier belooft er geen', async () => {
  db.rijen = []; mg.verzoeken = [];
  const site = await startSite();
  const r = await post(site, aanmelding());
  assert.equal(r.body.bevestiging, false);
  await new Promise((ok) => setTimeout(ok, 200));
  assert.equal(mg.verzoeken.length, 0);
  assert.match(site.log.join(''), /Bevestigingsmail uit: SENDGRID_API_KEY niet gezet/);
});

test('afzender: MAIL_FROM wordt gelezen als "Naam <adres>" of als los adres', () => {
  const { parseAdres, mailInstellingen } = require('../mail');
  assert.deepEqual(parseAdres('Brechje Huisma <brechje@openstate.eu>'), { email: 'brechje@openstate.eu', name: 'Brechje Huisma' });
  assert.deepEqual(parseAdres('"Huisma, Brechje" <b@x.nl>'), { email: 'b@x.nl', name: 'Huisma, Brechje' });
  assert.deepEqual(parseAdres('b@x.nl'), { email: 'b@x.nl' });
  assert.equal(mailInstellingen({}, BASIS_CONFIG), null);
  assert.deepEqual(mailInstellingen({ SENDGRID_API_KEY: 'k' }, BASIS_CONFIG).from, { email: 'brechje@openstate.eu', name: 'Brechje Huisma' });
  assert.deepEqual(mailInstellingen({ SENDGRID_API_KEY: 'k', MAIL_FROM: 'noreply@openstate.eu' }, BASIS_CONFIG).from, { email: 'noreply@openstate.eu' });
  assert.equal(mailInstellingen({ SENDGRID_API_KEY: 'k' }, BASIS_CONFIG).baseUrl, 'https://api.sendgrid.com');
});
