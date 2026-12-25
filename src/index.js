const express = require('express');
const { ServerConfig, Logger } = require('./config');
require('./middlewares/auth-middleware').secret();
const app = express();
const apiroutes = require('./routes/flight');
app.use(express.json());
app.use(express.urlencoded({extended: true}));
app.use((req, res, next) => {
    req.url = req.url.replace(/^\/{2,}/, '/');
    next();
});
app.use('/api', apiroutes);

app.listen(ServerConfig.FLIGHT_PORT, () => {
    console.log(`Flight service started on port ${ServerConfig.FLIGHT_PORT}`);
});
