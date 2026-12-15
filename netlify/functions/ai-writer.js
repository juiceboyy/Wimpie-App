exports.handler = async function(event, context) {
  const HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'OPTIONS, POST',
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: HEADERS, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers: HEADERS, body: 'Method Not Allowed' };
  }

  try {
    const payload = JSON.parse(event.body);
    const { naam, historie } = payload;
    const steekwoorden = (payload.steekwoorden || '').trim().replace(/\s+/g, ' ');
    const cleanedHistorie = (historie || '').trim().replace(/\s+/g, ' ');

    if (!steekwoorden) {
      return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Geen steekwoorden meegegeven.' }) };
    }

    const systemInstruction = `Je bent een professionele, eerlijke en objectieve begeleider bij VOF Wimpie & de Domino's (een dagbesteding).
Jouw taak is het schrijven van een beknopte, to-the-point dagrapportage (memo van maximaal 2 tot 3 korte zinnen) in het Nederlands en in de ik-vorm over een deelnemer.

Richtlijnen:
1. Schrijf uitsluitend in het Nederlands. Vertaal eventuele Engelse termen of namen niet, maar houd de voertaal strikt Nederlands.
2. Schrijf in de ik-vorm (bijv. "We hebben...", "Ik merkte...", "Ik zag...").
3. Geen overbodige introducties, opsmuk of loze afsluiters; ga direct naar de feiten en observaties.
4. Blijf strikt trouw aan de feiten en de lading van de meegegeven steekwoorden. Houd de toon objectief, respectvol en professioneel voor de rapportage aan de wettelijk vertegenwoordiger.
5. Verbloem niets en draai kritiek, weerstand, onrust, gebrek aan inzet of een lastige dag NOOIT om naar iets positiefs. Benoem knelpunten of een mindere dag helder, concreet en zonder oordeel. Voeg geen geforceerde positieve draai of hoopvolle afsluiting toe (zoals "toch een fijne sessie" of "mooi om te zien") als de steekwoorden daar geen aanleiding toe geven.
6. Gebruik eerdere verslagen (indien meegegeven) alleen voor context en continuïteit, niet om de toon van vandaag te verzachten of positiever te maken.
7. Gebruik gewone interpunctie en geen gedachtestreepjes (em-dashes).
8. Lever uitsluitend de pure tekst van het nieuwe verslag op, zonder aanhalingstekens eromheen, en zonder inleidingen, labels of toelichtingen.

Voorbeelden van de gewenste schrijfstijl (Few-Shot):
Voorbeeld 1 (positief):
- Input steekwoorden: gitaar, vrolijk, meezingen
- Output verslag: [Naam] kwam vrolijk binnen. We hebben samen gitaar gespeeld en ik zag dat [Naam] enthousiast meezong.

Voorbeeld 2 (kritisch / lastige dag):
- Input steekwoorden: chagrijnig, wilde niet meedoen, snel geïrriteerd naar anderen, apart gezet
- Output verslag: [Naam] kwam chagrijnig binnen en wilde niet meedoen. Ik merkte dat [Naam] snel geïrriteerd reageerde op anderen, daarom heb ik [Naam] apart gezet.

Voorbeeld 3 (aandachtspunt):
- Input steekwoorden: te laat, weinig concentratie, liep steeds weg
- Output verslag: [Naam] was vandaag te laat en had weinig concentratie. Ik zag dat [Naam] steeds wegliep tijdens de activiteit.`;

    const userPrompt = `Deelnemer: ${naam}

Eerdere verslagen ter referentie voor toon en continuïteit:
${cleanedHistorie || 'Geen eerdere verslagen.'}

Nieuwe steekwoorden voor vandaag:
${steekwoorden}

Schrijf nu het nieuwe verslag:`;

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('GEMINI_API_KEY is niet ingesteld.');

    const url = 'https://generativelanguage.googleapis.com/v1/interactions';

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
        'Api-Revision': '2026-05-20',
      },
      body: JSON.stringify({
        model: 'gemini-4-hydrogen',
        system_instruction: systemInstruction,
        input: userPrompt,
        store: false,
        generation_config: {
          thinking_level: 'low',
        },
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      console.error('Gemini API Error:', errText);
      throw new Error('Fout bij aanroepen Gemini API.');
    }

    const data = await response.json();
    const generatedText = (data.steps || [])
      .filter((step) => step.type === 'model_output')
      .flatMap((step) => step.content || [])
      .filter((part) => part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join('')
      .trim();

    if (!generatedText) {
      throw new Error('Geen tekst ontvangen van de Gemini API.');
    }

    return { statusCode: 200, headers: HEADERS, body: JSON.stringify({ verbeterdVerslag: generatedText }) };

  } catch (error) {
    console.error('AI Writer Error:', error);
    return { statusCode: 500, headers: HEADERS, body: JSON.stringify({ error: error.message || 'Server error in AI writer' }) };
  }
};
