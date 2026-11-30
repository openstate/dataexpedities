// Tekst van de bevestigingsmail voor expeditie 2 (onderwerp en platte tekst). Verzonden door api/mail.js
// via de Mailgun HTTP API, zodra MAILGUN_API_KEY en MAILGUN_DOMAIN zijn gezet.

function bevestigingsmail(rij, config) {
  const e = config.expeditie;
  const w = config.workshop;
  const o = config.onderzoeksplan;
  const contact = config.contact;
  const vragen =
    `Vragen over AI en datajournalistiek kun je altijd mailen naar ${config.contact_inhoud}. ` +
    `Voor organisatorische vragen kun je terecht bij ${contact}.`;
  const afsluiting = `Met vriendelijke groet,\n${config.mail_ondertekening}\nNamens Momus Media, Open State Foundation en het CBS`;

  if (rij.expeditie_status === 'wachtlijst') {
    return {
      onderwerp: `Je staat op de wachtlijst voor de data/expeditie op ${e.dag_maand}`,
      tekst: [
        `Hoi ${rij.naam},`,
        `De data/expeditie op ${e.datum_kort} zit vol. Je staat op de wachtlijst en we mailen je zodra er een plek vrijkomt.`,
        vragen,
        afsluiting,
      ].join('\n\n'),
    };
  }

  const alineas = [
    `Hoi ${rij.naam},`,
    `Je bent aangemeld voor de tweede data/expeditie op ${e.datum_tekst} bij het CBS, ${e.adres.replace(', ', ' in ')}. ` +
      `Inloop vanaf ${e.inloop}, we starten om ${e.start} en sluiten af met een borrel tot ${e.eind}.`,
  ];
  if (rij.workshop_status === 'aangemeld') {
    alineas.push(
      `Je bent ook aangemeld voor de workshop ${w.naam} op ${w.datum_kort}, ${w.start}-${w.eind}, bij ${w.locatie}, ` +
        `${w.adres.split(',')[0]} in ${w.plaats}. De workshop wordt gegeven door datajournalisten Jan en Jeremy.`
    );
  } else if (rij.workshop_status === 'wachtlijst') {
    alineas.push('De workshop zit vol. Je staat op de wachtlijst en we mailen je als er een plek vrijkomt.');
  }
  if (rij.onderzoeksplan) {
    alineas.push('We hebben je onderzoeksplan ontvangen. Een CBS-expert reageert er vóór de expeditie op.');
  } else {
    alineas.push(`Heb je een onderzoeksidee? Mail je plan vóór ${o.deadline_kort} naar ${contact}, dan reageert een CBS-expert er vooraf op.`);
  }
  alineas.push(
    `In januari sturen we je het programma en de praktische informatie. Kun je toch niet, laat het ons dan zo snel mogelijk weten via ${contact}. ` +
      'Dan geven we je plek aan iemand op de wachtlijst.'
  );
  alineas.push(vragen);
  alineas.push(afsluiting);

  return { onderwerp: `Je aanmelding voor de data/expeditie op ${e.dag_maand}`, tekst: alineas.join('\n\n') };
}

module.exports = { bevestigingsmail };
