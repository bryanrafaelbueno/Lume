-- Rollback for the initial migration (reverse dependency order).
DROP TABLE IF EXISTS oauth_tokens, oauth_codes, oauth_clients, integration_events, integration_connections,
  invoices, subscriptions, domain_claims, scim_config, sso_configs, retention_policies, legal_holds,
  audit_logs, jobs, custom_blocks, worker_runs, workers, search_index, idempotency_keys, outbox_events,
  webhook_deliveries, webhooks, web_clips, external_agents, meeting_notes, ai_policies, ai_credits,
  ai_connectors, ai_skills, ai_messages, ai_sessions, ai_agents, templates, calendar_events, reminders,
  automation_runs, automations, form_submissions, views, record_dependencies, records,
  database_properties, data_sources, databases, upload_sessions, files, page_access_requests, sites,
  acl, notifications, recent_items, favorites, follows, suggestions, comment_reactions, comments,
  page_links, page_versions, blocks, pages, group_members, groups, team_members, teams, api_tokens,
  invitations, workspace_members, workspaces, sessions, users CASCADE;
