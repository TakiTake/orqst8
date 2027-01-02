-- One nonrenewable exercise. No issuance API. Retain the row after revocation.
CREATE TABLE agent_window (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 subject_hash TEXT NOT NULL CHECK(length(subject_hash)=64),
 revision TEXT NOT NULL,
 project TEXT NOT NULL CHECK(project='demo-sandbox'),
 agent TEXT NOT NULL CHECK(agent='demo-cli'),
 task TEXT NOT NULL REFERENCES tasks(id),
 issued INTEGER NOT NULL,
 expires INTEGER NOT NULL CHECK(expires>issued AND expires<=issued+600),
 revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1)),
 requests INTEGER NOT NULL DEFAULT 0 CHECK(requests BETWEEN 0 AND 24)
);
CREATE TRIGGER window_issue BEFORE INSERT ON agent_window
WHEN EXISTS(SELECT 1 FROM agent_window) OR NEW.issued<>unixepoch() OR NEW.revoked<>0 OR NEW.requests<>0
 OR NOT EXISTS(SELECT 1 FROM runtime_config c JOIN demo_registration r ON r.revision=c.revision
 JOIN tasks t ON t.id=NEW.task WHERE c.paused=1 AND c.revision=NEW.revision
 AND t.project_id=NEW.project AND t.assignee_id=NEW.agent AND t.creator_id='owner'
 AND t.title='ORQ-DEMO-1' AND t.status='queued' AND t.version=1 AND t.attempt=0)
BEGIN
 SELECT RAISE(ABORT,'invalid window');
END;
CREATE TRIGGER window_lock BEFORE UPDATE ON agent_window
WHEN NEW.subject_hash<>OLD.subject_hash OR NEW.revision<>OLD.revision OR NEW.task<>OLD.task
 OR NEW.issued<>OLD.issued OR NEW.expires<>OLD.expires OR NEW.revoked<OLD.revoked
 OR NEW.requests<OLD.requests
BEGIN
 SELECT RAISE(ABORT,'immutable window');
END;
CREATE TRIGGER window_retain BEFORE DELETE ON agent_window
BEGIN
 SELECT RAISE(ABORT,'retain window');
END;
CREATE TRIGGER window_stop AFTER UPDATE ON runtime_config
WHEN NEW.paused=1 OR NEW.revision<>OLD.revision
BEGIN
 UPDATE agent_window SET revoked=1 WHERE revoked=0;
END;
CREATE VIEW active_window AS
 SELECT w.* FROM agent_window w
 JOIN runtime_config c ON c.revision=w.revision AND c.paused=0
 JOIN demo_registration r ON r.revision=w.revision
 JOIN agents a ON a.id=w.agent AND a.enabled=1 AND a.concurrency=1
 JOIN projects p ON p.id=w.project AND p.classification='public' AND p.concurrency=1
 JOIN members m ON m.agent_id=a.id AND m.project_id=p.id
 JOIN tasks t ON t.id=w.task AND t.project_id=p.id AND t.assignee_id=a.id
 WHERE w.revoked=0 AND w.issued<=unixepoch() AND w.expires>unixepoch()
 AND t.creator_id='owner' AND t.title='ORQ-DEMO-1'
 AND m.permissions='["task:read","task:claim","task:complete","artifact:write","message:read","message:send"]';
CREATE TRIGGER window_created AFTER INSERT ON agent_window
BEGIN
 INSERT INTO audit(project_id,actor_id,action,target,version,occurred_at)
 VALUES(NEW.project,'owner','window.issue',NEW.task,1,unixepoch()*1000);
END;
CREATE TRIGGER window_closed AFTER UPDATE OF revoked ON agent_window
WHEN OLD.revoked=0 AND NEW.revoked=1
BEGIN
 INSERT INTO audit(project_id,actor_id,action,target,version,occurred_at)
 VALUES(NEW.project,'system','window.revoke',NEW.task,1,unixepoch()*1000);
END;
CREATE TRIGGER window_no_restart BEFORE UPDATE OF paused ON runtime_config
WHEN NEW.paused=0 AND EXISTS(SELECT 1 FROM agent_window WHERE revoked=1 OR expires<=unixepoch())
BEGIN
 SELECT RAISE(ABORT,'window closed');
END;
CREATE TRIGGER window_member_changed AFTER UPDATE ON members
WHEN OLD.agent_id='demo-cli' AND OLD.project_id='demo-sandbox'
BEGIN
 UPDATE agent_window SET revoked=1 WHERE revoked=0;
END;
CREATE TRIGGER window_member_removed AFTER DELETE ON members
WHEN OLD.agent_id='demo-cli' AND OLD.project_id='demo-sandbox'
BEGIN
 UPDATE agent_window SET revoked=1 WHERE revoked=0;
END;
CREATE TRIGGER window_agent_changed AFTER UPDATE ON agents
WHEN OLD.id='demo-cli'
BEGIN
 UPDATE agent_window SET revoked=1 WHERE revoked=0;
END;
