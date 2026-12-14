const {StatusCodes} = require('http-status-codes');
const { ErrorResponse } = require('../utils/common')

function validateCreateRequest(req, res, next){
    if(!req.body.modelNumber){
        ErrorResponse.message = 'Something went wrong while creating airplane';
        return res
                .status(StatusCodes.BAD_REQUEST)
                .json({
                    success: false,
                    message: "Something went wrong while creating airplane",
                    data: {},
                    error: {explaination: 'Model number not found in the incoming request in correct form'}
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
