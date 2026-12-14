const { StatusCodes } = require('http-status-codes');
const {AirportService} = require('../services');
const {SuccessResponse, ErrorResponse} = require('../utils/common');

async function createAirport(req, res){
    try{
        const airport= await AirportService.createAirport({
            name: req.body.name,
            code: req.body.code,
            address:req.body.address,
            cityId:req.body.cityId,
            countryCode: req.body.countryCode,
            timeZone: req.body.timeZone
        })
        SuccessResponse.data = airport;
        return res
                .status(StatusCodes.CREATED)
                .json(SuccessResponse);
    }catch(error){
        return res.status(error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR).json({
            success: false,
            message: error.message || 'Unable to create airport',
            data: {},
            error: { explanation: error.explanation || error.message }
        });
    }
}

// POST : /airports
async function getAirports(req, res) {
    try {
        const airports = await AirportService.getAirports();
        SuccessResponse.data = airports;
        return res
                .status(StatusCodes.OK)
                .json(SuccessResponse);
    } catch (error) {
        ErrorResponse.error=error;
        return res
                .status(error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR)
                .json(ErrorResponse);
    }
}

// POST : /airports/:id
async function getAirport(req, res) {
    try {
        const airport = await AirportService.getAirport(req.params.id);
        if (!airport) {
            return res.status(StatusCodes.NOT_FOUND).json({
                success: false,
                message: 'Airport not found',
                data: {},
                error: {}
            });
        }
        SuccessResponse.data = airport;
        return res
                .status(StatusCodes.OK)
                .json(SuccessResponse);
    } catch (error) {
        return res.status(error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR).json({
            success: false,
            message: error.message || 'Unable to delete airport',
            data: {},
            error: { explanation: error.explanation || error.message }
        });
    }
}

// DELETE : /airplort/:id
async function destroyAirport(req, res) {
    try {
        const airports = await AirportService.destroyAirport(req.params.id);
        SuccessResponse.data = airports;
        return res
                .status(StatusCodes.OK)
                .json(SuccessResponse);
    } catch (error) {
        ErrorResponse.error=error;
        return res
                .status(error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR)
                .json(ErrorResponse);
    }
}

module.exports={
    createAirport, getAirports, getAirport, destroyAirport
}
