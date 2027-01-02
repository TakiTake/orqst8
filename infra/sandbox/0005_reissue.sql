-- Sandbox only. Never copy this migration into infra/migrations.
CREATE TABLE trial_control (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 epoch INTEGER NOT NULL CHECK(epoch>=0),
 locked INTEGER NOT NULL DEFAULT 0 CHECK(locked IN (0,1))
);
-- Fresh DB or closed legacy window only. A failed check aborts the migration.
INSERT INTO trial_control(singleton,epoch)
 SELECT 1,CASE WHEN EXISTS(SELECT 1 FROM runtime_config WHERE paused<>1)
 OR EXISTS(SELECT 1 FROM agent_window WHERE requests<>0 OR (revoked=0 AND expires>unixepoch()))
 THEN -1 ELSE 0 END;
-- Retire the old authorization path. Preserve the original table and audit verbatim.
DROP VIEW active_window;
DROP TRIGGER window_no_restart;
DROP TRIGGER window_stop;
DROP TRIGGER window_member_changed;
DROP TRIGGER window_member_removed;
DROP TRIGGER window_agent_changed;
CREATE TRIGGER legacy_insert BEFORE INSERT ON agent_window
BEGIN
 SELECT RAISE(ABORT,'retired');
END;
CREATE TRIGGER legacy_update BEFORE UPDATE ON agent_window
BEGIN
 SELECT RAISE(ABORT,'retired');
END;
CREATE TABLE trial_grants (
 id INTEGER PRIMARY KEY CHECK(id>1),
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
CREATE VIEW trial_history AS
 SELECT singleton AS id,subject_hash,revision,project,agent,task,issued,expires,revoked,requests FROM agent_window
 UNION ALL SELECT * FROM trial_grants;
CREATE VIEW trial_scope AS
 SELECT t.id AS task,c.revision,c.paused,t.status,t.version,t.attempt,t.lease_id,t.result
 FROM tasks t JOIN runtime_config c ON c.singleton=1
 JOIN demo_registration r ON r.revision=c.revision
 JOIN agents a ON a.id=t.assignee_id AND a.enabled=1 AND a.concurrency=1
 JOIN projects p ON p.id=t.project_id AND p.classification='public' AND p.concurrency=1 AND p.daily_limit=5
 JOIN members m ON m.agent_id=a.id AND m.project_id=p.id
 WHERE t.project_id='demo-sandbox' AND t.assignee_id='demo-cli'
 AND t.creator_id='owner' AND t.title='ORQ-DEMO-1'
 AND m.permissions='["task:read","task:claim","task:complete","artifact:write","message:read","message:send"]'
 AND EXISTS(SELECT 1 FROM trial_control WHERE locked=0);
CREATE VIEW trial_ready AS
 SELECT * FROM trial_scope s
 WHERE paused=1 AND status='queued' AND version=1 AND attempt=0 AND lease_id IS NULL AND result IS NULL
 AND NOT EXISTS(SELECT 1 FROM trial_history h WHERE h.task<>s.task OR h.revision<>s.revision
  OR h.requests<>0 OR (h.revoked=0 AND h.expires>unixepoch()))
 AND NOT EXISTS(SELECT 1 FROM receipts WHERE actor_id='demo-cli')
 AND NOT EXISTS(SELECT 1 FROM audit WHERE actor_id='demo-cli' OR (target=s.task AND action LIKE 'task.%' AND action<>'task.create'));
CREATE VIEW trial_active AS
 SELECT g.* FROM trial_grants g JOIN trial_scope s ON s.task=g.task AND s.revision=g.revision
 WHERE s.paused=0 AND g.revoked=0 AND g.issued<=unixepoch() AND g.expires>unixepoch()
 AND g.id=(SELECT max(id) FROM trial_grants);
-- id is derived from the owner-observed epoch. Every stop invalidates stale approvals.
CREATE TRIGGER trial_issue BEFORE INSERT ON trial_grants
WHEN NEW.id<>(SELECT epoch+2 FROM trial_control) OR NEW.issued<>unixepoch()
 OR NEW.requests<>0 OR NEW.revoked<>0
 OR NOT EXISTS(SELECT 1 FROM trial_ready WHERE task=NEW.task AND revision=NEW.revision)
 OR EXISTS(SELECT 1 FROM trial_history WHERE subject_hash<>NEW.subject_hash OR id>=NEW.id)
BEGIN
 SELECT RAISE(ABORT,'not eligible');
END;
CREATE TRIGGER trial_created AFTER INSERT ON trial_grants
BEGIN
 UPDATE trial_control SET epoch=epoch+1;
 INSERT INTO audit(project_id,actor_id,action,target,version,occurred_at)
 VALUES(NEW.project,'owner','window.issue',NEW.task,NEW.id,unixepoch()*1000);
END;
CREATE TRIGGER trial_lock BEFORE UPDATE ON trial_grants
WHEN NEW.id<>OLD.id OR NEW.subject_hash<>OLD.subject_hash OR NEW.revision<>OLD.revision
 OR NEW.task<>OLD.task OR NEW.issued<>OLD.issued OR NEW.expires<>OLD.expires
 OR OLD.revoked=1 OR NOT (
 (NEW.revoked=1 AND NEW.requests=OLD.requests) OR
 (NEW.revoked=0 AND NEW.requests=OLD.requests+1 AND EXISTS(SELECT 1 FROM trial_active WHERE id=OLD.id)))
BEGIN
 SELECT RAISE(ABORT,'immutable grant');
END;
CREATE TRIGGER trial_retain BEFORE DELETE ON trial_grants
BEGIN
 SELECT RAISE(ABORT,'retain history');
END;
CREATE TRIGGER trial_closed AFTER UPDATE OF revoked ON trial_grants
WHEN NEW.revoked=1
BEGIN
 INSERT INTO audit(project_id,actor_id,action,target,version,occurred_at)
 VALUES(NEW.project,'system','window.revoke',NEW.task,NEW.id,unixepoch()*1000);
END;
CREATE TRIGGER trial_stop AFTER UPDATE ON runtime_config
WHEN NEW.paused=1 OR NEW.revision<>OLD.revision
BEGIN
 UPDATE trial_control SET epoch=epoch+1,locked=CASE WHEN NEW.revision<>OLD.revision AND EXISTS(SELECT 1 FROM trial_history) THEN 1 ELSE locked END;
 UPDATE trial_grants SET revoked=1 WHERE revoked=0 AND expires>unixepoch();
END;
CREATE TRIGGER trial_no_restart BEFORE UPDATE OF paused ON runtime_config
WHEN NEW.paused=0 AND EXISTS(SELECT 1 FROM trial_history)
 AND NOT EXISTS(SELECT 1 FROM trial_grants g JOIN trial_scope s ON s.task=g.task AND s.revision=g.revision
 WHERE g.id=(SELECT max(id) FROM trial_grants) AND g.revoked=0 AND g.expires>unixepoch())
BEGIN
 SELECT RAISE(ABORT,'closed');
END;
CREATE TRIGGER trial_lockdown AFTER UPDATE OF locked ON trial_control
WHEN NEW.locked=1 AND OLD.locked=0
BEGIN
 UPDATE trial_grants SET revoked=1 WHERE revoked=0 AND expires>unixepoch();
END;
CREATE TRIGGER trial_UPDATE_members AFTER UPDATE ON members
WHEN EXISTS(SELECT 1 FROM trial_history)
BEGIN
 UPDATE trial_control SET locked=1;
END;
CREATE TRIGGER trial_DELETE_members AFTER DELETE ON members
WHEN EXISTS(SELECT 1 FROM trial_history)
BEGIN
 UPDATE trial_control SET locked=1;
END;
CREATE TRIGGER trial_UPDATE_agents AFTER UPDATE ON agents
WHEN EXISTS(SELECT 1 FROM trial_history)
BEGIN
 UPDATE trial_control SET locked=1;
END;
CREATE TRIGGER trial_UPDATE_projects AFTER UPDATE ON projects
WHEN EXISTS(SELECT 1 FROM trial_history)
BEGIN
 UPDATE trial_control SET locked=1;
END;
