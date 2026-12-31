CREATE TABLE login_attempts (
  digest TEXT PRIMARY KEY, nonce TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX attempts_expiry ON login_attempts(expires);
CREATE TABLE owner_sessions (
  digest TEXT PRIMARY KEY, expires INTEGER NOT NULL
);
CREATE INDEX sessions_expiry ON owner_sessions(expires);

-- Empty by default. A new grant requires a new issuance cutoff.
CREATE TABLE machine_grants (
  issuer TEXT NOT NULL, subject TEXT NOT NULL, client TEXT NOT NULL,
  agent TEXT UNIQUE NOT NULL REFERENCES agents(id) CHECK(agent <> 'owner'),
  project TEXT NOT NULL REFERENCES projects(id),
  valid_from INTEGER NOT NULL, expires INTEGER NOT NULL CHECK(expires > valid_from),
  revision TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  PRIMARY KEY(issuer,subject), UNIQUE(issuer,client)
);
