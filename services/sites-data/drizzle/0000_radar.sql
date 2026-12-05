CREATE TABLE rules(id TEXT PRIMARY KEY, owner TEXT NOT NULL, data TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE alerts(id TEXT PRIMARY KEY, owner TEXT NOT NULL, created INTEGER, data TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE triggers(id TEXT PRIMARY KEY, data TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE report_drafts(id TEXT PRIMARY KEY, owner TEXT NOT NULL, data TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE report_bindings(id TEXT PRIMARY KEY, owner TEXT NOT NULL, tx TEXT UNIQUE NOT NULL, data TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE report_triggers(id TEXT PRIMARY KEY, data TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE report_jobs(id TEXT PRIMARY KEY, owner TEXT NOT NULL, created INTEGER NOT NULL, data TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE report_evidence(hash TEXT PRIMARY KEY, owner TEXT NOT NULL, data TEXT NOT NULL);
--> statement-breakpoint
CREATE INDEX rules_owner ON rules(owner);
--> statement-breakpoint
CREATE INDEX alerts_owner ON alerts(owner, created DESC);
--> statement-breakpoint
CREATE INDEX report_jobs_owner ON report_jobs(owner, created DESC);
--> statement-breakpoint
CREATE TABLE leases(id TEXT PRIMARY KEY, holder TEXT NOT NULL, expires INTEGER NOT NULL);
