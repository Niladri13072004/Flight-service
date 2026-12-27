const { StatusCodes } = require('http-status-codes');
const {Flightservice: FlightService} = require('../services');
const {SuccessResponse, ErrorResponse} = require('../utils/common');

async function createFlight(req, res){
    try{
        const Flight= await FlightService.createFlight({
            flightNumber: req.body.flightNumber,
            airplaneId: req.body.airplaneId,
            airlineId: req.body.airlineId,
            departureAirportId:req.body.departureAirportId,
            arrivalAirportId:req.body.arrivalAirportId,
            arrivalTime: req.body.arrivalTime,
            departureTime: req.body.departureTime,
            price:req.body.price,
            boardingGate: req.body.boardingGate,
            flightType: req.body.flightType,
            cabinClass: req.body.cabinClass
        }, req.user.id);
        SuccessResponse.data = Flight;
        return res
                .status(StatusCodes.CREATED)
                .json(SuccessResponse);
    }catch(error){
        return res.status(error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR).json({
            success: false,
            message: error.message || 'Unable to create Flight',
            data: {},
            error: { explanation: error.explanation || error.message }
        });
    }
}

async function getAllFlights(req, res) {
    try {
        const schedule = require('../services/daily-schedule');
        const flights = await FlightService.getAllFlights(req.query, schedule.enabled() ? schedule : null);
        return res
                .status(StatusCodes.OK)
                .json({
                    ...SuccessResponse,
                    data: flights,
                    paxType: req.query.travellers !== undefined ? null : (req.query.paxType ?? 'A-1_C-0_I-0')
                });
    } catch (error) {
        return res.status(error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR).json({
            success: false,
            message: error.message || 'Unable to create Flight',
            data: {},
            error: { explanation: error.explanation || error.message }
        });
    }
}

// POST : /flights/:id
async function getFlight(req, res) {
    try {
        const flight = await FlightService.getFlight(req.params.id);
        if (!flight) {
            return res.status(StatusCodes.NOT_FOUND).json({
                success: false,
                message: 'flight not found',
                data: {},
                error: {}
            });
        }
        SuccessResponse.data = flight;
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

async function updateFlight(req, res) {
    try {
        const data = await FlightService.updateFlight(Number(req.params.id), req.body, req.user.id);
        return res.json({ ...SuccessResponse, data });
    } catch (error) {
        const message = error.statusCode ? error.message : 'Unable to update flight';
        return res.status(error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR).json({
            success: false, message, data: {}, error: { explanation: message }
        });
    }
}

async function updateSeats(req, res){
    try {
        const response = await FlightService.updateSeats({
            flightId: Number(req.params.id),
            seats: req.body.seats,
            dec: req.body.dec
        }, req.user.id);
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

module.exports={
    createFlight, getAllFlights, getFlight, updateFlight, updateSeats
}
