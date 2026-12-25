const router = require('express').Router();
const { CityController } = require('../../controllers');
const { validateId, validateName } = require('../../middlewares/city-middleware');
const { authenticate, admin } = require('../../middlewares/auth-middleware');

router.get('/', CityController.listCities);
router.get('/:id', validateId, CityController.getCity);
router.post('/', authenticate, admin, validateName, CityController.createCity);
router.patch('/:id', authenticate, admin, validateId, validateName, CityController.updateCity);
router.delete('/:id', authenticate, admin, validateId, CityController.deleteCity);

module.exports = router;
