-- No client policies: only the owner-operated session functions may read or
-- write the private registry.
alter table private.current_phone_sessions enable row level security;
