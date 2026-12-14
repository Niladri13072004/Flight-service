'use strict';

// Convert local midnight to UTC using the zone's offset on that date, including DST.
function localTime(date, timeZone, time = '00:00') {
    const target = Date.parse(`${date}T${time}:00Z`);
    const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    });
    let instant = target;
    for (let i = 0; i < 3; i++) {
        const p = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(part => [part.type, part.value]));
        const represented = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
        const adjusted = instant + target - represented;
        if (adjusted === instant) break;
        instant = adjusted;
    }
    return new Date(instant);
}

function zonedDay(date, timeZone) {
    const next = new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
    return [localTime(date, timeZone), localTime(next, timeZone)];
}
module.exports = { localTime, zonedDay };
