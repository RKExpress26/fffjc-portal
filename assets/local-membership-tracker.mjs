// Read-only directory coverage and annual membership counts. Does not infer
// payment from an invoice, mutate membership status, or recalculate dues.
const validCount = n => Number.isSafeInteger(n) && n >= 0;
const byLocal = (a,b) => a.localNumber.localeCompare(b.localNumber, 'en', {numeric:true});
function getHeadcounts(record) {
  const active=record.active_members, retired=record.retired_members;
  const total=record.total_local_members, dues=record.dues_paying_members;
  if (![active,retired,total,dues].every(validCount) ||
      typeof record.include_retirees !== 'boolean' ||
      active+retired !== total ||
      active+(record.include_retirees?retired:0) !== dues) return null;
  return {active,retired,total,dues,retireesIncluded:record.include_retirees};
}
export function localMembershipTracker(locals,memberships,year) {
  if (!Number.isSafeInteger(year)) throw new TypeError('Invalid reporting year');
  const roster=new Map();
  for (const local of locals) {
    if (typeof local.id!=='string' || !local.id ||
        typeof local.local_number!=='string' || !local.local_number ||
        typeof local.local_name!=='string' || typeof local.is_active!=='boolean' ||
        roster.has(local.id)) throw new TypeError('Invalid or duplicate directory local');
    roster.set(local.id,local);
  }
  const linked=new Map();
  for (const m of memberships) {
    if (m.membership_year!==year) continue;
    const records=linked.get(m.local_id)||[];
    records.push(m);
    linked.set(m.local_id,records);
  }
  const all=[];
  for (const local of roster.values()) {
    if (!local.is_active) continue;
    const records=linked.get(local.id)||[];
    const record=records.length===1?records[0]:null;
    let category='review',status='Review required',counts=null,review='';
    if (records.length===0) {
      category='no-record';status='No membership record';
    } else if (!record) {
      review='More than one annual membership record';
    } else if (record.membership_status==='active') {
      category='current';status='Dues-current (active)';
      counts=getHeadcounts(record);
      if (!counts) review='Headcounts unavailable or inconsistent';
      else if (!counts.retireesIncluded && counts.retired>0)
        review='Recorded dues exclude reported retirees';
    } else if (record.membership_status==='pending') {
      category='pending';status='Pending membership';
    } else if (record.membership_status==='cancelled') {
      category='cancelled';status='Cancelled membership';
    } else {
      review='Unrecognized membership status';
    }
    all.push({localId:local.id,localNumber:local.local_number,
      localName:local.local_name,category,status,counts,review});
  }
  all.sort(byLocal);
  const current=all.filter(row=>row.category==='current');
  const other=all.filter(row=>row.category!=='current');
  const unknownCounts=current.filter(row=>!row.counts).length;
  const excludedCurrentRecords=Array.from(linked.entries()).reduce((n,[id,records])=>
    n+(roster.get(id)?.is_active===true?0:records.filter(r=>r.membership_status==='active').length),0);
  const sum={active:0,retired:0,total:0,dues:0};
  for (const row of current) {
    if (!row.counts) continue;
    for (const key of Object.keys(sum)) sum[key]+=row.counts[key];
  }
  const counts=unknownCounts===0 && Object.values(sum).every(validCount)?sum:null;
  return {year,all,current,other,directoryCount:all.length,currentCount:current.length,
    otherCount:other.length,participation:all.length?current.length/all.length:null,
    excludedCurrentRecords,unknownCounts,counts};
}
