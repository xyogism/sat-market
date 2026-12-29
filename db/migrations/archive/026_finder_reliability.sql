-- 026: Wallet finder reliability: negative lookup cache entries ("fail": not found / failed n times, kept a day).
ALTER TABLE finder_cache DROP CONSTRAINT IF EXISTS finder_cache_kind_check;
ALTER TABLE finder_cache ADD CONSTRAINT finder_cache_kind_check CHECK (kind IN ('tx', 'addr', 'hist', 'fail'));
