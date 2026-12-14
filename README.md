# Flight service

## Fresh-clone setup

Install Node.js (with npm) and MySQL, then run `npm ci`. Create a local MySQL user with permission to create a database and manage its tables. Copy `.env.example` to `.env` and set `DB_USER`, `DB_PASSWORD`, `DB_HOST`, and `DB_PORT` for your local server. Set `DB_NAME` to the desired database name. Keep `.env` private; it is ignored by Git. No `src/config/config.json` is needed.

From the project root, run:

```sh
npx sequelize-cli db:create
npx sequelize-cli db:migrate
npx sequelize-cli db:seed:all
npm run dev
```

The seeders populate airplanes, seats and two example airports. They are intended for a fresh database; do not rerun them on an already seeded database. Add flight records separately before searching. Startup does not create or modify seed data.

Check `GET http://localhost:3000/api/v1/info` and `GET http://localhost:3000/api/v1/flights`. Sort supports fields `id`, `flightNumber`, `price`, `departureTime`, `arrivalTime`, and `totalSeats`, using for example `sort=price_ASC.departureTime_DESC`.

Date searches default to UTC; set `FLIGHT_SEARCH_UTC_OFFSET_MINUTES` for a fixed offset, or `FLIGHT_SEARCH_AIRPORT_TIMEZONES=true` to use each departure airport's IANA time zone. In airport-time-zone mode, searches fail explicitly if any selected departure airport has no time zone; populate those values before searching.

Run `npm test` for the existing and focused tests. Run `npm run test:smoke` with MySQL running and the same environment credentials to create a uniquely named temporary database, migrate and seed it, start the app, and check the info and flight-search endpoints. The MySQL user must have CREATE and DROP DATABASE privileges. The test drops only the database it successfully created.
