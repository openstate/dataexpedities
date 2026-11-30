// Aanmeldlogica voor data-expeditie 2 en de workshop.
const { stuurBevestiging } = require('./mail');
// Eén rij per inzending in NocoDB; tellen, dubbelcheck en deadlines gebeuren hier, server-side.

// Kolomnamen in de NocoDB-tabel (titels zoals in NocoDB). Heten kolommen anders, pas dan alleen deze map aan.
// Tabel "Inschrijvingen Hackathon november 2026 copy" (ma5b5zahs12zyh2). De kolommen met een kleine letter zijn
// op 2026-11-30 toegevoegd (expeditie_status en workshop_status als SingleSelect: aangemeld, wachtlijst).
const KOLOM = {
  naam: 'Naam',
  email: 'Email',
  organisatie: 'Organisatie / Medium',
  rol: 'Rol',
  telefoon: 'telefoon',
  workshop: 'Deelname workshop #2',
  hackathon: 'Deelname hackathon #2',
  onderzoeksplan: "Heb je al onderzoeksvragen of thema's in gedachten?",
  technische_achtergrond: 'Technische achtergrond',
  dieetwensen: 'dieetwensen',
  bron: 'bron',
  privacy_akkoord: 'privacy_akkoord',
  editie: 'editie',
  expeditie_status: 'expeditie_status',
  workshop_status: 'workshop_status',
};

const ROLLEN = ['Journalist', 'Datajournalist', 'Developer / programmeur', 'Data-analist', 'Onderzoeker', 'Anders'];
const BRONNEN = ['Stichting Momus', 'Open State Foundation', 'CBS', 'Villamedia', 'Sociale media', 'Via een collega', 'Anders'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function tekst(v, max) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function aan(v) {
  return v === true || v === 'true' || v === 'ja' || v === 'on';
}

// E-mailadressen vergelijken zonder hoofdletters en spaties.
function normEmail(v) {
  return String(v || '').replace(/\s+/g, '').toLowerCase();
}

function isOpen(config, nu) {
  return {
    expeditie_open: nu <= Date.parse(config.expeditie.deadline),
    workshop_open: nu <= Date.parse(config.workshop.deadline),
  };
}

function valideer(body) {
  const d = {
    naam: tekst(body.naam, 200),
    email: tekst(body.email, 254),
    organisatie: tekst(body.organisatie, 200),
    rol: tekst(body.rol, 100),
    telefoon: tekst(body.telefoon, 40),
    workshop: aan(body.workshop),
    onderzoeksplan: tekst(body.onderzoeksplan, 10000),
    technische_achtergrond: tekst(body.technische_achtergrond, 5000),
    dieetwensen: tekst(body.dieetwensen, 500),
    bron: tekst(body.bron, 100),
    privacy_akkoord: aan(body.privacy_akkoord),
  };
  const fouten = {};
  if (!d.naam) fouten.naam = 'Vul je naam in.';
  if (!d.email) fouten.email = 'Vul je e-mailadres in.';
  else if (!EMAIL_RE.test(d.email)) fouten.email = 'Vul een geldig e-mailadres in.';
  if (!d.organisatie) fouten.organisatie = 'Vul je organisatie of medium in.';
  if (!d.rol) fouten.rol = 'Kies je rol.';
  else if (!ROLLEN.includes(d.rol)) fouten.rol = 'Kies een rol uit de lijst.';
  if (d.bron && !BRONNEN.includes(d.bron)) fouten.bron = 'Kies een antwoord uit de lijst.';
  if (!d.privacy_akkoord) fouten.privacy_akkoord = 'Ga akkoord met het gebruik van je gegevens om je aan te melden.';
  return { data: d, fouten };
}

async function nocoFetch(nocodb, pad, opties = {}) {
  const res = await fetch(`${nocodb.baseUrl}${pad}`, {
    ...opties,
    headers: { 'xc-token': nocodb.token, 'Content-Type': 'application/json' },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`NocoDB ${res.status} op ${pad.split('?')[0]}: ${body.slice(0, 300)}`);
  }
  return res.json();
}

// Alle rijen van deze editie (alleen de velden die we nodig hebben), met paginering.
async function haalEditieRijen(nocodb, editie) {
  const where = encodeURIComponent(`(${KOLOM.editie},eq,${editie})`);
  const fields = encodeURIComponent([KOLOM.email, KOLOM.expeditie_status, KOLOM.workshop_status].join(','));
  const rijen = [];
  let offset = 0;
  for (let i = 0; i < 100; i++) {
    const d = await nocoFetch(nocodb, `/api/v2/tables/${nocodb.tableId}/records?where=${where}&fields=${fields}&limit=100&offset=${offset}`);
    const lijst = d.list || [];
    rijen.push(...lijst);
    if (!lijst.length || !d.pageInfo || d.pageInfo.isLastPage) break;
    offset += lijst.length;
  }
  return rijen;
}

// Inzendingen één voor één verwerken, zodat twee gelijktijdige aanmeldingen niet allebei de laatste plek krijgen.
// (Werkt binnen één serverproces; de site draait als één container.)
let wachtrij = Promise.resolve();
function serieel(fn) {
  const p = wachtrij.then(fn, fn);
  wachtrij = p.catch(() => {});
  return p;
}

async function verwerkAanmelding(body, { config, nocodb, nu, mail = null }) {
  body = body || {};
  const bevestiging = !!mail;

  // Honeypot: ingevuld door bots. Doe alsof het gelukt is, sla niets op.
  if (tekst(body.website, 500)) {
    console.warn('Aanmelding genegeerd: honeypot ingevuld.');
    return { httpStatus: 200, body: { status: 'aangemeld', workshop: null, bevestiging } };
  }

  const open = isOpen(config, nu);
  if (!open.expeditie_open) return { httpStatus: 403, body: { status: 'gesloten' } };

  const { data, fouten } = valideer(body);
  if (Object.keys(fouten).length) return { httpStatus: 400, body: { status: 'ongeldig', fouten } };

  if (!nocodb) {
    console.error('Aanmelding mislukt: NocoDB is niet geconfigureerd.');
    return { httpStatus: 500, body: { status: 'fout' } };
  }

  const workshopGevraagd = data.workshop && open.workshop_open;
  const editie = config.expeditie.editie;

  try {
    const uitkomst = await serieel(async () => {
      const rijen = await haalEditieRijen(nocodb, editie);
      const email = normEmail(data.email);
      if (rijen.some((r) => normEmail(r[KOLOM.email]) === email)) return { status: 'al_aangemeld' };

      const aangemeld = rijen.filter((r) => r[KOLOM.expeditie_status] === 'aangemeld').length;
      const workshopAangemeld = rijen.filter((r) => r[KOLOM.workshop_status] === 'aangemeld').length;
      const expeditieStatus = aangemeld < config.expeditie.limiet ? 'aangemeld' : 'wachtlijst';
      let workshopStatus = null;
      if (workshopGevraagd) {
        workshopStatus = workshopAangemeld < config.workshop.limiet && expeditieStatus === 'aangemeld' ? 'aangemeld' : 'wachtlijst';
      }

      const record = {
        [KOLOM.naam]: data.naam,
        [KOLOM.email]: data.email,
        [KOLOM.organisatie]: data.organisatie,
        [KOLOM.rol]: data.rol,
        [KOLOM.telefoon]: data.telefoon || null,
        [KOLOM.workshop]: workshopGevraagd,
        [KOLOM.hackathon]: true,
        [KOLOM.onderzoeksplan]: data.onderzoeksplan || null,
        [KOLOM.technische_achtergrond]: data.technische_achtergrond || null,
        [KOLOM.dieetwensen]: data.dieetwensen || null,
        [KOLOM.bron]: data.bron || null,
        [KOLOM.privacy_akkoord]: true,
        [KOLOM.editie]: editie,
        [KOLOM.expeditie_status]: expeditieStatus,
        [KOLOM.workshop_status]: workshopStatus,
      };
      await nocoFetch(nocodb, `/api/v2/tables/${nocodb.tableId}/records`, { method: 'POST', body: JSON.stringify(record) });
      console.log(`Aanmelding ${editie} opgeslagen: expeditie=${expeditieStatus}, workshop=${workshopStatus || '-'}.`);
      return { status: expeditieStatus, workshop: workshopStatus };
    });

    if (uitkomst.status === 'al_aangemeld') return { httpStatus: 200, body: { status: 'al_aangemeld' } };

    // Bevestigingsmail na het opslaan, zonder de bezoeker te laten wachten. Mislukt hij, dan blijft de aanmelding staan.
    if (mail) {
      const rij = { naam: data.naam, email: data.email, expeditie_status: uitkomst.status, workshop_status: uitkomst.workshop, onderzoeksplan: data.onderzoeksplan };
      stuurBevestiging(rij, config, mail)
        .then((id) => console.log(`Bevestigingsmail verstuurd (${uitkomst.status}) ${id}`))
        .catch((err) => console.error('Bevestigingsmail mislukt:', err.message));
    }
    return { httpStatus: 200, body: { status: uitkomst.status, workshop: uitkomst.workshop, bevestiging } };
  } catch (err) {
    console.error('Aanmelding mislukt:', err.message);
    return { httpStatus: 500, body: { status: 'fout' } };
  }
}

module.exports = { verwerkAanmelding, isOpen, valideer, normEmail, KOLOM, ROLLEN, BRONNEN };
