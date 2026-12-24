# Setting Up PayPal

PayPal processes the online payments on the website. Customers can pay with a PayPal
account, with Venmo, or with a debit/credit card (no PayPal account needed), depending
on what PayPal offers them.

## Part 1 — For the company

You need a **PayPal Business account that belongs to the company**. If Kesher Tours
already has one, use it.

1. Open or sign in to the account at **https://www.paypal.com/business**. Register it
   with a company email address, not a staff member's personal one.
2. Fill in the business details PayPal asks for: legal name and EIN exactly as on the
   IRS letter, address, owner's details, and the bank account that receives the money.
3. Turn on two-step verification in the account's security settings.
4. Confirm the account's email address and complete anything PayPal lists as
   outstanding. Payments can be held or refused until this is done.
5. Sign in to the website's admin as a **super admin**, open **PayPal** in the menu, and
   follow the three steps on that page. The site checks the details with PayPal and sets
   up everything else itself.

⚠️ Never send anyone the account password, the owner's SSN/ITIN, or bank details.
Type them only into PayPal's own site — check the address bar says `paypal.com`.

Refunds and payment history are handled in the PayPal account itself. A refund made
there does **not** update the booking on the website; change its status in the admin.

## Part 2 — For the developer

There are no environment variables. `/admin/settings/paypal` (developer / super admin
only) stores the connection in Firestore at `privateSettings/paypal`, with the secret
encrypted using a key derived from `FIREBASE_ADMIN_PRIVATE_KEY` — if that key is
replaced, PayPal must be connected again.

Connecting also registers the webhook `<NEXT_PUBLIC_SITE_URL>/api/webhooks/paypal` for
`PAYMENT.CAPTURE.COMPLETED`, so it only works on a public `https` address, not on
localhost. Bookings are marked paid only by
[that route](../app/api/webhooks/paypal/route.ts).

### Going live

1. Connect with **Sandbox** details and pay a test booking from `/admin/bookings`. The
   payment should appear on the booking and the customer should get a receipt email. If
   it stays "Pending payment", the webhook is not reaching the site.
2. Choose **Change details** and connect the **Live** ones.
3. When ready to offer online payment in the public booking form too, set
   `ONLINE_PAYMENTS_ENABLED` to `true` in [lib/onlinePayments.ts](../lib/onlinePayments.ts).
   The `/pay` links and the admin card form work without this switch.
