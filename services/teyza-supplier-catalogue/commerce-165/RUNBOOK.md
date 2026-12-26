# GadgetGyz manual checkout for Build 165

Run the reviewed install.sh from an interactive SSH session on the Teyza VPS as root. This is a one-time migration of the dormant Build 161 supplier staging runtime with the Build 163 GadgetGyz timer. It checks pinned source files, asks twice for a new private order desk password, tests the protected route, then enables real shopper payments. It makes one Courier Guy rate enquiry on an example route if the private key is present. It never books a shipment or pays suppliers.

## Operations

1. Look for the live checkout message, positive eligible item count, manual fulfilment and disabled automatic supplier debits. A successful rate check only confirms connectivity for the example. No fixed delivery price is applied.
2. Sign in to https://admin.teyza.co.za/admin/supplier-orders as `supplier-operator`. Monitor the desk for pending delivery enquiries and verified payments. There is no automatic supplier ordering.
3. For an enquiry, obtain the exact GadgetGyz delivery price for those items, quantities and address without submitting an order. Enter the delivery amount in rand. The shopper can request the quote again with the same basket and address within 30 minutes. Changed baskets and addresses require new quotes.
4. After verified payment, manually order once, record the supplier reference and update tracking and delivery. Reconcile any review or refund against Paystack before recording it. The desk does not issue refunds.
5. To pause new payments while retaining reconciliation and order access, run

```bash
sudo -u postgres psql -X -d teyza_staff -v ON_ERROR_STOP=1 -c 'UPDATE teyza_supplier_commerce.settings SET checkout_enabled=false,live_payments_enabled=false,manual_fulfilment_enabled=false,fulfilment_enabled=false WHERE id=1 RETURNING checkout_enabled;'
```

## Optional automatic delivery quotations

The installer loads both the existing courier-guy-live-key and gadgetgyz-parcels.json under /etc/teyza-carriers only if both are present, root owned and mode 0600. The JSON is an object keyed by exact SKU. Each value requires confirmed and individuallyPacked set to true, a collection_address with street_address, local_area, city, zone, code, country ZA and type business, and a parcel with numeric submitted_length_cm, submitted_width_cm, submitted_height_cm and submitted_weight_kg. Use supplier-confirmed packed measurements and dispatch points only. Only matched single-origin baskets with an actual ECO quote use automated rates. Others go to staff. Adding the files after deployment requires adding the two corresponding LoadCredential lines from install.sh to the HTTP unit and restarting the supplier HTTP service. Never post credentials or customer addresses to support chats.
