-- key_prefix is the masked form of an API key shown in lists and lineage: the product prefix plus
-- the first two characters of the random part. The column was sized for a 10-character prefix.
-- `loopscale_live_` has 15, so 12 characters held only `loopscale_li`, the same text for every key.
-- The width now leaves room for the prefix to change again without another migration.
--
-- Rows written before this migration keep the truncated text: the secret is stored only as a
-- hash, so the two missing characters cannot be recovered. Rotating a key writes a full prefix.
ALTER TABLE "loopscale_api_keys" ALTER COLUMN "key_prefix" SET DATA TYPE varchar(32);
