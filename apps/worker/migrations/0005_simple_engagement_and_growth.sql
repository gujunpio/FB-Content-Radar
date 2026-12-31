-- Simplify ranking to Total Engagement (reactions + comments + shares)
-- and track interaction growth delta between consecutive scans.

ALTER TABLE posts ADD COLUMN prev_total_engagement INTEGER;
ALTER TABLE posts ADD COLUMN engagement_growth INTEGER NOT NULL DEFAULT 0;

UPDATE posts
SET
  hot_score = COALESCE(reactions, 0) + COALESCE(comments, 0) + COALESCE(shares, 0),
  prev_total_engagement = COALESCE(reactions, 0) + COALESCE(comments, 0) + COALESCE(shares, 0),
  engagement_growth = 0;
