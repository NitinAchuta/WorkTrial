# Product Brief: Test co ERP (ERPNext)

## What the app is for
ERPNext is an open-source ERP that runs a company's sales, inventory and accounting in one connected app: delivering an order lowers stock, and invoices and payments change what a customer owes. Each user sees and does only what their role allows. You are testing **Test co** (USD) at http://localhost:8080.

## Test accounts
| Role | Login | Password | Must not be able to |
|---|---|---|---|
| Sales User | user1@test.com | #User1234 | Create invoices, record payments, make stock entries |
| Stock User | user3@test.com | #User3234 | Create quotations, invoices or payments |
| Accounts User | user2@test.com | #User2234 | Create quotations, stock entries or material requests |

**Starting data:** customer *Test Customer*; *Test Item* with 10 units in *Finished Goods - TC*; *Stores - TC* is empty. Sales documents apply the default 6% sales tax (*US ST 6% - TC*).

## Key journeys
**J1. Quote to cash (Sales → Stock → Accounts).** Sales creates a customer, quotes 3 × Test Item at 123.45, converts it to a sales order and submits. Stock delivers from Finished Goods - TC. Accounts invoices and records full payment.
*Expected:* every document shows net 370.35, tax 22.22, grand total 392.57; stock drops by exactly 3; the quotation ends Ordered, the order Completed (100% delivered and billed), the invoice Paid with 0 outstanding.

**J2. Change of mind (Sales, then Stock and Accounts).** Sales orders 3 units from a quotation; the customer now wants 1. Sales tries to change the quantity directly on the submitted order, then cancels it and amends it to 1 unit. Stock and Accounts try to deliver and invoice the cancelled order.
*Expected:* direct edits to the submitted order are refused; delivering or invoicing the cancelled order is refused; the amended order links to the original (net 123.45, grand total 130.86); the quotation shows Partially Ordered.

**J3. Return and credit (Sales → Stock → Accounts).** Sales orders 2 units; Stock delivers; Accounts invoices (grand total 261.71). The customer returns 1 unit: Stock records the return, Accounts issues a credit note, then the customer pays the invoice in full.
*Expected:* stock rises by exactly 1; the order drops to 50% delivered; the credit note is for 1 unit (net −123.45, grand total −130.86); after a payment of 261.71 the invoice shows Credit Note Issued with 0 outstanding and the customer holds a 130.86 credit.

## Rules (must always hold)
1. Linked documents carry the same items, quantities, rates and totals unless a user deliberately changes them.
2. Stock moves only when a delivery, return or stock entry is submitted, by exactly its quantity. Nobody can deliver or bill more than was ordered, return more than was delivered, or ship more than the warehouse holds.
3. Submitted documents cannot be edited directly. Quantities on a submitted order change only through Update Items (never below what has already been delivered) or by cancelling and amending (the amendment links to the original). Cancelled documents cannot be built on, and documents that others depend on cannot be cancelled.
4. An invoice is Paid with zero outstanding only when fully paid; a partial payment leaves it Partly Paid with the exact remainder outstanding.
5. A sales order is Completed only when fully delivered and billed; a return lowers its delivered percentage.
6. Users see and do only what their role allows, whether through menus or typed URLs.

## Your task
- There is no sitemap: explore and use the app's search to find what you need. Complete each journey as the roles shown, logging in fresh as each user and giving new records unique names.
- Behave like real users too: wrong or empty inputs, the back button, refreshing mid-flow, double submits, two tabs, and URLs your role should not reach.
