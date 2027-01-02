ALTER TABLE posts ADD COLUMN operation_epoch TEXT;

CREATE TABLE operation_rejections (
  owner_id TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  epoch TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('invalid_input', 'invalid_reintro', 'duplicate_initial')),
  PRIMARY KEY(owner_id, operation_id)
);
