# Product Brief: Test co ERP (ERPNext)

## What the app is for
ERPNext is an open-source ERP that runs a company's sales, inventory and accounting in one connected app. Because modules are linked, one action ripples into others: delivering an order lowers stock, and invoices and payments change what a customer owes. Access is governed by roles, so each user sees and does only what their role allows. You are testing the company **Test co** (USD) at http://localhost:8080.

## Test accounts
| Role | Login | Password | Does | Must not be able to |
|---|---|---|---|---|
| Sales User | user1@test.com | #User1234 | Customers, quotations, sales orders | Create invoices, record payments, make stock entries |
| Stock User | user3@test.com | #User3234 | Deliveries, returns, stock entries, material requests | Create quotations, invoices or payments |
| Accounts User | user2@test.com | #User2234 | Sales invoices, credit notes, payments; can view orders, deliveries and items | Create quotations, stock entries or material requests |

**Starting data:** customer *Test Customer*; item *Test Item* with 10 units in warehouse *Finished Goods - TC*; warehouse *Stores - TC* is empty.

## Key journeys
**J1. Quote to cash (Sales → Stock → Accounts)**
Sales creates a new customer, quotes 3 × Test Item at 123.45, converts the quotation to a sales order and submits it. Stock delivers the order from Finished Goods - TC. Accounts invoices the order and records full payment.
*Expected:* every document totals 370.35; Finished Goods stock drops by exactly 3; the quotation ends Ordered, the sales order Completed (100% delivered and billed), the invoice Paid with 0 outstanding.

**J2. Customer changes their mind (Sales, then Stock and Accounts)**
Sales orders 3 units from a quotation and submits. The customer now wants 1. Sales tries to edit the submitted order, then cancels it and amends it to 1 unit. Stock and Accounts try to deliver and invoice the cancelled order.
*Expected:* editing the submitted order is refused; the cancelled order cannot be delivered or invoiced; the amended order links to the original and totals 123.45; the quotation shows Partially Ordered.

**J3. Return and credit (Sales → Stock → Accounts)**
Sales orders 2 units; Stock delivers; Accounts invoices. The customer returns 1 unit: Stock records the return and Accounts issues a credit note for it. The customer then pays the invoice in full.
*Expected:* stock rises by exactly 1; the order drops back to 50% delivered; the credit note is for 1 unit (−123.45); the invoice ends Credit Note Issued with 0 outstanding and the customer holds a 123.45 credit.

## Rules (must always hold)
1. Linked documents carry the same items, quantities, rates and totals unless a user deliberately changes them.
2. Stock changes only when a delivery, return or stock entry is submitted, by exactly its quantity. Drafts and material requests change nothing.
3. A submitted document cannot be edited. Changes go through cancel and amend, and the amended copy links to the original.
4. A cancelled document cannot be delivered, invoiced or built on.
5. A document that later documents depend on (e.g. a delivered order) cannot be cancelled.
6. Nobody can deliver or bill more than was ordered, return more than was delivered, or ship more than the warehouse holds.
7. An invoice is Paid with zero outstanding only when payments cover it in full; a partial payment leaves it Partly Paid with the exact remainder outstanding.
8. A sales order is Completed only when fully delivered and fully billed; a return lowers its delivered percentage.
9. Users can see and do only what their role allows, whether through menus or by typing a URL.
10. Saving from an outdated tab must not overwrite newer changes, and submitting twice must not create a duplicate.

## Your task
- There is no sitemap. Explore, and use the app's search to find whatever you need.
- Complete each journey as the roles shown, logging in fresh as each user. Give new records unique names.
- Behave like real users too: wrong or empty inputs, the back button, refreshing mid-flow, double submits, the same document in two tabs, and typing URLs your role should not reach.
- Look for broken functionality, wrong numbers, console and network errors, dead ends, confusing messages, accessibility and layout problems, and slow pages.
- Report only findings you can reproduce, each with numbered steps from a fresh login, the account used, and expected versus actual behaviour.
