---
service: address
title: Address Service
version: "1.0.0"
generated: true
---

# Address Service

Customer profiles, saved addresses and USPS-style address validation.

### get_customer_profile: GET /customers/{customer_id}
Kind: **read tool**  
Source op: `GET /customers/{cid}`

Get Customer

Injected by runtime: customer_id

### list_saved_addresses: GET /customers/{customer_id}/addresses
Kind: **read tool**  
Source op: `GET /customers/{cid}/addresses`

List Addresses

Injected by runtime: customer_id

### validate_address: POST /addresses/validate
Kind: **read tool**  
Source op: `POST /addresses/validate`

Validate and standardize an address. Read-only; never changes data.

status: VALID | CORRECTED (use the candidate after the customer confirms) |
NEEDS_UNIT (multi-unit building, apartment/suite required) | INVALID (POST but read-only (SOP-110 §4.5))

| Param | Type | Required |
|---|---|---|
| line1 | string | yes |
| line2 | string/null |  |
| city | string | yes |
| state | string | yes |
| zip | string | yes |

### add_saved_address: POST /customers/{customer_id}/addresses
Kind: **WRITE action (human-confirmed)**  
Source op: `POST /customers/{cid}/addresses`

Add Address

Injected by runtime: customer_id

| Param | Type | Required |
|---|---|---|
| line1 | string | yes |
| line2 | string/null |  |
| city | string | yes |
| state | string | yes |
| zip | string | yes |
| label | string |  |
| make_default | boolean |  |

### update_saved_address: PUT /customers/{customer_id}/addresses/{address_id}
Kind: **WRITE action (human-confirmed)**  
Source op: `PUT /customers/{cid}/addresses/{aid}`

Update Address

Injected by runtime: customer_id

| Param | Type | Required |
|---|---|---|
| address_id | integer | yes |
| line1 | string | yes |
| line2 | string/null |  |
| city | string | yes |
| state | string | yes |
| zip | string | yes |
| label | string |  |
| make_default | boolean |  |
