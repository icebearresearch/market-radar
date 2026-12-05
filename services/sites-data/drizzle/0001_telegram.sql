CREATE TABLE telegram_chats(owner TEXT PRIMARY KEY,chat TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE telegram_pairs(hash TEXT PRIMARY KEY,owner TEXT NOT NULL,expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE telegram_outbox(id TEXT PRIMARY KEY,owner TEXT NOT NULL,data TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE TABLE telegram_state(id TEXT PRIMARY KEY,value INTEGER NOT NULL);
