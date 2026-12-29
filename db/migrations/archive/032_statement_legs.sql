-- 032: bitcoin legs whose quantity a statement doesn't print (Fold card statements: "Bitcoin Sale $25.00", no BTC
-- amount). Such a row keeps amount NULL and quantity_unknown = true instead of a guessed or zero amount; it carries the
-- dollar value, the kind and the trade group. Every other row keeps the 031 rules (bitcoin amount = sats / 1e8; an
-- amount is required). Idempotent.
ALTER TABLE exchange_txs ADD COLUMN IF NOT EXISTS quantity_unknown BOOLEAN NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION exchange_txs_amount_fill() RETURNS trigger AS $$
BEGIN
    IF NEW.kind IN ('fiat-deposit', 'fiat-withdrawal', 'fiat-receive') AND NEW.asset = 'BTC' AND NEW.sats = 0 THEN
        NEW.asset := 'USD';
    END IF;
    IF NEW.quantity_unknown THEN
        -- The statement printed no quantity: nothing is derived from the (zero) sats.
        NEW.amount := NULL;
        RETURN NEW;
    END IF;
    -- (an internal / unrecognized bitcoin row is a leg with its own exact amount and sats = 0)
    IF NEW.asset = 'BTC' AND (NEW.amount IS NULL OR NOT (NEW.internal OR NEW.kind_unknown)) THEN
        NEW.amount := NEW.sats::numeric / 100000000;
        NEW.decimals := 8;
    ELSIF NEW.asset = 'USD' AND NEW.kind IN ('fiat-deposit', 'fiat-withdrawal', 'fiat-receive') THEN
        NEW.amount := CASE WHEN NEW.kind = 'fiat-withdrawal' THEN -abs(COALESCE(NEW.usd, 0)) ELSE abs(COALESCE(NEW.usd, 0)) END;
        NEW.decimals := 2;
    END IF;
    IF NEW.amount IS NULL THEN
        RAISE EXCEPTION 'exchange_txs.amount is required for asset %', NEW.asset;
    END IF;
    RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS exchange_txs_amount_fill ON exchange_txs;
CREATE TRIGGER exchange_txs_amount_fill BEFORE INSERT OR UPDATE OF asset, sats, usd, kind, amount, quantity_unknown ON exchange_txs
    FOR EACH ROW EXECUTE FUNCTION exchange_txs_amount_fill();
