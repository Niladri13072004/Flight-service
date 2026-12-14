const { StatusCodes } = require('http-status-codes');
const {CityService} = require('../services');
const {SuccessResponse, ErrorResponse} = require('../utils/common');

// POST : /cities
async function createCity(req, res){
    try{
        const city = await CityService.createCity({
            name: req.body.name
        })
        SuccessResponse.data = city;
        return res
                .status(StatusCodes.CREATED)
                .json(SuccessResponse);
    }catch(error){
        return res
                .status(error.statusCode || StatusCodes.INTERNAL_SERVER_ERROR)
                .json({
                    success: false,
                    message: error.message || 'Unable to create city',
                    data: {},
                    error: { explanation: error.explanation || error.message }
                });
    }
}

module.exports={
    createCity
}
