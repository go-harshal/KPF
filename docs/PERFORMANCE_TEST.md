# Load test at 100 concurrent users (PRD 22, 23.1)

## How to run

    MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true' npm run loadtest -- --seconds 90

It starts its own copy of the API on port 3950 against a new database named `kpf_loadtest_…`, fills it with made-up data, runs, prints the
times and drops that database. It refuses to run with `NODE_ENV=production`. Options are listed at the top of `tools/loadtest/api-load.mjs`.

## What is in the run

- 100 signed-in customers and 5 staff at the same time, each waiting about 2 seconds between requests (about 53 requests a second).
- Customers: address lists, categories, product list, product, price, save cart, order quote, place order, own orders, notifications.
- Staff: dashboard, trend chart, action queue, order list and one order, customer list, monthly and yearly sales report.
- Data: 40 products, 100 customers, 20,500 orders spread over the past year.

## Result on 2026-12-22 (development machine: 2 CPU, 8 GB; API, database and load generator on the same machine)

4,935 requests, none failed.

| Measure | 95 of 100 requests within | Target (PRD 22) |
|---|---|---|
| Reads | 39 ms | 800 ms |
| Saving and ordering | 64 ms | 1.5 s |
| Dashboard, trend, action queue | 624 ms | 3 s |
| Sales reports (monthly and yearly) | 1.3 s | 5 s |

The first run showed the yearly report at 3.5 s; one inefficiency in it was fixed.

## Not measured

- The real server, its network and HTTPS. **Run this again on the server before going live.**
- Web page loading in a browser, and the app on a phone over 4G (PRD 22 has separate targets for both).
- Payments and notifications, which are not built.
- More than 20,500 orders. The report times grow with the number of orders.
