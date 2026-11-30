// Bevestigingsmail via de Mailgun HTTP API (geen extra npm-pakket: één fetch-aanroep).
// Staat aan zodra MAILGUN_API_KEY en MAILGUN_DOMAIN zijn gezet; zonder die twee wordt er niets verstuurd
// en belooft het formulier ook geen mail.
//
//   MAILGUN_API_KEY   sending key van het Mailgun-domein (liefst een domain sending key, niet de account-key)
//   MAILGUN_DOMAIN    verzenddomein in Mailgun, bv. email.openstate.eu
//   MAILGUN_BASE_URL  optioneel; standaard de EU-regio https://api.eu.mailgun.net (US: https://api.mailgun.net)
//   MAIL_FROM         optioneel; standaard mail_afzender_naam + contact_inhoud uit _data/expeditie.json
//                     ("Jan van der Burgt <jan@casus.org>")
// Reply-To is altijd contact_inhoud (jan@casus.org), ook als MAIL_FROM een ander adres is.
// Let op: een afzender @casus.org komt alleen goed aan als dat domein (of een subdomein ervan) in Mailgun is
// geverifieerd met eigen SPF/DKIM; casus.org heeft DMARC p=quarantine.

const { bevestigingsmail } = require('./bevestiging');

function mailInstellingen(env = process.env, config = {}) {
  if (!env.MAILGUN_API_KEY || !env.MAILGUN_DOMAIN) return null;
  return {
    apiKey: env.MAILGUN_API_KEY,
    domain: env.MAILGUN_DOMAIN,
    baseUrl: (env.MAILGUN_BASE_URL || 'https://api.eu.mailgun.net').replace(/\/+$/, ''),
    from: env.MAIL_FROM || (config.contact_inhoud ? `${config.mail_afzender_naam || 'data/expedities'} <${config.contact_inhoud}>` : `data/expedities <dataexpedities@${env.MAILGUN_DOMAIN}>`),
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
    'h:Reply-To': config.contact_inhoud || config.contact,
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

module.exports = { mailInstellingen, stuurBevestiging };
