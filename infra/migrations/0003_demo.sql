-- Generation one only. The immutable receipt doubles as the CAS guard.
CREATE TABLE demo_registration (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  revision TEXT NOT NULL CHECK(length(revision)=40),
  content_hash TEXT NOT NULL CHECK(length(content_hash)=64),
  applied_at INTEGER NOT NULL
);
CREATE TRIGGER demo_no_machine BEFORE INSERT ON machine_grants
WHEN NEW.agent='demo-cli' OR NEW.project='demo-sandbox'
BEGIN
  SELECT RAISE(ABORT,'local demo only');
END;
CREATE TRIGGER demo_no_machine_update BEFORE UPDATE ON machine_grants
WHEN NEW.agent='demo-cli' OR NEW.project='demo-sandbox'
BEGIN
  SELECT RAISE(ABORT,'local demo only');
END;
