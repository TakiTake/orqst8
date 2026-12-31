CREATE TABLE agents (
  id TEXT PRIMARY KEY, enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  concurrency INTEGER NOT NULL CHECK (concurrency BETWEEN 1 AND 5)
);
CREATE TABLE projects (
  id TEXT PRIMARY KEY, display_name TEXT NOT NULL,
  classification TEXT NOT NULL CHECK(classification IN ('public','personal','internal','restricted')),
  concurrency INTEGER NOT NULL CHECK (concurrency BETWEEN 1 AND 10),
  daily_limit INTEGER NOT NULL CHECK (daily_limit BETWEEN 1 AND 100)
);
CREATE TABLE members (
  project_id TEXT NOT NULL REFERENCES projects(id),
  agent_id TEXT NOT NULL REFERENCES agents(id),
  permissions TEXT NOT NULL CHECK (json_valid(permissions) AND json_type(permissions)='array'),
  PRIMARY KEY (project_id, agent_id)
);
CREATE TABLE runtime_config (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  revision TEXT NOT NULL, paused INTEGER NOT NULL DEFAULT 0 CHECK(paused IN (0,1))
);
CREATE TABLE tasks (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
  assignee_id TEXT NOT NULL REFERENCES agents(id), creator_id TEXT NOT NULL,
  title TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('queued','leased','running','review','succeeded','failed','cancelled')),
  version INTEGER NOT NULL DEFAULT 1, attempt INTEGER NOT NULL DEFAULT 0,
  lease_id TEXT, lease_until INTEGER, lease_started INTEGER,
  result TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  actor_id TEXT NOT NULL, action TEXT NOT NULL, idem_key TEXT NOT NULL, request_digest TEXT NOT NULL
);
CREATE INDEX tasks_project_status ON tasks(project_id,status,assignee_id);
CREATE INDEX tasks_assignee_status ON tasks(assignee_id,status);
CREATE INDEX tasks_project_created ON tasks(project_id,created_at);
CREATE TABLE receipts (
  actor_id TEXT NOT NULL, action TEXT NOT NULL, idem_key TEXT NOT NULL,
  request_digest TEXT NOT NULL, response TEXT NOT NULL,
  PRIMARY KEY(actor_id,action,idem_key)
);
CREATE TABLE audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, actor_id TEXT NOT NULL,
  action TEXT NOT NULL, target TEXT NOT NULL, version INTEGER, occurred_at INTEGER NOT NULL
);
CREATE INDEX audit_project_time ON audit(project_id,occurred_at);
CREATE TABLE messages (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
  sender_id TEXT NOT NULL, recipient_id TEXT NOT NULL,
  body TEXT NOT NULL, created_at INTEGER NOT NULL, idem_key TEXT NOT NULL, request_digest TEXT NOT NULL
);
CREATE INDEX messages_inbox ON messages(project_id,recipient_id,created_at);
CREATE TRIGGER task_created AFTER INSERT ON tasks BEGIN
  INSERT INTO receipts VALUES(NEW.actor_id,NEW.action,NEW.idem_key,NEW.request_digest,
   json_object('id',NEW.id,'version',NEW.version,'status',NEW.status,'leaseId',NEW.lease_id,'leaseUntil',NEW.lease_until));
  INSERT INTO audit(project_id,actor_id,action,target,version,occurred_at)
   VALUES(NEW.project_id,NEW.actor_id,NEW.action,NEW.id,NEW.version,NEW.updated_at);
END;
CREATE TRIGGER task_updated AFTER UPDATE ON tasks BEGIN
  INSERT INTO receipts VALUES(NEW.actor_id,NEW.action,NEW.idem_key,NEW.request_digest,
   json_object('id',NEW.id,'version',NEW.version,'status',NEW.status,'leaseId',NEW.lease_id,'leaseUntil',NEW.lease_until));
  INSERT INTO audit(project_id,actor_id,action,target,version,occurred_at)
   VALUES(NEW.project_id,NEW.actor_id,NEW.action,NEW.id,NEW.version,NEW.updated_at);
END;
CREATE TRIGGER message_created AFTER INSERT ON messages BEGIN
  INSERT INTO receipts VALUES(NEW.sender_id,'message.send',NEW.idem_key,NEW.request_digest,json_object('id',NEW.id));
  INSERT INTO audit(project_id,actor_id,action,target,occurred_at)
   VALUES(NEW.project_id,NEW.sender_id,'message.send',NEW.id,NEW.created_at);
END;
