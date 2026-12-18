# Settlement gateway contract (v1)

[Documentation](README.md) · [Security](../SECURITY.md) · [Current release procedure](deployment.md)

The HTTP application never generates, holds, imports or signs with blockchain private keys. A separately deployed, vetted custody/settlement service owns blockchain address provisioning, compliance screening, transaction signing, broadcast, confirmation/finality monitoring, fee management, reconciliation and custody safeguards. No vendor has been selected or implemented; this contract is the integration boundary, not a blockchain implementation.

## Authentication

All endpoints require production HTTPS, `ENABLE_GATEWAY=true` and an independently generated base64 secret of at least 32 bytes (`GATEWAY_SECRET`). Use a private network, mTLS and IP allow-list at the ingress. Every request contains:
- `X-GNP-Timestamp`: Unix seconds (10 decimal digits, ±300 seconds).
- `X-GNP-Signature`: lowercase hex HMAC-SHA256 of exact byte sequence: timestamp + newline + HTTP method + newline + original path including query + newline + exact raw JSON bytes (empty for GET).
- JSON event requests use Content-Type application/json. Keep events below 64 KiB. Every event has a unique durable event_id. Retry the identical event bytes if delivery is ambiguous, using a fresh signed timestamp.

Use distinct secrets and databases in each environment. A gateway with this secret is a powerful trusted actor: authenticate the underlying provider and verify independently against custody records.

## Endpoints

- GET /gateway/v1/provision — verified members / active assets lacking deposit addresses. Return user_id, asset_id, symbol, network. Provider must provision unique, non-shared addresses per member/asset; do not use chains requiring memo/tag without extending this contract.
- GET /gateway/v1/orders — queued orders with id, amount (string atomic units), destination, symbol, network, scale. No dispatches are returned while paused. Polling is at-least-once. **The gateway must persist order ID as the provider idempotency key before broadcast; never broadcast again after ambiguous response.** A pause cannot recall requests already received by the gateway.
- POST /gateway/v1/events — signed event ingestion. Commit acknowledgement only after DB transaction succeeds.

Events:
```json
{"event_id":"unique-address-event","type":"address.assigned","user_id":"<uuid>","asset_id":"<uuid>","address":"<provider-address>"}
```
```json
{"event_id":"unique-deposit-event","type":"deposit.confirmed","asset_id":"<uuid>","address":"<provider-address>","transfer_id":"<canonical-chain-tx-plus-output-or-log-identifier>","amount":"1000000","confirmations":12}
```
```json
{"event_id":"unique-settlement-event","type":"order.settled","order_id":"<uuid>","provider_reference":"<unique-provider-id>","asset_id":"<uuid>","amount":"1000000"}
```
Use order.failed with identical fields only after definitive proof no settlement occurred. Never release a reservation because of timeout or unknown broadcast status. Settlement amount is the exact reserved payment principal; fee economics need an approved separate design before any real transaction. Provider must independently validate network, token contract, recipient, canonical transfer ID, confirmations and settled principal. The server validates the signed event, minimum confirmation count, registered destination, asset/amount, event uniqueness and settlement state; it does not query the chain.

## Ledger semantics

Each journal row contains equal debit/credit amounts, transferred atomically between same-asset accounts. Custody offset can be negative; member accounts cannot. A deposit moves from custody offset to vault; internal transfers do not move crypto on-chain. Purchase moves payment to hold; confirmed settlement moves hold to settled, definitive failure returns hold to payment. Repeated deposits and order callbacks cannot credit/debit twice. The journal is immutable; use compensating entries in a separately reviewed future reversal workflow.

The read-only financial overview checks ledger zero-sum and cached account totals against journal movements. This is **internal** reconciliation only, not proof of reserves or provider reconciliation. Build automatic independent custody reconciliation, incident detection for mismatches and operator dual approval before production.
