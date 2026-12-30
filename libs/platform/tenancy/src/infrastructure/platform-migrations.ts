/**
 * Platform schema `ew`. Every tenant-owned row carries tenant_id and is protected by row-level
 * security keyed on the transaction setting app.tenant_id, forced even for the table owner.
 * The runtime role ew_app has no BYPASSRLS and owns nothing.
 */
export interface Migration {
  readonly id: string;
  readonly sql: string;
}

const tenantPolicy = (table: string): string => `
ALTER TABLE ew.${table} ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.${table} FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.${table}
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);`;

export const PLATFORM_MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_platform',
    sql: `
CREATE SCHEMA IF NOT EXISTS ew;
GRANT USAGE ON SCHEMA ew TO ew_app;

CREATE TABLE ew.tenants (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON ew.tenants TO ew_app;

CREATE TABLE ew.workspace_metadata (
  tenant_id uuid PRIMARY KEY REFERENCES ew.tenants(id),
  version integer NOT NULL CHECK (version >= 0),
  requested jsonb NOT NULL,
  tenant_entries jsonb NOT NULL
);
CREATE TABLE ew.metadata_versions (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  version integer NOT NULL,
  at timestamptz NOT NULL,
  actor jsonb NOT NULL,
  title text NOT NULL,
  source text NOT NULL,
  ops jsonb NOT NULL,
  report jsonb NOT NULL,
  snapshot jsonb NOT NULL,
  PRIMARY KEY (tenant_id, version)
);
CREATE TABLE ew.audit_log (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  at timestamptz NOT NULL,
  actor jsonb NOT NULL,
  object text NOT NULL,
  record_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('create', 'update', 'delete', 'restore')),
  before jsonb,
  after jsonb
);
CREATE INDEX audit_log_record ON ew.audit_log (tenant_id, object, record_id, at);
CREATE TABLE ew.outbox (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  type text NOT NULL,
  version integer NOT NULL,
  occurred_at timestamptz NOT NULL,
  actor jsonb NOT NULL,
  payload jsonb NOT NULL,
  published_at timestamptz
);
CREATE INDEX outbox_unpublished ON ew.outbox (occurred_at) WHERE published_at IS NULL;
${['workspace_metadata', 'metadata_versions', 'audit_log', 'outbox'].map(tenantPolicy).join('\n')}
GRANT SELECT, INSERT, UPDATE ON ew.workspace_metadata, ew.metadata_versions, ew.outbox TO ew_app;
GRANT SELECT, INSERT ON ew.audit_log TO ew_app;
`,
  },
  {
    id: '0001_platform_settings',
    sql: `
-- Workspace settings the platform needs. The time zone decides when schedules fire.
ALTER TABLE ew.tenants ADD COLUMN time_zone text NOT NULL DEFAULT 'UTC' CHECK (length(time_zone) BETWEEN 1 AND 64);
GRANT UPDATE (time_zone) ON ew.tenants TO ew_app;
`,
  },
  {
    id: '0002_sequences',
    sql: `
-- Gap-free numbers for sequence fields (ADR 0021): one counter per tenant, field and prefix (the
-- pattern rendered without its number). The row is taken in the writer's transaction, so a
-- rollback gives the number back and two writers never get the same one.
CREATE TABLE ew.sequences (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  field text NOT NULL CHECK (length(field) BETWEEN 1 AND 200),
  prefix text NOT NULL CHECK (length(prefix) <= 200),
  last bigint NOT NULL CHECK (last >= 1),
  PRIMARY KEY (tenant_id, field, prefix)
);
${tenantPolicy('sequences')}
GRANT SELECT, INSERT, UPDATE ON ew.sequences TO ew_app;
`,
  },
  {
    id: '0003_settings_and_rates',
    sql: `
-- Workspace settings (ADR 0025): one checked document per workspace, plus its logo. The time zone
-- stays in its own column because schedules read it.
ALTER TABLE ew.tenants ADD COLUMN settings jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE ew.tenants ADD COLUMN logo bytea CHECK (logo IS NULL OR length(logo) <= 262144);
ALTER TABLE ew.tenants ADD COLUMN logo_type text CHECK (logo_type IS NULL OR logo_type IN ('image/png', 'image/jpeg', 'image/webp'));
GRANT UPDATE (name, settings, logo, logo_type) ON ew.tenants TO ew_app;

-- Exchange rates (ADR 0026). Published reference rates are the same for everyone: written by the
-- platform's fetcher (owner role), read by every workspace.
CREATE TABLE ew.exchange_rates (
  from_currency text NOT NULL CHECK (from_currency ~ '^[A-Z]{3}$'),
  to_currency text NOT NULL CHECK (to_currency ~ '^[A-Z]{3}$'),
  day date NOT NULL,
  source text NOT NULL CHECK (length(source) BETWEEN 1 AND 40),
  rate numeric(30, 12) NOT NULL CHECK (rate > 0),
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (from_currency, to_currency, day, source)
);
GRANT SELECT ON ew.exchange_rates TO ew_app;

-- Rates a workspace types itself; they win over published rates on the same day.
CREATE TABLE ew.tenant_rates (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  from_currency text NOT NULL CHECK (from_currency ~ '^[A-Z]{3}$'),
  to_currency text NOT NULL CHECK (to_currency ~ '^[A-Z]{3}$' AND to_currency <> from_currency),
  day date NOT NULL,
  rate numeric(30, 12) NOT NULL CHECK (rate > 0),
  note text CHECK (note IS NULL OR length(note) <= 300),
  set_by jsonb NOT NULL,
  set_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, from_currency, to_currency, day)
);
${tenantPolicy('tenant_rates')}
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.tenant_rates TO ew_app;

-- The rate from one currency to another on a day: the newest on or before it, the workspace's own
-- winning a tie, the inverse pair when the direct one is missing. Strict: no rate is an error
-- (SQLSTATE EW001) naming the pair and the day; otherwise null. Row-level security limits the
-- workspace rates to the current workspace.
CREATE FUNCTION ew.fx_rate(p_from text, p_to text, p_day date, p_strict boolean DEFAULT true) RETURNS numeric
LANGUAGE plpgsql STABLE AS $fx$
DECLARE
  r numeric;
BEGIN
  IF p_from IS NULL OR p_to IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_from = p_to THEN
    RETURN 1;
  END IF;
  SELECT x.rate INTO r FROM (
    (SELECT t.rate, t.day, 0 AS pri FROM ew.tenant_rates t
      WHERE t.from_currency = p_from AND t.to_currency = p_to AND t.day <= p_day ORDER BY t.day DESC LIMIT 1)
    UNION ALL
    (SELECT e.rate, e.day, 1 FROM ew.exchange_rates e
      WHERE e.from_currency = p_from AND e.to_currency = p_to AND e.day <= p_day ORDER BY e.day DESC, e.fetched_at DESC LIMIT 1)
    UNION ALL
    (SELECT round(1 / t.rate, 12), t.day, 2 FROM ew.tenant_rates t
      WHERE t.from_currency = p_to AND t.to_currency = p_from AND t.day <= p_day ORDER BY t.day DESC LIMIT 1)
    UNION ALL
    (SELECT round(1 / e.rate, 12), e.day, 3 FROM ew.exchange_rates e
      WHERE e.from_currency = p_to AND e.to_currency = p_from AND e.day <= p_day ORDER BY e.day DESC, e.fetched_at DESC LIMIT 1)
  ) x ORDER BY x.day DESC, x.pri LIMIT 1;
  IF r IS NULL AND p_strict THEN
    RAISE EXCEPTION 'No % → % rate on or before %', p_from, p_to, p_day USING ERRCODE = 'EW001';
  END IF;
  RETURN r;
END
$fx$;
GRANT EXECUTE ON FUNCTION ew.fx_rate(text, text, date, boolean) TO ew_app;
`,
  },
  {
    id: '0004_rate_limits',
    sql: `
-- Rate limits shared by every API instance (ADR 0028). UNLOGGED: a crash only resets counts.
CREATE UNLOGGED TABLE ew.rate_limits (
  key text PRIMARY KEY,
  window_start timestamptz NOT NULL,
  count integer NOT NULL,
  prev_count integer NOT NULL DEFAULT 0
);
CREATE INDEX rate_limits_window ON ew.rate_limits (window_start);

-- One hit, atomically, against a sliding estimate: this window's count plus the previous window's
-- weighted by how much of it still overlaps. A refused hit is not counted, so a client that slows
-- down gets through again.
CREATE FUNCTION ew.rate_hit(p_key text, p_limit integer, p_window_ms integer, p_now timestamptz)
RETURNS TABLE (cur integer, prev integer, started timestamptz, allowed boolean)
LANGUAGE plpgsql VOLATILE AS $rl$
DECLARE
  w timestamptz := to_timestamp(floor(extract(epoch FROM p_now) * 1000 / p_window_ms) * p_window_ms / 1000.0);
  r ew.rate_limits%ROWTYPE;
  c integer;
  pv integer;
  ok boolean;
BEGIN
  INSERT INTO ew.rate_limits (key, window_start, count, prev_count) VALUES (p_key, w, 0, 0) ON CONFLICT (key) DO NOTHING;
  SELECT * INTO r FROM ew.rate_limits WHERE key = p_key FOR UPDATE;
  IF r.window_start = w THEN
    c := r.count; pv := r.prev_count;
  ELSIF r.window_start = w - make_interval(secs => p_window_ms / 1000.0) THEN
    c := 0; pv := r.count;
  ELSE
    c := 0; pv := 0;
  END IF;
  ok := pv * (1 - extract(epoch FROM (p_now - w)) * 1000 / p_window_ms) + c + 1 <= p_limit;
  IF ok THEN c := c + 1; END IF;
  UPDATE ew.rate_limits SET window_start = w, count = c, prev_count = pv WHERE key = p_key;
  RETURN QUERY SELECT c, pv, w, ok;
END
$rl$;
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.rate_limits TO ew_app;
GRANT EXECUTE ON FUNCTION ew.rate_hit(text, integer, integer, timestamptz) TO ew_app;
`,
  },
  {
    id: '0005_sandboxes',
    sql: `
-- Sandboxes (ADR 0029): a workspace that is a copy of another, with the source's metadata at copy
-- time (its base) for promotion. Visible from the sandbox and from its source.
CREATE TABLE ew.sandboxes (
  tenant_id uuid PRIMARY KEY REFERENCES ew.tenants(id),
  source_id uuid NOT NULL REFERENCES ew.tenants(id),
  base_version integer NOT NULL,
  base jsonb NOT NULL,
  copied_records boolean NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  promoted_at timestamptz,
  promoted_version integer
);
CREATE INDEX sandboxes_source ON ew.sandboxes (source_id);
ALTER TABLE ew.sandboxes ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.sandboxes FORCE ROW LEVEL SECURITY;
CREATE POLICY sandbox_visibility ON ew.sandboxes
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
      OR source_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  -- Made, promoted and updated only from the source.
  WITH CHECK (source_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT ON ew.sandboxes TO ew_app;
GRANT UPDATE (base, base_version, promoted_at, promoted_version) ON ew.sandboxes TO ew_app;
`,
  },
  {
    id: '0006_tenant_suspension',
    sql: `
-- Staff suspend a workspace from the operator console (ADR 0031): every command and its
-- workflows stop; nothing is deleted.
ALTER TABLE ew.tenants ADD COLUMN suspended_at timestamptz, ADD COLUMN suspended_reason text;
`,
  },
  {
    id: '0007_audit_log_append_only',
    sql: `
-- The record history is evidence: no role may change or remove an entry (ADR 0032). The one
-- exception is deleting a whole workspace, which marks its transaction with ew.dropping_tenant.
CREATE FUNCTION ew.audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('ew.dropping_tenant', true) = OLD.tenant_id::text THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION 'ew.audit_log is append-only' USING ERRCODE = 'insufficient_privilege';
END
$$;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON ew.audit_log
  FOR EACH ROW EXECUTE FUNCTION ew.audit_log_append_only();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON ew.audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION ew.audit_log_append_only();
`,
  },
  {
    id: '0008_workspace_deletion',
    sql: `
-- An owner asks to delete a workspace; it is deleted when the waiting period ends unless an owner
-- cancels (ADR 0034). A deleted workspace whose staff log entries must stay keeps a tombstone row.
ALTER TABLE ew.tenants
  ADD COLUMN deletion_requested_at timestamptz,
  ADD COLUMN deletion_due_at timestamptz,
  ADD COLUMN deletion_requested_by uuid,
  ADD COLUMN purged_at timestamptz;
CREATE INDEX tenants_deletion_due ON ew.tenants (deletion_due_at) WHERE deletion_due_at IS NOT NULL;
`,
  },
  {
    id: '0009_sample_data',
    sql: `
-- Records loaded as sample data (ADR 0045). A removed one stays listed, so "Recently deleted" can
-- leave it out; a kept one leaves the list and is an ordinary record from then on.
CREATE TABLE ew.sample_records (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  record_id uuid NOT NULL,
  object text NOT NULL,
  -- The record's version once loaded: a higher one means someone changed it since.
  version integer NOT NULL,
  removed boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, record_id)
);
CREATE INDEX sample_records_live ON ew.sample_records (tenant_id, object) WHERE NOT removed;
-- The last request to load, reset or remove sample data: waiting or running while action is set.
CREATE TABLE ew.sample_requests (
  tenant_id uuid PRIMARY KEY REFERENCES ew.tenants(id),
  action text CHECK (action IN ('load', 'reset', 'remove')),
  keep_used boolean NOT NULL DEFAULT false,
  requested_by jsonb NOT NULL,
  requested_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  error text
);
CREATE INDEX sample_requests_waiting ON ew.sample_requests (requested_at) WHERE action IS NOT NULL;
ALTER TABLE ew.sample_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.sample_records FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.sample_records
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
ALTER TABLE ew.sample_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.sample_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.sample_requests
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.sample_records TO ew_app;
GRANT SELECT, INSERT, UPDATE ON ew.sample_requests TO ew_app;
-- Numbers used only by sample data start again once it is gone.
GRANT DELETE ON ew.sequences TO ew_app;
`,
  },
  {
    id: '0010_files',
    sql: `
-- Files of records (ADR 0046). The bytes are in object storage under <tenant_id>/<id>/.
CREATE TABLE ew.files (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  id uuid NOT NULL,
  object text NOT NULL,
  field text NOT NULL,
  -- Null: uploaded, not saved in a record yet.
  record_id uuid,
  name text NOT NULL,
  -- Null until the content was checked.
  type text,
  size bigint NOT NULL,
  -- waiting: for its bytes. processing: an image the worker has not written again. failed: unreadable.
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'processing', 'ready', 'failed')),
  -- Set until the worker has copied the bytes from this workspace (a sandbox's source).
  copy_from uuid,
  attempts integer NOT NULL DEFAULT 0,
  created_by jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX files_record ON ew.files (tenant_id, record_id) WHERE record_id IS NOT NULL;
CREATE INDEX files_unattached ON ew.files (created_at) WHERE record_id IS NULL;
CREATE INDEX files_work ON ew.files (created_at) WHERE status = 'processing' OR copy_from IS NOT NULL;
ALTER TABLE ew.files ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.files FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.files
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON ew.files TO ew_app;
-- What the worker still has to delete from object storage. It outlives the workspace it is about, so
-- it has no tenant_id; the runtime login may only add keys of the workspace it works in.
CREATE TABLE ew.file_removals (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  prefix text NOT NULL CHECK (prefix ~ '^[0-9a-f-]{36}/'),
  due_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX file_removals_due ON ew.file_removals (due_at);
ALTER TABLE ew.file_removals ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_prefix ON ew.file_removals FOR INSERT TO ew_app
  WITH CHECK (starts_with(prefix, nullif(current_setting('app.tenant_id', true), '') || '/'));
GRANT INSERT ON ew.file_removals TO ew_app;
`,
  },
  {
    id: '0011_recalculations',
    sql: `
-- Objects whose existing records are worked out again after a calculation changed (ADR 0048).
CREATE TABLE ew.recalculations (
  tenant_id uuid NOT NULL REFERENCES ew.tenants(id),
  object text NOT NULL,
  -- Where the last batch ended (a page cursor); null at the start.
  after text,
  total integer,
  done integer NOT NULL DEFAULT 0,
  changed boolean NOT NULL DEFAULT false,
  failed integer NOT NULL DEFAULT 0,
  error text,
  running boolean NOT NULL DEFAULT true,
  attempts integer NOT NULL DEFAULT 0,
  requested_by jsonb NOT NULL,
  touched_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, object)
);
CREATE INDEX recalculations_waiting ON ew.recalculations (touched_at) WHERE running;
ALTER TABLE ew.recalculations ENABLE ROW LEVEL SECURITY;
ALTER TABLE ew.recalculations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ew.recalculations
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON ew.recalculations TO ew_app;
`,
  },
  {
    id: '0012_list_orders',
    sql: `
-- The orders lists come in, for record tables made before they had an index: new tables get theirs with
-- their columns, and the other indexes follow the next change of the workspace's setup.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.table_schema AS s, c.table_name AS t, NULL::text AS col
      FROM information_schema.columns c
     WHERE c.table_schema ~ '^t_[0-9a-f]{32}$' AND c.column_name = 'deleted_at'
    UNION ALL
    SELECT c.table_schema, c.table_name, c.column_name
      FROM information_schema.columns c
     WHERE c.table_schema ~ '^t_[0-9a-f]{32}$'
       AND c.data_type IN ('date', 'timestamp with time zone')
       AND c.column_name NOT IN ('created_at', 'updated_at', 'deleted_at')
       AND EXISTS (SELECT 1 FROM information_schema.columns d
                    WHERE d.table_schema = c.table_schema AND d.table_name = c.table_name AND d.column_name = 'deleted_at')
  LOOP
    IF r.col IS NULL THEN
      EXECUTE format('CREATE INDEX ON %I.%I (created_at, id) WHERE deleted_at IS NULL', r.s, r.t);
    ELSE
      EXECUTE format('CREATE INDEX ON %I.%I (%I, created_at, id) WHERE deleted_at IS NULL', r.s, r.t, r.col);
      EXECUTE format('CREATE INDEX ON %I.%I (%I DESC NULLS LAST, created_at, id) WHERE deleted_at IS NULL', r.s, r.t, r.col);
    END IF;
  END LOOP;
END $$;
`,
  },
];
