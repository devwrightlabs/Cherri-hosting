# Pricing

Customer-facing prices come from `server/src/utils/pricingCatalog.ts`. The
homepage, `/pricing`, checkout quotes, and this page use that catalog. Pi is
not a second sticker price.

| Plan | Catalog key | Storage | Monthly price |
|------|-------------|---------|---------------|
| Starter | FREE | 500 MB | Free |
| Builder | BUILDER | 2 GB | $35/month, paid in Pi |
| Pro | PRO | 10 GB | $143/month, paid in Pi |
| Business | TIER4 | 50 GB | $350/month, paid in Pi |

Business is stored as catalog key `TIER4` and grants the 50 GB entitlement.

Checkout creates a server quote from the dollar amount and a live Pi/USD rate,
plus a conversion buffer. The Pi amount in the payment prompt is the amount
charged. Paying less does not start a plan. Paying more does not grant a
higher plan.

Annual billing charges 10 times the monthly Pi quote and covers 12 months.

Cancel from Account or Billing. Cancellation ends the paid plan immediately
and returns the account to Starter. It does not automatically return Pi.
Refund requests are submitted on Account, Billing, or `/refunds` and open an
in-app support ticket for review.

Fixed Pi amounts recorded on older payments are grandfather records only.
They are not current plan prices.
