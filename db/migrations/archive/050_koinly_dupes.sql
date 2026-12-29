-- Patch 64: Koinly near-duplicates are HIDDEN (hidden_reason 'koinly-dupe', hidden_with = the external id of the row
-- they copy), like the API twins of migration 029: left out of every view, never deleted, and a row the user restored
-- (kept) is never hidden again. Bitcoin trade rows (kind buy / sell) only. The same rules as
-- web/src/lib/exchanges/koinlyDupes.ts, which runs after every Koinly or exchange import:
--   A. inside one Koinly account: a later row, same sign, within 120 s and 1 to 10 sats of an earlier one;
--   B. Koinly against the exchange's own export / API (an account of that exchange whose source starts with Koinly's
--      account name, e.g. "Gemini" and gemini-csv): same sign, within 10 sats, within 2 hours or a whole number of
--      hours apart up to 14 (an export in local time) give or take 120 s.
-- Idempotent: the constraint is replaced, and only rows still visible are hidden.
ALTER TABLE exchange_txs DROP CONSTRAINT IF EXISTS exchange_txs_hidden_reason_check;
ALTER TABLE exchange_txs ADD CONSTRAINT exchange_txs_hidden_reason_check CHECK (hidden_reason IN ('twin', 'covered', 'koinly-dupe'));

WITH k AS (
  SELECT x.id, x.user_id, x.exchange_account_id AS acc, x.external_id, x.time, x.sats
    FROM exchange_txs x JOIN exchange_accounts a ON a.id = x.exchange_account_id AND a.user_id = x.user_id
   WHERE a.source = 'koinly-csv' AND x.asset = 'BTC' AND x.kind IN ('buy', 'sell') AND x.sats <> 0 AND x.hidden_reason IS NULL
), hit AS (
  SELECT DISTINCT ON (b.id) b.id, a.external_id AS w
    FROM k a JOIN k b ON b.user_id = a.user_id AND b.acc = a.acc AND (a.time, a.external_id) < (b.time, b.external_id)
   WHERE sign(a.sats) = sign(b.sats) AND abs(a.sats - b.sats) BETWEEN 1 AND 10 AND extract(epoch FROM b.time - a.time) <= 120
   ORDER BY b.id, a.time DESC, a.external_id DESC
)
UPDATE exchange_txs x SET hidden_reason = 'koinly-dupe', hidden_with = hit.w, hidden_at = now()
  FROM hit WHERE x.id = hit.id AND x.hidden_reason IS NULL AND NOT x.kept;

WITH k AS (
  SELECT x.id, x.user_id, x.time, x.sats, regexp_replace(lower(a.name), '[^a-z0-9]', '', 'g') AS ex
    FROM exchange_txs x JOIN exchange_accounts a ON a.id = x.exchange_account_id AND a.user_id = x.user_id
   WHERE a.source = 'koinly-csv' AND x.asset = 'BTC' AND x.kind IN ('buy', 'sell') AND x.sats <> 0 AND x.hidden_reason IS NULL AND NOT x.kept
), e AS (
  SELECT x.user_id, x.external_id, x.time, x.sats, split_part(lower(a.source), '-', 1) AS ex
    FROM exchange_txs x JOIN exchange_accounts a ON a.id = x.exchange_account_id AND a.user_id = x.user_id
   WHERE a.source <> 'koinly-csv' AND x.asset = 'BTC' AND x.kind IN ('buy', 'sell') AND x.sats <> 0 AND x.hidden_reason IS NULL
), hit AS (
  SELECT DISTINCT ON (k.id) k.id, e.external_id AS w
    FROM k JOIN e ON e.user_id = k.user_id AND e.ex = k.ex AND sign(e.sats) = sign(k.sats) AND abs(e.sats - k.sats) <= 10
   CROSS JOIN LATERAL (SELECT abs(extract(epoch FROM e.time - k.time)) AS d) t
   WHERE t.d <= 7200 OR (t.d <= 14 * 3600 + 120 AND least(mod(t.d::numeric, 3600), 3600 - mod(t.d::numeric, 3600)) <= 120)
   ORDER BY k.id, t.d, e.external_id
)
UPDATE exchange_txs x SET hidden_reason = 'koinly-dupe', hidden_with = hit.w, hidden_at = now()
  FROM hit WHERE x.id = hit.id AND x.hidden_reason IS NULL AND NOT x.kept;
