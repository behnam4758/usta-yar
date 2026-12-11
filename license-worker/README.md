# OstaYar automatic license API

This Worker stores one permanent license per Android installation identity and verifies every purchase with Cafe Bazaar Developer API v2 before issuing a signed offline license certificate.

## Required Cloudflare resources

1. Create a Cloudflare D1 database named `ostayar-licenses`.
2. Replace `database_id` in `wrangler.toml` with the D1 database ID.
3. Run `wrangler d1 migrations apply ostayar-licenses --remote` from this folder.
4. Configure these Worker secrets (never put them in Git):
   - `BAZAAR_CLIENT_ID`
   - `BAZAAR_CLIENT_SECRET`
   - `BAZAAR_REFRESH_TOKEN` (optional when an authorization code is supplied to the one-click workflow)
   - `LICENSE_SIGNING_PRIVATE_KEY_PKCS8_B64` (base64-encoded PKCS#8 P-256 private key)
5. Deploy with `wrangler deploy` (or run **OstaYar One-Click Payment Setup and Release** from GitHub Actions to deploy, health-check, and build the signed Android release in one run).

## Cafe Bazaar product

Create a normal one-time **in-app product** (not a subscription) in the developer panel. The app consumes the validated receipt after issuing the device-bound permanent license so another device can make its own separate purchase.

- Product ID: `ostayar_pro_device_lifetime_390`
- Price: 390,000 toman (enter the equivalent amount in the currency unit requested by the panel)
- Package name: `ir.ostayar.customer2026`

This product must be consumable because the business rule is one separate purchase per device. After the server verifies and records the payment, the Android app consumes the Bazaar token. The license remains permanent in D1 and in the app's signed local certificate.

## API

- `GET /health`
- `POST /api/license/status` with `{ "deviceId": "..." }`
- `POST /api/license/activate` with `{ "deviceId": "...", "productId": "...", "purchaseToken": "...", "developerPayload": "ostayar:v1:..." }`

When no `BAZAAR_REFRESH_TOKEN` GitHub secret exists, the one-click workflow accepts a one-time OAuth authorization code plus the exact registered redirect URI, exchanges it at Bazaar's token endpoint, and stores the resulting refresh token only as a Cloudflare Worker secret. The Worker validates the purchase with Bazaar's `devapi/v2/api/validate/...` endpoint and checks that Bazaar's developer payload binds that payment to the same Android ID. Purchase tokens are unique in D1 and cannot be reused for another device. The release workflow derives the ECDSA public key from the same PKCS#8 private-key secret used by the Worker, preventing a signing/verifier key mismatch. The RSA key issued by Bazaar is not used in this server-verification mode: Poolakey local signature checks are disabled only because each receipt is verified through Bazaar's Developer API before a licence is granted.
