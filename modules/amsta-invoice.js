import { fetchInvoiceNumber } from './api.js';
import { getDisplayMonth, createInvoiceDocDefinition } from './utils.js';

function formatEuro(amount) {
    return `€ ${amount.toFixed(2).replace('.', ',')}`;
}

export function buildAmstaInvoiceData(data, monthStr, yearStr) {
    // 1. Filter uitsluitend op AMSTA cliënten
    const amstaData = data.filter(d => d.organisatie && d.organisatie.trim().toLowerCase() === 'amsta');

    if (amstaData.length === 0) {
        return null;
    }

    // 2. Groepeer per deelnemer
    const participants = {};
    amstaData.forEach(row => {
        const name = (row.naam || '').trim();
        if (!name) return;

        if (!participants[name]) {
            const cleanTarief = String(row.tarief || '').replace(/[^0-9,.-]/g, '').replace(',', '.');
            const cleanVervoerTarief = String(row.vervoerTarief ?? '').replace(/[^0-9,.-]/g, '').replace(',', '.');
            participants[name] = {
                naam: name,
                dagen: 0,
                datums: new Set(),
                // Verdubbel het dagdeel-tarief uit de sheet naar een dagtarief
                tarief: (parseFloat(cleanTarief) || 0) * 2,
                // Vervoerstarief uit de sheet geldt per aanwezige dag
                vervoerTarief: parseFloat(cleanVervoerTarief) || 0
            };
        }
        participants[name].dagen += 1;

        // Datum verzamelen (dag ophalen uit YYYY-MM-DD)
        const day = parseInt(row.datum.split('-')[2], 10);
        if (!isNaN(day)) {
            participants[name].datums.add(day);
        }
    });

    const displayMonth = getDisplayMonth(monthStr);
    const sortedNames = Object.keys(participants).sort();

    // 3. Tabel Body opbouwen
    const tableBody = [
        [
            { text: 'Omschrijving', style: 'tableHeader' },
            { text: 'Aantal dagen', style: 'tableHeader' },
            { text: 'Tarief', style: 'tableHeader' },
            { text: 'Totaal', style: 'tableHeader' }
        ]
    ];

    let subTotalCare = 0;
    let subTotalTransport = 0;

    // --- BLOK 1: Zorgverlening ---
    sortedNames.forEach(name => {
        const p = participants[name];
        const totalCare = p.dagen * p.tarief;
        subTotalCare += totalCare;

        // Formatteer naar "4, 11, 18 en 25"
        const uniqueDays = [...p.datums].sort((a, b) => a - b);
        const daysString = uniqueDays.join(', ').replace(/, ([^,]*)$/, ' en $1');
        const presenceText = `Aanwezige data: ${daysString} ${displayMonth}`;

        tableBody.push([
            `Zorgverlening AMSTA - ${p.naam} in ${displayMonth} ${yearStr}`,
            p.dagen.toString(),
            formatEuro(p.tarief),
            formatEuro(totalCare)
        ]);

        // Toelichting rij
        tableBody.push([
            { text: presenceText, colSpan: 4, italics: true, fontSize: 10, color: '#555555', margin: [0, 0, 0, 5] },
            {}, {}, {}
        ]);
    });

    // --- BLOK 2: Vervoerskosten ---
    const transportParticipants = sortedNames
        .map(name => participants[name])
        .filter(p => p.vervoerTarief > 0 && p.dagen > 0);

    if (transportParticipants.length > 0) {
        tableBody.push([
            { text: 'Subtotaal Zorgverlening', style: 'tableHeader', colSpan: 3, alignment: 'right', italics: true },
            {}, {},
            { text: formatEuro(subTotalCare), style: 'tableHeader', italics: true }
        ]);

        // Lege rij voor scheiding
        tableBody.push([
            { text: '', colSpan: 4, border: [false, false, false, false], margin: [0, 5, 0, 5] },
            {}, {}, {}
        ]);

        // Header voor vervoer
        tableBody.push([
            { text: 'Vervoerskosten', style: 'tableHeader', colSpan: 4, fillColor: '#f2f2f2' },
            {}, {}, {}
        ]);

        transportParticipants.forEach(p => {
            const totalTransport = p.dagen * p.vervoerTarief;
            subTotalTransport += totalTransport;

            tableBody.push([
                `Bijdrage vervoerskosten - ${p.naam} in ${displayMonth} ${yearStr}`,
                p.dagen.toString(),
                formatEuro(p.vervoerTarief),
                formatEuro(totalTransport)
            ]);
        });

        // Subtotaal Vervoer
        tableBody.push([
            { text: 'Subtotaal Vervoerskosten', style: 'tableHeader', colSpan: 3, alignment: 'right', italics: true },
            {}, {},
            { text: formatEuro(subTotalTransport), style: 'tableHeader', italics: true }
        ]);
    }

    // --- BLOK 3: Eindtotaal ---
    subTotalCare = Math.round(subTotalCare * 100) / 100;
    subTotalTransport = Math.round(subTotalTransport * 100) / 100;
    const grandTotal = Math.round((subTotalCare + subTotalTransport) * 100) / 100;

    tableBody.push([
        { text: 'Totaal te voldoen', style: 'tableHeader', colSpan: 3, alignment: 'right', fontSize: 11 },
        {}, {},
        { text: formatEuro(grandTotal), style: 'tableHeader', fontSize: 11 }
    ]);

    return { tableBody, subTotalCare, subTotalTransport, grandTotal, displayMonth };
}

export async function generateAmstaInvoicePDF(data, monthStr, yearStr) {
    const invoiceData = buildAmstaInvoiceData(data, monthStr, yearStr);

    if (!invoiceData) {
        alert(`Geen registraties gevonden voor AMSTA in de geselecteerde maand.`);
        return;
    }

    const { tableBody, grandTotal, displayMonth } = invoiceData;

    // 4. Factuurnummer ophalen en wegschrijven in Inkoop/Verkoop
    const omschrijving = `Factuur AMSTA ${displayMonth} ${yearStr}`;
    const invoiceNumber = await fetchInvoiceNumber('AMSTA', grandTotal, omschrijving);

    // 5. PDF genereren met centrale styling
    const docDefinition = createInvoiceDocDefinition({
        invoiceNumber: invoiceNumber,
        recipientText: "Stichting Amsta\nT.a.v. afd. Crediteuren\nJan Bongastraat 5\n1067 HZ Amsterdam",
        betreftText: omschrijving,
        tableBody: tableBody,
        footerText: "Betalingswijze: per bank IBAN NL81 BUNQ 2154 5934 53 tnv VOF Wimpie & de Domino's te Almere, ovv factuurnummer.\nBetalingstermijn: binnen 30 dagen.\nZorgvrijstelling: deze prestatie is vrijgesteld van BTW (artikel 11, lid 1, onderdeel g, Wet OB)."
    });

    pdfMake.createPdf(docDefinition).download(`Factuur_${invoiceNumber}_AMSTA_${monthStr}_${yearStr}.pdf`);
}