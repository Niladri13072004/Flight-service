const {BookingService} = require('../services');
const {SuccessResponse, ErrorResponse} = require('../utils/common');
const {StatusCodes} = require('http-status-codes');
const { message } = require('../utils/common/error-response');
const inMemDb = {};

async function createBooking(req, res){
    try {
        const response = await BookingService.createBooking({
            flightId: Number(req.body.flightId),
            userId: Number(req.body.userId),
            noOfSeats:Number(req.body.noOfSeats)
        });
        SuccessResponse.data = response;
        return res
                .status(StatusCodes.OK)
                .json(SuccessResponse);
    } catch (error) {
        return res.status(error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR).json({
            success: false,
            message: error.message || 'Cannot update data of the flight',
            data: {},
            error: { explanation: error.explanation || error.message }
        });
    }
}

async function makePayment(req, res){
    try {
        const idempotencyKey = req.headers['x-idempotency-key'];
        if(!idempotencyKey ){
            return res
                .status(StatusCodes.BAD_REQUEST)
                .json({message: 'Idempotency key is missing'});
        }
        if(inMemDb[idempotencyKey]){
            return res
                .status(StatusCodes.BAD_REQUEST)
                .json({message: 'Cannot retry on a successful payment'});
        }
        const response = await BookingService.makePayment({
            totalCost: Number(req.body.totalCost),
            userId: Number(req.body.userId),
            bookingId:Number(req.body.bookingId)
        });
        inMemDb[idempotencyKey]= idempotencyKey;
        SuccessResponse.data = response;
        return res
                .status(StatusCodes.OK)
                .json(SuccessResponse);
    } catch (error) {
        return res.status(error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR).json({
            success: false,
            message: error.message || 'Cannot update data of the flight',
            data: {},
            error: { explanation: error.explanation || error.message }
        });
    }
}

module.exports = {createBooking, makePayment}
