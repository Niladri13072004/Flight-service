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

app.listen(ServerConfig.PORT, () => {
    console.log(`successfully started the server on port : ${ServerConfig.PORT}`);
});
