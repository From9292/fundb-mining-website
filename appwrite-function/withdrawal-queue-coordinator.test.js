'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const q=require('./withdrawal-queue-coordinator');
const U=10n**18n;
const now=new Date('2026-12-31T12:00:00.000Z');
function row(overrides={}){return {$id:q.ROW,controlKey:'FUNDB_WITHDRAWAL_TREASURY',featureEnabled:true,allocationUnits:String(1000n*U),paidUnits:'0',reservedUnits:'0',dailyCapUnits:String(105n*U),dailyPaidUnits:'0',dailyReservedUnits:'0',weeklyCapUnits:String(500n*U),weeklyPaidUnits:'0',weeklyReservedUnits:'0',dailyWindowStart:'2026-12-31T00:00:00.000Z',weeklyWindowStart:'2026-12-28T00:00:00.000Z',...overrides};}
test('reserves treasury counters only when all allocation and global caps have capacity',()=>{
 const s=q.snapshot(row(),now), ok=q.reserve(s,String(105n*U)), no=q.reserve(s,String(106n*U));
 assert.equal(ok.status,'PENDING');assert.equal(ok.data.reservedUnits,String(105n*U));
 assert.equal(no.status,'QUEUED');assert.equal(no.data.reservedUnits,'0');
});
test('carries outstanding reservations across daily and weekly rollover but resets paid counters',()=>{
 const s=q.snapshot(row({dailyWindowStart:'2026-12-29T00:00:00.000Z',weeklyWindowStart:'2026-12-20T00:00:00.000Z',dailyPaidUnits:String(40n*U),weeklyPaidUnits:String(70n*U),dailyReservedUnits:String(10n*U),weeklyReservedUnits:String(10n*U)}),now);
 assert.equal(s.dailyPaid,0n);assert.equal(s.weeklyPaid,0n);
 assert.equal(s.dailyReserved,10n*U);assert.equal(s.weeklyReserved,10n*U);
});
test('rejects broken treasury controls and malformed counters',()=>{
 assert.throws(()=>q.snapshot(row({featureEnabled:false}),now),e=>e.code==='TREASURY_NOT_READY');
 assert.throws(()=>q.snapshot(row({dailyReservedUnits:'105.1'}),now),e=>e.code==='TREASURY_DAILY_RESERVED_INVALID');
});
test('settlement releases a reservation exactly once and records paid units only on confirmation',()=>{
 const s=q.snapshot(row({reservedUnits:String(21n*U),dailyReservedUnits:String(21n*U),weeklyReservedUnits:String(21n*U)}),now);
 const paid=q.settlementData(s,String(21n*U),'CONFIRMED');
 assert.equal(paid.reservedUnits,'0');assert.equal(paid.paidUnits,String(21n*U));
 const failed=q.settlementData(s,String(21n*U),'FAILED');
 assert.equal(failed.reservedUnits,'0');assert.equal(failed.paidUnits,'0');
 assert.throws(()=>q.settlementData(s,String(22n*U),'CONFIRMED'),e=>e.code==='TREASURY_RESERVATION_MISMATCH');
});
test('FIFO promoter promotes oldest requests, updates treasury in same transaction and stops at head-of-line',async()=>{
 const calls=[];let transactionOps=[];
 const treasury=row({dailyCapUnits:String(42n*U),weeklyCapUnits:String(500n*U)});
 const queued=[
  {$id:'old',userId:'u1',statusCode:'QUEUED',amountUnits:String(42n*U),createdAt:'2026-12-31T00:00:00.000Z'},
  {$id:'later-small',userId:'u2',statusCode:'QUEUED',amountUnits:String(21n*U),createdAt:'2026-12-31T00:01:00.000Z'}
 ];
 const request=async(path,method,headers,body)=>{
  calls.push({path,method,body});
  if(path.endsWith('/'+q.ROW)&&method==='GET')return treasury;
  if(path.includes('/rows?')&&method==='GET')return {rows:queued,total:2};
  if(path==='/tablesdb/transactions'&&method==='POST')return {$id:'tx1'};
  if(path.endsWith('/tx1/operations')){transactionOps=body.operations;return {};}
  if(path.endsWith('/tx1')&&method==='PATCH')return {};
  return {};
 };
 const result=await q.promote({request,headers:{},databaseId:'fundB_database',withdrawalsTableId:'withdrawal_requests',now});
 assert.equal(result.promoted,1);assert.equal(transactionOps.length,2);
 assert.equal(transactionOps[0].rowId,'old');assert.equal(transactionOps[0].data.statusCode,'PENDING');
 assert.equal(transactionOps[1].tableId,q.TABLE);
 assert.equal(transactionOps[1].data.dailyReservedUnits,String(42n*U));
});
