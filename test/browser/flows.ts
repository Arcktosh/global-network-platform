import chromiumBinary from '@sparticuz/chromium';
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
const base='http://127.0.0.1:3100';
function totp(offset=0,byte=7){const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)+offset));const h=createHmac('sha1',Buffer.alloc(20,byte)).update(b).digest();return String((h.readUInt32BE(h.at(-1)!&15)&0x7fffffff)%1000000).padStart(6,'0');}
const browser=await chromium.launch({executablePath:await chromiumBinary.executablePath(),headless:true,args:chromiumBinary.args.filter(a=>a!=='--disable-web-security')});
try{
 const page=await browser.newPage({viewport:{width:1350,height:900}}),errors:string[]=[];
 page.on('pageerror',err=>errors.push(err.message));page.on('dialog',d=>d.accept());
 page.setDefaultTimeout(8000);page.on('pageerror',e=>console.error(e.message));
 async function heading(label:string){try{await page.getByRole('heading',{name:label,exact:true,level:1}).waitFor({timeout:10000})}catch(e){console.log(label,errors);throw e;}}
 async function login(email:string,byte:number,role='admin',offset=-1,invoice=''){await page.goto(base+invoice);await heading('Welcome back');await page.getByLabel('Email address').fill(email);await page.getByLabel('Password',{exact:true}).fill('synthetic-ui-password');await page.getByRole('button',{name:'Sign in',exact:true}).click();await heading('Verify sign-in');
 // Avoid submitting the oldest accepted time step across a 30-second boundary.
 if(offset===-1&&Date.now()%30000>28000)await new Promise(resolve=>setTimeout(resolve,2100));
 await page.getByLabel('Authenticator code').fill(totp(offset,byte));await page.getByRole('button',{name:'Verify sign-in'}).click();await heading(invoice?'Invoices':role==='admin'?'Back office overview':'Overview');}
 async function nav(s:string,h:string){await page.goto(base+'/#'+s);await heading(h);}
 async function signout(){await page.getByRole('button',{name:'Sign out',exact:true}).click();await heading('Welcome back');}
 await page.goto(base);
 assert.equal((await page.request.get(base+'/app.ts')).status(),404);
 assert.equal((await page.request.get(base+'/sw.js')).status(),200);
 await page.getByRole('button',{name:'Create account'}).click();
 await page.locator('select[name^="custom:"]').selectOption('South');
 await page.getByLabel('I accept Test terms',{exact:false}).check();
 await page.getByLabel('Full name').fill('New member');
 await page.getByLabel('Email address').fill('registration@example.test');
 await page.getByLabel('Password',{exact:true}).fill('synthetic-ui-password');
 await page.getByRole('button',{name:'Create account'}).click();
 await heading('Welcome back');
 await login('fixture-member@example.test',9,'member');
 // Grouping must preserve every authorized page and omit staff links.
 assert.equal(await page.locator('nav .nav-item').count(),27);
 assert.equal(await page.locator('nav a[href="#freezes"]').count(),0);
 await page.keyboard.press('Control+k');
 const find=page.getByRole('searchbox',{name:'Find a page'});
 await find.fill('no such page');
 await page.getByText('No matching pages').waitFor();
 await find.fill('agreem');
 await find.press('Enter');
 await heading('Agreements');
 await page.getByLabel('I accept Test terms',{exact:false}).check();
 await page.getByRole('button',{name:'Accept agreement'}).click();
 await page.getByText(/^Accepted /).waitFor();
 await nav('payments','Payment accounts');
 await page.getByLabel('New account name').fill('Medical');
 await page.getByRole('button',{name:'Create account'}).click();
 await page.getByRole('heading',{name:'Medical',exact:true}).waitFor();
 await nav('beneficiaries','Beneficiaries');
 await nav('vendor','Vendor account');
 await page.getByLabel('Business name').fill('Fixture Services');
 await page.getByLabel('Registration number').fill('Test-101');
 await page.getByLabel('Business description').fill('Test services');
 await page.getByRole('button',{name:'Apply for vendor account'}).click();
 await page.getByText('Fixture Services',{exact:true}).waitFor();
 await nav('profile','Profile & security');
 const region=page.locator('select[name^="custom:"]');
 await region.selectOption('North');
 const previousRegion=await region.elementHandle();
 await page.getByRole('button',{name:'Save member details'}).click();
 await previousRegion.waitForElementState('hidden');
 assert.equal(await region.inputValue(),'North');
 await page.getByLabel('Regional format').selectOption('fr-FR');await page.getByRole('button',{name:'Save locale'}).click();await heading('Profil et sécurité');assert.equal(await page.locator('html').getAttribute('lang'),'fr-FR');
 await page.getByLabel('Format régional').selectOption('en-ZA');await page.getByRole('button',{name:'Enregistrer la langue'}).click();await heading('Profile & security');
 for(const [locale,headingText] of [['af-ZA','Profiel en sekuriteit'],['pt-PT','Perfil e segurança'],['en-ZA','Profile & security']]){
  const settings=page.locator('form[data-action="locale"]');
  await settings.locator('select').selectOption(locale);
  await settings.getByRole('button').click();
  await heading(headingText);
  assert.equal(await page.locator('html').getAttribute('lang'),locale);
 }
 await nav('privacy','Privacy requests');await page.locator('.skip-link').focus();await page.keyboard.press('Enter');assert.equal(await page.evaluate(()=>document.activeElement?.id),'content');
 const member=page.locator('form[data-action="privacy-request"]');await member.locator('[name="type_code"]').selectOption('access');await member.locator('[name="description"]').fill('Synthetic browser privacy request');await member.getByRole('button',{name:'Submit request'}).click();await page.getByText('Synthetic browser privacy request',{exact:true}).waitFor();
 await signout();
 await login('fixture-admin@example.test',7);await nav('privacy-admin','Privacy management');
 assert.equal(await page.locator('nav .nav-item').count(),36);
 await nav('freezes','Member freezes');
 await nav('members','Members');
 await page.getByLabel('Search records').fill('registration@example.test');
 await page.getByRole('button',{name:'Search',exact:true}).click();
 await page.locator('article.doc').filter({hasText:'registration@example.test'}).getByRole('button',{name:'Member details',exact:true}).click();
 await page.getByText('South',{exact:true}).waitFor();
 await nav('setup','Forms & agreements');
 await nav('vendors','Vendor reviews');
 await page.getByText('Fixture Services',{exact:true}).waitFor();
 await nav('reports','Network reports');
 await nav('payment-review','Payment review');
 await nav('daily','Daily reconciliation');
 await nav('succession','Succession review');
 for(const [path,name] of [['analytics','Financial analytics'],['markets','Currencies and rates'],['roles','Role hierarchy'],['identity','Organizations and notices'],['holds','Spending restrictions']])await nav(path,name);
 await nav("operations","Operations");await page.getByText("No active alerts",{exact:true}).waitFor();await nav("privacy-admin","Privacy management");
 const propose=page.locator('form[data-action="privacy-propose"]');await propose.locator('[name="response"]').fill('Synthetic verified browser response');await propose.locator('[name="password"]').fill('synthetic-ui-password');await propose.locator('[name="code"]').fill(totp(0,7));await propose.getByRole('button',{name:'Propose response'}).click();await page.getByText('Independent reviewer required.',{exact:true}).waitFor();
 await nav('incidents','Security incidents');
 const incident=page.locator('form[data-action="incident-open"]');await incident.locator('[name="title"]').fill('Browser fixture incident');await incident.locator('[name="summary"]').fill('Synthetic browser investigation');await incident.locator('[name="password"]').fill('synthetic-ui-password');await incident.locator('[name="code"]').fill(totp(1,7));await incident.getByRole('button',{name:'Create incident'}).click();await page.getByText('Synthetic browser investigation',{exact:true}).waitFor();
 await nav('assurance','Assurance policy');await page.getByRole('heading',{name:'Propose a revised policy'}).waitFor();
 await signout();await login('fixture-approver@example.test',8);await nav('privacy-admin','Privacy management');
 const decision=page.locator('form[data-action="privacy-decide"]');await decision.locator('[name="note"]').fill('Independent synthetic approval');await decision.locator('[name="password"]').fill('synthetic-ui-password');await decision.locator('[name="code"]').fill(totp(0,8));await decision.getByRole('button',{name:'Independent decision'}).click();await page.getByText('Final response: Synthetic verified browser response',{exact:true}).waitFor();
 await page.setViewportSize({width:390,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await nav('assurance','Assurance policy');assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await signout();await login('fixture-member@example.test',9,'member',0,'/#invoices/'+process.env.FIXTURE_INVOICE);
 await page.getByText('Sample invoice',{exact:true}).waitFor();
 await page.waitForFunction(()=>document.querySelector<HTMLImageElement>('img.invoice-qr')?.naturalWidth===320);
 assert.equal(await page.getByRole('button',{name:'Review payment'}).count(),0);
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await nav('statement','Statements');
 const file=page.waitForEvent('download');
 await page.getByText('Download PDF',{exact:true}).click();
 assert.match((await file).suggestedFilename(),/\.pdf$/);
 await nav('privacy','Privacy requests');await page.getByText('Synthetic verified browser response',{exact:false}).waitFor();
 for(const [path,name] of [['cart','Shopping cart'],['store-orders','Store orders'],['transactions','Transaction search'],['requests','Payment requests'],['sharing','Shared accounts'],['preferences','Dashboard settings'],['portfolio','Portfolio'],['store','Vendor stores'],['payroll','Bulk payments'],['plans','Payment plans'],['invoices','Invoices'],['history','Payment history'],['agreements','Agreements'],['payments','Payment accounts'],['beneficiaries','Beneficiaries'],['vendor','Vendor account']]){
  await nav(path,name);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),path);
 }
 await nav('preferences','Dashboard settings');
 const previousWidget=await page.locator('input[name="show-news"]').elementHandle();
 await page.locator('input[name="show-news"]').uncheck();
 await page.getByRole('button',{name:'Save dashboard'}).click();
 await previousWidget.waitForElementState('hidden');
 await page.locator('input[name="show-news"]:not(:checked)').waitFor();
 await nav('dashboard','Overview');
 assert.equal(await page.getByRole('heading',{name:'Recent updates'}).count(),0);
 await page.getByRole('button',{name:'Open navigation'}).click();
 await page.locator('.drawer[open]').waitFor();
 await page.keyboard.press('Escape');
 await page.locator('.drawer[open]').waitFor({state:'detached'});
 await page.getByRole('button',{name:'Open navigation'}).click();
 await find.fill('protec');
 await page.locator('nav a[href="#protection"]').click();
 await heading('Account protection');
 await page.getByText('Security activity',{exact:true}).waitFor();
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await page.locator('[name="stop_plans"]').check();
 await page.getByRole('button',{name:'Freeze spending',exact:true}).click();
 await page.getByRole('button',{name:'Request release',exact:true}).waitFor();
 await page.locator('.frozen-warning').waitFor();
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 const manifest=await (await page.request.get(base+'/manifest.webmanifest')).json();
 assert.equal(manifest.display,'standalone');
 assert.equal((await page.request.get(base+manifest.icons[1].src)).status(),200);
 assert.deepEqual(errors,[]);console.log('Acceptance browser smoke passed: member request, two-person response, incident creation, assurance screens, French, Afrikaans and Portuguese locales, skip link, responsive width.');
}finally{await browser.close()}
