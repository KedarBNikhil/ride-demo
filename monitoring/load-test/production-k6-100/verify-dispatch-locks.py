"""Exercise overlapping candidate reservations in an isolated local schema."""
import subprocess
import time
import uuid

schema = 'load_lock_race_' + uuid.uuid4().hex[:12]
cmd = ['docker','exec','-i','supabase_db_local','psql','-U','postgres','-d','postgres','-X','-qAt','-v','ON_ERROR_STOP=1']
def sql(q):
    return subprocess.run(cmd,input=q,text=True,capture_output=True,check=True)
try:
    sql(f"create schema {schema}; create table {schema}.captains(id int primary key, distance int); insert into {schema}.captains values(1,0),(2,0); create table {schema}.offers(ride_id int,captain_id int,status text,unique(ride_id,captain_id)); create unique index one_open on {schema}.offers(captain_id) where status='offered';")
    def statement(ride):
        return f"with candidates as (select a.id from {schema}.captains a order by a.distance,a.id limit 3 for update of a skip locked) insert into {schema}.offers select {ride},id,'offered' from candidates order by id on conflict do nothing;"
    first=subprocess.Popen(cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    first.stdin.write(f"begin; {statement(1)} select pg_sleep(2); commit;\n");first.stdin.close();time.sleep(.5)
    second=subprocess.run(cmd,input=f"begin; {statement(2)} commit;",text=True,capture_output=True,timeout=10)
    first.wait(timeout=10)
    if first.returncode or second.returncode:raise RuntimeError(first.stderr.read()+second.stderr)
    rows=sql(f"select count(*),count(distinct captain_id) from {schema}.offers where status='offered';").stdout.strip()
    assert rows=='2|2',f'Unexpected offer invariants: {rows}'
    print('PASS: concurrent dispatch skips locked Captains and keeps one open offer per Captain')
finally:
    sql(f'drop schema if exists {schema} cascade;')
