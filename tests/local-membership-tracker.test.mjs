import test from 'node:test';
import assert from 'node:assert/strict';
import {localMembershipTracker} from '../assets/local-membership-tracker.mjs';
const local=(id,active=true)=>({id,local_number:'F-'+id,local_name:'Synthetic '+id,is_active:active});
const membership=(local_id, membership_status='active',overrides={})=>({
  local_id,membership_status,membership_year:2027,active_members:20,retired_members:5,
  total_local_members:25,include_retirees:true,dues_paying_members:25,...overrides
});
const report=(locals,rows)=>localMembershipTracker(locals,rows,2027);
test('current records, other locals and directory participation reconcile',()=>{
  const r=report([local('1'),local('2'),local('3'),local('4'),local('5',false)],
    [membership('1'),membership('2','pending'),membership('3','cancelled')]);
  assert.deepEqual([r.directoryCount,r.currentCount,r.otherCount,r.participation],[4,1,3,.25]);
  assert.deepEqual(r.other.map(x=>x.category),['pending','cancelled','no-record']);
});
test('active and retired reported headcounts plus recorded dues headcount',()=>{
  const r=report([local('1'),local('2')],[membership('1'),membership('2','active',{active_members:7,retired_members:3,total_local_members:10,dues_paying_members:10})]);
  assert.deepEqual(r.counts,{active:27,retired:8,total:35,dues:35});
});
test('historical retirees excluded from dues remain reported, never invent payment',()=>{
  const r=report([local('1')],[membership('1','active',{include_retirees:false,dues_paying_members:20})]);
  assert.deepEqual(r.counts,{active:20,retired:5,total:25,dues:20});
  assert.match(r.current[0].review,/exclude reported retirees/);
});
test('only selected operating year counts',()=>{
  const r=report([local('1')],[membership('1','active',{membership_year:2028})]);
  assert.equal(r.currentCount,0);assert.equal(r.other[0].category,'no-record');
});
test('no eligible directory yields no participation percentage',()=>{
  const r=report([],[]);assert.equal(r.participation,null);assert.equal(r.directoryCount,0);
});
test('pending and cancelled memberships contribute no paid totals',()=>{
  const r=report([local('1'),local('2')],[membership('1','pending'),membership('2','cancelled')]);
  assert.deepEqual(r.counts,{active:0,retired:0,total:0,dues:0});
});
test('duplicate membership is one other row flagged for review',()=>{
  const r=report([local('1')],[membership('1'),membership('1')]);
  assert.equal(r.currentCount,0);assert.equal(r.otherCount,1);assert.equal(r.other[0].category,'review');
});
test('headcount anomaly withholds totals rather than reporting zero or partial',()=>{
  const r=report([local('1'),local('2')],[membership('1'),membership('2','active',{retired_members:null})]);
  assert.equal(r.currentCount,2);assert.equal(r.unknownCounts,1);assert.equal(r.counts,null);
});
test('row total and recorded paid-count inconsistencies are flagged',()=>{
  for (const override of [{total_local_members:24},{dues_paying_members:20},{active_members:-1}]) {
    const r=report([local('1')],[membership('1','active',override)]);
    assert.equal(r.counts,null);assert.equal(r.unknownCounts,1);
  }
});
test('active memberships outside active directory are explicitly flagged',()=>{
  const r=report([local('1',false)],[membership('1'),membership('2')]);
  assert.equal(r.excludedCurrentRecords,2);assert.equal(r.currentCount,0);
});
test('duplicate directory cannot inflate participation denominator',()=>{
  assert.throws(()=>report([local('1'),local('1')],[]),/duplicate directory/);
});
test('unrecognized membership status remains in review',()=>{
  const r=report([local('1')],[membership('1','unknown')]);assert.equal(r.other[0].category,'review');
});
