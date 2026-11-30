// Bevestigingsmail via de Mailgun HTTP API (geen extra npm-pakket: één fetch-aanroep).
// Staat aan zodra MAILGUN_API_KEY en MAILGUN_DOMAIN zijn gezet; zonder die twee wordt er niets verstuurd
// en belooft het formulier ook geen mail.
//
//   MAILGUN_API_KEY   sending key van het Mailgun-domein (liefst een domain sending key, niet de account-key)
//   MAILGUN_DOMAIN    verzenddomein in Mailgun, bv. email.openstate.eu
//   MAILGUN_BASE_URL  optioneel; standaard de EU-regio https://api.eu.mailgun.net (US: https://api.mailgun.net)
//   MAIL_FROM         optioneel; standaard mail_afzender_naam + contact uit _data/expeditie.json
//                     ("Brechje Huisma <brechje@openstate.eu>")
// Reply-To is altijd het contactadres (brechje@openstate.eu), ook als MAIL_FROM een ander adres is.
// Een afzender @openstate.eu komt goed aan via het Mailgun-domein van Open State (bv. email.openstate.eu):
// de DKIM-handtekening van dat subdomein telt voor openstate.eu (DMARC relaxed alignment).

const { bevestigingsmail } = require('./bevestiging');

// Weergavenaam tussen aanhalingstekens als er tekens in staan die in een e-mailheader iets betekenen.
function adres(naam, email) {
  if (!naam) return email;
  return /[(),.:;<>@\[\]"\\]/.test(naam) ? `"${naam.replace(/["\\]/g, '')}" <${email}>` : `${naam} <${email}>`;
}

function mailInstellingen(env = process.env, config = {}) {
  if (!env.MAILGUN_API_KEY || !env.MAILGUN_DOMAIN) return null;
  return {
    apiKey: env.MAILGUN_API_KEY,
    domain: env.MAILGUN_DOMAIN,
    baseUrl: (env.MAILGUN_BASE_URL || 'https://api.eu.mailgun.net').replace(/\/+$/, ''),
    from: env.MAIL_FROM || (config.contact ? adres(config.mail_afzender_naam, config.contact) : `data/expedities <dataexpedities@${env.MAILGUN_DOMAIN}>`),
  };
}

// rij: { naam, email, expeditie_status, workshop_status, onderzoeksplan }
async function stuurBevestiging(rij, config, mail) {
  const { onderwerp, tekst } = bevestigingsmail(rij, config);
  const body = new URLSearchParams({
    from: mail.from,
    to: rij.email,
    subject: onderwerp,
    text: tekst,
    'h:Reply-To': config.contact,
    'o:tag': config.expeditie.editie,
    'o:tracking': 'no',
  });
  const res = await fetch(`${mail.baseUrl}/v3/${encodeURIComponent(mail.domain)}/messages`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from('api:' + mail.apiKey).toString('base64') },
    body,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const tekstFout = await res.text().catch(() => '');
    throw new Error(`Mailgun ${res.status}: ${tekstFout.slice(0, 200)}`);
  }
  const d = await res.json().catch(() => ({}));
  return d.id || '';
}

module.exports = { mailInstellingen, stuurBevestiging, adres };
