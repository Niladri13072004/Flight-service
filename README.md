# SkyRoute ✈️

**Search flights, choose a seat and book an entire round trip in one checkout.** SkyRoute is a full-stack airline booking demo with a browser interface, independently running Node.js services and a Stripe sandbox integration. Follow a reservation from a five-minute seat hold to a paid invoice, an emailed PDF ticket and an interactive airport walkthrough.

[Run locally](#run-locally) · [Try a booking](#try-a-booking) · [First-time setup](#first-time-setup) · [Architecture](#architecture) · [API reference](#api-reference) · [Postman](#postman-demo) · [Troubleshooting](#troubleshooting)

> [!NOTE]
> Flights and tickets are for demonstration. Payments and refunds use Stripe test mode. A real SMTP configuration can deliver real email, so use an address you control.

## Run locally

### Returning to an existing Windows installation

Open the project root in VS Code and run this in PowerShell.

```powershell
npm run start:all
```

When startup completes, open **[SkyRoute on localhost](http://127.0.0.1:3001/flights)**. The gateway serves the frontend and walkthrough. Keep the terminal open while it manages processes.

The [Windows launcher](scripts/start-local-all.js) checks MySQL connectivity, starts the local RabbitMQ helper if needed, starts missing application processes and verifies the Stripe listener secret. If MySQL is unreachable, the launcher asks Windows for permission to start `MySQL80`. Approve the prompt if it appears. RabbitMQ can take up to two minutes to become available.

**Ctrl+C** stops the application processes and listener started by this launcher. Existing services, the Windows MySQL service and independently started RabbitMQ or Mailpit processes can remain running.

> [!IMPORTANT]
> The launcher expects `Documents/New project/airline-notifications/start-local.ps1` and `Documents/New project/airline-payments/stripe.exe` under the Windows user profile. These local tools are separate from the repository. On another machine, follow [first-time setup](#first-time-setup) and [manual startup](#manual-startup).

## Try a booking

With the showcase data installed, try [Kolkata → Dubai](http://127.0.0.1:3001/api/v1/flights?trips=CCU-DXB&tripDate=2027-02-10&tripType=O&paxType=A-1_C-0_I-0&cabinClass=E&intl=true) or [Kolkata ⇄ Dubai](http://127.0.0.1:3001/api/v1/flights?trips=CCU-DXB&tripDate=2027-02-10&tripType=R&returnDate=2027-02-17&paxType=A-1_C-0_I-0&cabinClass=E&intl=true). Choose future dates if the example dates have passed.

| Step | What to try | What to expect |
| --- | --- | --- |
| Search | Choose one adult in Economy. Select the outbound flight and, for a return journey, the inbound flight. | The CCU → DXB demo fare is ₹22,000. The return is ₹23,000. |
| Review | Check flight times, cabin and total. | Both legs cost ₹45,000 for one traveller at those fares. |
| Passengers | Sign in, enter the traveller’s name, phone and confirmation email. | The contact email determines where the ticket goes. |
| Seats | Pick an available seat for each traveller on each flight. | Other cabins are locked. Reserving starts a five-minute hold. |
| Payment | Use Stripe’s sandbox Visa `4242 4242 4242 4242`, a future expiry and any three-digit CVC. | One payment covers both legs. The app checks the booking while Stripe confirms payment. |
| Walkthrough | Wait for the invoice to become ready. | The airport walkthrough opens at `/flights/LET'S_GO`. Browser **Back** returns to **My trips**. |
| My trips | Download the ticket and invoice, then cancel the test trip if desired. | Cancelling either leg of a shared checkout releases both reservations and requests one refund for the paid trip. |

Each traveller, including an infant, occupies one seat at the listed fare in this demo. The seat map represents cabin availability for the demo. The airport walkthrough is a bundled experience with its own sample signage.

### Browser routes

| Page | URL |
| --- | --- |
| Home | `/flights` |
| Search results | `/api/v1/flights?trips=CCU-DXB&tripDate=2027-02-10&tripType=O&paxType=A-1_C-0_I-0&cabinClass=E&intl=true` |
| Flight review | `/flights/booking/review/` |
| Passenger details | `/flights/booking/passenger-details/` |
| Seat selection | `/flights/booking/checkout/seats` |
| Payment | `/payment/?bookingId=123` |
| Booking history | `/flights#trips` |

Search URLs can be shared. Review and seat selection depend on the current tab’s selection. The gateway serves HTML for browser searches that include `trips` and `tripDate` and prefer HTML. Send `Accept: application/json` to use the same URL as an API.

## First-time setup

Use Node.js with npm, MySQL and a terminal in the repository root. Full checkout also needs Stripe sandbox access and the Stripe CLI. Email delivery needs RabbitMQ and an SMTP server. Google sign-in is optional.

### 1. Install dependencies and configure the project

```powershell
npm ci
Copy-Item .env.example .env
```

Copy the template only on a new installation. Keep the existing `.env` when updating. See [the configuration template](.env.example) for defaults.

| Setting | Purpose |
| --- | --- |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | Shared MySQL connection. Choose the database name for the setup path below before running migrations. |
| `JWT_SECRET`, `FLIGHT_SERVICE_TOKEN` | Two separate random secrets, each at least 32 bytes. Share the JWT configuration across services and the internal token between booking and flight. |
| `FLIGHT_PORT`, `BOOKING_PORT`, `GATEWAY_PORT` | Numeric ports, defaulting to `3000`, `4000` and `3001` respectively. |
| `FLIGHT_SERVICE_URL`, `BOOKING_SERVICE_URL` | Optional HTTP(S) origins for services running elsewhere. Omit the API path. |
| `DEMO_DAILY_SCHEDULE`, `FLIGHT_SEARCH_AIRPORT_TIMEZONES` | Enable repeated showcase schedules and departure-local date searches independently. |
| `FIREBASE_PROJECT_ID` | Firebase project used to verify Google sign-in. |
| `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` | Matching sandbox server key, browser key and listener signing secret. |
| `RABBITMQ_URL`, `RABBITMQ_QUEUE` | Broker connection and confirmation queue. Use a distinct queue per database. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` | Mail transport, credentials and sender address. |

Run the following command twice and save each generated value in a different secret field in your private `.env`.

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

### 2. Choose a database setup

**Option A · Full showcase** — Use this for the sample schedules, demo accounts and Postman scenarios. Set `DB_NAME=airline_booking_development` and `DEMO_DAILY_SCHEDULE=true`. Configure the Stripe sandbox secret key. The MySQL user needs permission to create databases and read both source schemas.

Run the first two scripts only for missing source databases. They load the [flight datasets](data/) into `airline_domestic_20270120` and `airline_international_20270120` on the default MySQL port. Replace both account placeholders with distinct connected sandbox accounts enabled for card payments.

```powershell
node scripts/create-domestic-database.js
node scripts/create-international-database.js
npx sequelize-cli db:create
npx sequelize-cli db:migrate
node scripts/seed-demo.js acct_FIRST acct_SECOND
node scripts/seed-ccu-dxb-demo.js
```

The [showcase seed](scripts/seed-demo.js) requires empty target tables and writes local login details to `docs/demo-access.txt`. It refuses to overwrite existing credentials. Skip the standard seeders on this path. Keep the source databases available because the flight service reads them to build its schedule cache. Restart that service after changing the templates.

**Option B · Basic catalog** — Use a fresh database such as `flight_service_development` with `DEMO_DAILY_SCHEDULE=false`.

```powershell
npx sequelize-cli db:create
npx sequelize-cli db:migrate
npx sequelize-cli db:seed:all
```

This creates example airplanes, seats and airports. To make flights bookable, [create an administrator](#accounts-and-access), [register a seller](#selling-airlines) and create future flights through the API.

**Updating an existing database** — Back up the database, install changed dependencies with `npm ci`, apply pending migrations with `npx sequelize-cli db:migrate` and restart the services. Skip database creation and seeding on routine restarts.

### Manual startup

Start MySQL first. For email, start RabbitMQ and your SMTP server or local Mailpit instance. Run each application command in a separate terminal.

| Process | Development command | Default address or function |
| --- | --- | --- |
| Flight service | `npm run dev:flight` | [Port 3000](http://127.0.0.1:3000/api/v1/info) · schedules and seat inventory |
| Booking service | `npm run dev:booking` | [Port 4000](http://127.0.0.1:4000/api/v1/info) · accounts, checkout, payment and recovery jobs |
| Gateway | `npm run dev:gateway` | [Port 3001](http://127.0.0.1:3001/flights) · browser app and public API |
| Notification worker | `npm run start:notifications` | Publishes and consumes RabbitMQ confirmation events |

For payments, start the [Stripe listener](#stripe-sandbox) in another terminal. If setting the signing secret for the first time, restart the booking service after saving it. Use `npm run start:flight`, `npm run start:booking` and `npm run start:gateway` to run without nodemon.

## Architecture

```mermaid
flowchart LR
    Browser["SkyRoute browser app"] --> Gateway["Gateway · 3001"]
    Postman --> Gateway
    Gateway --> Flight["Flight · 3000"]
    Gateway --> Booking["Booking · 4000"]
    Booking -->|Axios seat operations| Flight
    Flight --> DB[(MySQL)]
    Booking --> DB
    Gateway -->|Authorization| DB
    Booking -->|Payments, refunds and invoices| Stripe["Stripe sandbox"]
    Stripe -->|Signed events via CLI| Gateway
    Worker["Notification worker"] -->|Read and update confirmations| DB
    Worker -->|Publish| RabbitMQ
    RabbitMQ -->|Deliver| Worker
    Worker -->|SMTP with PDF| Inbox
```

The services share one application database. Each service runs in its own process. The booking service records a pending operation before calling the flight service. This lets it recover if a response is lost or one process restarts.

| Record | Responsibility |
| --- | --- |
| `Users`, `Airlines` | Account identity, roles and the seller’s connected Stripe account |
| `Cities`, `Airports`, `Airplanes`, `Seats` | Geography, airport time zones, aircraft and cabin layout data |
| `Flights` | A dated departure, fare, selling airline and remaining inventory |
| `Bookings` | Passenger and contact details, selected seats, itinerary, payment, transfers and invoice state |
| `SeatReservations` | One inventory operation per booking ID, including the agreed price and whether seats were released |
| `BookingConfirmations` | Durable publication, delivery attempts and SMTP outcome |

## API reference

Paths are relative to `http://localhost:3001/api/v1`. Protected routes require `Authorization: Bearer <token>`. Use `x-idempotency-key` for booking creation and payment retries.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/info` | Public | Gateway status |
| POST | `/auth/signup`, `/auth/login` | Public | Register and sign in |
| POST | `/auth/google` | Public | Exchange a verified Google Firebase ID token |
| PATCH | `/auth/users/:id/role` | Admin | Replace a user's roles |
| POST, DELETE | `/auth/users/:id/roles/:role` | Admin | Add or remove a role |
| PATCH | `/auth/users/:id/airline` | Admin | Link or unlink an airline |
| GET | `/flights/discover`, `/flights/review` | Public | Browse airports and routes or recheck selected flights and totals |
| GET | `/flights`, `/flights/:id` | Public | Search and view flights |
| POST | `/flights` | Admin or flight company | Create a flight |
| PATCH | `/flights/:id`, `/flights/:id/seats` | Admin or flight company | Update a flight or inventory |
| GET | `/cities`, `/cities/:id` | Public | List, search and view cities |
| POST, PATCH, DELETE | `/cities`, `/cities/:id` | Admin | Manage cities |
| GET | `/airports`, `/airports/:id` | Public | View airports |
| POST, DELETE | `/airports`, `/airports/:id` | Admin | Manage airports |
| GET | `/airplanes`, `/airplanes/:id` | Public | View aircraft |
| POST, PATCH, DELETE | `/airplanes`, `/airplanes/:id` | Admin | Manage aircraft |
| GET | `/bookings/seat-map/:flightId` | Signed in | View cabin layout and availability |
| POST | `/bookings/checkout` | Signed in | Reserve one or two flights with passenger details |
| GET | `/bookings/payment-config` | Signed in | Fetch the sandbox publishable key |
| GET | `/bookings/:id/ticket` | Booking owner | Download the confirmed ticket PDF |
| POST | `/bookings` | Customer | Reserve seats |
| POST | `/bookings/payments` | Booking owner | Create or resume payment |
| GET | `/bookings`, `/bookings/:id` | Booking owner | View history and details |
| GET | `/bookings/:id/invoice` | Booking owner | Download invoice |
| POST | `/bookings/:id/cancel` | Booking owner | Cancel and release seats |
| POST | `/payments/stripe/webhook` | Stripe signature | Process sandbox callbacks |

Flight-company access is restricted to the user's linked airline. The sections below describe validation, retries and payment setup.

### Search and checkout examples

For a domestic search, try `GET /flights?departureAirportId=DEL&arrivalAirportId=BOM&minPrice=1000&maxPrice=9000`. For a round trip, use `trips=CCU-DXB`, `tripType=R`, `tripDate` and `returnDate`. The browser builds `paxType=A-1_C-0_I-0` for one adult, zero children and zero infants. Cabin codes are `E` (Economy), `W` (Premium Economy), `B` (Business) and `F` (First). The `intl` flag compares the two airport countries.

1. Sign in with `POST /auth/login`. Copy `data.token` into the bearer header for subsequent booking requests.
2. Review the selected flight IDs with `GET /flights/review?ids=101,102&count=1`. Fetch `GET /bookings/seat-map/:flightId` for each leg.
3. Send `POST /bookings/checkout` with a fresh `x-idempotency-key` of up to 200 characters. Substitute real IDs and available seats in this example. Each inner seat list follows passenger order.

```json
{
  "flightIds": [101, 102],
  "passengers": [
    { "type": "Adult", "firstName": "Riya", "lastName": "Sen" }
  ],
  "email": "riya@example.test",
  "phone": "+919999999999",
  "seats": [["19A"], ["21C"]]
}
```

For a one-way trip, supply one flight ID and one seat list. Checkout accepts one to nine passengers and requires at least one adult. Use `Adult`, `Child` or `Infant` for each passenger type.

For a round trip, the outbound and return records share `journey.bookingIds`. Pass either booking ID and the sum of both `totalCost` values to `POST /bookings/payments`. Use a new key for payment. If a response is lost, retry the same operation with its original key and identical body.

### Postman demo

Import the [collection](postman/collections/Airline-Demo.postman_collection.json) and [local environment](postman/environments/Airline-Local.postman_environment.json). Select **Airline | Local demo** and put the generated password from `docs/demo-access.txt` in the local value of `demoPassword`. Keep passwords and tokens out of exported files.

- Run **01** for service checks and **02** for sign-in. The collection stores login tokens in the selected environment.
- Explore searches in **03** and history in **04**. Saved examples can be viewed without making requests. Update IDs and dates to match your database before sending live requests.
- Run **05** with [Airline-routes.csv](postman/Airline-routes.csv) for 15 domestic and 15 international route examples.
- Run **09** and **10** manually for sandbox payment and cancellation. These requests change demo data.

See the [Postman walkthrough](postman/Airline-Demo.md) for request order, permissions and cleanup. The gateway’s default limit is 30 requests per IP every two minutes. The auth router also applies its own limit.

## Accounts and access

Sign up with an email and a password of 8–72 UTF-8 bytes. Login returns a one-hour JWT. The authenticated account determines booking ownership. The confirmation email can differ from the login email.

| Role | Permissions |
| --- | --- |
| `customer` | Reserve seats, pay, view personal bookings, download documents and cancel trips |
| `flight_company` | Create and update flights and manage inventory for the linked airline |
| `admin` | Manage the catalog, all airlines’ flights, user roles and airline links |

Bootstrap the first administrator with `node scripts/set-user-role.js EMAIL admin` after creating an account. The script and `PATCH /auth/users/:id/role` replace the role set. Use the plural `roles` endpoints to add or remove a single role. At least one role must remain. Account permissions are checked against the database on each request.

Link a company user with `PATCH /auth/users/:id/airline` and `{"airlineId":1}`. Use `null` to unlink. A linked company user can omit the airline ID when creating a flight. Legacy numeric booking owners require separate verification before linking them to a new account.

### Google sign-in

Enable Google in Firebase Authentication and authorize the browser hostname, such as `127.0.0.1`. Copy [firebase.example.js](src/utils/firebase.example.js) to `src/utils/firebase.js` if you do not already have a local copy. Replace the placeholders with your Firebase web app configuration and set `FIREBASE_PROJECT_ID` to the same project. The booking service verifies the Firebase ID token and issues a SkyRoute JWT. If the email already belongs to a password account, use password login. Accounts are never linked automatically.

## Booking and payment

| Event | What the application does |
| --- | --- |
| Customer reserves seats | Saves the booking first. The flight service records the price, seller and inventory change in one transaction keyed by booking ID. |
| Flight service times out | A reservation can remain `reserve_pending` after HTTP 503. Recovery retries the operation. The customer can still check history. |
| Return seat is unavailable | Compensates for the failed checkout by releasing the outbound hold. |
| Customer closes the payment page | The hold remains until cancellation or expiry. Unpaid holds expire after five minutes. |
| Card payment fails | The customer can retry the existing payment while the hold is valid. |
| Payment succeeds | A verified webhook or reconciliation confirms the booking, queues confirmation and schedules invoice generation. |
| Customer cancels | The service releases seats once and requests a refund for a paid trip. HTTP 202 means release is still pending. Repeat cancellation is safe. |
| Payment succeeds after expiry or cancellation | Recovery requests a refund and keeps the booking cancelled. |

The [booking scheduler](src/utils/common/cron-jobs.js) checks expiry, missed Stripe events and pending invoices at startup and every minute. It checks each eligible payment at most once per five minutes. Pending reservations, releases, refunds, transfers and reversals are retried at startup and every 15 seconds.

The simpler `POST /bookings` accepts `flightId` and `noOfSeats`. Its optional idempotency key protects retries. Without a key, repeat requests can create new holds. Payment requires a held reservation, the original total and an idempotency key. A different payment key for an existing payment or a key reused for a different booking returns HTTP 409.

## Selling airlines

Register a connected sandbox account with `node scripts/register-airline.js acct_ID "Airline name"`. The command verifies active card payments and returns the local airline ID. Administrators must provide this numeric `airlineId` when creating flights. Assign existing flights with `PATCH /api/v1/flights/:id` and `{"airlineId":1}`. Unassigned flights cannot be reserved. Never infer a seller from a flight number.

Each booking saves the connected account at reservation time. Changing a flight's airline affects future reservations only. For a direct charge, initialize Stripe.js with the platform publishable key and `data.stripeAccountId` as the `stripeAccount` option. For a platform charge, omit that option. Retries, refunds and signed callbacks must use the original payment account.

A single airline receives a direct charge on its connected account. For two airlines the sandbox platform creates one charge and the worker transfers each leg's share of the gross settlement amount to its seller. The transfer currency follows the Stripe balance transaction. The return flight receives any rounding remainder. In this case `stripeAccountId` in the payment response is null. Initialize Stripe.js with the platform key alone. Cancellation queues reversals for completed transfers. The recovery worker retries outstanding transfers and reversals every 15 seconds.

## Stripe sandbox

Run `npx sequelize-cli db:migrate` and restart the booking service and gateway. Set `STRIPE_SECRET_KEY` to your Stripe sandbox secret key (`sk_test_`) and `STRIPE_WEBHOOK_SECRET` to the signing secret (`whsec_`) in the booking service's .env. Without these settings the payment endpoint returns HTTP 503. For manual startup, authenticate the Stripe CLI against the same sandbox and run the listener below. The Windows launcher runs this listener for you once configured.

```powershell
stripe listen --events payment_intent.succeeded,payment_intent.payment_failed --forward-to http://127.0.0.1:3001/api/v1/payments/stripe/webhook --forward-connect-to http://127.0.0.1:3001/api/v1/payments/stripe/webhook
```

Use the signing secret printed by the listener. Create a booking and call the payment endpoint within five minutes. The response includes `data.clientSecret` for Stripe.js card confirmation. The service treats booking totals as whole INR and sends paise to Stripe. Keep the client secret private. For a direct charge, use the matching connected account. For a platform charge, omit the --stripe-account option. For a CLI test, use the PaymentIntent ID (the part before `_secret_`) from that response:

```powershell
stripe payment_intents confirm pi_REPLACE_ME --stripe-account acct_REPLACE_ME --payment-method pm_card_visa --return-url http://127.0.0.1:3001/api/v1/info
```

The booking service also periodically checks Stripe for successful payments on pending or cancelled bookings, so it can recover missed webhook events. Expired or cancelled bookings with successful payments enter the refund workflow. Run the database migrations and restart the booking service after updating. The reconciliation check runs once per minute, checking each eligible booking at most once every five minutes.

Use `pm_card_chargeDeclined` to test a failure, then retry the same intent with `pm_card_visa`. Check `GET /api/v1/bookings/:id` for `paymentStatus`. A failed attempt keeps the hold until expiry. Confirmation requires verified Stripe success through a signed event or a server-side payment check. Duplicate and out-of-order callbacks cannot confirm it twice. Late success triggers a refund, with `refund_pending` indicating Stripe accepted a pending refund. Check Stripe for final refund status. Use a separate sandbox per database.

## Paid ticket invoices

Run `npx sequelize-cli db:migrate` and restart the booking service. A verified successful payment queues an invoice on the account that collected the payment. The booking service issues invoices at startup and every minute, retrying failed attempts. The invoice covers the reserved seats at the original booking total in INR. Stripe applies the existing payment without collecting again.

Booking history and detail responses include `invoiceStatus` (null, `pending` or `ready`) and `invoiceUrl` when ready. Send the same bearer token to `GET /api/v1/bookings/:id/invoice` to download the PDF. The endpoint returns 409 while preparing the invoice, 404 for unavailable or unowned invoices and 502 when Stripe is temporarily unavailable. A later cancellation preserves the original purchase invoice. Refund status appears separately in booking history.

## Booking confirmation emails

The booking and its confirmation record commit together. If RabbitMQ or the worker is offline, the database keeps the pending record. The worker publishes the booking ID and attempt number, consumes the event, checks booking status and generates a PDF ticket with one page per passenger per leg.

| Mail destination | Configuration |
| --- | --- |
| Local Mailpit | Start Mailpit with SMTP on `127.0.0.1:1025` and open the [local inbox](http://127.0.0.1:8025). Use the template’s SMTP defaults. |
| Gmail | Set `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_SECURE=false`, `SMTP_USER` and `MAIL_FROM` to the sending address, and `SMTP_PASSWORD` to an app password. |
| Other SMTP provider | Use its verified sender and credentials. Set `SMTP_SECURE=true` for implicit TLS or `false` for STARTTLS. |

The recipient is the confirmation email entered during checkout, falling back to the account email for bookings without a journey contact. The ticket is also available in **My trips**. Its barcode identifies the booking, leg and passenger position. Stripe provides a separate purchase invoice.

After changing SMTP settings, restart the notification worker. Check `BookingConfirmations` if mail is missing.

```sql
SELECT bookingId, publishedAt, sendingAt, sentAt, failedAt, skippedAt,
       attempts, nextAttemptAt
FROM BookingConfirmations
WHERE bookingId = 123;
```

Replace `123` with the booking ID. A populated `sentAt` records SMTP acceptance. If `sendingAt` is set and `sentAt` remains empty after a timeout or interruption, check the provider’s logs before retrying. Automatic retries pause in this state to avoid duplicate emails. Record `sentAt` for confirmed delivery. Only clear `sendingAt` and `publishedAt` for a retry after confirming non-delivery.

For a failed record, fix the underlying cause and requeue only the affected booking after checking that no send is in progress.

```sql
UPDATE BookingConfirmations
SET attempts = 0, failedAt = NULL, publishedAt = NULL, nextAttemptAt = UTC_TIMESTAMP()
WHERE bookingId = 123 AND failedAt IS NOT NULL AND sentAt IS NULL
  AND sendingAt IS NULL AND skippedAt IS NULL;
```

## City and flight management

Public `GET /api/v1/cities` lists cities by name. Add `?name=Ben` to filter by a case-insensitive name prefix. An empty name returns all cities, and percent signs and underscores are treated as literal characters. `GET /api/v1/cities/:id` returns one city. Use an administrator bearer token for `POST /api/v1/cities` and `PATCH /api/v1/cities/:id` with a JSON body such as `{"name":"Kolkata"}`. Names are trimmed and must be unique. `DELETE /api/v1/cities/:id` removes an unused city. Duplicate names and deletion of a city with airports return HTTP 409.

Administrators can send `PATCH /api/v1/flights/:id` with one or more of `price`, `departureTime`, `arrivalTime`, `boardingGate`, `flightNumber`, `flightType`, `cabinClass`, `airplaneId`, `airlineId`, `departureAirportId` and `arrivalAirportId`. For example, `{"price":5400,"departureTime":"2030-01-20T06:30:00Z"}`. Use positive integer prices, ISO timestamps with a timezone, and distinct airport codes. Arrival must follow departure even when only one time changes. Changing the airplane also updates the model number. Use `null` to clear a gate or cabin class. Seat changes use `PATCH /api/v1/flights/:id/seats`. Existing bookings retain their agreed total.

## Flight data

Flight numbers must be unique per UTC departure date. Case and trailing spaces follow the database's flight-number collation. Duplicate creates or updates return HTTP 409. A flight number can be reused on another UTC date. The migration checks existing flights and stops if conflicts need resolution.

When an administrator creates a flight, its initial `totalSeats` comes from the selected airplane's capacity. Set airplane capacity before creating the flight. A zero capacity creates a flight with no available seats, and an unset capacity returns HTTP 400. A supplied `totalSeats` is ignored. Later capacity changes do not alter existing flight inventory.

Flight search accepts `departureAirportId` and `arrivalAirportId` independently using three-letter airport codes, plus non-negative whole-number `minPrice` and `maxPrice` bounds. For example, `GET /api/v1/flights?departureAirportId=BLR&maxPrice=5000`. Bounds are inclusive. A round trip can use both separate airport fields and reverses them for the return. Use either `trips` or the separate airport fields, and either `price` or the separate price bounds. Mixing overlapping forms returns HTTP 400.

Sort supports fields `id`, `flightNumber`, `price`, `departureTime`, `arrivalTime`, and `totalSeats`, using for example `sort=price_ASC.departureTime_DESC`.

Date searches default to UTC; set `FLIGHT_SEARCH_UTC_OFFSET_MINUTES` for a fixed offset, or `FLIGHT_SEARCH_AIRPORT_TIMEZONES=true` to use each departure airport's IANA time zone. In airport-time-zone mode, searches fail explicitly if any selected departure airport has no time zone; populate those values before searching.

## Testing

Run these commands from the repository root.

| Command | Coverage |
| --- | --- |
| `npm test` | Automated tests for authentication, search, reservations, gateway routing, Stripe event handling and notifications |
| `node --test --test-concurrency=1 tests/*.test.js` | Run the test files sequentially on slower machines |
| `npm run test:smoke` | Flight search with a temporary MySQL database |
| `npm run test:gateway` | Gateway and service integration with a temporary MySQL database |
| `node src/notification-index.js --verify-smtp` | SMTP connection, TLS and login without sending a message |

The MySQL tests require permission to create and drop temporary databases. To check actual delivery, make a new sandbox booking with an inbox you control. Verify one confirmation with a PDF attachment, the invoice download, the walkthrough and Back navigation. Cancel the booking, then verify the original seat is available and Stripe has one successful sandbox refund.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| The launcher cannot start MySQL | Check `MySQL80` in Windows Services and approve elevation. If using a different service name or host, start the configured server manually. |
| The gateway works but search fails | Check the flight service directly and verify MySQL access. The gateway’s `/api/v1/info` reports its own status only. |
| No flights appear for a date | Check the departure date, cabin, stock and seller. For daily schedules, confirm the demo database name, source schemas and feature flag. |
| Payment succeeded but the booking is pending | Check Stripe test mode, both forwarding targets and the signing secret. Check **My trips** before attempting another payment. |
| The walkthrough has not opened | The confirmation page waits for `invoiceStatus=ready`. Inspect booking-service logs for invoice retries and check that the seller account matches the payment. |
| A ticket appears in Gmail Sent | Check the message’s To address. The SMTP account sends the ticket to the passenger contact. A copy in Sent alone cannot confirm inbox delivery. |
| HTTP 429 | Wait for the retry interval. Run Postman folders separately and avoid rapid polling. |

## Repository guide

| Path | Contents |
| --- | --- |
| [frontend/](frontend/) | Browser navigation, flight search, checkout, seat map and walkthrough wrapper |
| [assets/](assets/) | Bundled airport walkthrough |
| [src/](src/) | Service entry points, routes, controllers, models, migrations and recovery logic |
| [scripts/](scripts/) | Windows launcher, demo data import and administration tools |
| [postman/](postman/) | API collection, local environment template and route examples |
| [tests/](tests/) | Automated tests and integration fixtures |

See [LICENSE](LICENSE) for the project license.
