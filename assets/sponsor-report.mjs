const issued = new Set(['unpaid', 'partially_paid', 'paid']);
const open = new Set(['unpaid', 'partially_paid']);
const cents = value => Math.round(Number(value) * 100);
const dollars = value => value / 100;

export function sponsorshipReport(year, commitments, profiles, events, invoices, payments) {
  const profileName = new Map(profiles.map(x => [x.id, x.business_name]));
  const eventName = new Map(events.map(x => [x.id, x.event_name]));
  const scopedCommitments = commitments.filter(c => Number(c.sponsorship_year) === year);
  const commitmentIds = new Set(scopedCommitments.map(c => c.id));
  const includedInvoices = invoices.filter(i => Number(i.invoice_year) === year &&
    i.invoice_type === 'sponsor' && commitmentIds.has(i.sponsorship_id) && issued.has(i.invoice_status));
  const organizationByInvoice = new Map(includedInvoices.map(i => [i.id, i.sponsorship_id]));
  const postedByInvoice = new Map();
  for (const p of payments) {
    if (!organizationByInvoice.has(p.invoice_id) || p.payment_status !== 'succeeded') continue;
    const sign = p.transaction_type === 'refund' ? -1 : p.transaction_type === 'payment' ? 1 : 0;
    postedByInvoice.set(p.invoice_id, (postedByInvoice.get(p.invoice_id) ?? 0) + sign * cents(p.amount));
  }
  const byCommitment = new Map();
  for (const i of includedInvoices) {
    const posted = postedByInvoice.get(i.id) ?? 0;
    const total = cents(i.total_amount);
    const value = byCommitment.get(i.sponsorship_id) ?? { numbers:[], outstanding:0, net:0, review:false };
    value.numbers.push(i.invoice_number);
    value.net += posted;
    if (open.has(i.invoice_status)) value.outstanding += Math.max(0, total - posted);
    if (i.invoice_status === 'paid' && posted < total) value.review = true;
    byCommitment.set(i.sponsorship_id, value);
  }
  return scopedCommitments.map(c => {
    const linked = byCommitment.get(c.id);
    return {
      id:c.id, sponsor:profileName.get(c.sponsor_id) ?? 'Sponsor unavailable',
      eventId:c.event_id ?? null, event:c.event_id ? eventName.get(c.event_id) ?? 'Event details unavailable' : 'General sponsorship',
      level:c.sponsorship_level ?? '', status:c.sponsorship_status, amount:Number(c.contribution_amount),
      expected:c.expected_payment_date ?? '',
      invoiceNumbers:linked ? [...linked.numbers].sort().join('; ') : '',
      net:linked ? dollars(linked.net) : null,
      outstanding:linked ? dollars(linked.outstanding) : null,
      state:linked ? linked.review ? 'Review paid invoice' : linked.outstanding > 0 ? 'Balance due' : 'No open balance' : 'No issued invoice',
    };
  }).sort((a,b) => a.sponsor.localeCompare(b.sponsor) || a.level.localeCompare(b.level));
}
