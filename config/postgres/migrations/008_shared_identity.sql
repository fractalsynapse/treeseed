-- Shared identity bindings, provider settings, and account verification records.

CREATE TABLE public.account_reauthentication_intents (
    id text NOT NULL,
    identity_id text NOT NULL,
    session_digest text NOT NULL,
    request_key text NOT NULL,
    editor text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    CONSTRAINT account_reauthentication_intents_editor_check CHECK ((editor = ANY (ARRAY['email'::text, 'password'::text])))
);

CREATE TABLE public.account_sign_in_changes (
    id text NOT NULL,
    identity_id text NOT NULL,
    session_digest text NOT NULL,
    start_key text NOT NULL,
    request_digest text NOT NULL,
    kind text NOT NULL,
    proposed_value text,
    provider_snapshot text NOT NULL,
    code_digest text,
    new_email_code_digest text,
    attempts integer DEFAULT 0 NOT NULL,
    state text NOT NULL,
    confirm_key text,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    saved_at timestamp with time zone,
    single_email_proof boolean DEFAULT false NOT NULL,
    CONSTRAINT account_sign_in_changes_attempts_check CHECK (((attempts >= 0) AND (attempts <= 5))),
    CONSTRAINT account_sign_in_changes_kind_check CHECK ((kind = ANY (ARRAY['username'::text, 'email'::text, 'password'::text]))),
    CONSTRAINT account_sign_in_changes_state_check CHECK ((state = ANY (ARRAY['sending'::text, 'pending'::text, 'delivery_failed'::text, 'replaced'::text, 'writing'::text, 'unconfirmed'::text, 'saved'::text])))
);

CREATE TABLE public.browser_return_intents (
    id text NOT NULL,
    browser_digest text NOT NULL,
    destination text NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

CREATE TABLE public.bundled_verified_addresses (
    identity_id text NOT NULL,
    workspace_id text NOT NULL,
    email text NOT NULL,
    verified_at timestamp with time zone NOT NULL
);

CREATE TABLE public.identity_connections (
    id text NOT NULL,
    workspace_id text NOT NULL,
    provider text NOT NULL,
    issuer text NOT NULL,
    client_id text NOT NULL,
    credential_ref text NOT NULL,
    state text NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    checked_at timestamp with time zone,
    check_revision integer,
    check_succeeded boolean,
    enabled boolean DEFAULT false NOT NULL,
    changed_by text,
    reason text,
    CONSTRAINT identity_connections_provider_check CHECK ((provider ~ '^[a-z][a-z0-9_-]{0,63}$'::text)),
    CONSTRAINT identity_connections_state_check CHECK ((state = ANY (ARRAY['unconfigured'::text, 'configured'::text, 'verified'::text, 'failed'::text, 'disabled'::text])))
);

CREATE TABLE public.identity_link_intents (
    id text NOT NULL,
    participant_id text NOT NULL,
    session_proof text NOT NULL,
    provider text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    recovery_id text,
    CONSTRAINT identity_link_intents_provider_check CHECK ((provider ~ '^[a-z][a-z0-9_-]{0,63}$'::text))
);

CREATE TABLE public.identity_recovery_cases (
    id text NOT NULL,
    workspace_id text NOT NULL,
    participant_a text NOT NULL,
    participant_b text NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    disposition jsonb,
    CONSTRAINT identity_recovery_cases_check CHECK ((participant_a <> participant_b))
);

CREATE TABLE public.identity_recovery_proofs (
    recovery_id text NOT NULL,
    participant_id text NOT NULL,
    identity_id text NOT NULL,
    verified_at timestamp with time zone,
    expires_at timestamp with time zone,
    CONSTRAINT identity_recovery_proofs_check CHECK (((verified_at IS NULL) = (expires_at IS NULL))),
    CONSTRAINT identity_recovery_proofs_check1 CHECK ((expires_at > verified_at))
);

CREATE TABLE public.organization_sign_in (
    workspace_id text NOT NULL,
    heading text,
    choices jsonb DEFAULT '[]'::jsonb NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    CONSTRAINT organization_sign_in_choices_check CHECK ((jsonb_typeof(choices) = 'array'::text)),
    CONSTRAINT organization_sign_in_heading_check CHECK (((char_length(heading) >= 1) AND (char_length(heading) <= 80))),
    CONSTRAINT organization_sign_in_revision_check CHECK ((revision > 0))
);

CREATE TABLE public.participant_identities (
    id text NOT NULL,
    participant_id text NOT NULL,
    provider text NOT NULL,
    issuer text NOT NULL,
    subject text NOT NULL,
    linked_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    restore_detached boolean DEFAULT false NOT NULL,
    CONSTRAINT participant_identities_provider_check CHECK ((provider ~ '^[a-z][a-z0-9_-]{0,63}$'::text))
);

ALTER TABLE ONLY public.account_reauthentication_intents
    ADD CONSTRAINT account_reauthentication_intents_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.account_reauthentication_intents
    ADD CONSTRAINT account_reauthentication_intents_session_digest_request_key_key UNIQUE (session_digest, request_key);

ALTER TABLE ONLY public.account_sign_in_changes
    ADD CONSTRAINT account_sign_in_changes_identity_id_session_digest_start_ke_key UNIQUE (identity_id, session_digest, start_key);

ALTER TABLE ONLY public.account_sign_in_changes
    ADD CONSTRAINT account_sign_in_changes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.browser_return_intents
    ADD CONSTRAINT browser_return_intents_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.bundled_verified_addresses
    ADD CONSTRAINT bundled_verified_addresses_pkey PRIMARY KEY (identity_id);

ALTER TABLE ONLY public.identity_connections
    ADD CONSTRAINT identity_connections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.identity_connections
    ADD CONSTRAINT identity_connections_workspace_id_provider_key UNIQUE (workspace_id, provider);

ALTER TABLE ONLY public.identity_link_intents
    ADD CONSTRAINT identity_link_intents_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.identity_recovery_cases
    ADD CONSTRAINT identity_recovery_cases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.identity_recovery_proofs
    ADD CONSTRAINT identity_recovery_proofs_pkey PRIMARY KEY (recovery_id, participant_id);

ALTER TABLE ONLY public.organization_sign_in
    ADD CONSTRAINT organization_sign_in_pkey PRIMARY KEY (workspace_id);

ALTER TABLE ONLY public.participant_identities
    ADD CONSTRAINT participant_identities_pkey PRIMARY KEY (id);

CREATE INDEX account_sign_in_change_history ON public.account_sign_in_changes USING btree (identity_id, created_at DESC);

CREATE INDEX bundled_address_lookup ON public.bundled_verified_addresses USING btree (workspace_id, email);

CREATE UNIQUE INDEX identity_recovery_open_pair ON public.identity_recovery_cases USING btree (workspace_id, participant_a, participant_b) WHERE (disposition IS NULL);

CREATE INDEX identity_recovery_workspace ON public.identity_recovery_cases USING btree (workspace_id, id);

CREATE UNIQUE INDEX participant_identities_current_provider ON public.participant_identities USING btree (participant_id, provider) WHERE (NOT restore_detached);

CREATE UNIQUE INDEX participant_identities_current_subject ON public.participant_identities USING btree (issuer, subject) WHERE (NOT restore_detached);

ALTER TABLE ONLY public.account_reauthentication_intents
    ADD CONSTRAINT account_reauthentication_intents_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.participant_identities(id);

ALTER TABLE ONLY public.account_sign_in_changes
    ADD CONSTRAINT account_sign_in_changes_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.participant_identities(id);

ALTER TABLE ONLY public.bundled_verified_addresses
    ADD CONSTRAINT bundled_verified_addresses_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.participant_identities(id);

ALTER TABLE ONLY public.bundled_verified_addresses
    ADD CONSTRAINT bundled_verified_addresses_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);

ALTER TABLE ONLY public.identity_link_intents
    ADD CONSTRAINT identity_link_intents_recovery_id_fkey FOREIGN KEY (recovery_id) REFERENCES public.identity_recovery_cases(id);

ALTER TABLE ONLY public.identity_recovery_proofs
    ADD CONSTRAINT identity_recovery_proofs_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.participant_identities(id);

ALTER TABLE ONLY public.identity_recovery_proofs
    ADD CONSTRAINT identity_recovery_proofs_recovery_id_fkey FOREIGN KEY (recovery_id) REFERENCES public.identity_recovery_cases(id);

ALTER TABLE ONLY public.organization_sign_in
    ADD CONSTRAINT organization_sign_in_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);
