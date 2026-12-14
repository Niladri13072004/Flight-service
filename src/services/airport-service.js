const { AirportRepository} = require('../repositories');
const AppError = require('../utils/errors/app-error');
const { StatusCodes } = require('http-status-codes');
const airportRepository = new AirportRepository();

async function createAirport(data){
    try{
        const airport = await airportRepository.create(data);
        return airport;
    }catch(error){
        if(error.name=='TypeError'){
            throw new AppError('Cannot create a new airport object', StatusCodes.INTERNAL_SERVER_ERROR); 
        }
        throw error;
    }
}

async function getAirports(){
    try{
        const airports = await airportRepository.getAll();
        return airports;
    }catch(error){
        throw new AppError('Cannot fetch the data of all the airports', StatusCodes.INTERNAL_SERVER_ERROR); 
    }
}

async function getAirport(id){
    try{
        const airport = await airportRepository.get(id);
        return airport;
    }catch(error){
        throw new AppError('Cannot fetch the airport', StatusCodes.INTERNAL_SERVER_ERROR); 
    }
}

async function updateAirport(id, data){
    try{
        return await airportRepository.update(id, data);
    }catch(error){
        throw new AppError('Cannot update the airport', StatusCodes.INTERNAL_SERVER_ERROR);
    }
}

async function destroyAirport(id){
    try{
        const response = await airportRepository.destroy(id);
        return response;
    }catch(error){
        if(error.statusCode==StatusCodes.NOT_FOUND){
            throw new AppError('The Airport you requested to delete is not present', error.statusCode);
        }
        throw new AppError('Cannot fetch the data of all the airports', StatusCodes.INTERNAL_SERVER_ERROR); 
    }
}

module.exports={
    createAirport, getAirports, getAirport, updateAirport, destroyAirport
}
