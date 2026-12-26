// Ported from the prototype.
import Papa from 'papaparse';

export const MARKUP = "\n<p id=\"sync\" class=\"m\">Connecting to online storage\u2026</p>\n<div class=\"row\"><button id=\"tF\" class=\"on\">Find leads</button><button id=\"tP\">Pipeline</button><button id=\"tD\">Due today</button></div>\n<section id=\"find\">\n<div class=\"row\"><input id=\"st\" placeholder=\"State (TX)\" maxlength=\"2\" size=\"9\"><input id=\"mn\" type=\"number\" placeholder=\"Min trucks\" value=\"10\"><input id=\"mx\" type=\"number\" placeholder=\"Max trucks\"><select id=\"in\"><option value=\"\">All industries</option></select></div>\n<div class=\"row\"><label class=\"m\">Import FMCSA CSV<br><input id=\"file\" type=\"file\" accept=\".csv\"></label></div>\n<div class=\"row\"><label class=\"m\">Ideal trucks from<br><input id=\"i1\" type=\"number\" value=\"10\"></label><label class=\"m\">to<br><input id=\"i2\" type=\"number\" value=\"100\"></label></div>\n<p class=\"m\">Score: ideal size 60, phone 20, email 20.</p>\n<p class=\"m\">Industry is matched on census cargo types and company names, so it is approximate.</p>\n<p id=\"msg\" class=\"m\">Set your filters, then import a file.</p>\n<div id=\"list\"></div></section>\n<section id=\"pipe\" hidden><div class=\"row\"><button id=\"bk\">Back up</button><button id=\"ex\">Export CSV</button><label class=\"m\">Restore a backup<br><input id=\"rs\" type=\"file\" accept=\".json,.txt\"></label></div><p id=\"pm\" class=\"m\"></p><div class=\"row\"><label class=\"m\">Import contacts (columns: company, name, title, email, phone, website; city optional)<br><input id=\"cl\" type=\"file\" accept=\".csv\"></label></div><p id=\"cm\" class=\"m\"></p><textarea id=\"out\" rows=\"4\" readonly hidden></textarea><div class=\"row\"><select id=\"sf\"></select></div><div id=\"saved\"></div>\n</section>\n";

export function start(supabase, userId, signal) {
const $=id=>document.getElementById(id),STAGES=['New','Contacted','Meeting','Proposal','Won','Lost'],KEY='fleetcrm:'+userId;
let leads=[];
let saved={},okStore=true;
try{saved=JSON.parse(localStorage.getItem(KEY)||'{}')}catch(e){okStore=false}
let ready=false,dirty=new Set(),timer=0,chain=Promise.resolve(),localOk=true;
try{dirty=new Set(JSON.parse(localStorage.getItem(KEY+'dirty')||'[]'))}catch(e){}
const keep=()=>{try{localStorage.setItem(KEY,JSON.stringify(saved));localStorage.setItem(KEY+'dirty',JSON.stringify([...dirty]));localOk=true}catch(e){localOk=false}};
const say=t=>{if(!signal.aborted)$('sync').textContent=t};
const local=()=>say(localOk?'Not saved online. Saved on this device only.':'Not saved. Back up your pipeline now.');
function flush(){chain=chain.then(async()=>{if(!ready)return;let bad='';for(const id of [...dirty]){dirty.delete(id);if(!saved[id])continue;say('Saving…');const{error}=await supabase.rpc('save_lead',{l:saved[id]});if(error){dirty.add(id);bad=error.message}}keep();bad?say('Not saved online: '+bad):say('Saved online ✓')})}
const store=(...ids)=>{ids.forEach(i=>dirty.add(i));keep();if(ready){say('Saving…');clearTimeout(timer);timer=setTimeout(flush,800)}else local()};
const toLead=r=>({id:r.dot_number,name:r.name,city:r.city||'',state:r.state||'',trucks:r.trucks,phone:r.phone||'',email:r.email||'',web:r.website||'',notes:r.notes||'',source:r.source||'',stage:r.stage,due:r.follow_up||'',dnc:r.do_not_contact,tags:r.tags||'',
people:r.contacts.sort((a,b)=>a.pos-b.pos).map(c=>({n:c.name,r:c.role||'',p:c.phone||'',e:c.email||'',fav:c.favorite,ok:c.confirmed})),
log:r.activities.sort((a,b)=>a.pos-b.pos).map(a=>({d:a.happened_on,type:a.type,text:a.body||''}))});
async function connect(){try{const remote={};for(let from=0;;from+=500){const{data,error}=await supabase.from('companies').select('*,contacts(*),activities(*)').order('id').range(from,from+499);if(error)throw error;data.forEach(r=>remote[r.dot_number]=toLead(r));if(data.length<500)break}
if(signal.aborted)return;const mine={};dirty.forEach(i=>{if(saved[i])mine[i]=saved[i]});saved={...remote,...mine};ready=true;keep();count();$('find').hidden?pipe():find();say('Saved online ✓');flush()}catch(e){say('Could not load your data: '+e.message)}}
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const IND={'Landscaping':/landscap|lawn|tree ?(service|care)|irrigation|nursery/i,'Waste and sanitation':/garbage|refuse|waste|sanitation|recycl|disposal|septic/i,'Food and beverage':/food|produce|meat|beverage|grain|dairy|bakery|catering/i,'Construction':/construct|bldgmat|concrete|paving|excavat|roofing|builder|metalsheet|machlrg/i,'Field service':/plumb|hvac|heating|cooling|electric|mechanical|pest|solar|utility|utilities/i,'Passenger and medical':/passenger|medical|ambulance|transit|shuttle|limo|health/i,'General freight':/genfreight|freight|trucking|logistics/i};
$('in').innerHTML+=Object.keys(IND).map(k=>`<option>${k}</option>`).join('');
const inInd=l=>!$('in').value||IND[$('in').value].test(l.name+' '+(l.tags||''));
const links=l=>{const q=encodeURIComponent(`"${l.name}" fleet manager OR operations manager`);return `<div class="m"><a target="_blank" rel="noopener" href="https://www.google.com/search?q=${q}%20${encodeURIComponent(l.city+' '+l.state)}">Search web</a> · <a target="_blank" rel="noopener" href="https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(l.name+' fleet operations')}">LinkedIn</a>${l.web?` · <a target="_blank" rel="noopener" href="${esc(/^https?:\/\//i.test(l.web)?l.web:'https://'+l.web)}">Website</a>`:''}</div>`};
const fits=l=>{if(!inInd(l))return false;const s=$('st').value.trim().toUpperCase(),a=+$('mn').value||0,b=+$('mx').value||Infinity;return(!s||l.state===s)&&l.trucks>=a&&l.trucks<=b};
const score=l=>(l.trucks>=(+$('i1').value||0)&&l.trucks<=(+$('i2').value||Infinity)?60:0)+(l.phone?20:0)+(l.email?20:0);
const today=()=>new Date().toLocaleDateString('en-CA');
const isDue=l=>l.due&&l.due<=today()&&!l.dnc&&!['Won','Lost'].includes(l.stage);
let dueOnly=false;
const count=()=>$('tD').textContent=`Due today (${Object.values(saved).filter(isDue).length})`;
const fmt=p=>{const s=String(p??'').trim();if(/[a-z#]/i.test(s))return s;let d=s.replace(/\D/g,'');if(d.length===11&&d[0]==='1')d=d.slice(1);return d.length===10?`${d.slice(0,3)}-${d.slice(3,6)}-${d.slice(6)}`:s};
const info=l=>`<b>${esc(l.name)}</b> <span class="m">Score ${score(l)}</span><div class="m">${esc(l.city)}, ${esc(l.state)} · ${esc(l.trucks)} trucks${l.contact?' · '+esc(l.contact):''}</div><div>${l.phone?`<a href="tel:${esc(l.phone)}">${esc(fmt(l.phone))}</a> `:''}${l.email?`<a href="mailto:${esc(l.email)}">${esc(l.email)}</a>`:''}</div>${links(l)}`;
function find(){const r=leads.filter(fits).sort((a,b)=>score(b)-score(a));$('list').innerHTML=r.slice(0,100).map(l=>`<div class="card">${info(l)}<button data-add="${esc(l.id)}" ${saved[l.id]?'disabled':''}>${saved[l.id]?'In pipeline':'Save to pipeline'}</button></div>`).join('')||'<p class="m">No matches. Loosen the filters.</p>'}
let open=null,drag=null,edit=-1;
const arr=a=>Array.isArray(a)?a:[];
const TPL={email:"Subject: {trucks} trucks at {company}\n\nHi {name},\n\nI work with fleets around {city} on GPS tracking and AI dash cameras. With {trucks} trucks, you may be dealing with fuel waste, idle time or disputed incidents.\n\nWould a 15-minute call next week be useful?\n\nJeff\n\nReply \"no thanks\" and I won't email again.",
call:"Hi {name}, this is Jeff. Did I catch you with a minute?\n\n1. How do you track where your {trucks} trucks are today?\n2. What's costing you most: fuel, idling, accidents or paperwork?\n3. What happens when a driver is blamed for an incident?\n4. If you could fix one of those, what would it be worth?\n\nNext step: book a 15-minute demo."};
let tpl={...TPL},kind='email';
try{Object.assign(tpl,JSON.parse(localStorage.getItem(KEY+'tpl')||'{}'))}catch(e){}
for(const k in tpl)tpl[k]=String(tpl[k]).replace(/(\n| with | at )?Fleet ?Hoster/gi,'');
const fill=(t,l)=>{const v={company:l.name,name:((arr(l.people).find(c=>c.ok)||arr(l.people).find(c=>c.fav)||arr(l.people)[0])?.n||l.contact||'there').split(' ')[0],trucks:l.trucks,city:l.city};return t.replace(/\{(company|name|trucks|city)\}/g,(m,k)=>v[k])};
const logit=(l,type,text)=>{l.log=[{d:today(),type,text},...arr(l.log)];store(l.id)};
function board(){return '<p class="m">Drag ⠿ to move a company. Tap a name to open it.</p><div id="board">'+STAGES.map(st=>{const r=Object.values(saved).filter(l=>l.stage===st);return `<div class="col" data-stage="${st}"><b>${st}</b><div class="m">${r.length} companies · ${r.reduce((n,l)=>n+(+l.trucks||0),0)} trucks</div>${r.map(l=>`<div class="card"><span class="grip" data-drag="${esc(l.id)}">⠿</span> <a href="#" data-open="${esc(l.id)}">${esc(l.name)}</a><div class="m">${esc(l.trucks)} trucks${l.due?' · '+esc(l.due):''}${l.dnc?' · Do not contact':''}</div></div>`).join('')}</div>`}).join('')+'</div>'}
function detail(l){return `<button data-act="back">← Back</button><div class="card" data-id="${esc(l.id)}">${info(l)}<div class="row"><select data-k="stage">${STAGES.map(x=>`<option ${x===l.stage?'selected':''}>${x}</option>`).join('')}</select><label class="m">Follow up <input type="date" data-k="due" value="${esc(l.due)}"></label><label class="m"><input type="checkbox" data-k="dnc" ${l.dnc?'checked':''}> Do not contact</label></div><input data-k="web" placeholder="Website" value="${esc(l.web)}"><textarea data-k="notes" rows="2" placeholder="Notes">${esc(l.notes)}</textarea></div>
<div class="card"><b>Contacts</b>${arr(l.people).map((c,i)=>[c,i]).sort((a,b)=>(!!b[0].fav)-(!!a[0].fav)).map(([c,i])=>`<div class="card">${c.fav?'★ ':''}<b>${esc(c.n)}</b>${c.ok?' <span class="m">✓ Confirmed decision maker</span>':''}<div class="m">${[c.r,fmt(c.p),c.e].filter(Boolean).map(esc).join(' · ')}</div><div class="row">${[['edit1','Edit',0],['fav',c.fav?'Unfavorite':'Favorite',c.fav],['ok',c.ok?'Confirmed ✓':'Confirm',c.ok],['del','Remove',0]].map(([a,t,on])=>`<button data-act="${a}" data-i="${i}" class="${on?'on':''}">${t}</button>`).join('')}</div></div>`).join('')}<div class="row">${[['cn','Name','n'],['cr','Role','r'],['cp','Phone','p'],['ce','Email','e']].map(([id,t,k])=>`<input id="${id}" placeholder="${t}" value="${esc(k==='p'?fmt(arr(l.people)[edit]?.p):arr(l.people)[edit]?.[k])}">`).join('')}<button data-act="person">${edit<0?'Add contact':'Save changes'}</button>${edit<0?'':'<button data-act="cancel">Cancel</button>'}</div></div>
<div class="card"><b>Activity</b><div class="row"><select id="at"><option>Call</option><option>Email</option><option>Meeting</option><option>Note</option></select><input id="ax" placeholder="What happened?"><button data-act="log">Log it</button></div>${arr(l.log).map(a=>`<div><span class="m">${esc(a.d)} · ${esc(a.type)}</span> ${esc(a.text)}</div>`).join('')}</div>
<div class="card"><b>Templates</b>${l.dnc?'<p>Marked do not contact.</p>':`<div class="row"><button data-act="email" class="${kind==='email'?'on':''}">Email</button><button data-act="call" class="${kind==='call'?'on':''}">Call script</button></div><textarea id="tx" rows="10">${esc(fill(tpl[kind],l))}</textarea><div class="row"><button data-act="copy">Copy</button><button data-act="edit">Edit template</button></div><div id="ed" hidden><p class="m">Placeholders: {company} {name} {trucks} {city}</p><textarea id="tr" rows="8">${esc(tpl[kind])}</textarea><button data-act="save">Save template</button></div><p id="tm" class="m"></p>`}</div>`}
function pipe(){const l=open&&saved[open];if(l)$('saved').innerHTML=detail(l);else if(dueOnly){const r=Object.values(saved).filter(isDue);$('saved').innerHTML=r.map(x=>`<div class="card">${info(x)}<button data-open="${esc(x.id)}">Open</button></div>`).join('')||'<p class="m">No follow-ups due.</p>'}else $('saved').innerHTML=board();count()}
$('sf').hidden=true;
$('sf').innerHTML='<option value="">All stages</option>'+STAGES.map(s=>`<option>${s}</option>`).join('');
['st','mn','mx','in','i1','i2'].forEach(i=>$(i).oninput=find);
function tab(t){open=null;edit=-1;const p=t!=='F';dueOnly=t==='D';$('find').hidden=p;$('pipe').hidden=!p;['F','P','D'].forEach(k=>$('t'+k).className=k===t?'on':'');p?pipe():find()}
['F','P','D'].forEach(k=>$('t'+k).onclick=()=>tab(k));
$('list').onclick=e=>{const id=e.target.dataset.add;if(!id)return;saved[id]={...leads.find(l=>l.id===id),stage:'New',source:id.startsWith('sample')?'sample':'FMCSA CSV',notes:'',due:''};store(id);count();find()};
$('saved').oninput=e=>{const k=e.target.dataset.k;if(!k)return;const l=saved[open];if(!l)return;l[k]=k==='dnc'?e.target.checked:e.target.value;store(l.id);count();if(k==='dnc')pipe()};
$('saved').onclick=async e=>{const t=e.target,o=t.dataset.open,act=t.dataset.act;if(o){e.preventDefault();edit=-1;open=o;pipe();scrollTo(0,0);return}if(!act)return;if(act==='back'){edit=-1;open=null;pipe();return}const l=saved[open],v=i=>$(i).value.trim();
if(act==='person'){if(!v('cn'))return;const c={n:v('cn'),r:v('cr'),p:fmt(v('cp')),e:v('ce')};l.people=edit<0?[...arr(l.people),c]:arr(l.people).map((o,i)=>i===edit?{...o,...c}:o);edit=-1;store(l.id)}
else if(act==='edit1'){edit=+t.dataset.i;pipe();$('cn').focus();return}
else if(act==='cancel')edit=-1;
else if(act==='fav'||act==='ok'){l.people=arr(l.people).map((o,i)=>i==t.dataset.i?{...o,[act]:!o[act]}:o);store(l.id)}
else if(act==='del'){l.people=arr(l.people).filter((c,i)=>i!=t.dataset.i);edit=-1;store(l.id)}
else if(act==='log'){if(!v('ax'))return;logit(l,v('at'),v('ax'))}
else if(act==='email'||act==='call')kind=act;
else if(act==='copy'){try{await navigator.clipboard.writeText($('tx').value);$('tm').textContent='Copied. Log it above once you use it.'}catch(x){$('tx').select();$('tm').textContent='Select and copy the text.'}return}
else if(act==='edit'){$('ed').hidden=false;return}
else if(act==='save'){tpl[kind]=$('tr').value;try{localStorage.setItem(KEY+'tpl',JSON.stringify(tpl))}catch(x){}}
pipe()};
const colAt=e=>document.elementFromPoint(e.clientX,e.clientY)?.closest('.col');
const mark=c=>document.querySelectorAll('.col').forEach(x=>x.classList.toggle('over',x===c));
$('saved').onpointerdown=e=>{const id=e.target.dataset.drag;if(!id)return;e.preventDefault();drag=id;e.target.closest('.card').style.opacity=.5};
addEventListener('pointermove',e=>{if(!drag)return;mark(colAt(e));const b=$('board');if(b){if(e.clientX>innerWidth-40)b.scrollLeft+=14;if(e.clientX<40)b.scrollLeft-=14}},{signal});
const drop=e=>{if(!drag)return;const c=e.type==='pointerup'&&colAt(e),l=saved[drag];drag=null;const x=$('board')?.scrollLeft;if(c&&l&&l.stage!==c.dataset.stage){logit(l,'Stage',`${l.stage} → ${c.dataset.stage}`);l.stage=c.dataset.stage;store(l.id)}pipe();if($('board'))$('board').scrollLeft=x};
addEventListener('pointerup',drop,{signal});addEventListener('pointercancel',drop,{signal});

const give=(filename,data)=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data]));a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);$('pm').textContent='File downloaded.'};
$('bk').onclick=()=>give(`crm-backup-${today()}.json`,JSON.stringify(saved));
const cell=v=>{v=String(v??'');if(/^[=+\-@]/.test(v))v="'"+v;return '"'+v.replace(/"/g,'""')+'"'};
$('ex').onclick=()=>{const k=['name','city','state','trucks','contact','phone','email','stage','due','dnc','notes','source','web','people','log'];give(`pipeline-${today()}.csv`,[k.join(','),...Object.values(saved).map(l=>k.map(x=>cell(x==='people'?arr(l.people).map(c=>[c.n,c.r,fmt(c.p),c.e,c.fav?'(favorite)':'',c.ok?'(confirmed)':''].join(' ')).join('; '):x==='log'?arr(l.log).map(a=>[a.d,a.type,a.text].join(' ')).join('; '):x==='phone'?fmt(l.phone):l[x])).join(','))].join('\n'))};
const norm=n=>String(n||'').toLowerCase().replace(/&/g,'and').replace(/[^a-z0-9 ]/g,'').replace(/\b(llc|inc|co|corp|company|ltd)\b/g,'').replace(/\s+/g,'');
$('cl').onchange=e=>{const f=e.target.files[0];if(!f)return;Papa.parse(f,{header:true,skipEmptyLines:true,transformHeader:h=>h.trim().toLowerCase(),complete:res=>{let added=0;const miss=[],hit=new Set();
for(const x of res.data){const g=k=>String(x[k]||'').trim(),n=norm(g('company'));if(!n)continue;let m=Object.values(saved).filter(l=>norm(l.name)===n);if(g('city'))m=m.filter(l=>l.city.toLowerCase()===g('city').toLowerCase());
if(m.length!==1){miss.push(g('company'));continue}const l=m[0];if(g('website'))l.web=g('website');
const c={n:g('name'),r:g('title'),p:fmt(g('phone')),e:g('email')};if(c.n&&!arr(l.people).some(o=>o.n===c.n&&o.e===c.e)){l.people=[...arr(l.people),c];added++}hit.add(l.id)}
store(...hit);pipe();$('cm').textContent=`Added ${added} contacts across ${hit.size} companies.`+(miss.length?` ${miss.length} rows skipped (no single saved match): ${miss.slice(0,5).join(', ')}`:'')}});e.target.value=''};
$('rs').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{const d=JSON.parse(await f.text());const r=Object.values(d).filter(l=>l&&l.id&&l.name&&STAGES.includes(l.stage));if(!r.length)throw 0;r.forEach(l=>saved[l.id]=l);store(...r.map(l=>l.id));pipe();$('pm').textContent=`Restored ${r.length} companies.`}catch(x){$('pm').textContent='That is not a CRM backup file.'}e.target.value=''};
$('file').onchange=e=>{const file=e.target.files[0];if(!file)return;const found=[],keep={};let seen=0;$('msg').textContent='Reading file…';
Papa.parse(file,{header:true,skipEmptyLines:true,transformHeader:h=>h.trim().toLowerCase(),
chunk:(res,parser)=>{for(const x of res.data){seen++;const g=(...k)=>{for(const n of k)if(x[n])return x[n].trim();return''};
const l={id:g('dot_number','usdot_number'),name:g('dba_name','legal_name'),city:g('phy_city'),state:g('phy_state').toUpperCase(),trucks:+g('power_units','nbr_power_unit','truck_units')||0,phone:g('phone','telephone'),email:g('email_address','email'),contact:g('company_officer_1'),tags:[...Object.keys(x).filter(k=>k.startsWith('crgo_')&&/^(x|y)$/i.test((x[k]||'').trim())),g('crgo_cargoothr_desc')].join(' ')};
if(l.id&&l.name&&g('status_code').toUpperCase()!=='I'&&fits(l))found.push(l);
if(found.length>=2000){parser.abort();break}}},
complete:()=>{if(!found.length){$('msg').textContent=`No matches in ${seen} rows. Check the filters and column names.`;return}leads=found;$('msg').textContent=`${found.length} matches from ${seen} rows (first 100 shown). Re-import if you widen the filters.`;find()},
error:()=>{$('msg').textContent='Could not read that file.'}})};
if(!okStore)$('msg').textContent='Storage is unavailable, so changes will not be kept.';
find();count();connect();
}
