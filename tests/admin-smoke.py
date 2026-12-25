"""Isolated browser smoke tests. Requires Python Playwright and Chromium.
All HTTP requests are served by local files or synthetic data; never use real accounts.
"""
import csv
import os
from pathlib import Path
from urllib.parse import urlparse, unquote
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BASE = 'https://ffjc-test.invalid/'
MOCK = """
export function createClient(){
 const db=globalThis.fixtures;
 const role=globalThis.fixtureRole;
 const profile={first_name:'Test',last_name:'Officer',staff_role:role,is_active:role!=='inactive'};
 return {
  auth:{
   onAuthStateChange(cb){queueMicrotask(()=>cb('INITIAL_SESSION',{user:{id:'test-user'}}));},
   async getUser(){return {data:{user:{id:'test-user'}}};},
   async signOut(){return {};},
  },
  from(table){
   let data=[...(db[table]||[])];
   return {
    select(){return this;}, order(){return this;}, or(){return this;},
    eq(k,v){if(table!=='staff_profiles')data=data.filter(x=>x[k]===v);return this;},
    in(k,ids){globalThis.fixtureFilters.push([table,k,ids]);data=data.filter(x=>ids.includes(x[k]));return this;},
    async maybeSingle(){return {data:table==='staff_profiles'?profile:data[0]??null};},
    async limit(n){return {data:data.slice(0,n)};},
    async range(start,end){return {data:data.slice(start,end+1)};},
   };
  },
 };
}
"""
DATA = {
    'reconciliation_queue': [
        {'issue_id':'q-year','issue_category':'Dues','issue_type':'Invoice mismatch','priority':'high',
         'local_number':'F-000','reporting_year':2027,'reference_amount':70,'issue_description':'Private narrative for fixture'},
        {'issue_id':'q-unassigned','issue_category':'Historical','issue_type':'Missing year','priority':'normal',
         'local_number':None,'reporting_year':None,'reference_amount':99,'issue_description':'Unassigned fixture'},
    ],
    'reconciliation_resolutions': [
        {'id':'review','issue_id':'q-year','resolution_status':'resolved','updated_at':'2026-12-19',
         'updated_by':'fixture-staff','resolution_notes':'Private decision fixture'},
    ],
    'events': [
        {'id':'event-27','event_name':'Synthetic Seminar','event_year':2027,'is_published':True},
        {'id':'event-28','event_name':'Future Seminar','event_year':2028,'is_published':True},
    ],
    'locals':[{'id':'local','local_number':'F-000','local_name':'Fictional Local','is_active':True},
        {'id':'local2','local_number':'F-001','local_name':'Other Synthetic Local','is_active':True},
        {'id':'inactive','local_number':'F-002','local_name':'Inactive Synthetic Local','is_active':False}],
    'memberships':[{'id':'m1','membership_year':2027,'membership_status':'active','local_id':'local','dues_paying_members':10,'effective_dues_amount':70,
        'active_members':8,'retired_members':2,'include_retirees':True,'total_local_members':10}],
    'registrations':[
        {'id':'reg-27','event_id':'event-27','local_id':'local','registration_status':'confirmed','attendee_count':1,'effective_registration_amount':200},
        {'id':'reg-28','event_id':'event-28','local_id':'local','registration_status':'confirmed','attendee_count':1,'effective_registration_amount':400},
    ],
    'attendees':[
        {'id':'a27','registration_id':'reg-27','first_name':'=Fictional','last_name':'Person','attendee_status':'confirmed','checked_in':False},
        {'id':'a28','registration_id':'reg-28','first_name':'Future','last_name':'Person','attendee_status':'confirmed','checked_in':False},
    ],
    'sponsors':[
        {'id':'sp1','business_name':'Apples Sponsor','email':'not-for-export@example.invalid','is_active':True},
        {'id':'sp2','business_name':'Bananas Sponsor','is_active':True},
        {'id':'sp3','business_name':'No Commitment Sponsor','is_active':True},
    ],
    'sponsorships':[
        {'id':'s27a','sponsor_id':'sp1','event_id':'event-27','sponsorship_year':2027,'sponsorship_status':'confirmed','sponsorship_level':'Presenting','contribution_amount':400},
        {'id':'s27b','sponsor_id':'sp2','event_id':None,'sponsorship_year':2027,'sponsorship_status':'pending','sponsorship_level':'Networking','contribution_amount':50},
        {'id':'s28','sponsor_id':'sp2','event_id':'event-28','sponsorship_year':2028,'sponsorship_status':'confirmed','sponsorship_level':'Education','contribution_amount':1000},
    ],
    'invoices':[{'id':'invoice','invoice_number':'TEST-D-1','invoice_type':'dues','invoice_status':'partially_paid','invoice_year':2027,'total_amount':70,'subtotal':70,'local_id':'local'},
      {'id':'sponsor-invoice','invoice_number':'TEST-S-1','invoice_type':'sponsor','invoice_status':'partially_paid','invoice_year':2027,'total_amount':400,'subtotal':400,'sponsorship_id':'s27a'},
      {'id':'void-invoice','invoice_number':'TEST-S-VOID','invoice_type':'sponsor','invoice_status':'void','invoice_year':2027,'total_amount':50,'subtotal':50,'sponsorship_id':'s27b'},
      {'id':'future-invoice','invoice_number':'TEST-2028','invoice_type':'sponsor','invoice_status':'unpaid','invoice_year':2028,'total_amount':1000,'subtotal':1000,'sponsorship_id':'s28'}],
    'payments':[{'id':'pay','invoice_id':'invoice','transaction_type':'payment','payment_status':'succeeded','amount':20,'actual_processing_fee':0},
      {'id':'p2','invoice_id':'sponsor-invoice','transaction_type':'payment','payment_status':'succeeded','amount':150,'actual_processing_fee':7},
      {'id':'p3','invoice_id':'sponsor-invoice','transaction_type':'refund','payment_status':'succeeded','amount':30,'actual_processing_fee':0},
      {'id':'p4','invoice_id':'sponsor-invoice','transaction_type':'payment','payment_status':'failed','amount':100,'actual_processing_fee':0}],
}

def intercept(route):
    u = urlparse(route.request.url)
    if u.hostname == 'cdn.jsdelivr.net':
        return route.fulfill(content_type='application/javascript', headers={'Access-Control-Allow-Origin':'*'}, body=MOCK)
    if u.hostname == 'ffjc-test.invalid':
        asset = ROOT / unquote(u.path.lstrip('/'))
        if asset.is_file():
            mime = {'Content-Type':'application/javascript'} if asset.suffix=='.mjs' else None
            return route.fulfill(path=asset, headers=mime)
    route.abort()

def download(page, name):
    with page.expect_download() as f:
        page.get_by_role('button', name=name, exact=True).click()
    dl=f.value
    with open(dl.path(), encoding='utf-8-sig', newline='') as source:
        return dl.suggested_filename, list(csv.reader(source))

def main():
    with sync_playwright() as p:
        chrome=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), args=['--no-sandbox'])
        for role,width in [('administrator',1280),('treasurer',390),('event_staff',390),('inactive',390)]:
            c=chrome.new_context(viewport={'width':width,'height':850}, service_workers='block', accept_downloads=True)
            c.route('**/*',intercept)
            import json
            c.add_init_script(script='Object.assign(globalThis,'+json.dumps({'fixtureRole':role,'fixtures':DATA,'fixtureFilters':[]})+')')
            page=c.new_page()
            errors=[]
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.goto(BASE+'admin.html')
            if role=='inactive':
                page.get_by_role('heading',name='Administration Portal').wait_for()
                assert not page.get_by_role('button',name='Reports & Exports').is_visible()
                assert not page.get_by_role('button',name='Local Membership Tracker').is_visible()
            elif role=='event_staff':
                page.get_by_role('button',name='Attendee roster').wait_for()
                assert not page.get_by_role('button',name='Reports & Exports').is_visible()
                assert not page.get_by_role('button',name='Local Membership Tracker').is_visible()
                assert not page.get_by_label('Operating year').is_visible()
                assert not page.get_by_role('button',name='Reconciliation Center').is_visible()
                page.get_by_role('button',name='Attendee roster').click()
                assert not page.get_by_role('button',name='Download attendee roster CSV').is_visible()
            else:
                page.get_by_role('button',name='Local Membership Tracker').click()
                page.get_by_text('1 dues-current / 2 active directory locals · 1 other locals',exact=True).wait_for()
                page.get_by_text('Active members: 8 · Retired members: 2 · Combined: 10 · Dues-paying: 10',exact=True).wait_for()
                assert page.get_by_text('F-000 — Fictional Local',exact=True).is_visible()
                assert page.get_by_text('F-001 — Other Synthetic Local',exact=True).is_visible()
                assert not page.get_by_text('F-002 — Inactive Synthetic Local',exact=True).is_visible()
                page.get_by_role('button',name='View Other directory locals',exact=True).click()
                assert not page.get_by_text('F-000 — Fictional Local',exact=True).is_visible()
                assert page.get_by_text('No membership record',exact=True).is_visible()
                page.get_by_role('button',name='View Dues-current locals',exact=True).click()
                assert not page.get_by_text('F-001 — Other Synthetic Local',exact=True).is_visible()
                page.get_by_role('button',name='Reconciliation Center').click()
                page.get_by_label('Review status',exact=True).select_option('resolved')
                page.get_by_label('Reporting year',exact=True).select_option('year')
                page.get_by_label('Search local number or issue type').fill('f-000')
                assert page.get_by_text('1 of 2 underlying issues',exact=True).is_visible()
                filename, rows=download(page,'Download reconciliation queue CSV')
                assert filename=='ffjc-reconciliation-queue-2027.csv'
                assert rows[1:]==[['2027','F-000','Dues','Invoice mismatch','high','Resolved — administrative review only']]
                assert not any('Private' in cell or cell=='70' for row in rows for cell in row)
                page.get_by_role('button',name='Review',exact=True).click()
                page.get_by_text('No previous notes.').wait_for()
                page.get_by_role('button',name='Back to reconciliation center').click()
                assert page.get_by_label('Review status',exact=True).input_value()=='resolved'
                assert page.get_by_label('Reporting year',exact=True).input_value()=='year'
                assert page.get_by_label('Search local number or issue type').input_value()=='f-000'
                page.get_by_label('Reporting year',exact=True).select_option('unassigned')
                assert page.get_by_role('button',name='Download reconciliation queue CSV').is_disabled()
                page.get_by_label('Search local number or issue type').fill('')
                page.get_by_label('Review status',exact=True).select_option('open')
                _, rows=download(page,'Download reconciliation queue CSV')
                assert rows[1:]==[['','','Historical','Missing year','normal','Open']]
                page.get_by_role('button',name='Reports & Exports').click()
                filename, rows = download(page,'Download open invoice balances CSV')
                assert filename=='ffjc-open-invoices-2027.csv'
                by_invoice={r[1]:r[-3:] for r in rows[1:]}
                assert by_invoice=={'TEST-D-1':['70','20','50'],'TEST-S-1':['400','120','280']}
                page.get_by_role('button',name='Go to sponsorship report').click()
                page.get_by_label('Search sponsor or level').fill('apples')
                filename, rows=download(page,'Download sponsorship commitments CSV')
                assert filename=='ffjc-sponsorships-2027.csv' and len(rows)==2
                assert rows[1][1:5]==['Apples Sponsor','Synthetic Seminar','Presenting','confirmed']
                assert rows[1][-4:]==['TEST-S-1','120','280','Balance due']
                assert not any('not-for-export' in cell for row in rows for cell in row)
                page.get_by_label('Search sponsor or level').fill('')
                page.get_by_label('Associated event').select_option('general')
                _, rows=download(page,'Download sponsorship commitments CSV')
                assert len(rows)==2 and rows[1][1:3]==['Bananas Sponsor','General sponsorship']
                assert rows[1][-4:]==['','','','No issued invoice']
                page.get_by_label('Commitment status').select_option('confirmed')
                assert page.get_by_role('button',name='Download sponsorship commitments CSV').is_disabled()
                page.get_by_role('button',name='Reports & Exports').click()
                _, rows=download(page,'Download membership summary CSV')
                assert rows[1][-2:]==['10','70']
                page.get_by_role('button',name='Attendee roster').click()
                filename, rows=download(page,'Download attendee roster CSV')
                assert filename=='ffjc-attendees-2027.csv' and len(rows)==2
                assert rows[1][:3]==['Synthetic Seminar','F-000 — Fictional Local',"'=Fictional"]
                filters=page.evaluate('fixtureFilters')
                assert all(f[2]==['reg-27'] for f in filters if f[:2]==['attendees','registration_id'])
                assert ['registrations','event_id',['event-27']] in filters
                assert ['historical_overpayments','event_id',['event-27']] in filters
                assert all('future-invoice' not in f[2] for f in filters if f[:2]==['payments','invoice_id'])
                assert any(f[:2]==['payments','invoice_id'] for f in filters)
                page.locator('#year').select_option('2028')
                page.get_by_role('button',name='Local Membership Tracker').click()
                page.get_by_text('0 dues-current / 2 active directory locals · 2 other locals',exact=True).wait_for()
                page.get_by_role('button',name='Attendee roster').click()
                _, rows=download(page,'Download attendee roster CSV')
                assert len(rows)==2 and rows[1][2]=='Future'
                page.get_by_role('button',name='Sign out').click()
                assert not page.get_by_role('button',name='Download attendee roster CSV').is_visible()
            assert not errors, errors
            print(f'{role} at {width}px: passed')
            c.close()

if __name__=='__main__':
    main()
