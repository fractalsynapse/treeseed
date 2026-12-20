CREATE TABLE public.invitation_account_deliveries (
    invitation_id text PRIMARY KEY,
    revision integer NOT NULL,
    status text NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT invitation_account_deliveries_revision_check CHECK ((revision > 0)),
    CONSTRAINT invitation_account_deliveries_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'dispatching'::text, 'complete'::text, 'needs_review'::text])))
);
