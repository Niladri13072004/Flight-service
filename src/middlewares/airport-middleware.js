const {StatusCodes} = require('http-status-codes');
const { ErrorResponse } = require('../utils/common')

function validateCreateRequest(req, res, next){
    if (req.body.timeZone !== undefined) {
        try {
            if (typeof req.body.timeZone !== 'string' || !req.body.timeZone) throw new Error();
            new Intl.DateTimeFormat('en', { timeZone: req.body.timeZone });
        } catch {
            return res.status(StatusCodes.BAD_REQUEST).json({ success: false, message: 'timeZone must be a valid IANA time zone', data: {}, error: {} });
        }
    }
    if (req.body.countryCode !== undefined && (typeof req.body.countryCode !== 'string' || !/^[A-Z]{2}$/.test(req.body.countryCode))) {
        return res.status(StatusCodes.BAD_REQUEST).json({ success: false, message: 'countryCode must be a two-letter uppercase country code', data: {}, error: {} });
    }
    if(!req.body.name){
        ErrorResponse.message = 'Something went wrong while creating airport';
        return res
                .status(StatusCodes.BAD_REQUEST)
                .json({
                    success: false,
                    message: "Something went wrong while creating airport",
                    data: {},
                    error: {explaination: 'Name not found in the incoming request in correct form'}
                });
    }
    if(!req.body.code){
        ErrorResponse.message = 'Something went wrong while creating airport';
        return res
                .status(StatusCodes.BAD_REQUEST)
                .json({
                    success: false,
                    message: "Something went wrong while creating airport",
                    data: {},
                    error: {explaination: 'Airport code not found in the incoming request in correct form'}
                });
    }
    if(!req.body.cityId){
        ErrorResponse.message = 'Something went wrong while creating airport';
        return res
                .status(StatusCodes.BAD_REQUEST)
                .json({
                    success: false,
                    message: "Something went wrong while creating airport",
                    data: {},
                    error: {explaination: 'CityId not found in the incoming request in correct form'}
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
