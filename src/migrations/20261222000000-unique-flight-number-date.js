'use strict';

module.exports = {
    async up(queryInterface) {
        if (queryInterface.sequelize.getDialect() !== 'mysql') {
            throw new Error('Flight number/date uniqueness requires MySQL');
        }
        const [duplicates] = await queryInterface.sequelize.query(
            'SELECT COUNT(*) AS count FROM (SELECT flightNumber, DATE(departureTime) AS departureDate ' +
            'FROM Flights GROUP BY flightNumber, DATE(departureTime) HAVING COUNT(*) > 1) AS duplicateFlights'
        );
        if (Number(duplicates[0].count)) {
            throw new Error('Duplicate flight numbers on the same UTC departure date must be resolved before migrating');
        }
        await queryInterface.sequelize.query(
            'ALTER TABLE Flights ADD COLUMN departureDateUTC DATE GENERATED ALWAYS AS (DATE(departureTime)) STORED, ' +
            'ADD UNIQUE INDEX flights_number_departure_date_unique (flightNumber, departureDateUTC)'
        );
    },
    async down(queryInterface) {
        await queryInterface.sequelize.query(
            'ALTER TABLE Flights DROP INDEX flights_number_departure_date_unique, DROP COLUMN departureDateUTC'
        );
    }
};
