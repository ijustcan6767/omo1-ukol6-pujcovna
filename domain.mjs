// Stejná procesní pravidla pro Node.js i samostatnou ukázku na GitHub Pages.
export const roles = { recepce: 'Recepce', technik: 'Technik', vedouci: 'Vedoucí' };
export const labels = { doplneni:'Čeká na doplnění', alternativa:'Čeká na alternativu', potvrzeno:'Potvrzeno', priprava:'V přípravě', pripraveno:'Připraveno', posouzeni:'Čeká na vedoucího', nabidka:'Čeká na zákazníka', predano:'Předáno technikem', zapujceno:'Zapůjčeno', ukonceno:'Ukončeno' };
export const defaultComposition = () => [{type:'Ferratový set',size:'Standard',quantity:1},{type:'Sedací úvazek',size:'S/M',quantity:1},{type:'Přilba',size:'S/M',quantity:1}];
const HOUR = 3600000;
const clone = x => structuredClone(x);
const assert = (condition, message, status = 400) => { if (!condition) throw Object.assign(new Error(message), { status }); };
const id = (s, prefix) => `${prefix}-${String(++s.seq).padStart(4,'0')}`;
const stamp = t => new Date(t).toISOString();
const get = (list, key, label) => { const x = list.find(x => x.id === key); assert(x, `${label} neexistuje.`,404); return x; };
const allowed = (actor, ...rs) => assert(actor && rs.includes(actor.role), 'Tato role nemá oprávnění k operaci.',403);
export function initialState() {
  const items = [
    ['FS-STD-01','Ferratový set','Standard',150,1000],['FS-STD-02','Ferratový set','Standard',150,1000],['FS-STD-03','Ferratový set','Standard',150,1000],
    ['FS-KOM-01','Ferratový set','Komfort',180,1000],['FS-KOM-02','Ferratový set','Komfort',180,1000],
    ['SU-SM-01','Sedací úvazek','S/M',80,500],['SU-SM-02','Sedací úvazek','S/M',80,500],['SU-LXL-01','Sedací úvazek','L/XL',80,500],
    ['PR-SM-01','Přilba','S/M',70,500],['PR-SM-02','Přilba','S/M',70,500],['PR-LXL-01','Přilba','L/XL',70,500]
  ].map(([code,type,size,rate,deposit])=>({id:code,code,type,size,rate,deposit,condition:'kontrola nutná'}));
  return { schema:3, seq:0, items, requests:[], reservations:[], blocks:[], inspections:[], offers:[], reviews:[], documents:[], attachments:[], payments:[], messages:[], audit:[], keys:{} };
}
// Migrace zachovává původní záznamy i audit. Starý záznam podpisu bez souboru
// zůstává historií; novou podmínku uloženého podepsaného dokumentu nesplní.
export function upgradeState(state) {
  assert([2,3].includes(state.schema),'Neznámý formát úložiště. Původní data se nepřepisují.');
  const s=clone(state);
  if(s.schema===2){
    s.attachments=[];
    for(const res of s.reservations) res.preparationRound=res.preparedAt?1:0;
    for(const c of s.inspections){const res=s.reservations.find(r=>r.id===c.reservationId);c.round=res?.preparedAt&&c.time>=res.preparedAt?1:0;}
    s.schema=3;
  }
  return s;
}
const validEmail=x=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x||'');
const validPhone=x=>/^\+?\d{9,15}$/.test((x||'').replace(/[\s()-]/g,''));
const recipient=r=>validEmail(r.customer.email)?r.customer.email:validPhone(r.customer.phone)?r.customer.phone:'kontakt chybí';
const cents=x=>Math.round(x*100);
const sumMoney=rows=>rows.reduce((n,x)=>n+cents(x.amount),0)/100;
export const signedDocument=(s,d)=>!!d?.signedAt&&s.attachments.some(f=>f.id===d.fileId&&f.documentId===d.id&&f.version===d.version);
export function checked(s,r,res,itemId){return s.inspections.filter(c=>c.reservationId===res.id&&c.itemId===itemId&&c.version===r.version&&c.round===res.preparationRound).at(-1)?.result==='vyhovující';}
export function equivalentSelection(s,r){
  const original=currentItems(s,r.reservationId),chosen=original.filter(i=>i.condition!=='vadný').map(i=>i.id);
  for(const old of original.filter(i=>i.condition==='vadný')){
    const replacement=s.items.find(i=>i.type===old.type&&i.size===old.size&&!chosen.includes(i.id)&&available(s,i.id,r.from,r.to,r.reservationId));
    if(!replacement)return null;chosen.push(replacement.id);
  }
  return chosen;
}
function saveSignedFile(s,d,file,a,now){
  assert(file&&typeof file.name==='string'&&typeof file.data==='string','Přiložte podepsaný soubor PDF, PNG nebo JPEG.');
  assert(file.data.length<=1398104&&file.data.length%4===0&&/^[A-Za-z0-9+/]*={0,2}$/.test(file.data),'Soubor je neplatný nebo překračuje technický limit 1 MiB.');
  const raw=atob(file.data),bytes=raw.length;
  const type=raw.startsWith('%PDF-')?'application/pdf':raw.startsWith('\x89PNG\r\n\x1a\n')?'image/png':raw.startsWith('\xff\xd8\xff')?'image/jpeg':null;
  assert(type&&bytes>8&&bytes<=1048576,'Použijte PDF, PNG nebo JPEG do 1 MiB. Obsah a podpis musí ověřit obsluha.');
  const f={id:id(s,'SOUB'),documentId:d.id,version:d.version,name:file.name.replace(/[\\/\x00-\x1f]/g,'_').slice(0,160),type,data:file.data,bytes,author:a.name,authorId:a.id,time:stamp(now)};
  s.attachments.push(f);d.fileId=f.id;
}
function audit(s, actor, event, requestId, before, after, now, key) {
  s.audit.push({id:id(s,'AUD'),requestId,actor:actor.name,actorId:actor.id||'process-timer',role:actor.role,event,time:stamp(now),before:clone(before??null),after:clone(after??null),key:key||null});
}
function message(s, r, kind, body, now, offerId=null) {
  s.messages.push({id:id(s,'MSG'),requestId:r.id,offerId,to:recipient(r),kind,body,status:'čeká na odeslání',attempts:0,createdAt:stamp(now),sentAt:null,error:null});
}
export const activeBlocks = (s, reservationId) => s.blocks.filter(b=>b.reservationId===reservationId&&b.active);
export const currentItems = (s, reservationId) => activeBlocks(s,reservationId).map(b=>get(s.items,b.itemId,'Kus'));
export const overlaps = (a,b,c,d) => new Date(a)<new Date(d) && new Date(c)<new Date(b);
export function available(s, itemId, from, to, own=null) {
  const item=s.items.find(x=>x.id===itemId);
  return !!item && item.condition!=='vadný' && !s.blocks.some(b=>b.active&&b.itemId===itemId&&b.reservationId!==own&&overlaps(from,to,b.from,b.to));
}
export function requestErrors(r) {
  const e=[];
  if (!r.customer.name?.trim()) e.push('Vyplňte jméno zákazníka.');
  const email=validEmail(r.customer.email),phone=validPhone(r.customer.phone);
  if (!email&&!phone) e.push('Zadejte platný e-mail nebo telefon (9 až 15 číslic).');
  if (!(Number.isFinite(Date.parse(r.from))&&Number.isFinite(Date.parse(r.to))&&new Date(r.from)<new Date(r.to))) e.push('Termín musí splnit od < do.');
  if (!Array.isArray(r.composition)||!r.composition.length||r.composition.some(x=>!x.type||!x.size||!Number.isSafeInteger(x.quantity)||x.quantity<1)) e.push('Vyberte vybavení, velikost a kladný celý počet.');
  else if(r.composition.some(x=>!['Ferratový set','Sedací úvazek','Přilba'].includes(x.type))) e.push('Půjčovna eviduje pouze ferratové sety, sedací úvazky a přilby.');
  return e;
}
function allocate(s,r) {
  const chosen=[];
  for (const row of r.composition) {
    const matches=s.items.filter(i=>i.type===row.type&&i.size===row.size&&!chosen.includes(i.id)&&available(s,i.id,r.from,r.to));
    if (matches.length<row.quantity) return null;
    chosen.push(...matches.slice(0,row.quantity).map(x=>x.id));
  }
  return chosen;
}
function validSelection(s, ids) {
  assert(Array.isArray(ids)&&ids.length>0&&new Set(ids).size===ids.length,'Vyberte různé konkrétní kusy.');
  ids.forEach(key=>get(s.items,key,'Kus'));
}
function compositionFor(s, ids) {
  const rows=[];
  for (const key of ids) {
    const i=get(s.items,key,'Kus'), found=rows.find(x=>x.type===i.type&&x.size===i.size);
    if (found) found.quantity++; else rows.push({type:i.type,size:i.size,quantity:1});
  }
  return rows;
}
function quote(s,r,ids) {
  const days=Math.max(1,Math.ceil((Date.parse(r.to)-Date.parse(r.from))/(24*HOUR)));
  return {rent:ids.reduce((sum,key)=>sum+get(s.items,key,'Kus').rate*days,0),deposit:ids.reduce((sum,key)=>sum+get(s.items,key,'Kus').deposit,0)};
}
function reserve(s,r,ids,now,old=null,retainFaults=false) {
  validSelection(s,ids);
  assert(ids.every(key=>available(s,key,r.from,r.to,old?.id)||(retainFaults&&get(s.items,key,'Kus').condition==='vadný'&&activeBlocks(s,old?.id).some(b=>b.itemId===key))), 'Některý kus již není dostupný. Nic se nepřevedlo.',409);
  let res=old;
  const oldBlocks=old?activeBlocks(s,old.id):[];
  if (!res) {
    res={id:id(s,'REZ'),requestId:r.id,status:'potvrzeno',preparedAt:null,preparationRound:0,identity:false,arrivedAt:null,handedAt:null,handedBy:null,handedVersion:null,instructionsAt:null,instructionsBy:null,issuedAt:null,closedAt:null,reason:null,...quote(s,r,ids)};
    s.reservations.push(res); r.reservationId=res.id;
  } else {
    oldBlocks.forEach(b=>b.active=false);
    Object.assign(res,quote(s,r,ids),{status:'potvrzeno',preparedAt:null,identity:false,handedAt:null,handedBy:null,handedVersion:null,instructionsAt:null,instructionsBy:null});
    // Kontroly a dokumenty zůstávají v historii, ale platí pouze aktuální verze.
  }
  ids.forEach((key,n)=>s.blocks.push({id:id(s,'BLK'),reservationId:res.id,itemId:key,from:r.from,to:r.to,active:true,replacedBlockId:oldBlocks[n]?.id||null}));
  r.status='potvrzeno';r.deadline=null;
  message(s,r,'Potvrzení rezervace',`Rezervace ${res.id} byla potvrzena.`,now);
  return res;
}
function tryReserve(s,r,now) {
  r.errors=requestErrors(r);
  if (r.errors.length) {
    r.status='doplneni';r.deadline ||= stamp(now+48*HOUR);
    message(s,r,'Doplnění údajů',`${r.errors.join(' ')} Doplnění do ${r.deadline}.`,now);return;
  }
  const ids=allocate(s,r);
  if (ids) reserve(s,r,ids,now);
  else {r.status='alternativa';r.deadline=null;message(s,r,'Nedostupné vybavení','Původní sestava není dostupná. Recepce připraví alternativu nebo požadavek s důvodem zamítne.',now);}
}
function close(s,r,reason,now) {
  const res=s.reservations.find(x=>x.id===r.reservationId);
  assert(r.status!=='ukonceno','Požadavek je již ukončen.');
  assert(res?.status!=='zapujceno'&&!res?.handedAt,'Předané nebo zapůjčené vybavení nelze ukončit stornem. Vrácení je navazující proces.');
  r.status='ukonceno';r.deadline=null;r.reason=reason;
  if(res) {res.status='ukonceno';res.reason=reason;res.closedAt=stamp(now);activeBlocks(s,res.id).forEach(b=>b.active=false);}
  s.offers.filter(o=>o.requestId===r.id&&o.status==='čeká').forEach(o=>o.status='zrušena');
  s.reviews.filter(v=>v.requestId===r.id&&v.status==='čeká').forEach(v=>v.status='zrušeno');
  message(s,r,'Ukončení',`${r.id}: ${reason}.`,now);
}
function expire(s,now) {
  const system={name:'Hlídač lhůt',role:'system'};
  for(const r of s.requests) {
    let reason=null;
    if(r.status!=='ukonceno'&&r.status!=='zapujceno'&&r.deadline&&now>=Date.parse(r.deadline)) reason=r.status==='doplneni'?'Nedoplněno do 48 hodin':'Vypršela lhůta pro odpověď';
    const res=s.reservations.find(x=>x.id===r.reservationId);
    if(!reason&&res&&!res.arrivedAt&&!res.handedAt&&!['ukonceno','zapujceno'].includes(res.status)&&now>=Date.parse(r.from)+HOUR) reason='Nevyzvednuto do 60 minut';
    if(reason) {const before=clone(r);close(s,r,reason,now);audit(s,system,'Ukončení po lhůtě',r.id,before,r,now);}
  }
}
export function balance(s,reservationId) {
  const rows=s.payments.filter(x=>x.reservationId===reservationId);
  return {rent:sumMoney(rows.filter(x=>x.kind==='půjčovné')),deposit:sumMoney(rows.filter(x=>x.kind==='kauce')),refund:sumMoney(rows.filter(x=>x.kind==='vratka')),net:rows.reduce((a,b)=>a+(b.kind==='vratka'?-cents(b.amount):cents(b.amount)),0)/100};
}
export function handoverErrors(s,r,res) {
  const e=[];
  if(!res.preparedAt) e.push('Sestava není připravena.');
  if(!currentItems(s,res.id).every(i=>i.condition!=='vadný'&&checked(s,r,res,i.id))) e.push('Chybí vyhovující kontrola aktuální sestavy.');
  if(!res.identity) e.push('Není ověřen doklad.');
  if(!s.documents.some(d=>d.reservationId===res.id&&d.type==='smlouva'&&d.version===r.version&&signedDocument(s,d))) e.push('Chybí uložený podepsaný dokument: smlouva.');
  if(!s.documents.some(d=>d.reservationId===res.id&&d.type==='protokol'&&d.version===r.version)) e.push('Chybí připravený předávací protokol.');
  const paid=balance(s,res.id);if(paid.rent<res.rent||paid.deposit<res.deposit||paid.refund>0) e.push('Půjčovné a kauce nejsou plně uhrazeny.');
  if(s.offers.some(o=>o.requestId===r.id&&o.status==='čeká')||s.reviews.some(v=>v.requestId===r.id&&v.status==='čeká')) e.push('Není dokončeno posouzení nebo přijetí nabídky.');
  return e;
}
export function issueErrors(s,r,res) {
  const e=handoverErrors(s,r,res);
  if(!res.handedAt||res.handedVersion!==r.version||!res.instructionsAt) e.push('Technik dosud nepotvrdil pokyny k použití a fyzické předání aktuální sestavy.');
  if(!s.documents.some(d=>d.reservationId===res.id&&d.type==='protokol'&&d.version===r.version&&signedDocument(s,d))) e.push('Chybí uložený podepsaný dokument: protokol.');
  return e;
}
function activeReservation(s,r) {
  const res=get(s.reservations,r.reservationId,'Rezervace');
  assert(!['ukonceno','zapujceno'].includes(res.status),'Tato operace není dostupná po ukončení nebo výdeji.');return res;
}
function makeOffer(s,r,ids,now,reviewId=null,from=r.from,to=r.to) {
  validSelection(s,ids);
  assert(!requestErrors({...r,from,to}).length,'Nejprve doplňte platné údaje a správný navrhovaný termín.');
  assert(ids.every(key=>available(s,key,from,to,r.reservationId)),'Navržené kusy nejsou dostupné v nabízeném termínu.',409);
  s.offers.filter(o=>o.requestId===r.id&&o.status==='čeká').forEach(o=>o.status='nahrazena');
  const deadline=reviewId?Math.min(now+48*HOUR,Date.parse(from)):now+48*HOUR;
  assert(deadline>now,'Nabídku nelze odeslat po sjednaném vyzvednutí.');
  const version=Math.max(r.version,...s.offers.filter(o=>o.requestId===r.id).map(o=>o.version))+1;
  const o={id:id(s,'NAB'),requestId:r.id,reservationId:r.reservationId,reviewId,version,items:[...ids],from,to,status:'čeká',sentAt:stamp(now),deadline:stamp(deadline),response:null};
  s.offers.push(o);r.status='nabidka';r.deadline=o.deadline;
  message(s,r,'Nabídka alternativy',`Nabídka verze ${version}: ${ids.join(', ')}. Termín ${from} až ${to}. Odpověď do ${o.deadline}.`,now,o.id);return o;
}
function mutate(s,a,name,p,now) {
  if(name==='tick') return {message:'Lhůty byly zkontrolovány.'};
  if(name==='create') {
    allowed(a,'recepce');assert(['telefon','elektronicky','osobne'].includes(p.channel),'Zvolte vstupní kanál.');
    const r={id:id(s,'POZ'),customer:{id:id(s,'ZAK'),name:String(p.name||'').slice(0,120),email:String(p.email||'').slice(0,200),phone:String(p.phone||'').slice(0,30)},channel:p.channel,from:p.from,to:p.to,composition:clone(p.composition||[]),version:1,status:'novy',createdAt:stamp(now),reservationId:null,deadline:null,errors:[]};
    s.requests.push(r);tryReserve(s,r,now);return {requestId:r.id,message:r.status==='potvrzeno'?'Požadavek a rezervace byly uloženy.':'Požadavek uložen. '+(r.errors.join(' ')||'Vyberte alternativu.')};
  }
  const r=p.requestId?get(s.requests,p.requestId,'Požadavek'):null;
  if(name==='update') {
    allowed(a,'recepce');assert(r.status==='doplneni','Doplnit lze pouze požadavek čekající na údaje.');
    Object.assign(r.customer,{name:String(p.name||'').slice(0,120),email:String(p.email||'').slice(0,200),phone:String(p.phone||'').slice(0,30)});
    Object.assign(r,{from:p.from,to:p.to,composition:clone(p.composition||[]),version:r.version+1});tryReserve(s,r,now);
    s.messages.filter(m=>m.requestId===r.id&&m.to==='kontakt chybí'&&m.status!=='odeslána').forEach(m=>m.to=recipient(r));
    return {requestId:r.id,message:'Údaje byly doplněny pod původním číslem.'};
  }
  if(name==='offer') {
    allowed(a,'recepce');assert(!r.reservationId&&['alternativa','nabidka'].includes(r.status),'Tato nabídka je určena nedostupnému požadavku bez rezervace.');
    return {offerId:makeOffer(s,r,p.items,now,null,p.from||r.from,p.to||r.to).id,message:'Nabídka sestavy a termínu byla uložena do fronty zpráv.'};
  }
  if(name==='respond') {
    allowed(a,'recepce');const o=get(s.offers,p.offerId,'Nabídka');assert(o.requestId===r.id,'Nabídka nepatří požadavku.');
    assert(r.status==='nabidka'&&o.status==='čeká'&&p.version===o.version&&r.deadline===o.deadline&&now<Date.parse(o.deadline),'Odpověď je pozdní nebo patří neaktuální verzi.',409);
    assert(typeof p.accept==='boolean','Zvolte přijetí nebo odmítnutí.');
    if(!p.accept) {o.status='odmítnuta';o.response={accepted:false,actor:a.name,actorId:a.id,time:stamp(now),version:o.version};close(s,r,'Zákazník odmítl nabídku',now);return {message:'Odmítnutí bylo zaznamenáno.'};}
    const old=s.reservations.find(x=>x.id===r.reservationId);
    r.composition=compositionFor(s,o.items);r.version=o.version;r.from=o.from;r.to=o.to;
    reserve(s,r,o.items,now,old);o.status='přijata';o.response={accepted:true,actor:a.name,actorId:a.id,time:stamp(now),version:o.version};return {message:'Souhlas zaznamenán, celá sestava byla rezervována.'};
  }
  if(name==='prepare') {
    allowed(a,'technik');const res=activeReservation(s,r);
    assert(['potvrzeno','priprava','pripraveno'].includes(r.status),'Nejprve dokončete nabídku či posouzení.');
    res.preparationRound=(res.preparationRound||0)+1;res.preparedAt=stamp(now);res.preparedBy=a.name;res.preparedById=a.id;res.status=r.status='priprava';return {message:'Příprava zaznamenána. Zkontrolujte všechny kusy.'};
  }
  if(name==='inspect') {
    allowed(a,'technik');const res=activeReservation(s,r);assert(['priprava','pripraveno'].includes(r.status)&&res.preparedAt,'Nejprve zahajte přípravu.');
    assert(activeBlocks(s,res.id).some(b=>b.itemId===p.itemId),'Kus není v této rezervaci.');
    assert(['vyhovující','vadný'].includes(p.result),'Zvolte výsledek kontroly.');
    const item=get(s.items,p.itemId,'Kus');assert(item.condition!=='vadný'||p.result==='vadný','Vadný kus nejprve vyměňte. Oprava není součástí tohoto procesu.');item.condition=p.result;
    s.inspections.push({id:id(s,'KON'),reservationId:res.id,itemId:item.id,version:r.version,round:res.preparationRound,author:a.name,authorId:a.id,time:stamp(now),result:p.result,note:String(p.note||'').slice(0,500)});
    const good=currentItems(s,res.id).every(i=>i.condition!=='vadný'&&checked(s,r,res,i.id));
    res.status=r.status=good?'pripraveno':'priprava';return {message:good?'Všechny kusy vyhovují. Sestava je připravena.':'Kontrola uložena.'};
  }
  if(name==='replace') {
    allowed(a,'technik');const res=activeReservation(s,r);assert(['priprava','pripraveno','potvrzeno','posouzeni','nabidka'].includes(r.status),'Výměnu proveďte při přípravě nebo návratu k hledání náhrady.');
    const old=get(s.items,p.oldItemId,'Původní kus'), replacement=get(s.items,p.newItemId,'Náhrada');
    assert(old.condition==='vadný'&&activeBlocks(s,res.id).some(b=>b.itemId===old.id),'Vyměnit lze vadný kus aktuální sestavy.');
    assert(old.type===replacement.type&&old.size===replacement.size,'Rovnocenná náhrada musí mít stejný typ i velikost.');
    const ids=currentItems(s,res.id).map(i=>i.id===old.id?replacement.id:i.id);r.version++;
    reserve(s,r,ids,now,res,true);
    s.offers.filter(o=>o.requestId===r.id&&o.status==='čeká').forEach(o=>o.status='nahrazena rovnocennou výměnou');
    s.reviews.filter(v=>v.requestId===r.id&&v.status==='čeká').forEach(v=>v.status='vyřešeno rovnocennou výměnou');
    return {message:'Blokace převedeny. Novou sestavu znovu připravte a zkontrolujte.'};
  }
  if(name==='review') {
    allowed(a,'technik');activeReservation(s,r);assert(['priprava','pripraveno','posouzeni','nabidka'].includes(r.status),'Žádost vytvořte při přípravě nebo novém posouzení nabídky.');
    const existing=s.reviews.find(v=>v.requestId===r.id&&v.status==='čeká');if(existing) return {reviewId:existing.id,message:'Žádost již existuje.'};
    assert(p.reason?.trim(),'Uveďte důvod posouzení.');
    assert(currentItems(s,r.reservationId).some(i=>i.condition==='vadný'),'Posouzení je určeno pro řešení vadné sestavy.');
    assert(!equivalentSelection(s,r),'Nejprve použijte dostupnou rovnocennou náhradu. Jinou sestavu posuzuje vedoucí až při její nedostupnosti.');
    s.offers.filter(o=>o.requestId===r.id&&o.status==='čeká').forEach(o=>o.status='vrácena k posouzení');r.deadline=null;
    const v={id:id(s,'POS'),requestId:r.id,reservationId:r.reservationId,reason:p.reason.trim().slice(0,500),submittedAt:stamp(now),submittedBy:a.name,submittedById:a.id,status:'čeká',decisions:[]};s.reviews.push(v);r.status='posouzeni';return {reviewId:v.id,message:'Žádost byla předána vedoucímu.'};
  }
  if(name==='decide') {
    allowed(a,'vedouci');activeReservation(s,r);const v=get(s.reviews,p.reviewId,'Posouzení');
    assert(v.requestId===r.id&&v.status==='čeká'&&r.status==='posouzeni','Posouzení již není otevřené.');
    assert(typeof p.approve==='boolean'&&p.reason?.trim(),'Rozhodnutí vyžaduje výsledek a důvod.');
    let offer=null;if(p.approve) offer=makeOffer(s,r,p.items,now,v.id);
    const decision={id:id(s,'ROZ'),version:v.decisions.length+1,approved:p.approve,items:p.approve?[...p.items]:[],reason:p.reason.trim().slice(0,500),author:a.name,authorId:a.id,time:stamp(now),offerId:offer?.id||null};
    v.decisions.push(decision);v.status=p.approve?'schváleno':'zamítnuto';
    if(!p.approve) close(s,r,'Vedoucí zamítl náhradu: '+decision.reason,now);
    return {message:p.approve?'Schváleno. Čeká se na souhlas zákazníka s konkrétní verzí.':'Zamítnutí uloženo.'};
  }
  if(name==='identity') {
    allowed(a,'recepce');const res=activeReservation(s,r);assert(!res.handedAt,'Po předání nelze přepsat kontrolu dokladu.');assert(typeof p.valid==='boolean','Zadejte výsledek kontroly dokladu.');res.identity=p.valid;res.identityAt=stamp(now);res.identityBy=a.name;res.identityById=a.id;res.arrivedAt ||= stamp(now);return {message:p.valid?'Příchod zákazníka a ověření dokladu byly zaznamenány.':'Příchod zaznamenán, doklad nevyhovuje. Výdej je zablokován.'};
  }
  if(name==='document') {
    allowed(a,'recepce');const res=activeReservation(s,r);assert(['smlouva','protokol'].includes(p.type),'Neplatný typ dokumentu.');
    assert(['potvrzeno','priprava','pripraveno'].includes(r.status),'Nejprve dokončete změnu sestavy.');
    let d=s.documents.find(d=>d.reservationId===res.id&&d.type===p.type&&d.version===r.version);
    if(!d) {d={id:id(s,'DOK'),reservationId:res.id,type:p.type,version:r.version,createdAt:stamp(now),signedAt:null,signedBy:null,snapshot:{requestId:r.id,reservationId:res.id,customer:clone(r.customer),from:r.from,to:r.to,items:currentItems(s,res.id).map(i=>({id:i.id,type:i.type,size:i.size})),rent:res.rent,deposit:res.deposit}};s.documents.push(d);}
    return {documentId:d.id,message:'Dokument aktuální verze je připraven k tisku.'};
  }
  if(name==='sign') {
    const res=activeReservation(s,r);const d=get(s.documents,p.documentId,'Dokument');allowed(a,d.type==='protokol'?'technik':'recepce');assert(d.reservationId===res.id&&d.version===r.version,'Dokument nepatří aktuální verzi sestavy.');assert(p.confirm===true,'Potvrďte fyzický podpis dokumentu.');
    if(d.type==='protokol') assert(res.handedAt&&res.handedVersion===r.version,'Podpis předávacího protokolu evidujte po fyzickém předání technikem.');
    assert(!signedDocument(s,d),'Podepsaný soubor je již uložen.');
    saveSignedFile(s,d,p.file,a,now);d.signedAt=stamp(now);d.signedBy=a.name;d.signedById=a.id;
    return {fileId:d.fileId,message:'Podepsaný soubor byl uložen k aktuální verzi dokumentu.'};
  }
  if(name==='payment') {
    allowed(a,'recepce');const res=get(s.reservations,r.reservationId,'Rezervace');assert(['půjčovné','kauce','vratka'].includes(p.kind),'Neplatný typ platby.');
    assert(typeof p.amount==='number'&&Number.isSafeInteger(cents(p.amount))&&p.amount>0&&Math.abs(p.amount*100-cents(p.amount))<0.000001,'Částka musí být kladná v Kč, nejvýše na dvě desetinná místa.');assert(['hotově','kartou','převodem'].includes(p.method),'Zvolte způsob platby.');
    if(p.kind==='vratka') {
      assert(res.status==='ukonceno','Vratku zde evidujte po ukončení rezervace.');const original=get(s.payments,p.originalId,'Původní platba');
      assert(original.reservationId===res.id&&original.kind!=='vratka','Vyberte příjem této rezervace.');
      const refunded=s.payments.filter(x=>x.originalId===original.id).reduce((a,b)=>a+cents(b.amount),0);assert(refunded+cents(p.amount)<=cents(original.amount),'Vratka převyšuje zbývající přijatou částku.');
    } else {
      assert(!['ukonceno','zapujceno'].includes(res.status),'Příjem lze evidovat před výdejem.');
    }
    const pay={id:id(s,'PLT'),reservationId:res.id,kind:p.kind,amount:p.amount,status:'provedena mimo aplikaci',method:p.method,originalId:p.kind==='vratka'?p.originalId:null,author:a.name,authorId:a.id,time:stamp(now)};s.payments.push(pay);return {paymentId:pay.id,message:'Provedená platba byla zaevidována.'};
  }
  if(name==='handover') {
    allowed(a,'technik');const res=activeReservation(s,r);assert(!res.handedAt,'Fyzické předání již bylo zaznamenáno.');const errors=handoverErrors(s,r,res);assert(!errors.length,errors.join(' '));assert(p.instructions===true&&p.handed===true,'Potvrďte předání pokynů k použití i fyzické předání sestavy.');
    assert(now>=Date.parse(r.from)&&now<Date.parse(r.to),'Předat lze pouze v rezervovaném intervalu od včetně, do vyjma. Pro dřívější předání nejprve sjednejte odpovídající termín.');
    Object.assign(res,{handedAt:stamp(now),handedBy:a.name,handedById:a.id,handedVersion:r.version,instructionsAt:stamp(now),instructionsBy:a.name,instructionsById:a.id,status:'predano'});r.status='predano';return {message:'Technik zaznamenal pokyny a předání. Nyní převezměte podepsaný protokol.'};
  }
  if(name==='issue') {
    allowed(a,'recepce');const res=activeReservation(s,r);const errors=issueErrors(s,r,res);assert(!errors.length,errors.join(' '));
    res.status=r.status='zapujceno';res.issuedAt=stamp(now);res.issuedBy=a.name;res.issuedById=a.id;message(s,r,'Zapůjčení',`Vybavení rezervace ${res.id} bylo předáno.`,now);return {message:'Zapůjčení bylo zapsáno. Blokace zůstávají zachovány.'};
  }
  if(name==='close') {
    allowed(a,'recepce');assert(p.reason?.trim(),'Ukončení vyžaduje konkrétní důvod.');close(s,r,p.reason.trim().slice(0,500),now);return {message:'Rezervace ukončena, uvolněny jen její blokace.'};
  }
  if(name==='send') {
    allowed(a,'recepce');const m=get(s.messages,p.messageId,'Zpráva');assert(m.status!=='odeslána','Zpráva již byla označena jako odeslaná.');
    assert(m.to!=='kontakt chybí','Zpráva nemá adresáta. Nejprve doplňte údaje.');
    assert(typeof p.fail==='boolean','Zvolte výsledek simulace.');m.attempts++;m.status=p.fail?'chyba':'odeslána';m.error=p.fail?'Simulované selhání e-mailové služby':null;m.sentAt=p.fail?null:stamp(now);m.simulated=true;
    return {message:p.fail?'Simulace chyby. Zprávu lze opakovat.':'Simulace odeslání dokončena.'};
  }
  assert(false,'Neznámá operace.',404);
}
export function execute(state,actor,name,payload={},now=Date.now(),key=null) {
  const base=clone(state);expire(base,now);
  const cacheKey=key?`${actor?.id||actor?.name}:${name}:${key}`:null;
  const cachePayload=JSON.stringify(name==='sign'&&payload.file?{...payload,file:{...payload.file,data:'[uloženo v příloze]'}}:payload);
  if(cacheKey&&base.keys[cacheKey]) {
    const cached=base.keys[cacheKey];
    if(cached.payload!==cachePayload||(name==='sign'&&base.attachments.find(f=>f.id===cached.result.fileId)?.data!==payload.file?.data)) return {state:base,error:{status:409,message:'Klíč opakování byl již použit pro jiné údaje.'}};
    return {state:base,result:clone(cached.result)};
  }
  const next=clone(base);
  try {
    assert(actor&&Object.hasOwn(roles,actor.role),'Vyžadováno přihlášení.',401);
    const result=mutate(next,actor,name,payload,now);
    if(name!=='tick') audit(next,actor,name,payload.requestId||result.requestId||next.messages.find(m=>m.id===payload.messageId)?.requestId||null,nextSnapshot(base,payload,result),nextSnapshot(next,payload,result),now,key);
    if(cacheKey&&name!=='tick') next.keys[cacheKey]={payload:cachePayload,result:clone(result)};
    return {state:next,result};
  } catch(e) { return {state:base,error:{status:e.status||400,message:e.message}}; }
}
function nextSnapshot(s,p,result) {
  const requestId=p.requestId||result.requestId||s.messages.find(m=>m.id===p.messageId)?.requestId;
  const request=s.requests.find(r=>r.id===requestId)||null, reservationId=request?.reservationId;
  return {request,reservations:s.reservations.filter(x=>x.requestId===requestId),blocks:s.blocks.filter(x=>x.reservationId===reservationId),items:currentItems(s,reservationId),inspections:s.inspections.filter(x=>x.reservationId===reservationId),offers:s.offers.filter(x=>x.requestId===requestId),reviews:s.reviews.filter(x=>x.requestId===requestId),documents:s.documents.filter(x=>x.reservationId===reservationId),payments:s.payments.filter(x=>x.reservationId===reservationId),messages:s.messages.filter(x=>x.requestId===requestId)};
}
