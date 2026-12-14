// Bevestigingsmail via de SendGrid v3 Mail Send API (geen extra npm-pakket: één fetch-aanroep).
// Staat aan zodra SENDGRID_API_KEY is gezet; zonder sleutel wordt er niets verstuurd en belooft het
// formulier ook geen mail.
//
//   SENDGRID_API_KEY   API-sleutel met alleen het recht "Mail Send"
//   SENDGRID_BASE_URL  optioneel; standaard https://api.sendgrid.com (EU-subuser: https://api.eu.sendgrid.com)
//   MAIL_FROM          optioneel; "Naam <adres>" of alleen een adres. Standaard mail_afzender_naam + contact
//                      uit _data/expeditie.json ("Brechje Huisma <brechje@openstate.eu>")
// Reply-To is altijd het contactadres (brechje@openstate.eu), ook als MAIL_FROM een ander adres is.
// SendGrid verstuurt alleen vanaf een geverifieerde afzender: het domein openstate.eu moet in SendGrid
// geauthenticeerd zijn (Domain Authentication), of het adres als Single Sender zijn bevestigd.

const { bevestigingsmail } = require('./bevestiging');

// "Naam <adres>" of "adres" -> { email, name? }
function parseAdres(tekst) {
  const m = /^\s*"?([^"<]*?)"?\s*<\s*([^>\s]+)\s*>\s*$/.exec(tekst || '');
  if (m) return m[1] ? { email: m[2], name: m[1] } : { email: m[2] };
  return { email: String(tekst || '').trim() };
}

function mailInstellingen(env = process.env, config = {}) {
  if (!env.SENDGRID_API_KEY) return null;
  const from = env.MAIL_FROM
    ? parseAdres(env.MAIL_FROM)
    : config.mail_afzender_naam
      ? { email: config.contact, name: config.mail_afzender_naam }
      : { email: config.contact };
  return {
    apiKey: env.SENDGRID_API_KEY,
    baseUrl: (env.SENDGRID_BASE_URL || 'https://api.sendgrid.com').replace(/\/+$/, ''),
    from,
  };
}

function afzenderTekst(from) {
  return from.name ? `${from.name} <${from.email}>` : from.email;
}

// rij: { naam, email, expeditie_status, workshop_status, onderzoeksplan }
async function stuurBevestiging(rij, config, mail) {
  const { onderwerp, tekst } = bevestigingsmail(rij, config);
  const res = await fetch(`${mail.baseUrl}/v3/mail/send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${mail.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      personalizations: [{ to: [{ email: rij.email }] }],
      from: mail.from,
      reply_to: { email: config.contact },
      subject: onderwerp,
      content: [{ type: 'text/plain', value: tekst }],
      categories: [config.expeditie.editie],
      tracking_settings: {
        click_tracking: { enable: false, enable_text: false },
        open_tracking: { enable: false },
      },
    }),
    signal: AbortSignal.timeout(15000),
  });
  // SendGrid antwoordt 202 Accepted zonder body; het bericht-ID staat in de header X-Message-Id.
  if (!res.ok) {
    const fout = await res.text().catch(() => '');
    throw new Error(`SendGrid ${res.status}: ${fout.slice(0, 300)}`);
  }
  return res.headers.get('x-message-id') || '';
}

module.exports = { mailInstellingen, stuurBevestiging, parseAdres, afzenderTekst };
