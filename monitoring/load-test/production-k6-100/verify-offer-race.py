"""Reproduce both unique-index conflicts using an isolated local Postgres schema."""
import subprocess
import time
import uuid

schema = "load_offer_race_" + uuid.uuid4().hex[:12]
cmd = ["docker", "exec", "-i", "supabase_db_local", "psql", "-U", "postgres", "-d", "postgres", "-X", "-qAt", "-v", "ON_ERROR_STOP=1"]

def sql(text):
    return subprocess.run(cmd, input=text, text=True, capture_output=True, check=True)

def race(conflict_clause):
    sql(f"truncate {schema}.offers;")
    first = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    first.stdin.write(f"begin; insert into {schema}.offers values (1,1,'offered'); select pg_sleep(2); commit;\n")
    first.stdin.close()
    time.sleep(0.5)
    second = subprocess.run(cmd, input=f"insert into {schema}.offers values (2,1,'offered') {conflict_clause};", text=True, capture_output=True)
    first.wait(timeout=10)
    if first.returncode:
        raise RuntimeError(first.stderr.read())
    count = int(sql(f"select count(*) from {schema}.offers where captain_id=1 and status='offered';").stdout.strip())
    return second.returncode, second.stderr, count

try:
    sql(f"create schema {schema}; create table {schema}.offers(ride_id integer not null,captain_id integer not null,status text not null,unique(ride_id,captain_id)); create unique index one_open on {schema}.offers(captain_id) where status='offered';")
    code, err, count = race("on conflict(ride_id,captain_id) do nothing")
    assert code != 0 and "duplicate key" in err and count == 1, "Expected original conflict was not reproduced"
    code, err, count = race("on conflict do nothing")
    assert code == 0 and count == 1, "Fixed insertion failed or allowed duplicate open offers"
    sql(f"insert into {schema}.offers values (1,1,'offered') on conflict do nothing;")
    count = int(sql(f"select count(*) from {schema}.offers;").stdout.strip())
    assert count == 1, "Duplicate ride/Captain pair was not skipped"
    print("PASS: original concurrent insert fails; fixed insert succeeds and both uniqueness rules remain enforced")
finally:
    sql(f"drop schema if exists {schema} cascade;")
