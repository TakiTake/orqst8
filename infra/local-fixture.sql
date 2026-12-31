-- Local synthetic data only; never deploy this file to remote D1.
INSERT OR IGNORE INTO runtime_config VALUES(1,'local-fixture-v1',0);
INSERT OR IGNORE INTO agents VALUES('local-mock',1,1),('local-reviewer',1,1),('local-isolated',1,1);
INSERT OR IGNORE INTO projects VALUES('default','Local Demo','public',3,30),('isolated','Isolation Demo','public',3,30);
INSERT OR IGNORE INTO members VALUES
 ('default','local-mock','["task:read","task:claim","task:complete","message:read","message:send","artifact:write"]'),
 ('default','local-reviewer','["task:read","task:claim","task:complete","message:read","message:send","artifact:write","review:submit","artifact:read"]'),
 ('isolated','local-isolated','["task:read","task:claim","task:complete","message:read","message:send","artifact:write"]');
