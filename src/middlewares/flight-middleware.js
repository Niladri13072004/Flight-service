const {StatusCodes} = require('http-status-codes');
const { ErrorResponse } = require('../utils/common')

function validateCreateRequest(req, res, next){
    if (req.body.cabinClass !== undefined && !['E', 'W', 'B', 'F'].includes(req.body.cabinClass)) {
        return res.status(StatusCodes.BAD_REQUEST).json({ success: false, message: 'cabinClass must be E, W, B, or F', data: {}, error: {} });
    }
    if(!req.body.flightNumber){
        ErrorResponse.message = 'Something went wrong while creating flightt';
        return res
                .status(StatusCodes.BAD_REQUEST)
                .json({
                    success: false,
                    message: "Something went wrong while creating flight",
                    data: {},
                    error: {explaination: 'flightNumber not found in the incoming request in correct form'}
                });
    }
    if(!req.body.airplaneId){
        ErrorResponse.message = 'Something went wrong while creating flight';
        return res
                .status(StatusCodes.BAD_REQUEST)
                .json({
                    success: false,
                    message: "Something went wrong while creating airport",
                    data: {},
                    error: {explaination: 'airplaneId code not found in the incoming request in correct form'}
                });
    }
    if(!req.body.departureAirportId){
        ErrorResponse.message = 'Something went wrong while creating flight';
        return res
                .status(StatusCodes.BAD_REQUEST)
                .json({
                    success: false,
                    message: "Something went wrong while creating airport",
                    data: {},
                    error: {explaination: 'departureAirportId not found in the incoming request in correct form'}
                });
    }
    if(!req.body.arrivalAirportId){
        ErrorResponse.message = 'Something went wrong while creating flight';
        return res
                .status(StatusCodes.BAD_REQUEST)
                .json({
                    success: false,
                    message: "Something went wrong while creating airport",
                    data: {},
                    error: {explaination: 'arrivalAirportId not found in the incoming request in correct form'}
                });
    }
    if(!req.body.arrivalTime){
        ErrorResponse.message = 'Something went wrong while creating flight';
        return res
                .status(StatusCodes.BAD_REQUEST)
                .json({
                    success: false,
                    message: "Something went wrong while creating airport",
                    data: {},
                    error: {explaination: 'arrivalTime not found in the incoming request in correct form'}
                });
    }
    if(!req.body.departureTime){
        ErrorResponse.message = 'Something went wrong while creating flight';
        return res
                .status(StatusCodes.BAD_REQUEST)
                .json({
                    success: false,
                    message: "Something went wrong while creating airport",
                    data: {},
                    error: {explaination: 'departureTime not found in the incoming request in correct form'}
                });
    }
    if(!req.body.price){
        ErrorResponse.message = 'Something went wrong while creating flight';
        return res
                .status(StatusCodes.BAD_REQUEST)
                .json({
                    success: false,
                    message: "Something went wrong while creating airport",
                    data: {},
                    error: {explaination: 'price not found in the incoming request in correct form'}
                });
    }
    if(!req.body.totalSeats){
        ErrorResponse.message = 'Something went wrong while creating flight';
        return res
                .status(StatusCodes.BAD_REQUEST)
                .json({
                    success: false,
                    message: "Something went wrong while creating airport",
                    data: {},
                    error: {explaination: 'totalSeats not found in the incoming request in correct form'}
                });
    }
    if(!req.body.flightType){
        ErrorResponse.message = 'Something went wrong while creating flight';
        return res
                .status(StatusCodes.BAD_REQUEST)
                .json({
                    success: false,
                    message: "Something went wrong while creating airport",
                    data: {},
                    error: {explaination: 'flightType not found in the incoming request in correct form'}
                });
    }
    next();
}

function validateUpdateRequest(req, res, next){
    const id = Number(req.params.id);
    const body = req.body;
    const validId = /^\d+$/.test(req.params.id) && Number.isSafeInteger(id) && id > 0;
    const validBody = body && typeof body === 'object' && !Array.isArray(body);
    const fields = validBody ? Object.keys(body) : [];

    if (!validId || !validBody || fields.length !== 1 || fields[0] !== 'capacity' ||
        typeof body.capacity !== 'number' || !Number.isInteger(body.capacity) || body.capacity < 0) {
        return res.status(StatusCodes.BAD_REQUEST).json({
            success: false,
            message: 'Invalid airplane update request',
            data: {},
            error: { explanation: 'Provide a positive integer airplane ID and a non-negative integer capacity.' }
        });
    }

    next();
}

module.exports={
    validateCreateRequest,
    validateUpdateRequest
}
