const { google } = require('googleapis');
const { auth } = require('./google');
const { verstuurExportEmail } = require('./mailer');

const SPREADSHEET_ID = '1ygzfQoR19DjWF4-pDYOmT3GT-DkQRNk52S5lBWFuVP0';

const BETALINGSTERMIJNEN = {
  'Cordaan': 30,
  'AMSTA': 30,
  'Thomashuis Lisse': 14,
};

const EMAIL_ADRESSEN = {
  'Cordaan': 'declaratieonderaannemers@cordaan.nl',
  'AMSTA': 'crediteuren@amsta.nl',
};

const MAANDEN = { jan:0, feb:1, mrt:2, apr:3, mei:4, jun:5, jul:6, aug:7, sep:8, okt:9, nov:10, dec:11 };

function parseDutchDate(dateStr, year) {
  if (!dateStr) return null;
  const currentYear = new Date().getFullYear();

  // Saniteer het jaar: 2-cijferig (bijv. 26) → 2026, ontbrekend/ongeldig/< 2000 → huidig jaar
  let safeYear;
  if (year !== undefined && year !== null && !isNaN(year)) {
    safeYear = year < 100 ? 2000 + year : (year < 2000 ? currentYear : year);
  } else {
    safeYear = currentYear;
  }

  // Formaat: "15-feb", "4-mrt" (Google Sheets korte maandnaam)
  const kortMatch = dateStr.match(/^(\d{1,2})-([a-z]{3})$/i);
  if (kortMatch) {
    const day = parseInt(kortMatch[1], 10);
    const month = MAANDEN[kortMatch[2].toLowerCase()];
    if (month === undefined) return null;
    return new Date(safeYear, month, day);
  }

  const parts = dateStr.split('-');

  // Formaat: DD-MM (geen jaar)
  if (parts.length === 2) {
    const day = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10) - 1;
    if (!isNaN(day) && !isNaN(month)) return new Date(safeYear, month, day);
  }

  // Formaat: DD-MM-YYYY of DD-MM-YY
  if (parts.length === 3) {
    const day = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10) - 1;
    let yr = parseInt(parts[2], 10);
    if (isNaN(yr) || yr < 2000) {
      yr = (yr >= 0 && yr < 100) ? 2000 + yr : safeYear;
    }
    if (!isNaN(day) && !isNaN(month)) return new Date(yr, month, day);
  }

  return null;
}

function formatDutchDate(date) {
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  return `${day}-${month}-${year}`;
}

async function getOpenstaandeFacturen({ debug = false } = {}) {
  const authClient = await auth.getClient();
  const sheets = google.sheets({ version: 'v4', auth: authClient });

  const ranges = ['Q1 Verkoop!A:N', 'Q2 Verkoop!A:N', 'Q3 Verkoop!A:N', 'Q4 Verkoop!A:N'];
  const response = await sheets.spreadsheets.values.batchGet({ spreadsheetId: SPREADSHEET_ID, ranges });

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const resultaat = [];
  const debugRijen = [];
  const valueRanges = response.data.valueRanges || [];

  valueRanges.forEach((vr, sheetIndex) => {
    const rows = vr.values || [];
    const headers = (rows[0] || []).map(h => String(h || '').trim().toLowerCase());
    const detectedBetaaldIdx = headers.findIndex(h => h === 'betaald' || h.includes('betaald'));
    const betaaldIdx = detectedBetaaldIdx !== -1 ? detectedBetaaldIdx : 10;

    // Sla header-rij over
    rows.slice(1).forEach((row, rowIndex) => {
      const datumStr = row[0];
      const factuurnummer = row[1];
      const klant_naam = row[3];
      const betaald = row[betaaldIdx];

      if (debug) {
        debugRijen.push({
          sheet: `Q${sheetIndex + 1} Verkoop`,
          rij: rowIndex + 2,
          betaaldKolomIndex: betaaldIdx,
          datumRaw: datumStr,
          factuurnummer: factuurnummer || '(leeg)',
          klant: klant_naam || '(leeg)',
          betaald: betaald !== undefined && betaald !== '' ? betaald : '(onbetaald)',
        });
      }

      const betaaldStr = (betaald !== undefined && betaald !== null) ? String(betaald).trim() : '';
      if (betaaldStr !== '') return; // al betaald

      const omschrijving = row[2];
      const bedrag = row[4];

      if (!datumStr || !factuurnummer || !klant_naam) return;

      // Strip alle punten (duizendtal-separatoren zoals "2.026.020" → "2026020") en zoek 4-cijferig jaar
      const fnStripped = String(factuurnummer).replace(/\./g, '');
      const jaarMatch = fnStripped.match(/^(20\d{2})/);
      const jaar = jaarMatch ? parseInt(jaarMatch[1], 10) : new Date().getFullYear();
      const factuurDatum = parseDutchDate(datumStr, jaar);
      if (!factuurDatum) {
        console.error(`[aanmaning] Kon datum niet parsen: "${datumStr}" (rij ${rowIndex + 2}, Q${sheetIndex + 1} Verkoop)`);
        return;
      }

      const termijnDagen = BETALINGSTERMIJNEN[klant_naam] ?? 30;
      const vervalDatum = new Date(factuurDatum);
      vervalDatum.setDate(vervalDatum.getDate() + termijnDagen);

      const dagenTeLaat = Math.floor((today - vervalDatum) / (1000 * 60 * 60 * 24));
      if (dagenTeLaat <= 0) return;

      resultaat.push({
        factuurnummer,
        klant_naam,
        bedrag: bedrag || '0',
        omschrijving: omschrijving || 'Muziekdagbesteding',
        datumFactuur: datumStr,
        vervalDatumStr: formatDutchDate(vervalDatum),
        dagenTeLaat,
        heeftEmail: klant_naam in EMAIL_ADRESSEN,
      });
    });
  });

  if (debug) return { debugRijen };
  return resultaat;
}

async function stuurAanmaning(payload) {
  const { factuurnummer, klant_naam, bedrag, omschrijving, datumFactuur, vervalDatumStr } = payload;

  const toEmail = EMAIL_ADRESSEN[klant_naam];
  if (!toEmail) {
    throw new Error(`Geen e-mailadres beschikbaar voor ${klant_naam}`);
  }

  const subject = `Betalingsherinnering factuur ${factuurnummer}`;

  const body = `Beste financiële administratie,

Hierbij sturen wij u vriendelijk een betalingsherinnering voor onderstaande factuur, welke inmiddels de betalingstermijn heeft overschreden.

Factuurnummer : ${factuurnummer}
Datum         : ${datumFactuur}
Omschrijving  : ${omschrijving}
Factuurbedrag : € ${bedrag}
Vervaldatum   : ${vervalDatumStr}

Wij verzoeken u vriendelijk het openstaande bedrag zo spoedig mogelijk over te maken op rekeningnummer NL17 INGB 0004 6400 97 ten name van VOF Wimpie & de Domino's, onder vermelding van het bovenstaande factuurnummer.

Indien u reeds betaald heeft of er sprake is van een misverstand, dan vernemen wij dit graag.

Met vriendelijke groet,
Ronald van Holst / Auck Boersma
VOF Wimpie & de Domino's
Tel: 06-28143815`;

  await verstuurExportEmail(toEmail, 'auckboersma@gmail.com', subject, body, null, null);
  return { success: true, message: 'Aanmaning verstuurd.' };
}

module.exports = { getOpenstaandeFacturen, stuurAanmaning };
