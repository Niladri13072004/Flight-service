const { StatusCodes } = require('http-status-codes');
const { CityService } = require('../services');
const { SuccessResponse } = require('../utils/common');

function handle(action, status = StatusCodes.OK) {
    return async (req, res) => {
        try {
            const data = await action(req);
            return res.status(status).json({ ...SuccessResponse, data });
        } catch (error) {
            const message = error.statusCode ? error.message : 'Unable to process city request';
            return res.status(error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR).json({
                success: false, message, data: {}, error: { explanation: message }
            });
        }
    };
}

module.exports = {
    createCity: handle(req => CityService.createCity({ name: req.body.name }), StatusCodes.CREATED),
    listCities: handle(req => CityService.listCities(req.query.name)),
    getCity: handle(req => CityService.getCity(Number(req.params.id))),
    updateCity: handle(req => CityService.updateCity(Number(req.params.id), { name: req.body.name })),
    deleteCity: handle(req => CityService.deleteCity(Number(req.params.id)))
};
