# Live Execution Evidence Report — Mini Shop API Lab (V1)

- **Run ID:** `run_f4e746d2-9`
- **Target Backend:** `https://minishop.ivshcm.com`
- **Executed At:** `2026-12-12T03:50:46.085Z`
- **Summary:** **55/55 PASS** (100%), **0 FAIL**, **0 SETUP_ERROR**
- **Executable Test Rate:** **100%**
- **API Operation Coverage:** **10/10 (100%)**
- **Observed HTTP Status Codes:** `200, 201, 404, 409, 422`

## Operations Breakdown
| Method | Path | Operation ID | Total | PASS | FAIL | SETUP_ERROR | HTTP Codes |
| :--- | :--- | :--- | :-: | :-: | :-: | :-: | :--- |
| `GET` | `/api/v1/products` | `listProducts` | 3 | 3 | 0 | 0 | `200, 422` |
| `GET` | `/api/v1/products/{productId}` | `getProduct` | 4 | 4 | 0 | 0 | `200, 404, 422` |
| `POST` | `/api/v1/customers` | `createCustomer` | 9 | 9 | 0 | 0 | `201, 409, 422` |
| `GET` | `/api/v1/customers/{customerId}` | `getCustomer` | 4 | 4 | 0 | 0 | `200, 404, 422` |
| `POST` | `/api/v1/carts` | `createCart` | 5 | 5 | 0 | 0 | `201, 404, 422` |
| `GET` | `/api/v1/carts/{cartId}` | `getCart` | 4 | 4 | 0 | 0 | `200, 404, 422` |
| `PUT` | `/api/v1/carts/{cartId}/items/{productId}` | `setCartItem` | 11 | 11 | 0 | 0 | `200, 404, 422` |
| `POST` | `/api/v1/orders` | `createOrder` | 6 | 6 | 0 | 0 | `201, 404, 409, 422` |
| `GET` | `/api/v1/orders/{orderId}` | `getOrder` | 4 | 4 | 0 | 0 | `200, 404, 422` |
| `POST` | `/api/v1/orders/{orderId}/cancel` | `cancelOrder` | 5 | 5 | 0 | 0 | `200, 404, 409, 422` |

## Test Execution Results
| Stable ID | Operation | Category | Verdict | HTTP | Latency (ms) | Title |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `TC-cancelOrder-NEG-001` | `cancelOrder` | `NEGATIVE` | **PASS** | `422` | 300.2 | Cancel Order — Malformed Path UUID "orderId" |
| `TC-cancelOrder-NEG-002` | `cancelOrder` | `NEGATIVE` | **PASS** | `404` | 299.59 | Cancel Order — Non-existent "orderId" Returns 404 |
| `TC-cancelOrder-NEG-003` | `cancelOrder` | `NEGATIVE` | **PASS** | `409` | 2667.68 | Cancel Order — Repeat Cancellation State Conflict (409) |
| `TC-cancelOrder-POS-001` | `cancelOrder` | `POSITIVE` | **PASS** | `200` | 2063.24 | Cancel Order — Valid Happy Path |
| `TC-cancelOrder-SEC-001` | `cancelOrder` | `SECURITY` | **PASS** | `422` | 281.47 | Cancel Order — Reject SQLi Probe in Path "orderId" |
| `TC-createCart-NEG-001` | `createCart` | `NEGATIVE` | **PASS** | `422` | 281.03 | Create Cart — Missing Required Field "customerId" |
| `TC-createCart-NEG-002` | `createCart` | `NEGATIVE` | **PASS** | `422` | 576.45 | Create Cart — Reject Unexpected Extra Property |
| `TC-createCart-NEG-003` | `createCart` | `NEGATIVE` | **PASS** | `422` | 284.57 | Create Cart — Malformed UUID in "customerId" |
| `TC-createCart-NEG-004` | `createCart` | `NEGATIVE` | **PASS** | `404` | 296.25 | Create Cart — Non-existent "customerId" Returns 404 |
| `TC-createCart-POS-001` | `createCart` | `POSITIVE` | **PASS** | `201` | 860.34 | Create Cart — Valid Happy Path |
| `TC-createCustomer-BND-001` | `createCustomer` | `BOUNDARY` | **PASS** | `422` | 282.49 | Create Customer — Boundary Empty String name (len < 1) |
| `TC-createCustomer-BND-002` | `createCustomer` | `BOUNDARY` | **PASS** | `422` | 278.41 | Create Customer — Boundary Exceeds MaxLength name (101 chars) |
| `TC-createCustomer-NEG-001` | `createCustomer` | `NEGATIVE` | **PASS** | `422` | 284.81 | Create Customer — Missing Required Field "name" |
| `TC-createCustomer-NEG-002` | `createCustomer` | `NEGATIVE` | **PASS** | `422` | 289.87 | Create Customer — Missing Required Field "email" |
| `TC-createCustomer-NEG-003` | `createCustomer` | `NEGATIVE` | **PASS** | `422` | 284.82 | Create Customer — Reject Unexpected Extra Property |
| `TC-createCustomer-NEG-004` | `createCustomer` | `NEGATIVE` | **PASS** | `422` | 278 | Create Customer — Malformed Email Format |
| `TC-createCustomer-NEG-005` | `createCustomer` | `NEGATIVE` | **PASS** | `409` | 605.31 | Create Customer — Duplicate Unique Field Conflict (409) |
| `TC-createCustomer-POS-001` | `createCustomer` | `POSITIVE` | **PASS** | `201` | 297.5 | Create Customer — Valid Happy Path |
| `TC-createCustomer-SEC-001` | `createCustomer` | `SECURITY` | **PASS** | `422` | 292.97 | Create Customer — Reject Null-Byte Injection in "name" |
| `TC-createOrder-NEG-001` | `createOrder` | `NEGATIVE` | **PASS** | `422` | 278.66 | Create Order — Missing Required Field "cartId" |
| `TC-createOrder-NEG-002` | `createOrder` | `NEGATIVE` | **PASS** | `422` | 1996.15 | Create Order — Reject Unexpected Extra Property |
| `TC-createOrder-NEG-003` | `createOrder` | `NEGATIVE` | **PASS** | `422` | 278.13 | Create Order — Malformed UUID in "cartId" |
| `TC-createOrder-NEG-004` | `createOrder` | `NEGATIVE` | **PASS** | `404` | 292.83 | Create Order — Non-existent "cartId" Returns 404 |
| `TC-createOrder-NEG-005` | `createOrder` | `NEGATIVE` | **PASS** | `409` | 893.01 | Create Order — Empty Container State Conflict (409) |
| `TC-createOrder-POS-001` | `createOrder` | `POSITIVE` | **PASS** | `201` | 2637.35 | Create Order — Valid Happy Path |
| `TC-getCart-NEG-001` | `getCart` | `NEGATIVE` | **PASS** | `422` | 530.22 | Get Cart — Malformed Path UUID "cartId" |
| `TC-getCart-NEG-002` | `getCart` | `NEGATIVE` | **PASS** | `404` | 558.38 | Get Cart — Non-existent "cartId" Returns 404 |
| `TC-getCart-POS-001` | `getCart` | `POSITIVE` | **PASS** | `200` | 1138.02 | Get Cart — Valid Happy Path |
| `TC-getCart-SEC-001` | `getCart` | `SECURITY` | **PASS** | `422` | 277.7 | Get Cart — Reject SQLi Probe in Path "cartId" |
| `TC-getCustomer-NEG-001` | `getCustomer` | `NEGATIVE` | **PASS** | `422` | 294.12 | Get Customer — Malformed Path UUID "customerId" |
| `TC-getCustomer-NEG-002` | `getCustomer` | `NEGATIVE` | **PASS** | `404` | 352.26 | Get Customer — Non-existent "customerId" Returns 404 |
| `TC-getCustomer-POS-001` | `getCustomer` | `POSITIVE` | **PASS** | `200` | 617.5 | Get Customer — Valid Happy Path |
| `TC-getCustomer-SEC-001` | `getCustomer` | `SECURITY` | **PASS** | `422` | 280.35 | Get Customer — Reject SQLi Probe in Path "customerId" |
| `TC-getOrder-NEG-001` | `getOrder` | `NEGATIVE` | **PASS** | `422` | 279.56 | Get Order — Malformed Path UUID "orderId" |
| `TC-getOrder-NEG-002` | `getOrder` | `NEGATIVE` | **PASS** | `404` | 304.85 | Get Order — Non-existent "orderId" Returns 404 |
| `TC-getOrder-POS-001` | `getOrder` | `POSITIVE` | **PASS** | `200` | 2382.22 | Get Order — Valid Happy Path |
| `TC-getOrder-SEC-001` | `getOrder` | `SECURITY` | **PASS** | `422` | 279.05 | Get Order — Reject SQLi Probe in Path "orderId" |
| `TC-getProduct-NEG-001` | `getProduct` | `NEGATIVE` | **PASS** | `422` | 522.25 | Get Product — Malformed Path UUID "productId" |
| `TC-getProduct-NEG-002` | `getProduct` | `NEGATIVE` | **PASS** | `404` | 304.16 | Get Product — Non-existent "productId" Returns 404 |
| `TC-getProduct-POS-001` | `getProduct` | `POSITIVE` | **PASS** | `200` | 574.74 | Get Product — Valid Happy Path |
| `TC-getProduct-SEC-001` | `getProduct` | `SECURITY` | **PASS** | `422` | 285.05 | Get Product — Reject SQLi Probe in Path "productId" |
| `TC-listProducts-BND-001` | `listProducts` | `BOUNDARY` | **PASS** | `422` | 528.52 | List Products — Query "sku" Exceeds MaxLength (41) |
| `TC-listProducts-POS-001` | `listProducts` | `POSITIVE` | **PASS** | `200` | 297.37 | List Products — Valid Happy Path |
| `TC-listProducts-POS-002` | `listProducts` | `POSITIVE` | **PASS** | `200` | 291.7 | List Products — With Query Param "sku" |
| `TC-setCartItem-BND-001` | `setCartItem` | `BOUNDARY` | **PASS** | `200` | 1474.5 | Set Cart Item — Boundary Minimum quantity=1 |
| `TC-setCartItem-BND-002` | `setCartItem` | `BOUNDARY` | **PASS** | `422` | 1184.66 | Set Cart Item — Boundary Below Minimum quantity=0 |
| `TC-setCartItem-BND-003` | `setCartItem` | `BOUNDARY` | **PASS** | `200` | 1261.02 | Set Cart Item — Boundary Maximum quantity=99 |
| `TC-setCartItem-BND-004` | `setCartItem` | `BOUNDARY` | **PASS** | `422` | 1425.75 | Set Cart Item — Boundary Above Maximum quantity=100 |
| `TC-setCartItem-NEG-001` | `setCartItem` | `NEGATIVE` | **PASS** | `422` | 1437.43 | Set Cart Item — Missing Required Field "quantity" |
| `TC-setCartItem-NEG-002` | `setCartItem` | `NEGATIVE` | **PASS** | `422` | 1419.16 | Set Cart Item — Reject Unexpected Extra Property |
| `TC-setCartItem-NEG-003` | `setCartItem` | `NEGATIVE` | **PASS** | `422` | 2004.03 | Set Cart Item — Malformed Path UUID "cartId" |
| `TC-setCartItem-NEG-004` | `setCartItem` | `NEGATIVE` | **PASS** | `404` | 1502.42 | Set Cart Item — Non-existent "cartId" Returns 404 |
| `TC-setCartItem-POS-001` | `setCartItem` | `POSITIVE` | **PASS** | `200` | 1234.28 | Set Cart Item — Valid Happy Path |
| `TC-setCartItem-SEC-001` | `setCartItem` | `SECURITY` | **PASS** | `422` | 553.09 | Set Cart Item — Reject SQLi Probe in Path "cartId" |
| `TC-setCartItem-STF-001` | `setCartItem` | `STATEFUL` | **PASS** | `200` | 1797.76 | Set Cart Item — Idempotency Check (Resend Same PUT Request) |