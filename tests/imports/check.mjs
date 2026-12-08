import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const sql = (text, params=[]) => db.query(text, params).then(({ rows }) => rows);
const runFile = async (path) => db.exec(await readFile(new URL(path, import.meta.url), 'utf8'));
await runFile('./fixture.sql');
const [dho, weak, treasurer, other] = Array.from({length:4},randomUUID);
for (const [i,id] of [dho,weak,treasurer,other].entries()) {
  await sql('insert into auth.users(id,email) values($1,$2)',[id,`fixture${i}@example.invalid`]);
}
async function node(code, level, parent=null) {
  return (await sql('insert into hierarchy_levels(code,name,level_type,parent_id) values($1,$1,$2,$3) returning id',[code,level,parent]))[0].id;
}
async function congregation(code, district, apos, over, elder=null) {
  const id=await node(code,'Congregation',elder||over);
  return (await sql('insert into congregations(code,name,hierarchy_id,district_id,apostleship_id,overseership_id,eldership_id) values($1,$1,$2,$3,$4,$5,$6) returning id,hierarchy_id',[code,id,district,apos,over,elder]))[0];
}
const d1=await node('D1','District'),d2=await node('D2','District');
const a1=await node('A1','Apostleship',d1),a2=await node('A2','Apostleship',d1),a3=await node('A3','Apostleship',d2);
const o1=await node('O1','Overseership',a1),o2=await node('O2','Overseership',a2),o3=await node('O3','Overseership',a3);
const e1=await node('E1','Eldership',o1);
const c1=await congregation('000001',d1,a1,o1,e1),c2=await congregation('000002',d1,a2,o2),c3=await congregation('000003',d2,a3,o3);
for (const [id,role,level,scope,c] of [[dho,'HO','District',d1,null],[weak,'HO','District',d1,null],
  [treasurer,'Treasurer','Congregation',c1.hierarchy_id,c1.id],[other,'Auditor','Congregation',c3.hierarchy_id,c3.id]]) {
  await sql('insert into user_hierarchy_access(user_id,role,scope_level,hierarchy_id,congregation_id) values($1,$2,$3,$4,$5)',[id,role,level,scope,c]);
}
await sql('insert into ho_district_assignments values($1,$2),($3,$4)',[dho,d1,weak,d2]);
const legacy = (await sql("insert into officers(congregation_id,officer_code,first_name,rank) values($1,'INT-000001','Existing','Priest') returning id",[c1.id]))[0].id;
await db.exec('create trigger officers_assign_code before insert on public.officers for each row execute function public.assign_officer_code()');
await runFile('../../supabase/migrations/20261128200000_dho_imports.sql');
await runFile('../../supabase/migrations/20261128201000_dho_import_reference_rls.sql');
async function as(role,id,fn) {
  await sql("select set_config('request.jwt.claim.sub',$1,false)",[id||'']);
  await db.exec('set role '+role);
  try { return await fn(); } finally { await db.exec('reset role'); }
}
const batch=(kind,mode,apos,rows,op=null,hash=null,actor=dho)=>
  as('authenticated',actor,async()=> (await sql('select dho_import_batch($1,$2,$3,$4,$5,$6) as value',[kind,mode,apos,JSON.stringify(rows),op,hash]))[0].value);
const count=async (table)=>(await sql('select count(*)::int n from '+table))[0].n;
const codes=async(actor)=>as('authenticated',actor,()=>sql('select code from dho_import_apostleships() order by code'));
const plan=async (kind,apos,rows)=>({ id:randomUUID(), ...(await batch(kind,'validate',apos,rows)) });
const commit=(kind,apos,rows,p)=>batch(kind,'commit',apos,rows,p.id,p.preview_hash);
const status=(result)=>result.rows.map(r=>r.status);
const officer={overseership_code:'O1',congregation_code:'000001',officer_code:'0007',first_name:'Synthetic',rank:'Priest'};
assert.deepEqual(await codes(dho),[{code:'A1'},{code:'A2'}]);
assert.deepEqual(await codes(weak),[]);
for (const actor of [weak,treasurer,other]) {
  await assert.rejects(batch('officers','validate','A1',[officer],null,null,actor),{code:'42501'});
}
await assert.rejects(batch('officers','validate','A3',[officer]),{code:'42501'});
console.log('PASS District assignment and Apostleship isolation');

const cong={overseership_code:'O1',congregation_code:'000101',congregation_name:'Synthetic Congregation'};
let p=await plan('congregations','A1',[cong]);
assert.deepEqual(status(p),['ready']);
assert.equal(await count('congregations'),3);
await assert.rejects(commit('congregations','A1',[{...cong,congregation_name:'Changed'}],p),{code:'22023'});
assert.deepEqual(status(await commit('congregations','A1',[cong],p)),['created']);
assert.deepEqual(status(await commit('congregations','A1',[cong],p)),['created']);
assert.deepEqual(await sql('select c.eldership_id,h.parent_id from congregations c join hierarchy_levels h on h.id=c.hierarchy_id where c.code=$1',[cong.congregation_code]),[{eldership_id:null,parent_id:o1}]);
assert.equal((await sql('select eldership_id from congregations where id=$1',[c1.id]))[0].eldership_id,e1);
assert.equal(await count('congregation_settings'),1);
assert.deepEqual(status(await batch('congregations','validate','A1',[{...cong,congregation_code:'000102',overseership_code:'O2'}])),['invalid_hierarchy']);
console.log('PASS congregation dry run, parent, preservation, settings, replay and changed-payload rejection');

p=await plan('officers','A1',[officer,{...officer,officer_code:'0008',start_date:'2025-02-29'}]);
assert.equal(p.can_commit,false);
assert.deepEqual(status(await commit('officers','A1',[officer,{...officer,officer_code:'0008',start_date:'2025-02-29'}],p)),['ready','invalid_fields']);
assert.equal(await count('officers'),1);
p=await plan('officers','A1',[officer]);
assert.deepEqual(status(await commit('officers','A1',[officer],p)),['created']);
assert.deepEqual(status(await batch('officers','validate','A1',[officer])),['already_present']);
assert.deepEqual(status(await batch('officers','validate','A1',[{...officer,first_name:'Different'}])),['existing_record_conflict']);
assert.deepEqual(status(await batch('officers','validate','A1',[officer,{...officer}])),['already_present','duplicate_in_file']);
const across={...officer,overseership_code:'O2',congregation_code:'000002'};
assert.deepEqual(status(await commit('officers','A2',[across],await plan('officers','A2',[across]))),['created']);
assert.equal((await sql('select count(*)::int n from officers where officer_code=$1',['0007']))[0].n,2);
assert.deepEqual(await sql('select officer_code,id from officers where id=$1',[legacy]),[{officer_code:'INT-000001',id:legacy}]);
await as('authenticated',treasurer,()=>sql("insert into officers(congregation_id,officer_code,first_name,rank,is_interim,status) values($1,'user attempt','Interim','Priest',true,'pending_ho_approval')",[c1.id]));
assert.equal((await sql("select officer_code from officers where first_name='Interim'"))[0].officer_code,'INT-000002');
await sql('update cashbook_import_private.officer_sequences set last_value=999999 where apostleship_id=$1',[a1]);
await as('authenticated',treasurer,()=>sql("insert into officers(congregation_id,officer_code,first_name,rank,is_interim,status) values($1,'user attempt','Long code','Priest',true,'pending_ho_approval')",[c1.id]));
assert.equal((await sql("select officer_code from officers where first_name='Long code'"))[0].officer_code,'INT-1000000');
console.log('PASS exact officer identity, duplicates, cross-Apostleship reuse and interim generation');

const rollback=[{...cong,congregation_code:'000111'},{...cong,congregation_code:'000112'}];
p=await plan('congregations','A1',rollback);
await db.exec("alter table congregations add constraint synthetic_forced_failure check(code<>'000112')");
await assert.rejects(commit('congregations','A1',rollback,p),{code:'23514'});
assert.equal((await sql("select count(*)::int n from hierarchy_levels where code in ('000111','000112')"))[0].n,0);
assert.equal((await sql('select count(*)::int n from cashbook_import_private.operations where id=$1',[p.id]))[0].n,0);
console.log('PASS actual transaction rollback after first row insert');

await sql('insert into cashbook_attachment(congregation_id) values($1),($2)',[c1.id,c3.id]);
assert.equal(await as('authenticated',treasurer,()=>count('cashbook_attachment')),1);
assert.equal(await as('authenticated',treasurer,()=>count('congregations')),1);
assert.equal(await as('authenticated',other,()=>count('officers')),0);
assert.equal(await as('authenticated',weak,()=>count('hierarchy_levels')),0);
assert.equal(await as('authenticated',dho,()=>count('congregations')),3);
assert.equal((await sql("select has_function_privilege('authenticated','public.dho_users_import_step(uuid,uuid,integer,text,uuid)','execute') AS allowed"))[0].allowed,false);
assert.equal((await sql("select has_schema_privilege('service_role','cashbook_import_private','usage') as allowed"))[0].allowed,false);
assert.equal((await sql("select has_table_privilege('authenticated','public.officer_code_counters','select') as allowed"))[0].allowed,false);
console.log('PASS restrictive reference and attachment reads, counter and private grants');

const entry={email:'approved@example.invalid',role:'Treasurer',scope_level:'Congregation',scope_code:'000001',approval_reference:'SYNTHETIC-APPROVAL'};
const unsupported=await batch('users','validate','A1',[{...entry,role:'HO'},{...entry,scope_code:'000003',email:'other@example.invalid'}]);
assert.deepEqual(status(unsupported),['invalid_fields','invalid_hierarchy']);
p=await plan('users','A1',[entry]);
assert.equal(await count('cashbook_import_private.invites'),0);
assert.deepEqual(status(await commit('users','A1',[entry],p)),['reserved']);
function step(op,action,id=null,role='service_role') {
  return as(role,role==='authenticated'?dho:null,async()=> (await sql('select dho_users_import_step($1,$2,2,$3,$4) as value',[dho,op,action,id]))[0].value);
}
await assert.rejects(step(p.id,'claim',null,'authenticated'),{code:'42501'});
const claim=await step(p.id,'claim');
assert.equal(claim.status,'send'); assert.equal(claim.email,entry.email);
assert.equal((await step(p.id,'claim')).status,'needs_review');
const invited=randomUUID();
await sql('insert into auth.users(id,email,invited_at,raw_user_meta_data) values($1,$2,now(),$3)',[invited,entry.email,JSON.stringify({cashbook_import_marker:claim.marker})]);
await assert.rejects(step(p.id,'record_invite',dho),{code:'22023'});
assert.equal((await step(p.id,'record_invite',invited)).status,'invited');
assert.equal((await step(p.id,'claim')).status,'invited');
await db.exec("alter table user_congregation_assignments add constraint synthetic_assign_failure check (status<>'active')");
await assert.rejects(step(p.id,'complete'),{code:'23514'});
assert.equal((await sql('select count(*)::int n from user_hierarchy_access where user_id=$1',[invited]))[0].n,0);
await db.exec("alter table user_congregation_assignments drop constraint synthetic_assign_failure");
assert.equal((await step(p.id,'complete')).status,'complete');
assert.equal((await step(p.id,'claim')).status,'complete');
assert.deepEqual(await sql('select role,congregation_id from user_hierarchy_access where user_id=$1',[invited]),[{role:'Treasurer',congregation_id:c1.id}]);
assert.equal((await sql('select count(*)::int n from user_congregation_assignments where user_id=$1',[invited]))[0].n,1);
assert.deepEqual(status(await batch('users','validate','A1',[entry])),['already_present']);
assert.deepEqual(status(await batch('users','validate','A1',[{...entry,role:'Auditor'}])),['existing_account_review']);
const uncertain={...entry,email:'uncertain@example.invalid'};
p=await plan('users','A1',[uncertain]); await commit('users','A1',[uncertain],p);
assert.equal((await step(p.id,'claim')).status,'send');
assert.equal((await step(p.id,'record_unknown')).status,'needs_review');
assert.equal((await step(p.id,'claim')).status,'needs_review');
console.log('PASS reservation, role allowlist, identity checks, single invite claim, role assignment and uncertain outcomes');
console.log((await sql('select version()'))[0].version);
await db.close();
