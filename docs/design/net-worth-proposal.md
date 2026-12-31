# Net worth: proposal

A proof of concept in the v2 app (folder `v2/`) for tracking
investments, loans, and other assets and liabilities.

## What was chosen

A mix.

A page of its own, **Net worth** (route `/net-worth`, on a phone
under More), holds "holdings":

- investments
- other assets
- loans
- other liabilities

Each holding has a name, a kind, one currency, a current value with
a date, and a history of earlier values.

The page shows, per currency:

**Net worth = account balances + owned - owed**

Below that, the holdings in four groups. A holding can be added, its
value updated, and deleted.

Bank and card accounts stay where they are, on Transactions. Their
balances are only read into the net worth sum.

## Why

Accounts are built from transactions, and their balance is the sum
of them.

An investment, a house or a car changes value without any
transaction. A loan is usually known as "what is still owed" on a
statement, not as a list of entries.

Putting them into Transactions would need made-up "revaluation"
transactions. Those would also show up in Cash flow, Budgets and
Reports as income or spending.

A separate list of dated values is the smallest model that is
honest, and it leaves every existing page untouched.

Each holding keeps exactly one currency, and currencies are never
added together, as everywhere in the app.

## Alternatives set aside

- **Everything as accounts within Transactions** (an account type
  per kind). One place for everything, but value changes become fake
  transactions, and it changes the account model, imports and every
  sum.
- **A page with no link to the accounts.** Simpler, but net worth
  without the cash balances is not net worth.
- **Full investment tracking** (units, prices, cost basis, returns).
  Much more than is needed to see what one owns and owes.

## What the POC is

Sample preview only. The data is made up, and changes are kept in
memory until reload.

With the real server there is no such page: no table, no server
route, and the entry under More is left out.

## What a full version would still need

- A table and a migration.
- Server routes with access checks, row level security, and the
  security tests that block a merge.
- Sharing with household members.
- Linking a loan to the transactions that pay it, so a payment
  lowers what is owed, and a transfer into an investment raises it.
- A graph of net worth over time.
- One combined figure across currencies, with a rate and date the
  person can see.
- Holdings in the export.
- A row on Home.
- A decision whether credit cards kept as accounts count under Owed.
