CREATE TABLE `admin_sessions` (
	`sid` varchar(64) NOT NULL,
	`user_id` varchar(36) NOT NULL,
	`csrf_token` varchar(64) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	CONSTRAINT `admin_sessions_sid` PRIMARY KEY(`sid`)
);
--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` varchar(36) NOT NULL,
	`workspace_id` varchar(36),
	`user_id` varchar(36),
	`action` varchar(128) NOT NULL,
	`target_type` varchar(64),
	`target_id` varchar(64),
	`diff_json` json,
	`ip_hash` varchar(64),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `audit_log_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `chunks` (
	`id` varchar(36) NOT NULL,
	`document_id` varchar(36) NOT NULL,
	`workspace_id` varchar(36) NOT NULL,
	`chunk_index` int NOT NULL,
	`text` text NOT NULL,
	`heading_path` text,
	`page_from` int,
	`page_to` int,
	`sheet_name` varchar(255),
	`row_from` int,
	`row_to` int,
	`token_count` int,
	`content_hash` char(64),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `chunks_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `collections` (
	`id` varchar(36) NOT NULL,
	`workspace_id` varchar(36) NOT NULL,
	`name` varchar(255) NOT NULL,
	`description` text,
	CONSTRAINT `collections_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `document_versions` (
	`id` varchar(36) NOT NULL,
	`document_id` varchar(36) NOT NULL,
	`version` int NOT NULL,
	`storage_key` varchar(512) NOT NULL,
	`sha256` char(64) NOT NULL,
	`uploaded_by` varchar(36),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `document_versions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `documents` (
	`id` varchar(36) NOT NULL,
	`workspace_id` varchar(36) NOT NULL,
	`title` varchar(512) NOT NULL,
	`filename` varchar(512) NOT NULL,
	`mime_type` varchar(128) NOT NULL,
	`size_bytes` bigint NOT NULL,
	`storage_key` varchar(512) NOT NULL,
	`sha256` char(64) NOT NULL,
	`status` varchar(32) NOT NULL DEFAULT 'uploaded',
	`error` text,
	`page_count` int,
	`chunk_count` int NOT NULL DEFAULT 0,
	`token_count` int NOT NULL DEFAULT 0,
	`language` varchar(64),
	`collection_id` varchar(36),
	`tags_json` json NOT NULL,
	`source_url` text,
	`is_published` boolean NOT NULL DEFAULT true,
	`version` int NOT NULL DEFAULT 1,
	`parser_version` int,
	`uploaded_by` varchar(36),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`processed_at` datetime(3),
	CONSTRAINT `documents_id` PRIMARY KEY(`id`),
	CONSTRAINT `documents_ws_sha_uq` UNIQUE(`workspace_id`,`sha256`)
);
--> statement-breakpoint
CREATE TABLE `ingestion_jobs` (
	`id` varchar(36) NOT NULL,
	`workspace_id` varchar(36) NOT NULL,
	`document_id` varchar(36),
	`kind` varchar(32) NOT NULL,
	`status` varchar(32) NOT NULL DEFAULT 'pending',
	`step` varchar(64),
	`attempts` int NOT NULL DEFAULT 0,
	`error` text,
	`result_json` json,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `ingestion_jobs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` varchar(36) NOT NULL,
	`queue` varchar(32) NOT NULL,
	`status` varchar(16) NOT NULL DEFAULT 'pending',
	`dedupe_key` varchar(191),
	`payload_json` json NOT NULL,
	`attempts` int NOT NULL DEFAULT 0,
	`max_attempts` int NOT NULL DEFAULT 4,
	`run_after` datetime(3) NOT NULL,
	`locked_at` datetime(3),
	`locked_by` varchar(64),
	`last_error` text,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `jobs_id` PRIMARY KEY(`id`),
	CONSTRAINT `jobs_dedupe_uq` UNIQUE(`dedupe_key`)
);
--> statement-breakpoint
CREATE TABLE `leads` (
	`id` varchar(36) NOT NULL,
	`workspace_id` varchar(36) NOT NULL,
	`session_id` varchar(36),
	`name` varchar(255),
	`email` varchar(320),
	`phone` varchar(64),
	`note` text,
	`consent` boolean NOT NULL DEFAULT false,
	`consent_text_version` varchar(64),
	`source_page` text,
	`status` varchar(32) NOT NULL DEFAULT 'new',
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `leads_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `messages` (
	`id` varchar(36) NOT NULL,
	`session_id` varchar(36) NOT NULL,
	`turn_no` int NOT NULL,
	`seq` int NOT NULL,
	`item_type` varchar(32) NOT NULL,
	`role` varchar(16),
	`call_id` varchar(128),
	`tool_name` varchar(128),
	`content` text,
	`payload_json` json,
	`provider_response_id` varchar(255),
	`tokens_in` int,
	`tokens_out` int,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `messages_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `provider_profile_revisions` (
	`id` varchar(36) NOT NULL,
	`profile_id` varchar(36) NOT NULL,
	`version` int NOT NULL,
	`payload_json` json NOT NULL,
	`saved_by` varchar(36),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `provider_profile_revisions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `provider_profiles` (
	`id` varchar(36) NOT NULL,
	`workspace_id` varchar(36) NOT NULL,
	`name` varchar(255) NOT NULL,
	`is_active` boolean NOT NULL DEFAULT false,
	`method` varchar(16) NOT NULL DEFAULT 'POST',
	`url` varchar(1024) NOT NULL,
	`headers_json` json NOT NULL,
	`body_template` text NOT NULL,
	`response_map_json` json NOT NULL,
	`style` varchar(32) NOT NULL DEFAULT 'chat',
	`memory_mode` varchar(32) NOT NULL DEFAULT 'stateless',
	`instructions` text NOT NULL,
	`max_rounds` int NOT NULL DEFAULT 6,
	`max_seconds` int NOT NULL DEFAULT 45,
	`max_output_tokens` int NOT NULL DEFAULT 2000,
	`max_tool_calls` int NOT NULL DEFAULT 8,
	`history_window` int NOT NULL DEFAULT 12,
	`price_in_per_million` int NOT NULL DEFAULT 0,
	`price_out_per_million` int NOT NULL DEFAULT 0,
	`last_send_ok_at` datetime(3),
	`version` int NOT NULL DEFAULT 1,
	`updated_by` varchar(36),
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `provider_profiles_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `secrets` (
	`id` varchar(36) NOT NULL,
	`workspace_id` varchar(36) NOT NULL,
	`name` varchar(255) NOT NULL,
	`ciphertext` text NOT NULL,
	`key_version` int NOT NULL,
	`created_by` varchar(36),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `secrets_id` PRIMARY KEY(`id`),
	CONSTRAINT `secrets_ws_name_uq` UNIQUE(`workspace_id`,`name`)
);
--> statement-breakpoint
CREATE TABLE `session_locks` (
	`session_id` varchar(64) NOT NULL,
	`token` varchar(64) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	CONSTRAINT `session_locks_session_id` PRIMARY KEY(`session_id`)
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` varchar(36) NOT NULL,
	`workspace_id` varchar(36) NOT NULL,
	`public_id` varchar(64) NOT NULL,
	`token_hash` char(64) NOT NULL,
	`profile_id` varchar(36),
	`previous_response_id` varchar(255),
	`summary` text,
	`state_json` json NOT NULL,
	`ip_hash` varchar(64),
	`user_agent` text,
	`page_url` text,
	`origin` varchar(255),
	`locale` varchar(64),
	`status` varchar(32) NOT NULL DEFAULT 'active',
	`turn_count` int NOT NULL DEFAULT 0,
	`tokens_in` bigint NOT NULL DEFAULT 0,
	`tokens_out` bigint NOT NULL DEFAULT 0,
	`cost_micros` bigint NOT NULL DEFAULT 0,
	`created_at` datetime(3) NOT NULL,
	`last_activity_at` datetime(3) NOT NULL,
	CONSTRAINT `sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `sessions_public_id_unique` UNIQUE(`public_id`)
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`workspace_id` varchar(36) NOT NULL,
	`values_json` json NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`updated_by` varchar(36),
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `settings_workspace_id` PRIMARY KEY(`workspace_id`)
);
--> statement-breakpoint
CREATE TABLE `test_cases` (
	`id` varchar(36) NOT NULL,
	`workspace_id` varchar(36) NOT NULL,
	`name` varchar(255) NOT NULL,
	`messages_json` json NOT NULL,
	`assertions_json` json NOT NULL,
	`tools_mode` varchar(16) NOT NULL DEFAULT 'mock',
	`mock_json` json,
	CONSTRAINT `test_cases_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `test_runs` (
	`id` varchar(36) NOT NULL,
	`case_id` varchar(36) NOT NULL,
	`ok` boolean NOT NULL,
	`results_json` json,
	`rounds` int,
	`tokens_in` int,
	`tokens_out` int,
	`duration_ms` int,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `test_runs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `tool_revisions` (
	`id` varchar(36) NOT NULL,
	`tool_id` varchar(36) NOT NULL,
	`version` int NOT NULL,
	`payload_json` json NOT NULL,
	`saved_by` varchar(36),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `tool_revisions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `tool_runs` (
	`id` varchar(36) NOT NULL,
	`session_id` varchar(36) NOT NULL,
	`message_id` varchar(36),
	`call_id` varchar(128),
	`tool_name` varchar(128) NOT NULL,
	`tool_version` int,
	`args_json` json,
	`result_json` json,
	`ok` boolean NOT NULL,
	`error_code` varchar(128),
	`duration_ms` int,
	`is_mock` boolean NOT NULL DEFAULT false,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `tool_runs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `tools` (
	`id` varchar(36) NOT NULL,
	`workspace_id` varchar(36) NOT NULL,
	`name` varchar(255) NOT NULL,
	`description` text NOT NULL,
	`parameters_schema_json` json NOT NULL,
	`kind` varchar(32) NOT NULL,
	`builtin_handler` varchar(128),
	`webhook_url` varchar(1024),
	`webhook_secret_ref` varchar(128),
	`is_enabled` boolean NOT NULL DEFAULT true,
	`timeout_ms` int NOT NULL DEFAULT 10000,
	`max_output_chars` int NOT NULL DEFAULT 6000,
	`gating_json` json NOT NULL,
	`idempotent` boolean NOT NULL DEFAULT false,
	`receives_pii` boolean NOT NULL DEFAULT false,
	`side_effects` boolean NOT NULL DEFAULT false,
	`consecutive_failures` int NOT NULL DEFAULT 0,
	`version` int NOT NULL DEFAULT 1,
	`sort_order` int NOT NULL DEFAULT 0,
	`updated_by` varchar(36),
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `tools_id` PRIMARY KEY(`id`),
	CONSTRAINT `tools_ws_name_uq` UNIQUE(`workspace_id`,`name`)
);
--> statement-breakpoint
CREATE TABLE `traces` (
	`id` varchar(36) NOT NULL,
	`session_id` varchar(36) NOT NULL,
	`turn_no` int NOT NULL,
	`round_no` int NOT NULL,
	`request_json` json,
	`response_json` json,
	`http_status` int,
	`latency_ms` int,
	`tokens_in` int,
	`tokens_out` int,
	`error` text,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `traces_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` varchar(36) NOT NULL,
	`email` varchar(320) NOT NULL,
	`password_hash` text NOT NULL,
	`name` varchar(255) NOT NULL,
	`mfa_secret_enc` text,
	`last_login_at` datetime(3),
	`failed_logins` int NOT NULL DEFAULT 0,
	`locked_until` datetime(3),
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `users_id` PRIMARY KEY(`id`),
	CONSTRAINT `users_email_unique` UNIQUE(`email`)
);
--> statement-breakpoint
CREATE TABLE `utility_ai_runs` (
	`id` varchar(36) NOT NULL,
	`workspace_id` varchar(36) NOT NULL,
	`job_id` varchar(36),
	`task` varchar(32) NOT NULL,
	`model` varchar(128),
	`request_json` json,
	`response_json` json,
	`status` varchar(32),
	`http_status` int,
	`latency_ms` int,
	`tokens_in` int,
	`tokens_out` int,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `utility_ai_runs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `widget_keys` (
	`id` varchar(36) NOT NULL,
	`workspace_id` varchar(36) NOT NULL,
	`public_key` varchar(64) NOT NULL,
	`allowed_origins_json` json NOT NULL,
	`is_server_key` boolean NOT NULL DEFAULT false,
	`is_active` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `widget_keys_id` PRIMARY KEY(`id`),
	CONSTRAINT `widget_keys_public_key_unique` UNIQUE(`public_key`)
);
--> statement-breakpoint
CREATE TABLE `workspace_members` (
	`workspace_id` varchar(36) NOT NULL,
	`user_id` varchar(36) NOT NULL,
	`role` varchar(32) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `workspace_members_workspace_id_user_id_pk` PRIMARY KEY(`workspace_id`,`user_id`)
);
--> statement-breakpoint
CREATE TABLE `workspaces` (
	`id` varchar(36) NOT NULL,
	`name` varchar(255) NOT NULL,
	`slug` varchar(255) NOT NULL,
	`timezone` varchar(64) NOT NULL DEFAULT 'UTC',
	`default_language` varchar(64) NOT NULL DEFAULT 'english',
	`status` varchar(32) NOT NULL DEFAULT 'active',
	`ip_salt` varchar(64) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `workspaces_id` PRIMARY KEY(`id`),
	CONSTRAINT `workspaces_slug_unique` UNIQUE(`slug`)
);
--> statement-breakpoint
ALTER TABLE `chunks` ADD CONSTRAINT `chunks_document_id_documents_id_fk` FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `chunks` ADD CONSTRAINT `chunks_workspace_id_workspaces_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `collections` ADD CONSTRAINT `collections_workspace_id_workspaces_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `document_versions` ADD CONSTRAINT `document_versions_document_id_documents_id_fk` FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `documents` ADD CONSTRAINT `documents_workspace_id_workspaces_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `ingestion_jobs` ADD CONSTRAINT `ingestion_jobs_workspace_id_workspaces_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `leads` ADD CONSTRAINT `leads_workspace_id_workspaces_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `messages` ADD CONSTRAINT `messages_session_id_sessions_id_fk` FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `provider_profile_revisions` ADD CONSTRAINT `provider_profile_revisions_profile_id_provider_profiles_id_fk` FOREIGN KEY (`profile_id`) REFERENCES `provider_profiles`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `provider_profiles` ADD CONSTRAINT `provider_profiles_workspace_id_workspaces_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `secrets` ADD CONSTRAINT `secrets_workspace_id_workspaces_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sessions` ADD CONSTRAINT `sessions_workspace_id_workspaces_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `settings` ADD CONSTRAINT `settings_workspace_id_workspaces_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `test_cases` ADD CONSTRAINT `test_cases_workspace_id_workspaces_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `test_runs` ADD CONSTRAINT `test_runs_case_id_test_cases_id_fk` FOREIGN KEY (`case_id`) REFERENCES `test_cases`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `tool_revisions` ADD CONSTRAINT `tool_revisions_tool_id_tools_id_fk` FOREIGN KEY (`tool_id`) REFERENCES `tools`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `tool_runs` ADD CONSTRAINT `tool_runs_session_id_sessions_id_fk` FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `tools` ADD CONSTRAINT `tools_workspace_id_workspaces_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `traces` ADD CONSTRAINT `traces_session_id_sessions_id_fk` FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `utility_ai_runs` ADD CONSTRAINT `utility_ai_runs_workspace_id_workspaces_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `widget_keys` ADD CONSTRAINT `widget_keys_workspace_id_workspaces_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `workspace_members` ADD CONSTRAINT `workspace_members_workspace_id_workspaces_id_fk` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `workspace_members` ADD CONSTRAINT `workspace_members_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `admin_sessions_expiry_idx` ON `admin_sessions` (`expires_at`);--> statement-breakpoint
CREATE INDEX `audit_ws_idx` ON `audit_log` (`workspace_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `chunks_doc_idx` ON `chunks` (`document_id`,`chunk_index`);--> statement-breakpoint
CREATE INDEX `jobs_poll_idx` ON `jobs` (`queue`,`status`,`run_after`);--> statement-breakpoint
CREATE INDEX `messages_session_seq_idx` ON `messages` (`session_id`,`seq`);--> statement-breakpoint
CREATE INDEX `sessions_ws_idx` ON `sessions` (`workspace_id`,`created_at`);