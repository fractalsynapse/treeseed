CREATE TABLE public.knowledge_xml_backup_jobs (
    id text NOT NULL,
    workspace_id text NOT NULL,
    series_id text,
    owner_id text,
    requested_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    state text NOT NULL,
    started_at timestamp with time zone,
    snapshot_id text,
    problem jsonb,
    CONSTRAINT knowledge_xml_backup_jobs_scope CHECK ((series_id IS NOT NULL) <> (owner_id IS NOT NULL)),
    CONSTRAINT knowledge_xml_backup_jobs_check CHECK ((state = 'ready' AND series_id IS NOT NULL) = (snapshot_id IS NOT NULL)),
    CONSTRAINT knowledge_xml_backup_jobs_check1 CHECK (((state = 'failed'::text) = (problem IS NOT NULL))),
    CONSTRAINT knowledge_xml_backup_jobs_state_check CHECK ((state = ANY (ARRAY['queued'::text, 'creating'::text, 'ready'::text, 'failed'::text])))
);

CREATE TABLE public.knowledge_xml_backup_recipes (
    snapshot_id text NOT NULL,
    prefix_digest text NOT NULL,
    blobs jsonb NOT NULL
);

CREATE TABLE public.knowledge_xml_imports (
    id text NOT NULL,
    workspace_id text NOT NULL,
    owner_digest text NOT NULL,
    file_sha256 text NOT NULL,
    review jsonb NOT NULL,
    payload jsonb,
    expires_at timestamp with time zone NOT NULL,
    receipt jsonb,
    bound_administrator_id text
);

CREATE TABLE public.knowledge_xml_restoration (
    workspace_id text NOT NULL,
    source_workspace_id text NOT NULL,
    import_id text NOT NULL,
    administrator_id text NOT NULL,
    mode text NOT NULL,
    integration_delivery_paused boolean DEFAULT true NOT NULL,
    identity_id text NOT NULL,
    CONSTRAINT knowledge_xml_restoration_mode_check CHECK ((mode = ANY (ARRAY['recovery'::text, 'test_copy'::text])))
);

CREATE TABLE public.knowledge_xml_template_releases (
    snapshot_id text NOT NULL,
    template_id text NOT NULL,
    title text NOT NULL,
    released_at timestamp with time zone NOT NULL,
    withdrawn_at timestamp with time zone
);

CREATE TABLE public.knowledge_xml_template_reviews (
    id text NOT NULL,
    template_id text NOT NULL,
    private_snapshot_id text NOT NULL,
    public_snapshot_id text NOT NULL,
    revision integer NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

CREATE TABLE public.knowledge_xml_templates (
    id text NOT NULL,
    workspace_id text NOT NULL,
    private_series_id text NOT NULL,
    public_series_id text NOT NULL,
    revision integer NOT NULL,
    draft jsonb NOT NULL,
    graph jsonb NOT NULL,
    state text NOT NULL,
    CONSTRAINT knowledge_xml_templates_revision_check CHECK ((revision > 0)),
    CONSTRAINT knowledge_xml_templates_state_check CHECK ((state = ANY (ARRAY['private'::text, 'published'::text, 'withdrawn'::text])))
);

ALTER TABLE ONLY public.knowledge_xml_backup_jobs
    ADD CONSTRAINT knowledge_xml_backup_jobs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.knowledge_xml_backup_recipes
    ADD CONSTRAINT knowledge_xml_backup_recipes_pkey PRIMARY KEY (snapshot_id);

ALTER TABLE ONLY public.knowledge_xml_imports
    ADD CONSTRAINT knowledge_xml_imports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.knowledge_xml_restoration
    ADD CONSTRAINT knowledge_xml_restoration_pkey PRIMARY KEY (workspace_id);

ALTER TABLE ONLY public.knowledge_xml_template_releases
    ADD CONSTRAINT knowledge_xml_template_releases_pkey PRIMARY KEY (snapshot_id);

ALTER TABLE ONLY public.knowledge_xml_template_reviews
    ADD CONSTRAINT knowledge_xml_template_reviews_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.knowledge_xml_templates
    ADD CONSTRAINT knowledge_xml_templates_pkey PRIMARY KEY (id);

CREATE INDEX knowledge_xml_backup_queue ON public.knowledge_xml_backup_jobs USING btree (workspace_id, requested_at, id) WHERE (state = ANY (ARRAY['queued'::text, 'creating'::text]));

ALTER TABLE ONLY public.knowledge_xml_backup_jobs
    ADD CONSTRAINT knowledge_xml_backup_jobs_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.knowledge_xml_series(id);

ALTER TABLE ONLY public.knowledge_xml_backup_jobs
    ADD CONSTRAINT knowledge_xml_backup_jobs_snapshot_id_fkey FOREIGN KEY (snapshot_id) REFERENCES public.knowledge_xml_snapshots(id);

ALTER TABLE ONLY public.knowledge_xml_backup_jobs
    ADD CONSTRAINT knowledge_xml_backup_jobs_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);

ALTER TABLE ONLY public.knowledge_xml_backup_recipes
    ADD CONSTRAINT knowledge_xml_backup_recipes_snapshot_id_fkey FOREIGN KEY (snapshot_id) REFERENCES public.knowledge_xml_snapshots(id);

ALTER TABLE ONLY public.knowledge_xml_imports
    ADD CONSTRAINT knowledge_xml_imports_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);

ALTER TABLE ONLY public.knowledge_xml_restoration
    ADD CONSTRAINT knowledge_xml_restoration_administrator_id_fkey FOREIGN KEY (administrator_id) REFERENCES public.workspace_participants(id);

ALTER TABLE ONLY public.knowledge_xml_restoration
    ADD CONSTRAINT knowledge_xml_restoration_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.participant_identities(id);

ALTER TABLE ONLY public.knowledge_xml_restoration
    ADD CONSTRAINT knowledge_xml_restoration_import_id_fkey FOREIGN KEY (import_id) REFERENCES public.knowledge_xml_imports(id);

ALTER TABLE ONLY public.knowledge_xml_restoration
    ADD CONSTRAINT knowledge_xml_restoration_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);

ALTER TABLE ONLY public.knowledge_xml_template_releases
    ADD CONSTRAINT knowledge_xml_template_releases_snapshot_id_fkey FOREIGN KEY (snapshot_id) REFERENCES public.knowledge_xml_snapshots(id);

ALTER TABLE ONLY public.knowledge_xml_template_releases
    ADD CONSTRAINT knowledge_xml_template_releases_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.knowledge_xml_templates(id);

ALTER TABLE ONLY public.knowledge_xml_template_reviews
    ADD CONSTRAINT knowledge_xml_template_reviews_private_snapshot_id_fkey FOREIGN KEY (private_snapshot_id) REFERENCES public.knowledge_xml_snapshots(id);

ALTER TABLE ONLY public.knowledge_xml_template_reviews
    ADD CONSTRAINT knowledge_xml_template_reviews_public_snapshot_id_fkey FOREIGN KEY (public_snapshot_id) REFERENCES public.knowledge_xml_snapshots(id);

ALTER TABLE ONLY public.knowledge_xml_template_reviews
    ADD CONSTRAINT knowledge_xml_template_reviews_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.knowledge_xml_templates(id);

ALTER TABLE ONLY public.knowledge_xml_templates
    ADD CONSTRAINT knowledge_xml_templates_private_series_id_fkey FOREIGN KEY (private_series_id) REFERENCES public.knowledge_xml_series(id);

ALTER TABLE ONLY public.knowledge_xml_templates
    ADD CONSTRAINT knowledge_xml_templates_public_series_id_fkey FOREIGN KEY (public_series_id) REFERENCES public.knowledge_xml_series(id);

ALTER TABLE ONLY public.knowledge_xml_templates
    ADD CONSTRAINT knowledge_xml_templates_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);
