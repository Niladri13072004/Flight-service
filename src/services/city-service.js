const { CityRepository } = require('../repositories');
const { UniqueConstraintError } = require('sequelize');
const AppError = require('../utils/errors/app-error');
const { StatusCodes } = require('http-status-codes');
const cities = new CityRepository();

async function saveCity(operation) {
    try {
        const city = await operation();
        if (!city) throw new AppError('City not found', StatusCodes.NOT_FOUND);
        return city;
    } catch (error) {
        if (error instanceof UniqueConstraintError) {
            throw new AppError('City name already exists', StatusCodes.CONFLICT);
        }
        throw error;
    }
}

function createCity(data) {
    return saveCity(() => cities.create(data));
}

function listCities(prefix) {
    if (prefix !== undefined && (typeof prefix !== 'string' || prefix.length > 255)) {
        throw new AppError('City name filter must be a string of at most 255 characters', StatusCodes.BAD_REQUEST);
    }
    return cities.getAll(prefix);
}

async function getCity(id) {
    const city = await cities.get(id);
    if (!city) throw new AppError('City not found', StatusCodes.NOT_FOUND);
    return city;
}

function updateCity(id, data) {
    return saveCity(() => cities.update(id, data));
}

function deleteCity(id) {
    return cities.deleteUnused(id);
}

module.exports = { createCity, listCities, getCity, updateCity, deleteCity };
