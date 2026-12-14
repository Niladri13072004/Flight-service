const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const configs = require('./config.json');

for (const config of Object.values(configs)) {
  config.username = process.env.DB_USER || config.username;
  config.password = process.env.DB_PASSWORD ?? config.password;
  config.host = process.env.DB_HOST || config.host;
}

if (process.env.DB_NAME) {
  configs[process.env.NODE_ENV || 'development'].database = process.env.DB_NAME;
}

module.exports = configs;
