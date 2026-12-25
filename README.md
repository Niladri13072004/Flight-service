# Airline Booking System

A Node.js airline booking backend with flight search, seat reservations, Stripe sandbox payments, ticket invoices, and booking confirmation emails.

Customers can search domestic and international flights, reserve seats, pay, view booking history, and cancel. Administrators manage the catalog and users, while flight-company users manage their own airline's flights.

## Contents

- [Architecture](#architecture)
- [Features](#features)
- [Quick start](#quick-start)
- [API reference](#api-reference)
- [Accounts and access](#accounts-and-access)
- [Booking and payment](#booking-and-payment)
- [Selling airlines](#selling-airlines)
- [Stripe sandbox](#stripe-sandbox)
- [Paid ticket invoices](#paid-ticket-invoices)
- [Booking confirmation emails](#booking-confirmation-emails)
- [City and flight management](#city-and-flight-management)
- [Flight data](#flight-data)
- [Testing](#testing)

## Architecture

```mermaid
flowchart LR
    Client --> Gateway["API gateway :3001"]
    Gateway --> Flight["Flight service :3000"]
    Gateway --> Booking["Booking service :4000"]
    Booking -->|Axios| Flight
    Flight --> DB[(MySQL)]
    Booking --> DB
    Booking --> Stripe["Stripe sandbox / Connect"]
    Stripe -->|signed webhook| Gateway
    Worker["Notification worker"] --> DB
    Worker --> RabbitMQ
    Worker --> SMTP["SMTP inbox"]
```

The services have separate HTTP entry points and share one MySQL database. The notification worker publishes and consumes confirmation events through RabbitMQ. Payments, refunds and invoices use the selling airline's Stripe connected account.

## Features

- Flight search with route, date, airport, price, cabin, passenger and sorting options.
- City, airport, airplane and flight management with role-based access.
- Customer signup, login, multiple roles and airline-scoped flight-company accounts.
- Seat holds, cancellation, expiry and retryable inventory operations.
- Stripe sandbox payments, connected airline accounts, refunds and downloadable invoices.
- Booking history and RabbitMQ-backed confirmation emails.
- An API gateway with rate limiting and a Postman collection for demonstrations.

## Quick start

## Fresh-clone setup

Install Node.js (with npm) and MySQL, then run `npm ci`. Create a local MySQL user with permission to create a database and manage its tables. Copy `.env.example` to `.env` and set `DB_USER`, `DB_PASSWORD`, `DB_HOST`, and `DB_PORT` for your local server. Set `DB_NAME` to the desired database name. Keep `.env` private; it is ignored by Git. No `src/config/config.json` is needed.

From the project root, run:

```sh
npx sequelize-cli db:create
npx sequelize-cli db:migrate
npx sequelize-cli db:seed:all
```

Start the services in separate terminals with `npm run dev:booking`, `npm run dev:flight`, and `npm run dev:gateway`. The gateway listens on port 3001, flight on 3000, and booking on 4000 by default. Set `GATEWAY_PORT`, `FLIGHT_PORT`, and `BOOKING_PORT` in `.env` to change them. The existing `npm run dev` command starts the flight service. Use `npm run start:gateway`, `npm run start:booking`, and `npm run start:flight` to run without nodemon.

Send client requests to the gateway at `http://localhost:3001/api/v1`. It forwards `/auth` and `/bookings` to the booking service and `/flights`, `/airports`, `/airplanes`, and `/cities` to the flight service, preserving the paths, query strings, authorization and idempotency headers. Each backend exposes only its own routes and `/api/v1/info`. The gateway also exposes `/api/v1/info`, which reports gateway availability rather than backend health.

The optional `FLIGHT_SERVICE_URL` and `BOOKING_SERVICE_URL` environment variables configure the gateway's upstream HTTP(S) origins, without a path or trailing API prefix. If omitted, they default to localhost using the configured service ports. All three processes need the same `JWT_SECRET` and access to the same MySQL database. Set the same private `FLIGHT_SERVICE_TOKEN` (at least 32 bytes) in the booking and flight services. Generate one with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. The booking service sends authenticated Axios requests to the flight service directly. Use HTTPS between hosts. The gateway checks identity and roles, and each backend enforces them again for direct requests.

The gateway limits each client IP to 30 requests per two minutes, in memory per gateway process, and returns HTTP 429 when exceeded. It does not trust client-supplied forwarded IP headers by default. If placed behind another proxy, configure trusted proxy IPs deliberately before using it for production rate limiting. The existing signup/login limiter also runs in the booking service, where requests forwarded by one gateway share its source IP and therefore its authentication limit. Use a shared limiter and a trusted client-IP strategy for multi-instance deployments. The gateway returns HTTP 502 if an upstream service cannot be reached.

## API reference

Paths are relative to `http://localhost:3001/api/v1`. Protected routes require `Authorization: Bearer <token>`. Use `x-idempotency-key` for booking creation and payment retries.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/info` | Public | Gateway status |
| POST | `/auth/signup`, `/auth/login` | Public | Register and sign in |
| PATCH | `/auth/users/:id/role` | Admin | Replace a user's roles |
| POST, DELETE | `/auth/users/:id/roles/:role` | Admin | Add or remove a role |
| PATCH | `/auth/users/:id/airline` | Admin | Link or unlink an airline |
| GET | `/flights`, `/flights/:id` | Public | Search and view flights |
| POST | `/flights` | Admin or flight company | Create a flight |
| PATCH | `/flights/:id`, `/flights/:id/seats` | Admin or flight company | Update a flight or inventory |
| GET | `/cities`, `/cities/:id` | Public | List, search and view cities |
| POST, PATCH, DELETE | `/cities`, `/cities/:id` | Admin | Manage cities |
| GET | `/airports`, `/airports/:id` | Public | View airports |
| POST, DELETE | `/airports`, `/airports/:id` | Admin | Manage airports |
| GET | `/airplanes`, `/airplanes/:id` | Public | View aircraft |
| POST, PATCH, DELETE | `/airplanes`, `/airplanes/:id` | Admin | Manage aircraft |
| POST | `/bookings` | Customer | Reserve seats |
| POST | `/bookings/payments` | Booking owner | Create or resume payment |
| GET | `/bookings`, `/bookings/:id` | Booking owner | View history and details |
| GET | `/bookings/:id/invoice` | Booking owner | Download invoice |
| POST | `/bookings/:id/cancel` | Booking owner | Cancel and release seats |
| POST | `/payments/stripe/webhook` | Stripe signature | Process sandbox callbacks |

Flight-company access is restricted to the user's linked airline. The sections below describe validation, retries and payment setup.

### Postman demo

If available locally, import `postman/collections/Airline-Demo.postman_collection.json` and `postman/environments/Airline-Local.postman_environment.json`. The accompanying `postman/Airline-Demo.md` explains the requests and CSV runner. Demo data and credentials are local setup artifacts and may need to be created separately on a fresh clone.

## Accounts and access

Set `JWT_SECRET` in `.env` to a private random value of at least 32 bytes before starting either server. Both processes must use the same secret. Generate one with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` and store it only in `.env`. Run `npx sequelize-cli db:migrate` to create the Users table.

`POST /api/v1/auth/signup` accepts `email` and `password` (8–72 UTF-8 bytes). Accounts begin as customers. `POST /api/v1/auth/login` accepts the same credentials and returns a one-hour token. Send it as `Authorization: Bearer TOKEN` for booking and payment. The authenticated account supplies the booking user ID, regardless of any `userId` in the request.

Flight search and read endpoints remain public. Creating or changing flights and seats requires an administrator token or a flight-company user linked to the selling airline. Managing airports, airplanes, or cities requires an administrator token. Set an existing user's role locally with `node scripts/set-user-role.js EMAIL admin`. Use `customer` to revoke the role. Authorization reads the current role from the database on each request.

Administrators can assign roles with `PATCH /api/v1/auth/users/:id/role`, an administrator bearer token and a JSON body such as `{"role":"admin"}` or `{"role":"customer"}`. The response contains the user ID, email and updated role. The updated role applies on the next request, including requests using an existing token. The local role script remains available for initial administrator setup.

Legacy bookings have unverified numeric user IDs and are not attached to new accounts. The migration allocates new user IDs above the largest legacy booking user ID. Assigning legacy bookings to users requires separate verification. The login and signup rate limit is per process, so deployments with multiple instances need a shared rate-limit store.

Administrators can add a role with `POST /api/v1/auth/users/:id/roles/:role` and remove one with `DELETE /api/v1/auth/users/:id/roles/:role`. Valid roles are `customer`, `admin`, and `flight_company`. Users retain at least one role. Responses include `roles` and the existing primary `role`. The existing PATCH role endpoint and local script replace all roles with the selected role. An administrator links a user to one airline using `PATCH /api/v1/auth/users/:id/airline` with `{"airlineId":1}`. Set `airlineId` to null to unlink. A user with the `flight_company` role can create, update and adjust seats only for that airline's flights. The airline is assigned automatically on creation when omitted. Administrators retain access to all flights. Run the database migrations and restart all services after updating.

## Booking and payment

Both servers use the same MySQL database. Run `npx sequelize-cli db:migrate` before starting the updated code. The seat migration records existing active bookings as held and leaves historical cancellations out of the release queue. Restart both services together after migrating.

- `POST /api/v1/bookings` accepts `flightId` and `noOfSeats` as positive integers. Send a unique `x-idempotency-key` and reuse it on retries. Without this optional header each request creates a new reservation. The booking service saves the request before contacting the flight service. The flight service records the seat change, price and selling account in one transaction keyed by booking ID. If the flight service is unavailable, creation returns HTTP 503 and the booking remains `reserve_pending`. Check booking history or retry with the same key. Payment requires a held reservation.
- `POST /api/v1/bookings/payments` requires a bearer token, `bookingId`, `totalCost` and an `x-idempotency-key` header. The total must match the booking. Use the same key to resume a pending or failed payment. A different key for the same booking or a reused key for another booking returns HTTP 409.
- `GET /api/v1/bookings` returns the signed-in customer's bookings, newest first, including flight details when available. `GET /api/v1/bookings/:id` returns one owned booking. Idempotency keys are not included in either response.
- `POST /api/v1/bookings/:id/cancel` cancels an owned unpaid or confirmed booking and returns its seats. Repeating the request returns the cancelled booking without releasing seats again. A missing booking or another customer's booking returns HTTP 404. Confirmed Stripe payments trigger a sandbox refund on cancellation.
- Use a fresh key per operation, such as a UUID. Keys are case sensitive and accept 1–255 printable ASCII characters without spaces. A repeated reservation returns its current status.
- Unpaid holds expire after five minutes. The booking server checks at startup and every minute. A late payment also releases the hold and returns HTTP 400. The booking server retries pending operations at startup and every 15 seconds. During a flight outage, booking history remains available. Cancellation returns HTTP 202 while `seatState` is `release_pending`, then changes to `released` after recovery. A successful payment arriving after cancellation queues a refund. The booking service retries `refund_due` using the same Stripe refund key.

## Selling airlines

Register a connected sandbox account with `node scripts/register-airline.js acct_ID "Airline name"`. The command verifies active card payments and returns the local airline ID. Administrators must provide this numeric `airlineId` when creating flights. Assign existing flights with `PATCH /api/v1/flights/:id` and `{"airlineId":1}`. Unassigned flights cannot be reserved. Never infer a seller from a flight number.

Each booking saves the connected account at reservation time. Changing a flight's airline affects future reservations only. The payment response includes `data.stripeAccountId` for initializing Stripe.js with the platform publishable key and the `stripeAccount` option. Create, retry and refund requests run on that account. Older platform intents keep their platform scope. Signed Connect callbacks must match the saved account.

## Stripe sandbox

Run `npx sequelize-cli db:migrate` and restart the booking service and gateway. Set `STRIPE_SECRET_KEY` to your Stripe sandbox secret key (`sk_test_`) and `STRIPE_WEBHOOK_SECRET` to the signing secret (`whsec_`) in the booking service's .env. Without these settings the payment endpoint returns HTTP 503. For local testing, log into Stripe CLI and run:

```powershell
stripe listen --events payment_intent.succeeded,payment_intent.payment_failed --forward-to http://127.0.0.1:3001/api/v1/payments/stripe/webhook --forward-connect-to http://127.0.0.1:3001/api/v1/payments/stripe/webhook
```

Use the signing secret printed by the listener. Create a booking and call the payment endpoint within five minutes. The response includes `data.clientSecret` for Stripe.js card confirmation. The service treats booking totals as whole INR and sends paise to Stripe. Keep the client secret private. For a CLI test, use the PaymentIntent ID (the part before `_secret_`) from that response:

```powershell
stripe payment_intents confirm pi_REPLACE_ME --stripe-account acct_REPLACE_ME --payment-method pm_card_visa --return-url http://127.0.0.1:3001/api/v1/info
```

Use `pm_card_chargeDeclined` to test a failure, then retry the same intent with `pm_card_visa`. Check `GET /api/v1/bookings/:id` for `paymentStatus`. A failed attempt keeps the hold until expiry. Only a signed success event confirms the booking and queues email. Duplicate and out-of-order callbacks cannot confirm it twice. Late success triggers a refund, with `refund_pending` indicating Stripe accepted a pending refund. Check Stripe for final refund status. Use a separate sandbox per database.

## Paid ticket invoices

Run `npx sequelize-cli db:migrate` and restart the booking service. A verified successful payment queues an invoice on the original selling airline's Stripe account. The booking service issues invoices at startup and every minute, retrying failed attempts. The invoice covers the reserved seats at the original booking total in INR. Stripe applies the existing payment without collecting again.

Booking history and detail responses include `invoiceStatus` (null, `pending` or `ready`) and `invoiceUrl` when ready. Send the same bearer token to `GET /api/v1/bookings/:id/invoice` to download the PDF. The endpoint returns 409 while preparing the invoice, 404 for unavailable or unowned invoices and 502 when Stripe is temporarily unavailable. A later cancellation preserves the original purchase invoice. Refund status appears separately in booking history.

## Booking confirmation emails

Run `npx sequelize-cli db:migrate` before restarting the booking service. Only new successful payments create confirmation records. The booking and its confirmation record commit together, so payments can succeed while the worker or broker is offline.

Start RabbitMQ and configure the following variables in `.env` using the same database as the booking service.

- `RABBITMQ_URL` defaults to `amqp://127.0.0.1:5672`. Use a dedicated durable queue per database via `RABBITMQ_QUEUE` (default `airline.booking.confirmed`). Use `amqps://` and private credentials for a remote broker.
- Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` and `MAIL_FROM` to your mail provider's settings. Use `SMTP_SECURE=true` for implicit TLS (typically port 465) or `false` for STARTTLS (typically 587). Set both `SMTP_USER` and `SMTP_PASSWORD` for authenticated SMTP. The example uses a local SMTP capture inbox on port 1025 with no credentials.

Start `npm run start:notifications` in a separate terminal. This worker publishes pending confirmations to RabbitMQ and consumes them. The event contains the booking ID and attempt number. The consumer reads the customer's email and flight details from MySQL and skips bookings already cancelled. It records successful SMTP acceptance before acknowledging the message. Duplicate deliveries are ignored after that record commits. A crash between SMTP acceptance and the database commit can still cause a duplicate email.

SMTP failures retry after 30, 60, 120 and 240 seconds. Inspect `BookingConfirmations` for `sentAt`, `skippedAt` or `failedAt`. After fixing a failure, requeue a specific failed confirmation with `UPDATE BookingConfirmations SET attempts=0, failedAt=NULL, publishedAt=NULL, nextAttemptAt=UTC_TIMESTAMP() WHERE bookingId=123 AND failedAt IS NOT NULL AND sentAt IS NULL`. Replace 123 with the booking ID.

## City and flight management

Public `GET /api/v1/cities` lists cities by name. Add `?name=Ben` to filter by a case-insensitive name prefix. An empty name returns all cities, and percent signs and underscores are treated as literal characters. `GET /api/v1/cities/:id` returns one city. Use an administrator bearer token for `POST /api/v1/cities` and `PATCH /api/v1/cities/:id` with a JSON body such as `{"name":"Kolkata"}`. Names are trimmed and must be unique. `DELETE /api/v1/cities/:id` removes an unused city. Duplicate names and deletion of a city with airports return HTTP 409.

Administrators can send `PATCH /api/v1/flights/:id` with one or more of `price`, `departureTime`, `arrivalTime`, `boardingGate`, `flightNumber`, `flightType`, `cabinClass`, `airplaneId`, `airlineId`, `departureAirportId` and `arrivalAirportId`. For example, `{"price":5400,"departureTime":"2030-01-20T06:30:00Z"}`. Use positive integer prices, ISO timestamps with a timezone, and distinct airport codes. Arrival must follow departure even when only one time changes. Changing the airplane also updates the model number. Use `null` to clear a gate or cabin class. Seat changes use `PATCH /api/v1/flights/:id/seats`. Existing bookings retain their agreed total.

## Flight data

Flight numbers must be unique per UTC departure date. Case and trailing spaces follow the database's flight-number collation. Duplicate creates or updates return HTTP 409. A flight number can be reused on another UTC date. The migration checks existing flights and stops if conflicts need resolution.

When an administrator creates a flight, its initial `totalSeats` comes from the selected airplane's capacity. Set airplane capacity before creating the flight. A zero capacity creates a flight with no available seats, and an unset capacity returns HTTP 400. A supplied `totalSeats` is ignored. Later capacity changes do not alter existing flight inventory.

Flight search accepts `departureAirportId` and `arrivalAirportId` independently using three-letter airport codes, plus non-negative whole-number `minPrice` and `maxPrice` bounds. For example, `GET /api/v1/flights?departureAirportId=BLR&maxPrice=5000`. Bounds are inclusive. A round trip can use both separate airport fields and reverses them for the return. Use either `trips` or the separate airport fields, and either `price` or the separate price bounds. Mixing overlapping forms returns HTTP 400.


The seeders populate airplanes, seats and two example airports. They are intended for a fresh database; do not rerun them on an already seeded database. Add flight records separately before searching. Startup does not create or modify seed data.

Check `GET http://localhost:4000/api/v1/info` for booking and `GET http://localhost:3000/api/v1/info` and `GET http://localhost:3000/api/v1/flights` for flights. Sort supports fields `id`, `flightNumber`, `price`, `departureTime`, `arrivalTime`, and `totalSeats`, using for example `sort=price_ASC.departureTime_DESC`.

Date searches default to UTC; set `FLIGHT_SEARCH_UTC_OFFSET_MINUTES` for a fixed offset, or `FLIGHT_SEARCH_AIRPORT_TIMEZONES=true` to use each departure airport's IANA time zone. In airport-time-zone mode, searches fail explicitly if any selected departure airport has no time zone; populate those values before searching.

## Testing

Run 
pm test for the unit and HTTP tests. With MySQL running, `npm run test:smoke` tests flight search and `npm run test:gateway` starts all three servers and tests the gateway flow. Each MySQL test creates, migrates, seeds, and drops its own uniquely named temporary database. The MySQL user must have CREATE and DROP DATABASE privileges.
