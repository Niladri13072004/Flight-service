const PDFDocument = require('pdfkit');
const bwip = require('bwip-js');
const { paymentTotal } = require('./itinerary');

const blue = '#445FF0';
const ink = '#17233F';
const muted = '#56617A';
const cabinNames = { F: 'First', B: 'Business', W: 'Premium economy', E: 'Economy' };

async function flightDetails(flights) {
    const { Airport, Airline } = require('../models');
    const codes = flights.flatMap(f => [f.departureAirportId, f.arrivalAirportId]);
    const airports = Airport ? await Airport.findAll({
        where: { code: codes }, include: [{ association: 'City', attributes: ['name'] }]
    }) : [];
    const airlines = await Airline.findAll({ where: { id: flights.map(f => f.airlineId) } });
    return flights.map(flight => ({
        flight,
        from: airports.find(a => a.code === flight.departureAirportId),
        to: airports.find(a => a.code === flight.arrivalAirportId),
        airline: airlines.find(a => a.id === flight.airlineId)?.name || 'SkyRoute'
    }));
}

function localTime(date, airport) {
    const options = { timeZone: airport?.timeZone || 'UTC' };
    return {
        date: date.toLocaleDateString('en-US', { ...options, month: 'short', day: 'numeric', year: 'numeric' }),
        time: date.toLocaleTimeString('en-US', { ...options, hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })
    };
}

function drawTicket(pdf, booking, details, passenger, seat, barcode, reference) {
    const { flight, from, to, airline } = details;
    const departure = localTime(flight.departureTime, from);
    const arrival = flight.arrivalTime && localTime(flight.arrivalTime, to);
    const cabin = cabinNames[flight.cabinClass] || 'Standard';
    const name = passenger ? passenger.firstName + ' ' + passenger.lastName : booking.noOfSeats + (booking.noOfSeats === 1 ? ' traveller' : ' travellers');
    function text(value, x, y, width, size, color = ink, bold = false, align = 'left') {
        pdf.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color);
        if (value === name && pdf.widthOfString(value) > width) {
            pdf.fontSize(10).text(value, x, y, { width, height: 24, ellipsis: true, align });
            return;
        }
        const scale = Math.min(1, width / pdf.widthOfString(value));
        pdf.save().translate(x, y).scale(scale, 1);
        pdf.text(value, 0, 0, { width: width / scale + 0.1, align, lineBreak: false });
        pdf.restore();
    }
    const rule = (x, y, end) => pdf.moveTo(x, y).lineTo(end, y).strokeColor('#DDE2EF').lineWidth(1).stroke();
    pdf.rect(0, 0, 720, 330).fill('#E6EAFF');
    pdf.roundedRect(22, 25, 676, 286, 22).fill('#CFD5F0');
    pdf.roundedRect(22, 20, 676, 286, 22).fill('white');
    pdf.save().roundedRect(22, 20, 676, 286, 22).clip().rect(22, 20, 676, 58).fill(blue).restore();
    pdf.dash(5, { space: 5 }).moveTo(453, 20).lineTo(453, 306).strokeColor('#BCC7F3').stroke().undash();
    pdf.font('Helvetica-Bold').fontSize(17).fillColor('white')
        .text('FLIGHT TICKET', 35, 40, { width: 405, align: 'center', characterSpacing: 3, lineBreak: false });
    text(airline, 467, 42, 217, 14, 'white', true, 'center');

    pdf.save().translate(193, 105).fillColor('#D5DCFF')
        .path('M0 18 L13 18 L5 4 L12 4 L29 18 L55 18 Q65 18 69 24 L30 24 L13 39 L6 39 L14 24 L0 24 L-6 13 L-1 13 Z').fill()
        .restore();
    pdf.moveTo(182, 160).lineTo(269, 160).strokeColor(ink).stroke();
    pdf.polygon([269, 156], [276, 160], [269, 164]).fill(ink);
    for (const [x, title, code, airport, time] of [
        [48, 'FROM', flight.departureAirportId, from, departure],
        [292, 'TO', flight.arrivalAirportId, to, arrival]
    ]) {
        text(title, x, 96, 125, 10, muted);
        text(code, x, 112, 130, 34, blue, true);
        text((airport?.City?.name || airport?.name || code).toUpperCase(), x, 151, 136, 12, blue, true);
        text(time?.date || 'Arrival pending', x, 177, 140, 12);
        if (time) text(time.time, x, 194, 140, 11);
    }
    rule(48, 218, 427);
    for (const [x, width, label, value] of [
        [48, 135, 'Passenger', name], [196, 87, 'Flight', flight.flightNumber],
        [295, 70, 'Booking', '#' + booking.id], [377, 50, 'Seat', seat || 'TBA']
    ]) {
        text(label, x, 233, width, 10, muted);
        text(value, x, 249, width, 13, blue, true);
    }
    text('Confirmed   /   Trip total INR ' + paymentTotal(booking).toLocaleString('en-IN'), 48, 281, 375, 10, muted);

    text('Passenger', 475, 98, 120, 11, muted);
    text('Class', 600, 98, 76, 11, muted, false, 'right');
    text(name, 475, 115, 119, 13, blue, true);
    text(cabin, 600, 115, 76, 12, blue, true, 'right');
    rule(475, 138, 676);
    text('Date', 475, 151, 83, 10, muted);
    text('Departure', 565, 151, 111, 10, muted, false, 'right');
    text(departure.date, 475, 166, 86, 11, blue, true);
    text(departure.time, 565, 166, 111, 11, blue, true, 'right');
    rule(475, 187, 676);
    pdf.image(barcode, 475, 201, { width: 201, height: 62 });
    text(reference, 475, 271, 201, 10, ink, true, 'center');
    text('Check in with your airline before departure', 25, 315, 670, 9, muted, false, 'center');
}

async function ticketPdf(booking, flights) {
    const details = await flightDetails(flights);
    const passengers = booking.journey?.passengers || [null];
    const pdf = new PDFDocument({ autoFirstPage: false, margin: 0, size: [720, 330],
        info: { Title: 'Flight ticket - Booking ' + booking.id } });
    const chunks = [];
    const result = new Promise((resolve, reject) => {
        pdf.on('data', chunk => chunks.push(chunk));
        pdf.on('error', reject);
        pdf.on('end', () => resolve(Buffer.concat(chunks)));
    });
    for (const [leg, detail] of details.entries()) {
        for (const [index, passenger] of passengers.entries()) {
            const reference = [booking.id, leg + 1, index + 1].join('-');
            const barcode = await bwip.toBuffer({ bcid: 'code128', text: reference, scale: 3, height: 12, paddingwidth: 10 });
            pdf.addPage();
            drawTicket(pdf, booking, detail, passenger, booking.journey?.seats?.[leg]?.[index], barcode, reference);
        }
    }
    pdf.end();
    return result;
}

module.exports = { ticketPdf };
