"""Public preview smoke tests; refuses all non-local requests and does not submit to services."""
import os
from pathlib import Path
from urllib.parse import urlparse, unquote
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
BASE='https://ffjc-test.invalid/'
def intercept(route):
    u=urlparse(route.request.url)
    if u.hostname=='ffjc-test.invalid' and route.request.method=='GET':
        file=ROOT/(unquote(u.path.lstrip('/')) or 'index.html')
        if file.is_file():
            return route.fulfill(path=file)
    return route.abort()
def fill_demo(form):
    for field in form.locator('input[required]').all():
        kind=field.get_attribute('type') or 'text'
        if kind=='checkbox':
            field.check()
        elif kind!='number':
            field.fill({'email':'fixture@example.invalid','date':'2027-01-01','tel':'555-0100'}.get(kind,'Fictional'))
def main():
    with sync_playwright() as p:
        chrome=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'),args=['--no-sandbox'])
        for width,dpr in [(1280,1),(390,2)]:
            c=chrome.new_context(viewport={'width':width,'height':850},device_scale_factor=dpr,service_workers='block')
            c.route('**/*',intercept)
            page=c.new_page()
            errors=[]
            page.on('pageerror',lambda e:errors.append(str(e)))
            downloaded=[]
            page.on('response',lambda response: downloaded.append(urlparse(response.url).path) if response.ok else None)
            page.goto(BASE, wait_until='networkidle')
            hero=('/assets/fffjc-hero-1781.webp' if width>520 else '/assets/fffjc-hero-1240.webp')
            brand=('/assets/fffjc-connect-128.webp' if dpr==1 else '/assets/fffjc-connect-256.webp')
            assert hero in downloaded and brand in downloaded, downloaded
            assert '/assets/image-fb4ce7b75f121a27.png' not in downloaded
            assert '/assets/fffjc-connect-approved.png' not in downloaded
            assert page.locator('.crest img').evaluate('(img) => img.complete && img.naturalWidth > 0 && img.currentSrc.endsWith(".webp")')
            assert page.locator('.hero').evaluate('(hero) => getComputedStyle(hero).backgroundImage.includes(".webp")')
            page.keyboard.press('Tab')
            assert page.evaluate("document.activeElement.className")=='skip-to-content'
            page.keyboard.press('Enter')
            assert page.evaluate("document.activeElement.id")=='home-main'
            page.locator('.navlinks a[href="#events"]').first.click()
            page.wait_for_url('**/#events')
            page.wait_for_function("document.activeElement.tagName==='H1'")
            assert page.locator('.navlinks [aria-current="page"]').get_attribute('href')=='#events'
            event=page.locator('.jc-form')
            assert page.locator('.event-title-mark').evaluate('(img) => img.complete && img.naturalWidth > 0')
            assert page.get_by_role('link',name='Official seminar registration').get_attribute('href')=='https://form.jotform.com/263044481310144'
            event.get_by_role('button',name='Preview invoice').click()
            assert not page.get_by_text('Sample invoice').is_visible()
            event.locator('[name=local]').select_option(index=1)
            assert not event.locator('[name=localName]').evaluate('(el) => el.required')
            event.get_by_role('button',name='Add attendee').click()
            assert event.locator('.jc-attendee').count()==2
            event.locator('.jc-attendee').last.get_by_role('button',name='Remove attendee').click()
            assert event.get_by_role('button',name='Remove attendee').is_disabled()
            event.get_by_label('Attendee first name').fill('Synthetic')
            event.get_by_label('Attendee last name').fill('Person')
            fill_demo(event)
            event.get_by_role('button',name='Preview invoice').click()
            assert page.get_by_text('Sample invoice — NOT PAID').is_visible()
            event.locator('[name=local]').select_option('other')
            assert event.locator('[name=localName]').evaluate('(el) => el.required')
            assert not page.get_by_text('Sample invoice').is_visible()
            page.goto(BASE+'#membership-dues')
            dues=page.locator('.jc-form')
            assert page.get_by_role('link',name='Official dues payment form').get_attribute('href')=='https://form.jotform.com/263045264854157'
            dues.locator('[name=local]').select_option(index=1)
            dues.locator('[name=active]').fill('0')
            assert not dues.locator('[name=active]').evaluate('(el) => el.checkValidity()')
            dues.locator('[name=active]').fill('10')
            dues.get_by_role('button',name='Preview invoice').click()
            assert not page.get_by_text('Sample invoice').is_visible()
            fill_demo(dues)
            dues.get_by_role('button',name='Preview invoice').click()
            assert page.get_by_text('Sample invoice — NOT PAID').is_visible()
            page.goto(BASE+'#constructor')
            assert page.locator('#home-view').is_visible()
            assert not errors, errors
            assert Path(ROOT / hero.lstrip('/')).stat().st_size + Path(ROOT / brand.lstrip('/')).stat().st_size < 700000
            print(f'public {width}px DPR {dpr}: passed, including selected artwork')
            c.close()
        for rate in [200,275]:
            c=chrome.new_context(viewport={'width':390,'height':850},service_workers='block')
            c.route('**/*',intercept)
            c.add_init_script(script="""(() => {
              const replies = {
                locals:[{local_number:'F-000',local_name:'Synthetic'}],
                membership_pricing:[{membership_year:2027,annual_rate:7,new_local_admin_fee:1}],
                events:[{member_rate:RATE,nonmember_rate:400}]
              };
              let release;
              const gate=new Promise(resolve=>{release=resolve;});
              globalThis.releaseFixtures=release;
              const realFetch=window.fetch;
              window.fetch=async function(url,...args){
               const request=new URL(url,location.href);
               if(request.pathname.startsWith('/rest/v1/')){
                await gate;
                return new Response(JSON.stringify(replies[request.pathname.split('/').pop()]),{status:200});
               }
               return realFetch(url,...args);
              };
             })();""".replace('RATE',str(rate)))
            page=c.new_page()
            page.goto(BASE+'#events')
            event=page.locator('.jc-form')
            event.locator('[name=local]').select_option('other')
            fill_demo(event)
            event.get_by_role('button',name='Preview invoice').click()
            assert page.get_by_text('Total: USD 200.00',exact=True).is_visible()
            page.evaluate('releaseFixtures()')
            page.get_by_text('Supabase connected',exact=False).wait_for()
            if rate==200:
                assert page.get_by_text('Total: USD 200.00',exact=True).is_visible()
            else:
                assert page.get_by_text('preview data refreshed',exact=False).is_visible()
                assert not page.get_by_text('Sample invoice — NOT PAID').is_visible()
                event.get_by_role('button',name='Preview invoice').click()
                assert page.get_by_text('Total: USD 275.00',exact=True).is_visible()
            print(f'delayed fixture rate {rate}: passed')
            c.close()
if __name__=='__main__':
    main()
