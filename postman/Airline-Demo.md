# Airline Booking System in Postman

Import the collection from `collections/Airline-Demo.postman_collection.json` and the environment from `environments/Airline-Local.postman_environment.json`. Select **Airline | Local demo** and paste the password from `../docs/demo-access.txt` into the local value of `demoPassword`. Keep that value local. The collection saves tokens after login and uses the demo database configured by the project’s private .env.

The collection includes 52 saved response examples. Expand a request in the sidebar to view its examples without sending a request. Folder 05 has 15 domestic and 15 international return trips. Folder 04 has customer1’s history and four individual booking outcomes.

Start with **01 • Service status**, then sign in under **02 • Sign in**. The default customer is customer1. Use **03 • Explore flights and cities** for search and **04 • Booking history and invoices** for the four booking outcomes. For a PDF use Send and Download. The local inbox is at http://127.0.0.1:8025.

Run one folder at a time. The gateway allows 30 requests in two minutes per IP and the authentication routes allow 30 requests in 15 minutes. The public search examples in folder 05 use the flight server directly. Select only that folder in Collection Runner and attach `Airline-routes.csv` to check all 15 domestic and international route pairs. For another customer, copy that row’s email and four booking IDs into the environment and sign in again. The two access-denial examples in folder 04 assume customer1.

The role and catalog folders create a fresh test user and temporary catalog entries. The company folder creates two flights with one number on different dates. Run mutations in order and use the appropriate login first. The company account belongs to airline 1. The temporary catalog cleanup requests target only IDs from the catalog folder.

For a live sandbox demonstration, use folder 09 manually. Reserve seats, replay the reservation and create the payment intent. Use the saved `intentId` and `stripeAccount` with the Stripe CLI in sandbox mode. Confirm while the five-minute hold is active. A signed callback updates the booking and the invoice worker runs every minute. Folder 10 cancels the new booking and verifies seat restoration. A paid cancellation also requests a refund. Repeating the cancellation is safe.

Use the connected account from Postman for the sandbox confirmation. Replace both placeholders with the current environment values.

```powershell
stripe payment_intents confirm <intentId> --stripe-account <stripeAccount> --payment-method pm_card_visa --return-url http://127.0.0.1:3001/
```

The flight and booking services use ports 3000 and 4000, the gateway uses 3001 and Mailpit uses 8025. The booking service, confirmation worker, RabbitMQ, Mailpit and the Stripe Connect listener must be running for the full payment and notification flow. See the project README for startup commands. The internal inventory and webhook requests only check rejection of unauthorized calls.
