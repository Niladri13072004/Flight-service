const express = require('express');
const { ServerConfig, Logger } = require('./config');
const app = express();
const apiroutes = require('./routes');
app.use(express.json());
app.use(express.urlencoded({extended: true}));
app.use((req, res, next) => {
    req.url = req.url.replace(/^\/{2,}/, '/');
    next();
});
app.use('/api', apiroutes);

app.listen(ServerConfig.PORT, async() => {
    console.log(`successfully started the server on port : ${ServerConfig.PORT}`);
    const {City, Airport} = require('./models');
    const bengaluruCity = await City.findOne({
        where: { name: 'Bengaluru' }
    });
    if (!bengaluruCity) {
        throw new Error('Bengaluru city was not found in the database');
    }
    const [blrAirport] = await Airport.findOrCreate({
        where: { code: 'BLR' },
        defaults: {
            name: 'Kempegowda International Airport ',
            code: 'BLR',
            address: 'Kempegowda International Airport, Bengaluru, Karnataka, India',
            cityId: bengaluruCity.id
        }
    });
    if (!blrAirport.address) {
        await blrAirport.update({
            address: 'Kempegowda International Airport, Bengaluru, Karnataka, India'
        });
    }

    await Airport.findOrCreate({
        where: { code: 'HBX' },
        defaults: {
            name: 'Huballi Airport',
            code: 'HBX',
            address: 'Huballi Airport, Bengaluru, Karnataka, India',
            cityId: bengaluruCity.id
        }
    });
});
