-- Shared workspace, access grants, notice state, and project records.

CREATE TABLE public.agent_grants (
    id text NOT NULL,
    workspace_id text NOT NULL,
    agent_id text NOT NULL,
    sponsor_id text NOT NULL,
    scopes text[] NOT NULL,
    team_id text,
    target_ids text[] NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    revoked_at timestamp with time zone,
    revoke_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_grants_scopes_check CHECK ((cardinality(scopes) > 0))
);

CREATE TABLE public.authority_grants (
    id text NOT NULL,
    workspace_id text NOT NULL,
    participant_id text NOT NULL,
    team_id text,
    capabilities text[] NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    issued_by text NOT NULL,
    issued_at timestamp with time zone DEFAULT now() NOT NULL,
    reason text NOT NULL,
    revoked_by text,
    revoked_at timestamp with time zone,
    revoke_reason text,
    CONSTRAINT authority_grants_capabilities_check CHECK ((cardinality(capabilities) > 0))
);

CREATE TABLE public.library_cursor_keys (
    workspace_id text NOT NULL,
    signing_key text DEFAULT ((gen_random_uuid())::text || (gen_random_uuid())::text) NOT NULL
);

CREATE TABLE public.notice_preferences (
    workspace_id text NOT NULL,
    participant_id text NOT NULL,
    enabled_topics text[] NOT NULL
);

CREATE TABLE public.notice_reads (
    event_id text NOT NULL,
    participant_id text NOT NULL,
    read_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

CREATE TABLE public.organization_brand_assets (
    workspace_id text NOT NULL,
    asset text NOT NULL,
    digest text,
    image bytea,
    brightness real,
    contrast real,
    CONSTRAINT organization_brand_assets_asset_check CHECK ((asset = ANY (ARRAY['logo'::text, 'wordmark'::text, 'favicon'::text]))),
    CONSTRAINT organization_brand_assets_brightness_check CHECK (((brightness >= (0.1)::double precision) AND (brightness <= (4)::double precision))),
    CONSTRAINT organization_brand_assets_check CHECK (((digest IS NULL) = (image IS NULL))),
    CONSTRAINT organization_brand_assets_contrast_check CHECK (((contrast >= (0.1)::double precision) AND (contrast <= (4)::double precision))),
    CONSTRAINT organization_brand_assets_digest_check CHECK ((digest ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE public.organization_presentation_events (
    workspace_id text NOT NULL,
    actor_id text NOT NULL,
    section text NOT NULL,
    revision integer NOT NULL,
    asset text,
    digest text,
    recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT organization_presentation_events_section_check CHECK ((section = ANY (ARRAY['branding'::text, 'sign_in'::text])))
);

CREATE TABLE public.organization_settings_events (
    workspace_id text NOT NULL,
    revision integer NOT NULL,
    actor_id text NOT NULL,
    name text NOT NULL,
    public_reader_mode text NOT NULL,
    recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT organization_settings_events_public_reader_mode_check CHECK ((public_reader_mode = ANY (ARRAY['built_in'::text, 'external'::text]))),
    CONSTRAINT organization_settings_events_revision_check CHECK ((revision > 1))
);

CREATE TABLE public.progress_projects (
    id text NOT NULL,
    workspace_id text NOT NULL,
    title text NOT NULL,
    summary text NOT NULL,
    overview_markdown text,
    tracker_url text NOT NULL,
    team_id text,
    state text DEFAULT 'active'::text NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    CONSTRAINT progress_projects_revision_check CHECK ((revision > 0)),
    CONSTRAINT progress_projects_state_check CHECK ((state = ANY (ARRAY['active'::text, 'archived'::text])))
);

CREATE TABLE public.workspace_participants (
    id text NOT NULL,
    workspace_id text NOT NULL,
    display_name text NOT NULL,
    CONSTRAINT workspace_participants_display_name_check CHECK (((char_length(display_name) >= 1) AND (char_length(display_name) <= 240)))
);

ALTER TABLE ONLY public.agent_grants
    ADD CONSTRAINT agent_grants_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.authority_grants
    ADD CONSTRAINT authority_grants_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.library_cursor_keys
    ADD CONSTRAINT library_cursor_keys_pkey PRIMARY KEY (workspace_id);

ALTER TABLE ONLY public.notice_preferences
    ADD CONSTRAINT notice_preferences_pkey PRIMARY KEY (workspace_id, participant_id);

ALTER TABLE ONLY public.notice_reads
    ADD CONSTRAINT notice_reads_pkey PRIMARY KEY (event_id, participant_id);

ALTER TABLE ONLY public.organization_brand_assets
    ADD CONSTRAINT organization_brand_assets_pkey PRIMARY KEY (workspace_id, asset);

ALTER TABLE ONLY public.organization_presentation_events
    ADD CONSTRAINT organization_presentation_events_pkey PRIMARY KEY (workspace_id, section, revision);

ALTER TABLE ONLY public.organization_settings_events
    ADD CONSTRAINT organization_settings_events_pkey PRIMARY KEY (workspace_id, revision);

ALTER TABLE ONLY public.progress_projects
    ADD CONSTRAINT progress_projects_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.progress_projects
    ADD CONSTRAINT progress_projects_workspace_id_id_key UNIQUE (workspace_id, id);

ALTER TABLE ONLY public.workspace_participants
    ADD CONSTRAINT workspace_participants_pkey PRIMARY KEY (id);

CREATE INDEX agent_grants_active ON public.agent_grants USING btree (workspace_id, agent_id, expires_at) WHERE (revoked_at IS NULL);

CREATE INDEX agent_grants_sponsor ON public.agent_grants USING btree (workspace_id, sponsor_id, id);

CREATE INDEX authority_grant_active ON public.authority_grants USING btree (workspace_id, participant_id) WHERE (revoked_at IS NULL);

ALTER TABLE ONLY public.library_cursor_keys
    ADD CONSTRAINT library_cursor_keys_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);

ALTER TABLE ONLY public.organization_brand_assets
    ADD CONSTRAINT organization_brand_assets_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);

ALTER TABLE ONLY public.organization_presentation_events
    ADD CONSTRAINT organization_presentation_events_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);

ALTER TABLE ONLY public.organization_settings_events
    ADD CONSTRAINT organization_settings_events_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);

ALTER TABLE ONLY public.progress_projects
    ADD CONSTRAINT progress_projects_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);

ALTER TABLE ONLY public.workspace_participants
    ADD CONSTRAINT workspace_participants_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);
