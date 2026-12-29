# Archived migrations

These are the migrations of the old satmarket.world (stocks, user accounts, bank
imports, NECTA wallets, debts, the assistant API). The bitcoin-standard site
doesn't use those tables any more, and `db/init.sql` no longer creates them.

They are kept here as history and as documentation of what an existing database
may still contain. **Nothing in this repository drops those tables.** Archiving
and dropping them on a live database is a separate, manual step (back up first).
