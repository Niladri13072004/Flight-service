"use strict";

module.exports = {
  async up(queryInterface) {
    const now = new Date();
    await queryInterface.bulkInsert('Cities', ['Bengaluru', 'Hubballi'].map(name => ({ name, createdAt: now, updatedAt: now })));
    const [cities] = await queryInterface.sequelize.query("SELECT id, name FROM Cities WHERE name IN ('Bengaluru', 'Hubballi')");
    const ids = Object.fromEntries(cities.map(city => [city.name, city.id]));
    await queryInterface.bulkInsert('Airports', [
      { name: 'Kempegowda International Airport', code: 'BLR', address: 'Bengaluru, Karnataka, India', cityId: ids.Bengaluru, countryCode: 'IN', timeZone: 'Asia/Kolkata', createdAt: now, updatedAt: now },
      { name: 'Hubballi Airport', code: 'HBX', address: 'Hubballi, Karnataka, India', cityId: ids.Hubballi, countryCode: 'IN', timeZone: 'Asia/Kolkata', createdAt: now, updatedAt: now }
    ]);
  },
  async down(queryInterface) {
    await queryInterface.bulkDelete('Airports', { code: ['BLR', 'HBX'] });
    await queryInterface.bulkDelete('Cities', { name: ['Bengaluru', 'Hubballi'] });
  }
};
