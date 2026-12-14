const { StatusCodes } = require('http-status-codes');
const {AirplaneService} = require('../services');
const {SuccessResponse, ErrorResponse} = require('../utils/common');

async function createAirplane(req, res){
    try{
        const airplane= await AirplaneService.createAirplane({
            modelNumber: req.body.modelNumber,
            capacity: req.body.capacity
        })
        SuccessResponse.data = airplane;
        return res
                .status(StatusCodes.CREATED)
                .json(SuccessResponse);
    }catch(error){
        ErrorResponse.error=error;
        return res
                .status(error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR)
                .json(ErrorResponse);
    }
}

// POST : /airplanes
async function getAirplanes(req, res) {
    try {
        const airplanes = await AirplaneService.getAirplanes();
        SuccessResponse.data = airplanes;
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

// POST : /airplanes/:id
async function getAirplane(req, res) {
    try {
        const airplane = await AirplaneService.getAirplane(req.params.id);
        if (!airplane) {
            return res.status(StatusCodes.NOT_FOUND).json({
                success: false,
                message: 'Airplane not found',
                data: {},
                error: {}
            });
        }
        SuccessResponse.data = airplane;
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

async function updateAirplane(req, res) {
    try {
        const airplane = await AirplaneService.updateAirplane(req.params.id, {
            capacity: req.body.capacity
        });

        if (!airplane) {
            return res.status(StatusCodes.NOT_FOUND).json({
                success: false,
                message: 'Airplane not found',
                data: {},
                error: {}
            });
        }

        return res.status(StatusCodes.OK).json({
            ...SuccessResponse,
            data: airplane,
            error: {}
        });
    } catch (error) {
        return res.status(error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR).json({
            ...ErrorResponse,
            message: 'Unable to update airplane',
            data: {},
            error: { explanation: error.explanation || error.message }
        });
    }
}

// DELETE : /airplanes/:id
async function destroyAirplane(req, res) {
    try {
        const airplanes = await AirplaneService.destroyAirplane(req.params.id);
        SuccessResponse.data = airplanes;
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
    createAirplane, getAirplanes, getAirplane, updateAirplane, destroyAirplane
}
