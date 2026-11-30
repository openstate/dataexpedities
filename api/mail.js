// Bevestigingsmail via de Mailgun HTTP API (geen extra npm-pakket: één fetch-aanroep).
// Staat aan zodra MAILGUN_API_KEY en MAILGUN_DOMAIN zijn gezet; zonder die twee wordt er niets verstuurd
// en belooft het formulier ook geen mail.
//
//   MAILGUN_API_KEY   sending key van het Mailgun-domein (liefst een domain sending key, niet de account-key)
//   MAILGUN_DOMAIN    verzenddomein in Mailgun, bv. email.openstate.eu
//   MAILGUN_BASE_URL  optioneel; standaard de EU-regio https://api.eu.mailgun.net (US: https://api.mailgun.net)
//   MAIL_FROM         optioneel; standaard "data/expedities <dataexpedities@MAILGUN_DOMAIN>"
// Reply-To is het contactadres uit _data/expeditie.json, zodat antwoorden en afmeldingen daar aankomen.

const { bevestigingsmail } = require('./bevestiging');

function mailInstellingen(env = process.env) {
  if (!env.MAILGUN_API_KEY || !env.MAILGUN_DOMAIN) return null;
  return {
    apiKey: env.MAILGUN_API_KEY,
    domain: env.MAILGUN_DOMAIN,
    baseUrl: (env.MAILGUN_BASE_URL || 'https://api.eu.mailgun.net').replace(/\/+$/, ''),
    from: env.MAIL_FROM || `data/expedities <dataexpedities@${env.MAILGUN_DOMAIN}>`,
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

module.exports = { mailInstellingen, stuurBevestiging };
