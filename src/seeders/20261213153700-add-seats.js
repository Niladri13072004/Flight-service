'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up (queryInterface, Sequelize) {
    /**
     * Add seed commands here.
     *
     * Example:
     * await queryInterface.bulkInsert('People', [{
     *   name: 'John Doe',
     *   isBetaMember: false
     * }], {});
    */
    const [airplanes] = await queryInterface.sequelize.query("SELECT id FROM Airplanes WHERE modelNumber = 'airbus340' ORDER BY id LIMIT 1");
    if (!airplanes.length) throw new Error('Seed airplanes before seats');
    const airplaneId = airplanes[0].id;
    await queryInterface.bulkInsert('Seats',[
      {
        airplaneId,
        row:1,
        col:'A',
        createdAt:new Date(),
        updatedAt: new Date()
      },
      {
        airplaneId,
        row:1,
        col:'B',
        createdAt:new Date(),
        updatedAt: new Date()
      },
      {
        airplaneId,
        row:1,
        col:'C',
        createdAt:new Date(),
        updatedAt: new Date()
      },
      {
        airplaneId,
        row:1,
        col:'D',
        createdAt:new Date(),
        updatedAt: new Date()
      },
      {
        airplaneId,
        row:1,
        col:'E',
        createdAt:new Date(),
        updatedAt: new Date()
      },
      {
        airplaneId,
        row:1,
        col:'F',
        createdAt:new Date(),
        updatedAt: new Date()
      },
      {
        airplaneId,
        row:2,
        col:'A',
        createdAt:new Date(),
        updatedAt: new Date()
      },
      {
        airplaneId,
        row:2,
        col:'B',
        createdAt:new Date(),
        updatedAt: new Date()
      },
      {
        airplaneId,
        row:2,
        col:'C',
        createdAt:new Date(),
        updatedAt: new Date()
      },
      {
        airplaneId,
        row:2,
        col:'D',
        createdAt:new Date(),
        updatedAt: new Date()
      },
      {
        airplaneId,
        row:2,
        col:'E',
        createdAt:new Date(),
        updatedAt: new Date()
      },
      {
        airplaneId,
        row:2,
        col:'F',
        createdAt:new Date(),
        updatedAt: new Date()
      },
    ]);
  },
  
  async down (queryInterface, Sequelize) {
    /**
     * Add commands to revert seed here.
     *
     * Example:
     * await queryInterface.bulkDelete('People', null, {});
     */
  }
};
