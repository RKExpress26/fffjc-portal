import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sponsorshipReport } from '../assets/sponsor-report.mjs';

const source = {
  commitments: [
    {id:'a',sponsor_id:'s',sponsorship_year:2027,sponsorship_level:'Presenting',sponsorship_status:'confirmed',contribution_amount:'100.10',event_id:'event'},
    {id:'b',sponsor_id:'s',sponsorship_year:2027,sponsorship_level:'Networking',sponsorship_status:'confirmed',contribution_amount:'40.00',notes:'Internal note'},
    {id:'c',sponsor_id:'s',sponsorship_year:2027,sponsorship_level:'Education',sponsorship_status:'cancelled',contribution_amount:'60.00'},
    {id:'d',sponsor_id:'s',sponsorship_year:2028,sponsorship_level:'Presenting',sponsorship_status:'confirmed',contribution_amount:'900.00'},
  ],
  profiles:[{id:'s',business_name:'Synthetic Sponsor',email:'private@example.invalid'}],
  events:[{id:'event',event_name:'Synthetic Seminar'}],
  invoices:[
    {id:'i1',sponsorship_id:'a',invoice_year:2027,invoice_type:'sponsor',invoice_number:'TEST-S-01',invoice_status:'partially_paid',total_amount:'100.10'},
    {id:'i2',sponsorship_id:'b',invoice_year:2027,invoice_type:'sponsor',invoice_number:'TEST-S-02',invoice_status:'void',total_amount:'40.00'},
    {id:'i3',sponsorship_id:'d',invoice_year:2028,invoice_type:'sponsor',invoice_number:'TEST-S-03',invoice_status:'paid',total_amount:'900.00'},
    {id:'i4',invoice_year:2027,invoice_type:'sponsor',invoice_number:'UNLINKED',invoice_status:'paid',total_amount:'900.00'},
  ],
  payments:[
    {invoice_id:'i1',transaction_type:'payment',payment_status:'succeeded',amount:'55.20',actual_processing_fee:'8.06'},
    {invoice_id:'i1',transaction_type:'refund',payment_status:'succeeded',amount:'5.10'},
    {invoice_id:'i1',transaction_type:'payment',payment_status:'failed',amount:'20.00'},
    {invoice_id:'i2',transaction_type:'payment',payment_status:'succeeded',amount:'40.00'},
    {invoice_id:'i3',transaction_type:'payment',payment_status:'succeeded',amount:'900.00'},
    {invoice_id:'i4',transaction_type:'payment',payment_status:'succeeded',amount:'900.00'},
  ]
};
const report=(overrides={})=>{
  const f={...source,...overrides};
  return sponsorshipReport(2027,f.commitments,f.profiles,f.events,f.invoices,f.payments);
};
test('year and invoice linking exclude foreign year, void and unlinked payments',()=>{
  const rows=report();
  assert.deepEqual(rows.map(r=>r.id),['c','b','a']);
  const a=rows.find(r=>r.id==='a');
  assert.equal(a.invoiceNumbers,'TEST-S-01');
  assert.equal(a.net,50.10);
  assert.equal(a.outstanding,50);
  assert.equal(a.event,'Synthetic Seminar');
  const b=rows.find(r=>r.id==='b');
  assert.equal(b.net,null);
  assert.equal(b.outstanding,null);
  assert.equal(b.state,'No issued invoice');
  assert.equal(b.event,'General sponsorship');
  assert.equal(rows.find(r=>r.id==='c').status,'cancelled');
});
test('paid discrepancies are flagged without posting a new balance',()=>{
  const invoices=source.invoices.map(i=>i.id==='i1'?{...i,invoice_status:'paid'}:i);
  const a=report({invoices}).find(r=>r.id==='a');
  assert.equal(a.state,'Review paid invoice');
  assert.equal(a.outstanding,0);
});
test('rows omit contacts and notes',()=>{
  for(const row of report()){
    assert.equal(Object.hasOwn(row,'notes'),false);
    assert.equal(Object.hasOwn(row,'email'),false);
  }
});
