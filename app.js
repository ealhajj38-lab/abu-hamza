/* أبو حمزة - نظام الإدارة والحسابات */
const DB='abu_hamza_db', VER=10; // v54: الخصومات وصفحة الطلبات

const stores=[
  'customers','suppliers','products','sales','purchases',
  'receipts','payments','expenses','settings','employees','cashAccounts','cashTransfers','salesReturns','purchaseReturns','cashCustomers','journals','orders'
];

const currencies=[
  ['SAR','ريال سعودي']
];

let db,page='dashboard';
let syncRunning=false, syncTimer=null;

/* تسجيل الدخول عبر Supabase: اسم 001 مرتبط ببريد الحساب دون تخزين كلمة المرور */
let supabaseClient=null;
let authReady=false;
function setAuthMessage(message){const el=document.getElementById('loginMessage');if(el)el.textContent=message||'';}
function showAuthGate(show){
  const gate=document.getElementById('authGate');
  if(gate)gate.hidden=!show;
  document.body.classList.toggle('auth-locked',!!show);
}
async function initializeAuthentication(){
  const cfg=window.ABU_HAMZA_CONFIG;
  if(!cfg||!window.supabase?.createClient){
    showAuthGate(true);setAuthMessage('تعذر تحميل خدمة تسجيل الدخول. اتصل بالإنترنت ثم أعد تحميل الصفحة.');return false;
  }
  supabaseClient=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
  const {data,error}=await supabaseClient.auth.getSession();
  if(error){console.warn('Auth session check:',error);}
  if(data?.session){showAuthGate(false);authReady=true;return true;}
  showAuthGate(true);
  const form=document.getElementById('loginForm');
  if(form&&!form.dataset.bound){
    form.dataset.bound='1';
    form.addEventListener('submit',async event=>{
      event.preventDefault();setAuthMessage('جارٍ التحقق...');
      const username=document.getElementById('loginUsername').value.trim();
      const password=document.getElementById('loginPassword').value;
      if(username!==cfg.LOGIN_USERNAME){setAuthMessage('اسم المستخدم غير صحيح');return;}
      const {data:loginData,error:loginError}=await supabaseClient.auth.signInWithPassword({email:cfg.LOGIN_EMAIL,password});
      if(loginError||!loginData?.session){setAuthMessage(loginError?.message==='Email not confirmed'?'يجب تأكيد البريد الإلكتروني للمستخدم من لوحة Supabase.':'تعذر تسجيل الدخول. تحقق من كلمة المرور وتأكيد البريد الإلكتروني.');return;}
      authReady=true;showAuthGate(false);setAuthMessage('');await render();scheduleCloudSync();
    });
  }
  return false;
}


const $=s=>document.querySelector(s);
const num=v=>Number(v)||0;
const today=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[c]));

const curName=c=>currencies.find(x=>x[0]===c)?.[1]||c;

const moneyNumber=n=>new Intl.NumberFormat('en-US',{
  maximumFractionDigits:2
}).format(num(n));
// المبالغ العادية تعرض رقمًا فقط دون تكرار اسم العملة في كل صنف أو حركة.
const money=(n,c)=>moneyNumber(n);
// نعرض رمز العملة فقط في مواضع الأرصدة المهمة.
const moneyWithCurrency=(n,c)=>moneyNumber(n)+' '+(c||'SAR');

// توحيد الأرقام الظاهرة إلى الأرقام الإنجليزية مع بقاء النص والواجهة بالعربية.
const westernDigits=value=>String(value??'').replace(/[٠-٩۰-۹]/g,ch=>
  String('٠١٢٣٤٥٦٧٨٩'.indexOf(ch)>=0?'٠١٢٣٤٥٦٧٨٩'.indexOf(ch):'۰۱۲۳۴۵۶۷۸۹'.indexOf(ch))
);
function normalizeVisibleDigits(root=document){
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  const nodes=[]; while(walker.nextNode())nodes.push(walker.currentNode);
  nodes.forEach(node=>{const next=westernDigits(node.nodeValue);if(next!==node.nodeValue)node.nodeValue=next;});
  root.querySelectorAll?.('input,textarea,[data-number]').forEach(el=>{
    if(el.value)el.value=westernDigits(el.value);
    ['value','placeholder'].forEach(attr=>{if(el.hasAttribute(attr))el.setAttribute(attr,westernDigits(el.getAttribute(attr)));});
  });
}
// لا نستخدم MutationObserver هنا: إعادة فحص المستند مع كل تغيير DOM قد تسبب استدعاءات متداخلة.
// تتم معالجة الأرقام بعد render() وعند إدخال المستخدم فقط.

// تحويل الأرقام العربية فور الكتابة، قبل تنفيذ حسابات الحقول.
document.addEventListener('input',event=>{
  const el=event.target;
  if((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.type!=='file'){ 
    const start=el.selectionStart, end=el.selectionEnd;
    const next=westernDigits(el.value);
    if(next!==el.value){
      el.value=next;
      try{el.setSelectionRange(start,end);}catch(_e){}
    }
  }
},true);

/* فتح قاعدة البيانات مع المحافظة على البيانات القديمة */
function openDB(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(DB,VER);

    request.onupgradeneeded=()=>{
      const database=request.result;

      stores.forEach(name=>{
        if(!database.objectStoreNames.contains(name)){
          database.createObjectStore(name,{keyPath:'id',autoIncrement:true});
        }
      });
      if(!database.objectStoreNames.contains('syncMap')) database.createObjectStore('syncMap',{keyPath:'key'});
      if(!database.objectStoreNames.contains('syncQueue')) database.createObjectStore('syncQueue',{keyPath:'uid'});
    };

    request.onsuccess=()=>{
      const database=request.result;
      database.onversionchange=()=>database.close();
      resolve(database);
    };
    request.onerror=()=>reject(request.error);
  });
}

function newestFirst(records){
  return [...(records||[])].sort((a,b)=>{
    const ad=String(a.date||a.supplierInvoiceDate||a.createdAt||'');
    const bd=String(b.date||b.supplierInvoiceDate||b.createdAt||'');
    return bd.localeCompare(ad,undefined,{numeric:true}) || Number(b.id||0)-Number(a.id||0);
  });
}

function all(store){
  return new Promise((resolve,reject)=>{
    const request=db.transaction(store).objectStore(store).getAll();
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}

function rawStorePut(store,data){
  return new Promise((resolve,reject)=>{const req=db.transaction(store,'readwrite').objectStore(store).put(data);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
}
function rawStoreAdd(store,data){
  return new Promise((resolve,reject)=>{const req=db.transaction(store,'readwrite').objectStore(store).add(data);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
}
function rawStoreDelete(store,id){
  return new Promise((resolve,reject)=>{const req=db.transaction(store,'readwrite').objectStore(store).delete(Number(id));req.onsuccess=()=>resolve();req.onerror=()=>reject(req.error);});
}
function getSyncMap(store,id){return new Promise((resolve,reject)=>{const req=db.transaction('syncMap').objectStore('syncMap').get(`${store}:${id}`);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
function saveSyncMap(store,id,uid,lastSyncedAt=null){return new Promise((resolve,reject)=>{const req=db.transaction('syncMap','readwrite').objectStore('syncMap').put({key:`${store}:${id}`,storeName:store,localId:Number(id),uid,lastSyncedAt});req.onsuccess=()=>resolve();req.onerror=()=>reject(req.error);});}
function queueSyncChange(store,id,data,deleted=false,uid=null){
  if(!stores.includes(store))return Promise.resolve();
  return (async()=>{
    const map=await getSyncMap(store,id); uid=uid||map?.uid||crypto.randomUUID();
    if(!map)await saveSyncMap(store,id,uid);
    const entry={uid,storeName:store,localId:Number(id),data:deleted?null:structuredClone(data),deleted,updatedAt:new Date().toISOString()};
    await new Promise((resolve,reject)=>{const req=db.transaction('syncQueue','readwrite').objectStore('syncQueue').put(entry);req.onsuccess=()=>resolve();req.onerror=()=>reject(req.error);});
  })();
}
function add(store,data){
  return rawStoreAdd(store,data).then(async id=>{await queueSyncChange(store,id,{...data,id});scheduleCloudSync();return id;});
}
function put(store,data){
  return rawStorePut(store,data).then(async id=>{await queueSyncChange(store,id,data);scheduleCloudSync();return id;});
}
function del(store,id){
  return (async()=>{let uid=null;try{uid=(await getSyncMap(store,id))?.uid||null;}catch(_e){};await rawStoreDelete(store,id);if(uid||stores.includes(store))await queueSyncChange(store,id,null,true,uid);scheduleCloudSync();})();
}
function syncStatus(message,kind=''){
  const el=document.getElementById('connection');if(!el)return;
  el.textContent=message;el.classList.toggle('online',kind==='online');el.classList.toggle('offline',kind==='offline');
}
function scheduleCloudSync(){if(syncTimer)clearTimeout(syncTimer);syncTimer=setTimeout(()=>runCloudSync().catch(e=>{console.warn('Cloud sync:',e);syncStatus('● تعذرت المزامنة','offline');}),1200);}
async function syncQueueRows(){return new Promise((resolve,reject)=>{const req=db.transaction('syncQueue').objectStore('syncQueue').getAll();req.onsuccess=()=>resolve(req.result||[]);req.onerror=()=>reject(req.error);});}
async function removeQueued(uid){return new Promise((resolve,reject)=>{const req=db.transaction('syncQueue','readwrite').objectStore('syncQueue').delete(uid);req.onsuccess=()=>resolve();req.onerror=()=>reject(req.error);});}
async function runCloudSync(){
  if(syncRunning||!navigator.onLine||!supabaseClient||!authReady||!db)return;
  syncRunning=true;syncStatus('● جارٍ مزامنة البيانات...');
  try{
    const {data:{session}}=await supabaseClient.auth.getSession();if(!session?.user?.id)return;
    const userId=session.user.id;
    // Ensure every pre-existing local record receives a stable cloud identity exactly once.
    for(const store of stores){
      const records=await all(store);
      for(const record of records){if(record?.id==null)continue;const map=await getSyncMap(store,record.id);if(!map)await queueSyncChange(store,record.id,record);}
    }
    // Push pending local changes; retain queue entries unless Supabase confirms success.
    const pending=await syncQueueRows();
    for(const item of pending){
      const row={user_id:userId,store_name:item.storeName,record_id:item.uid,data:item.deleted?{__deleted:true}:item.data,updated_at:item.updatedAt};
      const {error}=await supabaseClient.from('app_records').upsert(row,{onConflict:'user_id,store_name,record_id'});
      if(error)throw error;
      const known=await getSyncMap(item.storeName,item.localId);
      if(known)await saveSyncMap(item.storeName,item.localId,item.uid,item.updatedAt);
      await removeQueued(item.uid);
    }
    // Pull cloud rows and merge by stable uid. Never overwrite a record with a local pending change.
    let from=0;const pageSize=500;let remote=[];
    while(true){const {data,error}=await supabaseClient.from('app_records').select('store_name,record_id,data,updated_at').eq('user_id',userId).order('updated_at',{ascending:true}).range(from,from+pageSize-1);if(error)throw error;remote=remote.concat(data||[]);if(!data||data.length<pageSize)break;from+=pageSize;}
    const pendingNow=new Set((await syncQueueRows()).map(x=>x.uid));
    for(const row of remote){
      if(!stores.includes(row.store_name)||!row.record_id||pendingNow.has(row.record_id))continue;
      const map=await findMapByUid(row.store_name,row.record_id);
      // Deletions are authoritative tombstones: apply them before timestamp
      // comparison so clock skew or a previously newer local sync marker
      // cannot leave a deleted record visible on another device.
      if(row.data?.__deleted){
        if(map){
          await rawStoreDelete(row.store_name,map.localId);
          await saveSyncMap(row.store_name,map.localId,row.record_id,row.updated_at||map.lastSyncedAt||null);
        }
        continue;
      }
      if(map && map.lastSyncedAt && row.updated_at && new Date(row.updated_at)<=new Date(map.lastSyncedAt))continue;
      if(!row.data||typeof row.data!=='object')continue;
      if(map){await rawStorePut(row.store_name,{...row.data,id:map.localId});await saveSyncMap(row.store_name,map.localId,row.record_id,row.updated_at||null);}
      else{const {id:remoteLocalId,...remoteData}=row.data;const newId=await rawStoreAdd(row.store_name,remoteData);await saveSyncMap(row.store_name,newId,row.record_id,row.updated_at||null);}
    }
    syncStatus('● تمت المزامنة','online');
  }catch(error){console.error('Cloud sync failed:',error);syncStatus('● المزامنة معلّقة','offline');throw error;}
  finally{syncRunning=false;}
}
async function findMapByUid(store,uid){
  const rows=await new Promise((resolve,reject)=>{const req=db.transaction('syncMap').objectStore('syncMap').getAll();req.onsuccess=()=>resolve(req.result||[]);req.onerror=()=>reject(req.error);});
  return rows.find(x=>x.storeName===store&&x.uid===uid)||null;
}

function toast(message){
  const element=$('#toast');
  if(!element)return;

  element.textContent=message;
  element.classList.add('show');

  setTimeout(()=>element.classList.remove('show'),2400);
}

function nav(target){
  page=target;

  document.querySelectorAll('.nav').forEach(button=>{
    button.classList.toggle('active',button.dataset.page===target);
  });

  render();
}

document.querySelectorAll('.nav').forEach(button=>{
  button.addEventListener('click',()=>nav(button.dataset.page));
});

function head(title,buttonText='',action=''){
  return `
    <div class="section-head">
      <h2>${title}</h2>
      ${buttonText
        ? `<button class="btn" onclick="${action}">${buttonText}</button>`
        : ''}
    </div>
  `;
}

function table(headers,rows){
  return `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>${headers.map(x=>`<th>${x}</th>`).join('')}</tr>
        </thead>
        <tbody>
          ${rows||`<tr><td class="empty" colspan="${headers.length}">لا توجد بيانات</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

function modal(title,html,save){
  $('#modalTitle').textContent=title;
  $('#modalBody').innerHTML=html;
  $('#modal').classList.remove('hidden');

  $('#closeModal').onclick=()=>{
    $('#modal').classList.add('hidden');
  };

  const form=$('#modalBody').querySelector('form');

  if(form){
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      // منع النقر المزدوج/تكرار submit على الهواتف قبل اكتمال IndexedDB.
      if(form.dataset.submitting==='1')return;
      form.dataset.submitting='1';
      const submitButtons=[...form.querySelectorAll('button[type=submit],input[type=submit]')];
      submitButtons.forEach(button=>{button.disabled=true;button.dataset.originalText=button.textContent||'';});
      try{
        await save(new FormData(form),form,event.submitter);
        $('#modal').classList.add('hidden');
        await render();
        toast('تم الحفظ بنجاح');
      }catch(error){
        form.dataset.submitting='0';
        submitButtons.forEach(button=>{button.disabled=false;});
        alert(error.message||'تعذر الحفظ');
      }
    });
  }
}

const opts=items=>items.map(item=>
  `<option value="${esc(item[0])}">${esc(item[1])}</option>`
).join('');

const field=(label,name,type='text',value='',required=false)=>`
  <div class="field">
    <label>${label}</label>
    <input
      name="${name}"
      type="${type==='number'?'text':type}"
      lang="en"
      dir="${type==='number'||type==='date'?'ltr':'auto'}"
      value="${esc(value)}"
      ${required?'required':''}
      ${type==='number'?'inputmode="decimal" data-number autocomplete="off" step="any"':''}
    >
  </div>
`;

const sel=(label,name,items)=>`
  <div class="field">
    <label>${label}</label>
    <select name="${name}" required>
      ${opts(items)}
    </select>
  </div>
`;

/* إعدادات النظام */
async function getSettings(){
  const settings=await all('settings');

  return settings.find(x=>x.key==='main')||{
    taxEnabled:false,
    taxRate:15,
    taxMode:'inclusive'
  };
}

async function saveSettings(data){
  const settings=await all('settings');
  const old=settings.find(x=>x.key==='main');
  let result;
  if(old){
    result=await put('settings',{...old,...data,key:'main'});
  }else{
    result=await add('settings',{...data,key:'main'});
  }

  // إعدادات المؤسسة جزء من المزامنة السحابية مثل بقية السجلات:
  // يشمل ذلك سياسة الإرجاع وصورة أسفل الفاتورة والشعار بصيغتها المحفوظة.
  // نفّذ محاولة فورية بعد الحفظ، مع إبقاء إعادة المحاولة المجدولة عند تعذر الاتصال.
  scheduleCloudSync();
  if(navigator.onLine && authReady && supabaseClient && !syncRunning){
    try { await runCloudSync(); }
    catch(error){ console.warn('Settings cloud sync will retry:',error); }
  }
  return result;
}

async function organizationPrintHeader(){
  const settings=await getSettings();
  return `
    <div class="org-header">
      ${settings.logo?`<img class="org-logo" src="${settings.logo}" alt="شعار المؤسسة">`:''}
      <div class="org-details">
        ${settings.orgName?`<h2>${esc(settings.orgName)}</h2>`:''}
        ${settings.commercialNo?`<div>السجل التجاري: ${esc(westernDigits(settings.commercialNo))}</div>`:''}
        ${settings.taxNo?`<div>الرقم الضريبي: ${esc(westernDigits(settings.taxNo))}</div>`:''}
        ${settings.orgAddress?`<div>العنوان: ${esc(westernDigits(settings.orgAddress))}</div>`:''}
      </div>
    </div>`;
}

function printBaseStyles(extra=''){
  return `<style>
    *{box-sizing:border-box}body{font-family:Arial,Tahoma,sans-serif;color:#171717;direction:rtl;margin:0;padding:18px;font-size:13px}
    .org-header{display:flex;align-items:center;justify-content:center;gap:12px;text-align:center;border-bottom:1px solid #777;padding-bottom:10px;margin-bottom:12px}
    .org-logo{width:100%;max-width:100%;max-height:150px;height:auto;object-fit:contain;display:block;margin:0 auto 8px}.org-details h2{margin:0 0 5px;font-size:18px}.org-details div{margin:2px 0}
    h1,h2,h3{text-align:center}table{width:100%;border-collapse:collapse;margin:12px 0}th,td{border:1px solid #777;padding:6px;text-align:center}th{background:#eee}.invoice-items th,.invoice-items td{border:1.5px solid #333!important}
    .summary{border:1px solid #777;padding:9px;margin-top:12px}.muted{color:#555}.center{text-align:center}
    .decorative-barcode-wrap{width:100%;margin:10px 0 0;page-break-inside:avoid}
    .decorative-barcode{display:block;width:100%;height:18mm;max-width:100%}
    .invoice-footer-image{display:block!important;width:100%!important;min-width:100%;max-width:100%!important;height:35mm!important;max-height:none!important;object-fit:fill!important;margin:8px 0 0;padding:0;page-break-inside:avoid}
    @media print{button{display:none!important}body{padding:0}}
    ${extra}
  </style>`;
}

function decorativeInvoiceBarcodeSvg(){
  // زخرفة ثابتة لا تتغير بين الفواتير، وليست رمزاً قابلاً للمسح.
  const widths=[3,1,2,1,1,3,1,2,2,1,3,1,1,2,1,3,2,1,1,2,3,1,2,1,1,3,2,1,3,1,1,2,2,1,3,1,2,1,1,3,1,2,3,1,1,2,1,3,2,1,1,3,1,2,2,1,3,1,2,1,1,3,2,1,1,2,3,1,2,1,3,1,1,2,2,1,3,1,2,1,1,3,2,1,3,1,1,2,1,3,2,1,1,2,3,1,2,1,1,3,2,1,3,1,1,2,2,1,3,1,2,1,1,3,1,2,3,1,1,2,1,3,2,1,1,3,1,2,2,1,3,1,2,1,1,3,2,1,1,2,3,1,2,1,3,1,1,2,2,1,3,1,2,1,1,3,2,1,3,1,1,2,1,3,2,1,1,2,3,1,2,1,1,3,2,1,3,1,1,2,2,1,3,1,2,1,1,3,1,2,3,1,1,2,1,3,2,1,1,3,1,2,2,1,3,1,2,1,1,3,2,1];
  let x=8;const bars=[];
  for(let i=0;i<widths.length;i++){const w=widths[i];if(i%2===0){bars.push(`<rect x="${x}" y="0" width="${w}" height="28"/>`);bars.push(`<rect x="${x}" y="40" width="${w}" height="28"/>`);}x+=w+1;}
  return `<svg class="decorative-barcode" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 68" preserveAspectRatio="none" aria-hidden="true"><g fill="#111">${bars.join('')}</g></svg>`;
}

function code39Svg(value){
  const alphabet={
    '0':'nnnwwnwnn','1':'wnnwnnnnw','2':'nnwwnnnnw','3':'wnwwnnnnn','4':'nnnwwnnnw','5':'wnnwwnnnn','6':'nnwwwnnnn','7':'nnnwnnwnw','8':'wnnwnnwnn','9':'nnwwnnwnn',
    '-':'nwnnnwnnw','$':'nwnwnwnnn','%':'nnnwnwnwn',' ':'nwnnwnwnn','.':'wnnwnwnnn','/':'nwnwnnnwn','+':'nwnnnnwnw'
  };
  const text=String(value??'').replace(/[^0-9.\-+/$% ]/g,'').slice(0,24)||'0';
  const full='*'+text+'*';let x=4;const bars=[];
  for(const ch of full){const pattern=ch==='*'?'nwnnwnwnn':alphabet[ch]||alphabet['0'];
    for(let i=0;i<pattern.length;i++){const width=pattern[i]==='w'?3:1;if(i%2===0)bars.push(`<rect x="${x}" y="0" width="${width}" height="42"/>`);x+=width;}x+=1;
  }
  return `<svg class="barcode" xmlns="http://www.w3.org/2000/svg" width="${x+4}" height="56" viewBox="0 0 ${x+4} 56" role="img" aria-label="${esc(text)}"><g fill="#000">${bars.join('')}</g><text x="${(x+4)/2}" y="53" font-size="10" text-anchor="middle">${esc(text)}</text></svg>`;
}

/* الحسابات المالية */
async function getCashAccounts(){
  return all('cashAccounts');
}

async function cashAccountOptions(currency=null){
  const accounts=await getCashAccounts();

  return accounts
    .filter(account=>!currency||account.currency===currency)
    .map(account=>[
      account.id,
      `${account.name} - ${curName(account.currency)}`
    ]);
}

/*
  حساب رصيد الصندوق أو البنك من الحركات.
  لا نخزن الرصيد داخل الحساب حتى لا يتكرر
  احتساب الحركة عند تعديل أو حذف المستند.
*/
async function computeCashBalances(){
  const [
    accounts,sales,receipts,payments,expenses,transfers,salesReturns,purchaseReturns,journals
  ]=await Promise.all([
    all('cashAccounts'),
    all('sales'),
    all('receipts'),
    all('payments'),
    all('expenses'),
    all('cashTransfers'),all('salesReturns'),all('purchaseReturns'),all('journals')
  ]);

  return accounts.map(account=>{
    let balance=num(account.openingBalance);

    sales.forEach(invoice=>{
      if(invoice.currency!==account.currency)return;

      (invoice.payments||[]).forEach(payment=>{
        if(Number(payment.accountId)===account.id){
          balance+=num(payment.amount);
        }
      });
    });

    receipts.forEach(record=>{
      if(
        record.currency===account.currency &&
        Number(record.accountId)===account.id
      ){
        balance+=num(record.amount);
      }
    });

    payments.forEach(record=>{
      if(
        record.currency===account.currency &&
        Number(record.accountId)===account.id
      ){
        balance-=num(record.amount);
      }
    });

    expenses.forEach(record=>{
      if(record.currency===account.currency && Number(record.accountId)===Number(account.id)) balance-=num(record.amount);
    });
    // النقد المرتجع يؤثر في الحساب المالي المختار فقط، ولا يؤثر على حساب الطرف.
    salesReturns.forEach(record=>{
      const amount=num(record.cashAmount)||((record.settlement==='cash')?num(record.total):0);
      if(record.settlement==='cash' && record.currency===account.currency && Number(record.accountId)===Number(account.id)) balance-=amount;
    });
    purchaseReturns.forEach(record=>{
      const amount=num(record.cashAmount)||((record.settlement==='cash')?num(record.total):0);
      if(record.settlement==='cash' && record.currency===account.currency && Number(record.accountId)===Number(account.id)) balance+=amount;
    });

    transfers.forEach(record=>{
      if(record.currency!==account.currency)return;
      if(Number(record.fromAccountId)===Number(account.id))balance-=num(record.amount);
      if(Number(record.toAccountId)===Number(account.id))balance+=num(record.amount);
    });
    journals.forEach(record=>{if(record.currency!==account.currency)return;if(record.debitType==='cash'&&Number(record.debitId)===Number(account.id))balance+=num(record.amount);if(record.creditType==='cash'&&Number(record.creditId)===Number(account.id))balance-=num(record.amount);});

    return {...account,balance};
  });
}

/* حساب المبلغ المدفوع والمتبقي في فاتورة البيع */
function invoicePaid(invoice){
  return (invoice.payments||[]).reduce(
    (sum,payment)=>sum+num(payment.amount),0
  );
}

function invoiceRemaining(invoice){
  return Math.max(0,num(invoice.total)-invoicePaid(invoice));
}

/* لوحة التحكم والصفحات */
async function render(){
  const root=$('#page');

  if(page==='dashboard'){
    const [
      customers,suppliers,products,sales,purchases,cashBalances
    ]=await Promise.all([
      all('customers'),
      all('suppliers'),
      all('products'),
      all('sales'),
      all('purchases'),
      computeCashBalances()
    ]);

    root.innerHTML=`
      <div class="cards">
        <div class="card"><small>العملاء</small><strong>${customers.length}</strong></div>
        <div class="card"><small>الموردون</small><strong>${suppliers.length}</strong></div>
        <div class="card"><small>الأصناف</small><strong>${products.length}</strong></div>
        <div class="card"><small>الفواتير</small><strong>${sales.length+purchases.length}</strong></div>
      </div>

      <div class="panel">
        <h2>مرحباً بك في أبو حمزة</h2>
        <p>إدارة المبيعات والمشتريات والمخزون والحسابات في مكان واحد.</p>

        <div class="quick">
          <button onclick="nav('purchases')">فاتورة شراء</button>
          <button onclick="nav('sales')">فاتورة بيع</button>
          <button onclick="nav('accounts')">كشف حساب</button>
          <button onclick="nav('inventory')">المخزون</button>
          <button onclick="nav('cash')">الصناديق والبنوك</button>
        </div>
      </div>

      <div class="panel">
        <h3>أرصدة الصناديق والبنوك</h3>
        ${table(
          ['الحساب','النوع','العملة','الرصيد'],
          cashBalances.map(account=>`
            <tr>
              <td>${esc(account.name)}</td>
              <td>${esc(account.type)}</td>
              <td>${account.currency}</td>
              <td><b>${moneyWithCurrency(account.balance,account.currency)}</b></td>
            </tr>
          `).join('')
        )}
      </div>

      <p class="hint">
        هذه نسخة محلية تجريبية تعمل على هذا الجهاز والمتصفح.
      </p>
    `;

  }else if(['customers','suppliers','employees'].includes(page)){
    const people=await all(page);

    const title={
      customers:'العملاء',
      suppliers:'الموردون',
      employees:'الموظفون'
    }[page];

    root.innerHTML=
      head(title,'＋ إضافة',`personForm('${page}')`)+
      table(
        ['الرقم','الاسم','الجوال','إجراءات'],
        people.map(person=>`
          <tr>
            <td>${person.id}</td>
            <td>${esc(person.name)}</td>
            <td>${esc(person.phone||'—')}</td>
            <td>
              <button class="btn light"
                onclick="accountFor('${page}',${person.id})">
                كشف الحساب
              </button>

              <button class="btn light"
                onclick="personForm('${page}',${person.id})">
                تعديل
              </button>

              <button class="btn danger"
                onclick="removePerson('${page}',${person.id})">
                حذف
              </button>
            </td>
          </tr>
        `).join('')
      );

  }else if(page==='inventory'){
    const products=await all('products');

    root.innerHTML=
      head('المخزون')+
      `
        <div class="inventory-actions">
          <button class="btn" onclick="productForm()">＋ إضافة صنف</button>
          <button class="btn light" onclick="openInventoryImport()">⇧ استيراد من Excel</button>
        </div>
        <div class="field">
          <label>البحث برقم الصنف أو اسمه</label>
          <input id="productSearch" placeholder="اكتب رقم الصنف أو الاسم">
        </div>

        <div id="productTable">${productTable(products)}</div>
      `;

    $('#productSearch').oninput=event=>{
      const query=event.target.value.trim().toLowerCase();

      const filtered=products.filter(product=>
        (`${product.code||''} ${product.name}`)
          .toLowerCase().includes(query)
      );

      $('#productTable').innerHTML=productTable(filtered);
    };

  }else if(['sales','purchases'].includes(page)){
    const invoices=newestFirst(await all(page));

    root.innerHTML=
      head(
        page==='sales'?'فواتير المبيعات':'فواتير المشتريات',
        '＋ إنشاء فاتورة',
        `invoiceForm('${page}')`
      )+
      `
        <div class="form-grid invoice-filters">
          <div class="field">
            <label>البحث برقم الفاتورة</label>
            <input id="filterInvoiceNumber" inputmode="numeric" placeholder="رقم الفاتورة">
          </div>
          <div class="field">
            <label>البحث باسم العميل / المورد</label>
            <input id="filterPartyName" placeholder="اسم الطرف">
          </div>
          <div class="field">
            <label>البحث برقم الصنف</label>
            <input id="filterProductCode" placeholder="كود الصنف">
          </div>
          <div class="field">
            <label>البحث بالتاريخ</label>
            <input id="filterInvoiceDate" type="date">
          </div>
        </div>

        <div id="invoiceTable">${invoiceTable(page,invoices)}</div>
      `;

    const filterInvoices=()=>{
      const number=$('#filterInvoiceNumber').value.trim().toLowerCase();
      const party=$('#filterPartyName').value.trim().toLowerCase();
      const code=$('#filterProductCode').value.trim().toLowerCase();
      const date=$('#filterInvoiceDate').value;

      const filtered=invoices.filter(invoice=>{
        const invoiceDate=String(invoice.date||'').slice(0,10);
        const parsedDate=invoice.date ? new Date(invoice.date) : null;
        const normalizedDate=parsedDate && !Number.isNaN(parsedDate.getTime())
          ? `${parsedDate.getFullYear()}-${String(parsedDate.getMonth()+1).padStart(2,'0')}-${String(parsedDate.getDate()).padStart(2,'0')}`
          : invoiceDate;
        return (!number || String(invoice.id).toLowerCase().includes(number)) &&
          (!party || String(invoice.partyName||'').toLowerCase().includes(party)) &&
          (!code || (invoice.lines||[]).some(line=>String(line.code||'').toLowerCase().includes(code))) &&
          (!date || invoiceDate===date || normalizedDate===date);
      });
      $('#invoiceTable').innerHTML=invoiceTable(page,filtered);
    };
    ['#filterInvoiceNumber','#filterPartyName','#filterProductCode'].forEach(selector=>$(selector).oninput=filterInvoices);
    $('#filterInvoiceDate').onchange=filterInvoices;

  }else if(['salesReturns','purchaseReturns'].includes(page)){
    const returns=newestFirst(await all(page));
    const drawReturns=(rows)=>table(['رقم المردود','الفاتورة الأصلية','التاريخ','الطرف','الأصناف المرتجعة','الإجمالي','الإجراءات'],rows.map(r=>`<tr><td>${r.id}</td><td>#${r.originalInvoiceId}</td><td>${r.date}</td><td>${esc(r.partyName)}</td><td>${(r.lines||[]).map(x=>`${esc(x.name)} × ${x.qty}`).join('، ')}</td><td>${money(r.total,r.currency)}</td><td><button class="btn light" onclick="printDoc('${page}',${r.id})">طباعة</button> <button class="btn light" onclick="editReturn('${page}',${r.id})">تعديل</button> <button class="btn danger" onclick="removeReturn('${page}',${r.id})">حذف</button></td></tr>`).join(''));
    root.innerHTML=head(page==='salesReturns'?'مردود المبيعات':'مردود المشتريات')+`<div class="field"><label>الاستعلام عن المردودات برقم المردود أو الفاتورة أو الطرف أو الصنف</label><input id="returnSearch" placeholder="اكتب للبحث"></div><div id="returnTable">${drawReturns(returns)}</div>`;
    $('#returnSearch').oninput=e=>{const q=e.target.value.toLowerCase();$('#returnTable').innerHTML=drawReturns(returns.filter(r=>(`${r.id} ${r.originalInvoiceId} ${r.partyName} ${(r.lines||[]).map(x=>x.name+' '+x.code).join(' ')}`).toLowerCase().includes(q)));};
  }else if(page==='itemMovements'){
    const [sales,purchases,products,salesReturns,purchaseReturns]=await Promise.all([all('sales'),all('purchases'),all('products'),all('salesReturns'),all('purchaseReturns')]);
    const rows=[]; for(const inv of purchases)for(const l of inv.lines||[])rows.push({type:'شراء',date:inv.supplierInvoiceDate||inv.date,invoice:inv.supplierInvoiceNo||inv.id,party:inv.partyName,code:l.code,name:l.name,qty:l.qty,price:l.price}); for(const inv of sales)for(const l of inv.lines||[])rows.push({type:'بيع',date:inv.date,invoice:inv.id,party:inv.partyName,code:l.code,name:l.name,qty:l.qty,price:l.price}); for(const inv of purchases){} for(const r of purchaseReturns)for(const l of r.lines||[])rows.push({type:'مردود شراء',date:r.date,invoice:r.originalInvoiceId,party:r.partyName,code:l.code,name:l.name,qty:-num(l.qty),price:l.price}); for(const r of salesReturns)for(const l of r.lines||[])rows.push({type:'مردود بيع',date:r.date,invoice:r.originalInvoiceId,party:r.partyName,code:l.code,name:l.name,qty:num(l.qty),price:l.price});
    root.innerHTML=head('حركة الأصناف')+`<div class="form-grid"><div class="field"><label>بحث برقم الصنف أو الاسم</label><input id="moveSearch" placeholder="ابحث عن صنف"></div><div class="field"><label>نوع الحركة</label><select id="moveType"><option value="all">كل الحركات</option><option value="شراء">المشتريات</option><option value="بيع">المبيعات</option><option value="مردود شراء">مردود المشتريات</option><option value="مردود بيع">مردود المبيعات</option></select></div></div><div id="movementTable"></div>`;
    const draw=()=>{const q=$('#moveSearch').value.toLowerCase(),t=$('#moveType').value;const filtered=newestFirst(rows).filter(r=>(t==='all'||r.type===t)&&(`${r.code} ${r.name}`).toLowerCase().includes(q));$('#movementTable').innerHTML=table(['الحركة','التاريخ','رقم الفاتورة','المورد/العميل','كود الصنف','الصنف','الكمية','سعر الوحدة'],filtered.map(r=>`<tr><td>${r.type}</td><td>${r.date}</td><td>${esc(r.invoice)}</td><td>${esc(r.party)}</td><td>${esc(r.code||'')}</td><td>${esc(r.name)}</td><td>${r.qty}</td><td>${money(r.price,'SAR')}</td></tr>`).join(''));};$('#moveSearch').oninput=draw;$('#moveType').onchange=draw;draw();
  }else if(page==='orders'){
    const [products,orderRows]=await Promise.all([all('products'),all('orders')]);
    const draw=()=>{
      const thresholdText=$('#orderThreshold').value.trim();
      const limit=Math.max(0,num(thresholdText));
      const q=$('#orderSearch').value.trim().toLowerCase();
      const candidates=products.filter(p=>{
        const matchesSearch=!q||(`${p.code||''} ${p.name||''}`.toLowerCase().includes(q));
        const matchesThreshold=thresholdText!==''&&num(p.qty)<limit;
        return matchesSearch&&(q||matchesThreshold);
      });
      $('#lowStockResults').innerHTML=table(['اختيار','رقم الصنف','اسم الصنف','المتوفر','كمية الطلب'],candidates.map(p=>`<tr><td><input type="checkbox" class="orderPick" data-id="${p.id}"></td><td>${esc(p.code||'')}</td><td>${esc(p.name)}</td><td>${num(p.qty)}</td><td><input class="orderQty" data-id="${p.id}" type="number" min="1" value="1" style="max-width:90px"></td></tr>`).join('')||'<tr><td colspan="5">لا توجد أصناف أقل من الحد المحدد</td></tr>');
      const rows=orderRows.slice().sort((a,b)=>Number(a.id)-Number(b.id));
      $('#orderList').innerHTML=table(['رقم الصنف','اسم الصنف','كمية الطلب','إجراء'],rows.map(r=>`<tr><td>${esc(r.code||'—')}</td><td>${esc(r.name)}</td><td>${num(r.requestQty)}</td><td><button class="btn danger" onclick="removeOrderItem(${r.id})">حذف</button></td></tr>`).join('')||'<tr><td colspan="4">كشف الطلبات فارغ</td></tr>');
    };
    root.innerHTML=head('طلبات الأصناف')+`<div class="panel"><h3>الأصناف الأقل من كمية محددة</h3><div class="form-grid"><div class="field"><label>أصناف أقل من</label><input id="orderThreshold" type="number" min="0" value="" placeholder="اكتب الحد عند الحاجة"></div><div class="field"><label>بحث برقم الصنف أو الاسم</label><input id="orderSearch" placeholder="ابحث في المخزون"></div></div><div id="lowStockResults"></div><button class="btn" id="addPickedOrders">إضافة المحدد إلى كشف الطلبات</button></div><div class="panel"><h3>إضافة صنف يدوي غير مسجل بالمخزون</h3><div class="form-grid"><div class="field"><label>رقم الصنف (اختياري)</label><input id="manualOrderCode"></div><div class="field"><label>اسم الصنف</label><input id="manualOrderName"></div><div class="field"><label>كمية الطلب</label><input id="manualOrderQty" type="number" min="1" value="1"></div></div><button class="btn light" id="addManualOrder">إضافة للكشف فقط</button></div><div class="panel"><div class="section-head"><h3>كشف الطلبات</h3><button class="btn gold" id="printOrderList">طباعة كشف الطلبات</button></div><div id="orderList"></div></div>`;
    const refresh=()=>draw();$('#orderThreshold').oninput=refresh;$('#orderSearch').oninput=refresh;
    window.refreshOrderListAfterDelete=(removedId)=>{
      removedId=Number(removedId);
      const index=orderRows.findIndex(r=>Number(r.id)===removedId);
      if(index!==-1)orderRows.splice(index,1);
      const rows=orderRows.slice().sort((a,b)=>Number(a.id)-Number(b.id));
      $('#orderList').innerHTML=table(['رقم الصنف','اسم الصنف','كمية الطلب','إجراء'],rows.map(r=>`<tr><td>${esc(r.code||'—')}</td><td>${esc(r.name)}</td><td>${num(r.requestQty)}</td><td><button class="btn danger" onclick="removeOrderItem(${r.id})">حذف</button></td></tr>`).join('')||'<tr><td colspan="4">كشف الطلبات فارغ</td></tr>');
    };
    $('#addPickedOrders').onclick=async()=>{const picks=[...document.querySelectorAll('.orderPick:checked')];if(!picks.length){toast('حدد صنفاً واحداً على الأقل');return;}for(const el of picks){const product=products.find(p=>Number(p.id)===Number(el.dataset.id));const qty=num(document.querySelector(`.orderQty[data-id="${el.dataset.id}"]`)?.value);if(!product||qty<=0)continue;const existing=orderRows.find(x=>x.productId===product.id);if(existing){existing.requestQty=qty;await put('orders',existing);}else{const row={productId:product.id,code:product.code||'',name:product.name,requestQty:qty,createdAt:new Date().toISOString()};row.id=await add('orders',row);orderRows.push(row);}}toast('تمت إضافة الأصناف إلى كشف الطلبات');draw();};
    $('#addManualOrder').onclick=async()=>{const name=$('#manualOrderName').value.trim(),code=$('#manualOrderCode').value.trim(),qty=num($('#manualOrderQty').value);if(!name||qty<=0){toast('أدخل اسم الصنف وكمية صحيحة');return;}const row={productId:null,code,name,requestQty:qty,manual:true,createdAt:new Date().toISOString()};row.id=await add('orders',row);orderRows.push(row);$('#manualOrderCode').value='';$('#manualOrderName').value='';$('#manualOrderQty').value='1';draw();toast('أضيف الصنف إلى الطلبات فقط ولم يُسجل في المخزون');};
    $('#printOrderList').onclick=()=>{const body=orderRows.map(r=>`<tr><td>${esc(r.code||'—')}</td><td>${esc(r.name)}</td><td>${num(r.requestQty)}</td></tr>`).join('');openPrintWindow(`<!doctype html><html dir="rtl"><meta charset="utf-8"><title>كشف طلبات الأصناف</title>${printBaseStyles('@page{size:A4;margin:15mm}')}<h2>كشف طلبات الأصناف</h2><table><thead><tr><th>رقم الصنف</th><th>اسم الصنف</th><th>الكمية المطلوبة</th></tr></thead><tbody>${body||'<tr><td colspan="3">لا توجد طلبات</td></tr>'}</tbody></table><script>window.onload=()=>window.print()<\/script></html>`);};
    draw();
  }else if(page==='expenses'){
    const records=newestFirst(await all('expenses'));
    root.innerHTML=head('المصروفات','＋ إضافة مصروف',`voucherForm('expenses')`)+`
      <div class="form-grid">
        <div class="field"><label>من تاريخ</label><input id="expenseFrom" type="date"></div>
        <div class="field"><label>إلى تاريخ</label><input id="expenseTo" type="date"></div>
        <div class="field"><label>البحث في البيان</label><input id="expenseDescription" placeholder="اكتب البيان"></div>
      </div>
      <div class="form-actions"><button class="btn light" id="printExpenses">طباعة كشف المصروفات</button></div>
      <div id="expenseTable"></div>`;
    const filtered=()=>records.filter(r=>{const d=String(r.date||'').slice(0,10),q=$('#expenseDescription').value.trim().toLowerCase();return (!$('#expenseFrom').value||d>=$('#expenseFrom').value)&&(!$('#expenseTo').value||d<=$('#expenseTo').value)&&(!q||String(r.title||r.note||'').toLowerCase().includes(q));});
    const draw=()=>$('#expenseTable').innerHTML=table(['رقم','التاريخ','البيان','الحساب المالي','العملة','المبلغ','إجراء'],filtered().map(r=>`<tr><td>${r.id}</td><td>${r.date}</td><td>${esc(r.title||r.note||'')}</td><td>${esc(r.accountName||'—')}</td><td>${r.currency}</td><td>${money(r.amount,r.currency)}</td><td><button class="btn light" onclick="printDoc('expenses',${r.id})">طباعة</button> <button class="btn light" onclick="voucherForm('expenses',${r.id})">تعديل</button> <button class="btn danger" onclick="removeRow('expenses',${r.id})">حذف</button></td></tr>`).join(''));
    ['#expenseFrom','#expenseTo'].forEach(x=>$(x).onchange=draw);$('#expenseDescription').oninput=draw;draw();
    $('#printExpenses').onclick=()=>printRegister('كشف المصروفات',filtered().map(r=>({date:r.date,number:r.id,party:r.accountName,description:r.title||r.note||'',amount:r.amount,currency:r.currency})),['التاريخ','الرقم','الحساب المالي','البيان','المبلغ']);
  }else if(page==='journals'){
    const records=newestFirst(await all('journals'));
    root.innerHTML=head('القيود اليومية','＋ إنشاء قيد',`journalForm()`)+`<div class="form-grid"><div class="field"><label>من تاريخ</label><input id="journalFrom" type="date"></div><div class="field"><label>إلى تاريخ</label><input id="journalTo" type="date"></div><div class="field"><label>الطرف</label><input id="journalParty" placeholder="اسم الحساب"></div><div class="field"><label>البيان</label><input id="journalDescription" placeholder="بيان القيد"></div></div><div class="form-actions"><button class="btn light" id="printJournals">طباعة كشف القيود</button></div><div id="journalTable"></div>`;
    const filtered=()=>records.filter(r=>{const d=String(r.date||'').slice(0,10),party=$('#journalParty').value.trim().toLowerCase(),desc=$('#journalDescription').value.trim().toLowerCase();return (!$('#journalFrom').value||d>=$('#journalFrom').value)&&(!$('#journalTo').value||d<=$('#journalTo').value)&&(!party||`${r.debitName} ${r.creditName}`.toLowerCase().includes(party))&&(!desc||String(r.note||'').toLowerCase().includes(desc));});
    const draw=()=>$('#journalTable').innerHTML=table(['رقم القيد','التاريخ','من (مدين)','إلى (دائن)','البيان','المبلغ','إجراءات'],filtered().map(r=>`<tr><td>${r.id}</td><td>${r.date}</td><td>${esc(r.debitName)}</td><td>${esc(r.creditName)}</td><td>${esc(r.note||'')}</td><td>${money(r.amount,r.currency)}</td><td><button class="btn light" onclick="printJournal(${r.id})">طباعة</button> <button class="btn light" onclick="journalForm(${r.id})">تعديل</button> <button class="btn danger" onclick="removeJournal(${r.id})">حذف</button></td></tr>`).join(''));
    ['#journalFrom','#journalTo'].forEach(x=>$(x).onchange=draw);['#journalParty','#journalDescription'].forEach(x=>$(x).oninput=draw);draw();
    $('#printJournals').onclick=()=>printRegister('كشف القيود اليومية',filtered().map(r=>({date:r.date,number:r.id,party:`${r.debitName} ← ${r.creditName}`,description:r.note||'',amount:r.amount,currency:r.currency})),['التاريخ','رقم القيد','طرفا القيد','البيان','المبلغ']);
  }else if(['receipts','payments'].includes(page)){
    const records=newestFirst(await all(page));

    const title={
      receipts:'سندات القبض',
      payments:'سندات الصرف',
      expenses:'المصروفات'
    }[page];

    root.innerHTML=
      head(title,'＋ إضافة',`voucherForm('${page}')`)+
      table(
        ['رقم','التاريخ','الطرف/البيان','الحساب المالي','العملة','المبلغ','إجراء'],
        records.map(record=>`
          <tr>
            <td>${record.id}</td>
            <td>${record.date}</td>
            <td>${esc(record.partyName||record.title||'')}</td>
            <td>${esc(record.accountName||'—')}</td>
            <td>${record.currency}</td>
            <td>${money(record.amount,record.currency)}</td>
            <td>
              <button class="btn light"
                onclick="printDoc('${page}',${record.id})">طباعة</button>
              <button class="btn light" onclick="voucherForm('${page}',${record.id})">تعديل</button>
              <button class="btn danger"
                onclick="removeRow('${page}',${record.id})">حذف</button>
            </td>
          </tr>
        `).join('')
      );

  }else if(page==='accounts'){
    const [customers,suppliers,employees]=await Promise.all([
      all('customers'),
      all('suppliers'),
      all('employees')
    ]);

    root.innerHTML=
      head('كشف الحساب والاستعلام')+
      `
        <div class="panel">
          <div class="form-grid">
            ${sel('نوع الحساب','kind',[
              ['customers','عميل'],
              ['suppliers','مورد'],
              ['employees','موظف']
            ])}

            <div class="field">
              <label>اختر الاسم</label>
              <select id="accountPerson"></select>
            </div>
          </div>

          <button class="btn" onclick="showAccount()">عرض كشف الحساب</button>
        </div>

        <div id="accountResult"></div>
      `;

    const kind=$('[name=kind]');

    function fillPeople(){
      const list=kind.value==='customers'
        ?customers
        :kind.value==='suppliers'
          ?suppliers
          :employees;

      $('#accountPerson').innerHTML=
        opts(list.map(person=>[person.id,person.name]));
    }

    kind.onchange=fillPeople;
    fillPeople();

  }else if(page==='reports'){
    root.innerHTML=head('التقارير والحركة اليومية')+`
      <div class="panel">
        <div class="form-grid">
          <div class="field"><label>من تاريخ</label><input type="date" lang="en" dir="ltr" id="reportFrom" value="${today()}"></div>
          <div class="field"><label>إلى تاريخ</label><input type="date" lang="en" dir="ltr" id="reportTo" value="${today()}"></div>
          ${sel('العملة','reportCurrency',currencies)}
        </div>
        <button class="btn" id="runReport">عرض الحركة</button>
        <button class="btn light" id="printReport">طباعة A4</button>
      </div>
      <div id="reportResult"></div>`;
    $('#runReport').onclick=()=>generateMovementReport();
    $('#printReport').onclick=()=>printMovementReport();
    await generateMovementReport();

  }else if(page==='settings'){
    const settings=await getSettings();
    root.innerHTML=head('الإعدادات والنسخ الاحتياطي')+`
      <div class="panel">
        <h3>معلومات المؤسسة</h3>
        <form id="orgSettings">
          <div class="field"><label>شعار المؤسسة أو الصورة</label><input type="file" name="logoFile" accept="image/*"><small class="hint">${settings.logo?'تم حفظ شعار. اختر صورة جديدة لاستبداله.':'لم يتم رفع شعار بعد.'}</small>${settings.logo?`<img src="${settings.logo}" style="display:block;max-width:130px;max-height:90px;object-fit:contain;margin-top:8px">`:''}</div>
          <div class="field"><label>صورة أسفل الفاتورة (باركود أو إعلان أو أي صورة)</label><input type="file" name="invoiceFooterImageFile" accept="image/*"><small class="hint">${settings.invoiceFooterImage?'تم حفظ صورة أسفل الفاتورة. اختر صورة جديدة لاستبدالها.':'لم يتم رفع صورة أسفل الفاتورة بعد.'} ستظهر بعرض الفاتورة في نهاية الطباعة.</small>${settings.invoiceFooterImage?`<img src="${settings.invoiceFooterImage}" style="display:block;width:100%;max-width:420px;height:55px;object-fit:contain;margin-top:8px;border:1px solid #ddd">`:''}</div>
          ${field('اسم المؤسسة','orgName','text',settings.orgName||'')}
          ${field('الرقم الضريبي','taxNo','text',settings.taxNo||'')}
          ${field('السجل التجاري','commercialNo','text',settings.commercialNo||'')}
          ${field('العنوان','orgAddress','text',settings.orgAddress||'')}
          <div class="field"><label>ملاحظات فواتير البيع (كل سطر يظهر كسطر مستقل)</label><textarea name="invoiceNotes" rows="5" placeholder="سياسة الاستبدال والاسترجاع...">${esc(settings.invoiceNotes||'')}</textarea></div>
          <button class="btn">حفظ معلومات المؤسسة</button>
        </form>
      </div>
      <div class="panel">
        <h3>تغيير كلمة المرور</h3>
        <p class="hint">غيّر كلمة مرور الدخول الخاصة بالمستخدم 001. ستُحدَّث في حسابك على Supabase.</p>
        <form id="changePasswordForm">
          <div class="form-grid">
            ${field('كلمة المرور الحالية','currentPassword','password','',true)}
            ${field('كلمة المرور الجديدة','newPassword','password','',true)}
            ${field('تأكيد كلمة المرور الجديدة','confirmPassword','password','',true)}
          </div>
          <small class="hint">استخدم كلمة مرور جديدة لا تقل عن 8 أحرف أو أرقام.</small>
          <button class="btn" type="submit">تحديث كلمة المرور</button>
          <div id="passwordChangeMessage" role="status" aria-live="polite"></div>
        </form>
      </div>
      <div class="panel">
        <h3>إعداد الضريبة</h3>
        <form id="taxSettings"><div class="form-grid">
          <div class="field"><label>تفعيل الضريبة</label><select name="taxEnabled"><option value="false" ${!settings.taxEnabled?'selected':''}>متوقفة</option><option value="true" ${settings.taxEnabled?'selected':''}>مفعلة</option></select></div>
          ${field('نسبة الضريبة %','taxRate','number',settings.taxRate??15)}
          <div class="field"><label>طريقة السعر</label><select name="taxMode"><option value="inclusive" ${settings.taxMode!=='exclusive'?'selected':''}>السعر شامل الضريبة</option><option value="exclusive" ${settings.taxMode==='exclusive'?'selected':''}>إضافة الضريبة فوق السعر</option></select></div>
        </div><button class="btn">حفظ إعدادات الضريبة</button></form>
        <hr><button class="btn" onclick="backupData()">تصدير نسخة احتياطية</button>
        <button type="button" class="btn light" onclick="restoreBackup()">استعادة نسخة</button>
      </div>`;
    $('#orgSettings').onsubmit=async event=>{
      event.preventDefault();const form=new FormData(event.target);let logo=settings.logo||'',invoiceFooterImage=settings.invoiceFooterImage||'';
      const file=form.get('logoFile');
      if(file&&file.size){
        if(!file.type.startsWith('image/')){alert('اختر ملف شعار صالحاً');return;}
        if(file.size>2*1024*1024){alert('حجم الشعار يجب ألا يتجاوز 2 ميجابايت');return;}
        logo=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('تعذر قراءة الشعار'));reader.readAsDataURL(file);});
      }
      const footerFile=form.get('invoiceFooterImageFile');
      if(footerFile&&footerFile.size){
        if(!footerFile.type.startsWith('image/')){alert('اختر صورة صالحة أسفل الفاتورة');return;}
        if(footerFile.size>2*1024*1024){alert('حجم صورة أسفل الفاتورة يجب ألا يتجاوز 2 ميجابايت');return;}
        invoiceFooterImage=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('تعذر قراءة صورة أسفل الفاتورة'));reader.readAsDataURL(footerFile);});
      }
      await saveSettings({logo,invoiceFooterImage,orgName:form.get('orgName').trim(),taxNo:form.get('taxNo').trim(),commercialNo:form.get('commercialNo').trim(),orgAddress:form.get('orgAddress').trim(),invoiceNotes:form.get('invoiceNotes')});
      toast('تم حفظ معلومات المؤسسة');await render();
    };
    $('#taxSettings').onsubmit=async event=>{event.preventDefault();const form=new FormData(event.target);await saveSettings({taxEnabled:form.get('taxEnabled')==='true',taxRate:num(form.get('taxRate')),taxMode:form.get('taxMode')});toast('تم حفظ إعدادات الضريبة');};
    $('#changePasswordForm').onsubmit=async event=>{
      event.preventDefault();
      const form=new FormData(event.target);
      const currentPassword=String(form.get('currentPassword')||'');
      const newPassword=String(form.get('newPassword')||'');
      const confirmPassword=String(form.get('confirmPassword')||'');
      const message=$('#passwordChangeMessage');
      const say=text=>{if(message)message.textContent=text;};
      const cfg=window.ABU_HAMZA_CONFIG;
      if(!supabaseClient||!authReady||!cfg){say('جلسة الدخول غير جاهزة. أعد تحميل التطبيق ثم حاول مجدداً.');return;}
      if(newPassword.length<8){say('كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف أو أرقام.');return;}
      if(newPassword!==confirmPassword){say('تأكيد كلمة المرور غير مطابق.');return;}
      if(newPassword===currentPassword){say('اختر كلمة مرور مختلفة عن الحالية.');return;}
      const button=event.submitter; if(button)button.disabled=true;
      say('جارٍ تحديث كلمة المرور...');
      try{
        const {error:verifyError}=await supabaseClient.auth.signInWithPassword({email:cfg.LOGIN_EMAIL,password:currentPassword});
        if(verifyError){say('كلمة المرور الحالية غير صحيحة.');return;}
        const {error:updateError}=await supabaseClient.auth.updateUser({password:newPassword});
        if(updateError){say(updateError.message||'تعذر تحديث كلمة المرور.');return;}
        event.target.reset();
        say('تم تغيير كلمة المرور بنجاح. استخدم كلمة المرور الجديدة في تسجيل الدخول القادم.');
      }catch(error){
        console.error('Password update failed:',error);
        say('حدث خطأ أثناء تحديث كلمة المرور. تحقق من اتصال الإنترنت وحاول مجدداً.');
      }finally{if(button)button.disabled=false;}
    };

  }else if(page==='cash'){
    const accounts=await computeCashBalances();
    root.innerHTML=head('الصناديق والبنوك','＋ إضافة حساب','cashForm()')+
      `<button class="btn light" onclick="cashTransferForm()">تحويل بين الحسابات</button>`+
      (accounts.length?accounts.map(account=>`<div class="panel" style="margin-top:14px">
        <div class="section-head"><h3>${esc(account.name)}</h3><span class="pill">${account.type==='bank'?'بنك':account.type==='mada'?'مدى':account.type==='transfer'?'تحويلات':'صندوق'}</span></div>
        <h2>${moneyWithCurrency(account.balance,account.currency)}</h2>
        <p class="hint">الرصيد الافتتاحي: ${moneyWithCurrency(account.openingBalance,account.currency)} · العملة: ${esc(curName(account.currency))}</p>
        <button class="btn light" onclick="cashStatement(${Number(account.id)})">عرض كشف الحساب</button>
        <button class="btn" onclick="printCashStatement(${Number(account.id)})">طباعة كشف</button>
        <button class="btn light" onclick="editCashAccount(${Number(account.id)})">تعديل الاسم</button>
        <button class="btn danger" onclick="deleteCashAccount(${Number(account.id)})">حذف الحساب</button>
      </div>`).join(''):`<div class="empty">لا توجد حسابات مالية حتى الآن</div>`);
  }
  normalizeVisibleDigits(root);
}/* =====================================
   عرض الأصناف والفواتير
===================================== */

function productTable(products){
  return table(
    ['رقم الصنف','الصنف','المتوفر','التكلفة','سعر البيع','العملة','إجراء'],
    products.map(product=>`
      <tr>
        <td><b>${esc(product.code||'—')}</b></td>
        <td>${esc(product.name)}</td>
        <td>${num(product.qty)}</td>
        <td>${money(product.cost,product.currency)}</td>
        <td>${money(product.price,product.currency)}</td>
        <td>${product.currency}</td>
        <td>
          <button class="btn light" onclick="productForm(${product.id})">تعديل</button>
          <button class="btn danger" onclick="removeProduct(${product.id})">حذف</button>
        </td>
      </tr>
    `).join('')
  );
}

function invoiceTable(store,invoices){
  return table(
    ['رقم الفاتورة','التاريخ','الطرف','الأصناف','الإجمالي','المدفوع','المتبقي','إجراءات'],
    invoices.map(invoice=>`
      <tr>
        <td>#${String(invoice.id).padStart(6,'0')}</td>
        <td>${invoice.date}</td>
        <td>${esc(invoice.partyName)}</td>
        <td>
          ${(invoice.lines||[]).map(line=>
            esc(line.name)+' × '+line.qty
          ).join('، ')}
        </td>
        <td>${money(invoice.total,invoice.currency)}</td>
        <td>${store==='sales'
          ?money(invoicePaid(invoice),invoice.currency)
          :'—'}
        </td>
        <td>${store==='sales'
          ?money(invoiceRemaining(invoice),invoice.currency)
          :money(invoice.total,invoice.currency)}
        </td>
        <td>
          <button class="btn light" onclick="printDoc('${store}',${invoice.id})">طباعة</button>
          <button class="btn light" onclick="invoiceForm('${store}',${invoice.id})">تعديل</button>
          <button class="btn light" onclick="returnForm('${store==='sales'?'salesReturns':'purchaseReturns'}',${invoice.id})">إنشاء مردود</button>
          <button class="btn danger" onclick="removeInvoice('${store}',${invoice.id})">حذف</button>
        </td>
      </tr>
    `).join('')
  );
}

/* =====================================
   إدارة العملاء والموردين والموظفين
===================================== */

window.personForm=async(store,id=null)=>{
  const old=id
    ?(await all(store)).find(x=>x.id===id)
    :{};

  const titles={
    customers:'عميل',
    suppliers:'مورد',
    employees:'موظف'
  };

  modal(
    id?'تعديل بيانات':'إضافة '+titles[store],
    `
      <form>
        <div class="form-grid">
          ${field('الاسم','name','text',old?.name||'',true)}
          ${field('رقم الجوال','phone','text',old?.phone||'')}
          <div class="field"><label>ملاحظات</label><textarea name="note" rows="3" placeholder="اكتب ملاحظات السند">${esc(old?.note||'')}</textarea></div>
        </div>
        <button class="btn">حفظ البيانات</button>
      </form>
    `,
    async form=>{
      const name=form.get('name').trim();

      if(!name)throw Error('يرجى كتابة الاسم');

      const data={
        ...old,
        name,
        phone:form.get('phone'),
        note:form.get('note')
      };

      if(id){
        await put(store,data);
      }else{
        await add(store,{
          ...data,
          createdAt:new Date().toISOString()
        });
      }
    }
  );
};


/* =====================================
   إدارة الأصناف والمخزون
===================================== */

window.productForm=async id=>{
  const old=id
    ?(await all('products')).find(x=>x.id===id)
    :{};

  modal(
    id?'تعديل الصنف':'إضافة صنف جديد',
    `
      <form>
        <div class="form-grid">
          ${field('رقم الصنف (يدوي)','code','text',old?.code||'',true)}
          ${field('اسم الصنف','name','text',old?.name||'',true)}
          ${field('الكمية الافتتاحية','qty','number',old?.qty??0)}
          ${field('تكلفة الشراء','cost','number',old?.cost??0)}
          ${field('سعر البيع','price','number',old?.price??0)}
          ${sel('العملة','currency',currencies)}
        </div>

        <button class="btn">حفظ الصنف</button>
      </form>
    `,
    async form=>{
      const code=form.get('code').trim();
      const name=form.get('name').trim();
      const products=await all('products');

      if(!code)throw Error('رقم الصنف مطلوب');
      if(!name)throw Error('اسم الصنف مطلوب');

      // عند تعديل صنف قائم والسماح ببقاء رقمه كما هو، لا نعتبره تكراراً.
      // نفحص التكرار فقط إذا غيّر المستخدم رقم الصنف إلى رقم آخر.
      const oldCode=String(old?.code||'').trim().toLowerCase();
      const newCode=code.trim().toLowerCase();
      const codeChanged=!id || newCode!==oldCode;
      const duplicate=codeChanged && products.some(product=>
        String(product.code||'').trim().toLowerCase()===newCode
        &&Number(product.id)!==Number(id)
      );

      if(duplicate)throw Error('رقم الصنف مستخدم في صنف آخر. غيّر الرقم أو افتح الصنف الصحيح للتعديل.');

      const data={
        ...old,
        code,
        name,
        qty:num(form.get('qty')),
        cost:num(form.get('cost')),
        price:num(form.get('price')),
        currency:form.get('currency')
      };

      if(data.qty<0||data.cost<0||data.price<0){
        throw Error('لا يمكن إدخال أرقام سالبة');
      }

      if(id){
        await put('products',data);
      }else{
        await add('products',data);
      }
    }
  );

  if(id){
    const form=$('#modalBody form');
    const product=(await all('products')).find(x=>x.id===id);
    if(product)form.elements.currency.value=product.currency||'SAR';
  }
};


/* =====================================
   استيراد المخزون من Excel
   ترتيب الأعمدة: رقم الصنف، اسم الصنف، الكمية، التكلفة، سعر البيع
===================================== */
window.openInventoryImport=()=>{
  modal('استيراد المخزون من Excel', `
    <div class="import-help">
      <p><b>ترتيب الأعمدة المطلوب:</b> رقم الصنف، اسم الصنف، الكمية، التكلفة، سعر البيع.</p>
      <p>يمكن أن يحتوي الصف الأول على أسماء الأعمدة. عند وجود رقم صنف مسجل مسبقاً سيتم تحديث بياناته وكميته وأسعاره.</p>
    </div>
    <div class="field">
      <label>اختر ملف Excel</label>
      <input id="inventoryExcelFile" type="file" accept=".xlsx,.xls,.csv">
    </div>
    <div id="inventoryImportPreview"></div>
    <div class="import-actions">
      <button type="button" class="btn" id="confirmInventoryImport" disabled>استيراد الأصناف</button>
    </div>
  `, async()=>{});
  const input=$('#inventoryExcelFile');
  const preview=$('#inventoryImportPreview');
  const confirmButton=$('#confirmInventoryImport');
  let prepared=[];
  input.addEventListener('change',async()=>{
    prepared=[]; confirmButton.disabled=true; preview.innerHTML='';
    const file=input.files?.[0]; if(!file)return;
    try{
      if(!window.XLSX)throw new Error('مكتبة قراءة Excel لم تُحمّل. تأكد من الاتصال بالإنترنت ثم أعد المحاولة.');
      const buffer=await file.arrayBuffer();
      const workbook=XLSX.read(buffer,{type:'array',cellDates:false});
      const sheet=workbook.Sheets[workbook.SheetNames[0]];
      const rows=XLSX.utils.sheet_to_json(sheet,{header:1,defval:'',raw:false});
      if(!rows.length)throw new Error('الملف فارغ أو لا يحتوي على بيانات.');
      const first=rows[0].map(v=>String(v??'').trim().toLowerCase()).join(' ');
      const hasHeader=/رقم|كود|code|اسم|name|كمية|qty|تكلف|cost|بيع|price/.test(first);
      const dataRows=rows.slice(hasHeader?1:0);
      const seen=new Set(); const errors=[];
      const cleanNumber=value=>{
        let str=westernDigits(String(value??'')).trim().replace(/\s/g,'').replace(/,/g,'');
        if(!str)return NaN;
        const n=Number(str); return Number.isFinite(n)?n:NaN;
      };
      dataRows.forEach((row,index)=>{
        const line=index+(hasHeader?2:1);
        if(!row||row.every(v=>String(v??'').trim()===''))return;
        const code=String(row[0]??'').trim();
        const name=String(row[1]??'').trim();
        const qty=cleanNumber(row[2]), cost=cleanNumber(row[3]), price=cleanNumber(row[4]);
        let reason='';
        if(!code)reason='رقم الصنف مفقود';
        else if(!name)reason='اسم الصنف مفقود';
        else if(!Number.isFinite(qty)||!Number.isFinite(cost)||!Number.isFinite(price))reason='الكمية أو التكلفة أو السعر غير رقم صحيح';
        else if(qty<0||cost<0||price<0)reason='لا تقبل القيم السالبة';
        else if(seen.has(code.toLowerCase()))reason='رقم الصنف مكرر داخل الملف';
        if(reason){errors.push({line,reason});return;}
        seen.add(code.toLowerCase());
        prepared.push({code,name,qty,cost,price});
      });
      if(!prepared.length)throw new Error(errors.length?'لم توجد صفوف صالحة للاستيراد. راجع الأخطاء أدناه.':'لم يتم العثور على أصناف صالحة في الملف.');
      const current=await all('products');
      const existingCodes=new Set(current.map(p=>String(p.code||'').toLowerCase()));
      const updates=prepared.filter(p=>existingCodes.has(p.code.toLowerCase())).length;
      const additions=prepared.length-updates;
      preview.innerHTML=`
        <div class="import-summary"><b>جاهز للاستيراد:</b> ${prepared.length} صنف — ${additions} جديد — ${updates} سيتم تحديثه.</div>
        <div class="import-preview-table"><table><thead><tr><th>رقم الصنف</th><th>اسم الصنف</th><th>الكمية</th><th>التكلفة</th><th>سعر البيع</th></tr></thead><tbody>${prepared.slice(0,12).map(p=>`<tr><td>${esc(p.code)}</td><td>${esc(p.name)}</td><td>${p.qty}</td><td>${p.cost}</td><td>${p.price}</td></tr>`).join('')}</tbody></table></div>
        ${prepared.length>12?`<p class="muted">يتم عرض أول 12 صنفاً فقط في المعاينة.</p>`:''}
        ${errors.length?`<div class="import-errors"><b>تم استبعاد ${errors.length} صف بسبب أخطاء:</b><ul>${errors.slice(0,8).map(e=>`<li>الصف ${e.line}: ${esc(e.reason)}</li>`).join('')}</ul>${errors.length>8?`<small>وأخطاء أخرى عددها ${errors.length-8}.</small>`:''}</div>`:''}
      `;
      confirmButton.disabled=false;
    }catch(error){preview.innerHTML=`<p class="import-errors">${esc(error.message||'تعذر قراءة الملف')}</p>`;}
  });
  confirmButton.addEventListener('click',async()=>{
    if(!prepared.length)return;
    confirmButton.disabled=true;confirmButton.textContent='جارٍ الاستيراد...';
    try{
      const current=await all('products');
      const byCode=new Map(current.map(p=>[String(p.code||'').trim().toLowerCase(),p]));
      const byName=new Map(current.map(p=>[String(p.name||'').trim().toLowerCase(),p]));
      let added=0,updated=0;
      for(const item of prepared){
        const codeKey=item.code.trim().toLowerCase();
        const nameKey=item.name.trim().toLowerCase();
        // Match by item code first, then exact name to avoid creating a duplicate
        // when the spreadsheet uses a different/missing legacy code.
        const old=byCode.get(codeKey)||byName.get(nameKey);
        const data={...(old||{}),code:item.code,name:item.name,qty:item.qty,cost:item.cost,price:item.price,currency:old?.currency||'SAR'};
        if(old){
          await put('products',data);
          byCode.set(codeKey,data); byName.set(nameKey,data); updated++;
        }else{
          const id=await add('products',data);data.id=id;
          byCode.set(codeKey,data);byName.set(nameKey,data);added++;
        }
      }
      $('#modal').classList.add('hidden');await render();
      toast(`تم استيراد ${added} صنف جديد وتحديث ${updated} صنف`);
    }catch(error){confirmButton.disabled=false;confirmButton.textContent='إعادة محاولة الاستيراد';alert(error.message||'حدث خطأ أثناء الاستيراد.');}
  });
};

/* =====================================
   إنشاء وتعديل فواتير البيع والشراء
===================================== */

window.invoiceForm=async(store,editId=null)=>{

  const isSale=store==='sales';

  const people=await all(
    isSale?'customers':'suppliers'
  );

  const products=await all('products');

  const old=editId
    ?(await all(store)).find(x=>x.id===editId)
    :null;

  if(editId&&!old){
    toast('الفاتورة غير موجودة');
    return;
  }

  if(!people.length&&!isSale){toast('أضف مورداً أولاً');return;}

  if(!products.length){
    toast('أضف أصناف المخزون أولاً');
    return;
  }

  let lines=old?.lines?.map(line=>({...line}))||[]; // الفاتورة الجديدة تبدأ بلا أصناف؛ التعديل يحتفظ بالأسطر القديمة

  const settings=await getSettings();

  const taxEnabled=old
    ?!!old.taxEnabled
    :!!settings.taxEnabled;

  const taxRate=old?.taxRate??settings.taxRate??15;
  const taxMode=old?.taxMode||settings.taxMode||'inclusive';

  const title=isSale?'فاتورة مبيعات':'فاتورة مشتريات';

  const html=`
    <form id="invForm">

      <h3>بيانات الفاتورة</h3>

      ${isSale?`<div class="field"><label>نوع الفاتورة</label><select name="saleType" id="saleType"><option value="cash">نقد</option><option value="credit">آجل</option></select></div><div id="cashCustomerFields"><div class="form-grid" dir="rtl"><div class="field"><label>رقم العميل النقدي</label><input name="cashCustomerIdLookup" id="cashCustomerIdLookup" inputmode="numeric" placeholder="الرقم التسلسلي" autocomplete="off"></div><div class="field"><label>اسم العميل النقدي</label><input name="cashCustomerNameLookup" id="cashCustomerNameLookup" list="cashCustomerOptions" placeholder="اكتب اسم العميل" autocomplete="off"><datalist id="cashCustomerOptions"></datalist></div></div><small class="hint">اكتب الاسم ليظهر رقمه، أو أدخل الرقم ليظهر الاسم. العميل النقدي لا يُضاف إلى صفحة العملاء.</small></div><div id="creditCustomerFields" hidden>${sel('العميل','partyId',people.map(person=>[person.id,person.name]))}</div>`:sel('المورد','partyId',people.map(person=>[person.id,person.name]))}

      <div class="form-grid">
        ${field('تاريخ الفاتورة','date','date',old?.date||today(),true)}
        ${sel('العملة','currency',currencies)}
      </div>
      ${!isSale?`<div class="form-grid">${field('رقم فاتورة المورد','supplierInvoiceNo','text',old?.supplierInvoiceNo||'',true)}${field('تاريخ فاتورة المورد','supplierInvoiceDate','date',old?.supplierInvoiceDate||today(),true)}</div>`:''}

      <hr>

      <div class="section-head">
        <h3>أصناف الفاتورة</h3>
        <button type="button" class="btn light" id="addInvoiceLine">
          ＋ إضافة سطر
        </button>
      </div>

      <div class="field">
        <label>البحث عن الصنف برقم الصنف أو الاسم</label>
        <input
          id="lineSearch"
          type="text"
          placeholder="اكتب رقم الصنف أو جزءاً من الاسم..."
          autocomplete="off"
        >
      </div>

      <div id="searchResults" class="search-results"></div>

      <div id="lines"></div>

      <hr>

      <h3>الضريبة</h3>

      <div class="form-grid">

        <div class="field">
          <label>تطبيق الضريبة</label>
          <select name="taxEnabled">
            <option value="false">بدون ضريبة</option>
            <option value="true">تطبيق الضريبة</option>
          </select>
        </div>

        ${field('نسبة الضريبة %','taxRate','number',taxRate)}

        <div class="field">
          <label>طريقة احتساب السعر</label>
          <select name="taxMode">
            <option value="inclusive">السعر شامل الضريبة</option>
            <option value="exclusive">إضافة الضريبة فوق السعر</option>
          </select>
        </div>

      </div>

      <div class="field"><label>خصم الفاتورة (مبلغ)</label><input name="discount" type="number" min="0" step="0.01" value="${old?.discount??0}" placeholder="أدخل قيمة الخصم"></div>

      <div class="invoice-total">
        المبلغ قبل الضريبة:
        <b id="subtotal">0</b>

        <br>

        قيمة الضريبة:
        <b id="taxAmount">0</b>

        <br>

        الخصم: <b id="discountAmount">0</b><br>
        إجمالي الفاتورة بعد الخصم: <b id="invTotal">0</b>
      </div>

      ${
        isSale
          ?`
            <hr>
            <h3>طريقة التحصيل</h3>

            <p class="hint">
              يمكنك توزيع مبلغ الفاتورة على أكثر من صندوق أو بنك.
              الفاتورة إما نقدية مدفوعة بالكامل أو آجلة على حساب عميل مسجل.
            </p>

            <div id="salePayments"></div>

            <button
              type="button"
              class="btn light"
              id="addSalePayment">
              ＋ إضافة حساب للتحصيل
            </button>

            <div class="invoice-total">
              المدفوع:
              <b id="paidTotal">0</b>
              <br>
              المتبقي على العميل:
              <b id="remainingTotal">0</b>
            </div>
          `
          :`
            <div class="panel">
              <b>فاتورة شراء آجلة بالكامل</b>
              <p class="hint">
                سيتم تسجيل كامل قيمة الفاتورة ديناً على المورد.
                لا يتم خصم أي مبلغ من الصندوق أو البنك عند حفظها.
                يتم السداد لاحقاً من خلال سند صرف.
              </p>
            </div>
          `
      }

      <div class="field"><label>ملاحظات الفاتورة</label><textarea name="note" rows="3" placeholder="اكتب ملاحظات الفاتورة هنا">${esc(old?.note||'')}</textarea></div>

      <div class="form-actions">
        <button class="btn" type="submit" name="saveAction" value="save">حفظ</button>
        <button class="btn gold" type="submit" name="saveAction" value="print">حفظ وطباعة</button>
      </div>

    </form>
  `;

  modal(
    old?'تعديل '+title:title,
    html,
    async (form,formElement,submitter)=>{

      const currentLines=[
        ...$('#lines').querySelectorAll('.line-row')
      ].map(row=>{
        const selectedValue=String(row.querySelector('[name=productId]').value||'');
        const selectedIsHistorical=selectedValue.startsWith('__historical__');
        const selectedId=selectedIsHistorical?null:Number(selectedValue);
        const originalId=row.dataset.originalProductId||'';
        const product=selectedId!==null
          ?products.find(x=>Number(x.id)===selectedId)
          :null;
        const historicalCode=row.dataset.historicalCode||'';
        const historicalName=row.dataset.historicalName||'';

        return {
          productId:product?product.id:(originalId?Number(originalId):null),
          code:product?.code||historicalCode,
          name:product?.name||historicalName,
          qty:num(row.querySelector('[name=qty]').value),
          price:num(row.querySelector('[name=price]').value)
        };

      }).filter(line=>(line.productId!==null&&Number.isFinite(Number(line.productId)))||line.name||line.code);

      if(!currentLines.length){
        throw Error('أضف صنفاً واحداً على الأقل');
      }

      if(currentLines.some(line=>
        line.qty<=0||line.price<0
      )){
        throw Error('تحقق من الكميات والأسعار');
      }

      const latestProducts=await all('products');

      const productMap=new Map(
        latestProducts.map(product=>[
          Number(product.id),
          {...product}
        ])
      );

      /*
        إعادة أثر الفاتورة القديمة على المخزون
        قبل تطبيق التعديل.
      */
      if(old){
        for(const line of old.lines||[]){
          const product=productMap.get(Number(line.productId));

          if(product){
            product.qty+=isSale
              ?num(line.qty)
              :-num(line.qty);
          }
        }
      }

      const required={};

      for(const line of currentLines){
        required[line.productId]=
          (required[line.productId]||0)+line.qty;
      }

      for(const [productId,quantity] of Object.entries(required)){
        const product=productMap.get(Number(productId));

        if(!product){
          // صنف تاريخي حُذف من المخزون: نحافظ عليه في الفاتورة دون تعديل المخزون.
          continue;
        }

        // Negative stock is allowed for sales; the user is warned once below.
      }

      const rawTotal=currentLines.reduce((sum,line)=>sum+line.qty*line.price,0);
      const discount=Math.max(0,num(form.get('discount')));
      if(discount>rawTotal+0.001)throw Error('الخصم لا يمكن أن يتجاوز قيمة الأصناف قبل الضريبة');
      const discountedRaw=Math.max(0,rawTotal-discount);

      const enabled=form.get('taxEnabled')==='true';
      const rate=Math.max(0,num(form.get('taxRate')));
      const mode=form.get('taxMode');

      let subtotal=discountedRaw;
      let tax=0;
      let total=discountedRaw;

      if(enabled&&rate>0){
        if(mode==='inclusive'){
          subtotal=rawTotal/(1+rate/100);
          tax=rawTotal-subtotal;
        }else{
          tax=discountedRaw*rate/100;
          total=discountedRaw+tax;
        }
      }

      if(!isSale&&(!String(form.get('supplierInvoiceNo')||'').trim()||!form.get('supplierInvoiceDate')))throw Error('رقم فاتورة المورد وتاريخها إلزاميان');

      let party=null, cashCustomer=null;
      const saleType=isSale?(form.get('saleType')||'cash'):'credit';
      if(isSale&&saleType==='cash'){
        const enteredId=String(form.get('cashCustomerIdLookup')||'').trim();
        const enteredName=String(form.get('cashCustomerNameLookup')||'').trim();
        if(!enteredId&&!enteredName)throw Error('أدخل رقم العميل النقدي أو اسمه');
        const cashList=await all('cashCustomers');
        if(enteredId){
          cashCustomer=cashList.find(x=>String(x.id)===enteredId);
          if(!cashCustomer)throw Error('رقم العميل النقدي غير موجود؛ أدخل اسم العميل لإنشاء رقم جديد');
          if(enteredName&&cashCustomer.name.trim().toLowerCase()!==enteredName.toLowerCase())throw Error('رقم العميل لا يطابق الاسم المحدد');
        }else{
          const name=enteredName;
          cashCustomer=cashList.find(x=>x.name.trim().toLowerCase()===name.toLowerCase());
          if(!cashCustomer){const id=await add('cashCustomers',{name,createdAt:new Date().toISOString()});cashCustomer={id,name};}
        }
        party={id:null,name:cashCustomer.name,kind:'cash'};
      }else{
        party=people.find(person=>person.id===Number(form.get('partyId')));
        if(!party)throw Error('اختر العميل أو المورد');
      }

      /*
        تحصيل فاتورة البيع:
        لا نسمح بتحصيل أكبر من إجمالي الفاتورة.
        كل حساب يجب أن يكون بنفس عملة الفاتورة.
      */
      let salePayments=[];

      if(isSale){
        salePayments=[
          ...$('#salePayments').querySelectorAll('.payment-row')
        ].map(row=>({
          accountId:Number(row.querySelector('[name=accountId]').value),
          amount:num(row.querySelector('[name=paymentAmount]').value)
        })).filter(payment=>payment.amount>0);

        const accounts=await all('cashAccounts');

        let paid=0;

        for(const payment of salePayments){
          const account=accounts.find(
            x=>x.id===payment.accountId
          );

          if(!account){
            throw Error('اختر حساباً مالياً صحيحاً');
          }

          if(account.currency!==form.get('currency')){
            throw Error('عملة الحساب المالي يجب أن تطابق عملة الفاتورة');
          }

          paid+=payment.amount;
        }

        if(paid>total+0.001)throw Error('مجموع التحصيل أكبر من إجمالي الفاتورة');
        if(saleType==='cash'&&Math.abs(paid-total)>0.001)throw Error('الفاتورة النقدية يجب أن تكون مدفوعة بالكامل');
        salePayments=salePayments.map(payment=>{
          const account=accounts.find(
            x=>x.id===payment.accountId
          );

          return {
            ...payment,
            accountName:account.name,
            currency:account.currency
          };
        });
      }

      /*
        تطبيق حركة المخزون.
      */
      for(const line of currentLines){
        const product=productMap.get(Number(line.productId));
        if(!product) continue; // لا نعيد إنشاء صنف محذوف ولا نغيّر صنفاً آخر بالخطأ.

        product.qty+=isSale
          ?-line.qty
          :line.qty;
      }

      if(isSale){
        const negativeProducts=[...productMap.values()].filter(product=>product.qty<0);
        if(negativeProducts.length){
          const details=negativeProducts.map(product=>`${product.name}: ${product.qty}`).join('\n');
          if(!confirm('تنبيه: الكمية المتوفرة غير كافية لبعض الأصناف، وسيصبح رصيدها بالسالب بعد إتمام البيع.\n\n'+details+'\n\nهل تريد متابعة الحفظ؟')){
            throw Error('تم إلغاء حفظ الفاتورة.');
          }
        }
      }

      for(const [id,product] of productMap){
        const original=latestProducts.find(x=>Number(x.id)===Number(id));

        if(original&&product.qty!==original.qty){
          await put('products',product);
        }
      }

      const document={
        ...(old||{}),
        partyId:party.id,
        partyName:party.name,
        saleType:isSale?saleType:undefined,
        cashCustomerId:isSale&&cashCustomer?cashCustomer.id:null,
        cashCustomerName:isSale&&cashCustomer?cashCustomer.name:null,
        date:form.get('date'),
        supplierInvoiceNo:isSale?'':String(form.get('supplierInvoiceNo')||'').trim(),
        supplierInvoiceDate:isSale?'':(form.get('supplierInvoiceDate')||''),
        currency:form.get('currency'),
        lines:currentLines,
        subtotal,
        discount,
        tax,
        taxEnabled:enabled,
        taxRate:rate,
        taxMode:mode,
        total,
        note:form.get('note'),
        updatedAt:new Date().toISOString()
      };

      if(isSale){
        document.payments=salePayments;
        document.paid=invoicePaid({...document,payments:salePayments});
        document.remaining=Math.max(0,total-document.paid);
      }else{
        document.payments=[];
        document.paid=0;
        document.remaining=total;
      }

      let savedId;
      if(old){
        await put(store,document);
        savedId=old.id;
      }else{
        savedId=await add(store,{
          ...document,
          createdAt:new Date().toISOString()
        });
      }
      if(submitter?.value==='print') await printDoc(store,savedId);
    }
  );

  /* تعبئة البيانات القديمة */
  const form=$('#invForm');

  if(isSale){
    form.elements.saleType.value=old?.saleType||(old?.cashCustomerId?'cash':(old?.partyId?'credit':'cash'));
    form.elements.cashCustomerNameLookup.value=old?.cashCustomerName||old?.partyName||'';
    form.elements.cashCustomerIdLookup.value=old?.cashCustomerId||'';
    if(form.elements.partyId)form.elements.partyId.value=old?.partyId??people[0]?.id??'';
    let cashCustomerCache=[];
    const matchCashName=()=>{const name=form.elements.cashCustomerNameLookup.value.trim().toLowerCase();const found=cashCustomerCache.find(x=>x.name.trim().toLowerCase()===name);form.elements.cashCustomerIdLookup.value=found?String(found.id):'';};
    const matchCashId=()=>{const id=form.elements.cashCustomerIdLookup.value.trim();const found=cashCustomerCache.find(x=>String(x.id)===id);form.elements.cashCustomerNameLookup.value=found?found.name:'';};
    form.elements.cashCustomerNameLookup.addEventListener('change',matchCashName);
    form.elements.cashCustomerNameLookup.addEventListener('blur',matchCashName);
    form.elements.cashCustomerIdLookup.addEventListener('change',matchCashId);
    form.elements.cashCustomerIdLookup.addEventListener('blur',matchCashId);
    const refreshSaleMode=()=>{const cash=form.elements.saleType.value==='cash';$('#cashCustomerFields').hidden=!cash;$('#creditCustomerFields').hidden=cash;form.elements.cashCustomerNameLookup.required=cash;if(form.elements.partyId)form.elements.partyId.required=!cash;};
    form.elements.saleType.addEventListener('change',refreshSaleMode);refreshSaleMode();
    (async()=>{cashCustomerCache=await all('cashCustomers');$('#cashCustomerOptions').innerHTML=cashCustomerCache.map(x=>`<option value="${esc(x.name)}"></option>`).join('');const oldName=form.elements.cashCustomerNameLookup.value;if(oldName)matchCashName();})();
  }else form.elements.partyId.value=old?.partyId??people[0].id;

  form.elements.currency.value=
    old?.currency||'SAR';

  form.elements.taxEnabled.value=
    String(taxEnabled);

  form.elements.taxRate.value=taxRate;
  form.elements.taxMode.value=taxMode;

  /* إضافة سطر صنف: استرجاع آمن للصنف التاريخي دون اختيار أول صنف بالخطأ */
  function addLineToUI(line={}){

    const hasHistoricalData=!!(line.productId||line.code||line.name);
    let product=null;
    if(line.productId!==undefined&&line.productId!==null&&line.productId!==''){
      product=products.find(x=>String(x.id)===String(line.productId))||null;
    }
    if(!product&&line.code){
      const code=String(line.code).trim().toLowerCase();
      product=products.find(x=>String(x.code||'').trim().toLowerCase()===code)||null;
    }
    if(!product&&line.name){
      const name=String(line.name).trim().toLowerCase();
      product=products.find(x=>String(x.name||'').trim().toLowerCase()===name)||null;
    }
    // الصنف الافتراضي يُستخدم فقط لسطر جديد فارغ، وليس لسطر فاتورة محفوظة.
    if(!product&&!hasHistoricalData) product=products[0]||null;

    const row=document.createElement('div');
    row.className='line-row';
    row.dataset.originalProductId=(line.productId!==undefined&&line.productId!==null)?String(line.productId):'';
    row.dataset.historicalCode=line.code||'';
    row.dataset.historicalName=line.name||'';

    const defaultPrice=line.price??(product?(isSale?product.price:product.cost):0);
    row.innerHTML=`
      <div class="field">
        <label>الصنف</label>
        <select name="productId">
          <option value="">اختر الصنف</option>
          ${opts(products.map(p=>[p.id,`${p.code||''} - ${p.name} (متوفر ${p.qty})`]))}
        </select>
      </div>
      <div class="form-grid">
        ${field('الكمية','qty','number',line.qty??1)}
        ${field('سعر الوحدة','price','number',defaultPrice)}
      </div>
      <div class="line-cost-hint" style="font-size:12px;background:#eef6ef;border:1px solid #cfe2d1;border-radius:8px;padding:6px 10px;margin:4px 0 8px;color:#245b35">
        تكلفة الوحدة: <b class="line-cost-value">${product?money(product.cost,product.currency||'SAR'):'—'}</b>
      </div>
      <button type="button" class="btn danger remove-line">حذف السطر</button>
    `;

    $('#lines').append(row);
    const productSelect=row.querySelector('[name=productId]');
    if(product){
      productSelect.value=String(product.id);
      // إذا عُثر على الصنف بالاسم أو الكود، نحتفظ بمعرّفه الصحيح.
      row.dataset.originalProductId=String(product.id);
    }else if(hasHistoricalData){
      const historicalOption=document.createElement('option');
      historicalOption.value='__historical__';
      historicalOption.textContent=`${line.code||''} - ${line.name||'صنف تاريخي غير موجود بالمخزون'}`;
      productSelect.appendChild(historicalOption);
      productSelect.value='__historical__';
    }else if(productSelect.options.length>1){
      productSelect.value=String(products[0].id);
    }

    const updateLineCost=()=>{
      const selected=products.find(x=>String(x.id)===String(productSelect.value));
      row.querySelector('.line-cost-value').textContent=selected?money(selected.cost,selected.currency||'SAR'):'—';
      if(selected){
        row.dataset.originalProductId=String(selected.id);
        row.dataset.historicalCode='';
        row.dataset.historicalName='';
      }
    };
    productSelect.addEventListener('change',updateLineCost);
    updateLineCost();
    row.querySelector('.remove-line').onclick=()=>{row.remove();calcTotal();};
    row.querySelectorAll('input,select').forEach(input=>{
      input.addEventListener('input',calcTotal);
      input.addEventListener('change',calcTotal);
    });
    calcTotal();
  }

  lines.forEach(line=>addLineToUI(line));

  $('#addInvoiceLine').onclick=()=>{
    addLineToUI();
  };

  /* البحث الفوري عن الأصناف */
  $('#lineSearch').oninput=event=>{

    const query=event.target.value
      .trim()
      .toLowerCase();

    const results=products.filter(product=>
      (`${product.code||''} ${product.name}`)
        .toLowerCase()
        .includes(query)
    ).slice(0,15);

    const box=$('#searchResults');

    if(!query){
      box.innerHTML='';
      return;
    }

    if(!results.length){
      const suggestedCode=event.target.value.trim();
      const quickTitle=isSale?'إضافة صنف جديد داخل فاتورة البيع':'إضافة صنف جديد داخل فاتورة الشراء';
      const qtyLabel=isSale?'الكمية الافتتاحية التي ستضاف للمخزون':'الكمية في فاتورة الشراء';
      box.innerHTML=`
        <div class="panel" style="margin:8px 0;padding:12px">
          <p class="hint" style="margin-top:0">لا يوجد صنف بهذا الرقم أو الاسم.</p>
          <button type="button" class="btn light" id="quickAddInvoiceProduct">＋ ${quickTitle}</button>
          <div id="quickAddInvoiceFields" hidden style="margin-top:12px">
            <div class="form-grid">
              <div class="field"><label>رقم الصنف</label><input id="quickProductCode" value="${esc(suggestedCode)}" required></div>
              <div class="field"><label>اسم الصنف</label><input id="quickProductName" required></div>
              <div class="field"><label>تكلفة الشراء</label><input id="quickProductCost" type="number" min="0" step="any" value="0" required></div>
              <div class="field"><label>سعر البيع</label><input id="quickProductPrice" type="number" min="0" step="any" value="0" required></div>
              <div class="field"><label>${qtyLabel}</label><input id="quickProductQty" type="number" min="0.001" step="any" value="1" required></div>
            </div>
            <button type="button" class="btn" id="saveQuickInvoiceProduct">حفظ الصنف وإضافته للفاتورة</button>
          </div>
        </div>`;
      $('#quickAddInvoiceProduct').onclick=()=>{
        $('#quickAddInvoiceFields').hidden=false;
        $('#quickProductName').focus();
      };
      $('#saveQuickInvoiceProduct').onclick=async()=>{
        const saveButton=$('#saveQuickInvoiceProduct');
        const code=$('#quickProductCode').value.trim();
        const name=$('#quickProductName').value.trim();
        const cost=num($('#quickProductCost').value);
        const price=num($('#quickProductPrice').value);
        const qty=num($('#quickProductQty').value);
        if(!code||!name){alert('أدخل رقم الصنف واسمه.');return;}
        if(cost<0||price<0||qty<=0){alert('تحقق من التكلفة وسعر البيع والكمية.');return;}
        const latest=await all('products');
        const duplicate=latest.find(p=>String(p.code||'').trim().toLowerCase()===code.toLowerCase());
        if(duplicate){
          alert('رقم الصنف موجود مسبقاً. اختر الصنف من نتائج البحث.');
          return;
        }
        saveButton.disabled=true;
        try{
          // في فاتورة البيع تُسجل الكمية الافتتاحية أولاً ثم تخصم كمية البيع عند حفظ الفاتورة.
          // في فاتورة الشراء يبدأ المخزون بصفر وتضاف كمية الشراء عند حفظ الفاتورة.
          const product={code,name,qty:isSale?qty:0,cost,price,currency:form.elements.currency.value||'SAR',createdAt:new Date().toISOString()};
          product.id=await add('products',product);
          products.push(product);
          addLineToUI({productId:product.id,qty,price:isSale?price:cost});
          $('#lineSearch').value='';
          $('#searchResults').innerHTML='';
          toast(isSale?'تم إنشاء الصنف وإضافته للفاتورة مع تسجيل الكمية الافتتاحية':'تمت إضافة الصنف إلى الفاتورة');
        }catch(error){
          saveButton.disabled=false;
          alert(error.message||'تعذرت إضافة الصنف');
        }
      };
      return;
    }

    box.innerHTML=results.map(product=>`
      <button
        type="button"
        class="btn light search-hit"
        data-id="${product.id}"
      >
        ${esc(product.code)} —
        ${esc(product.name)}
        (المتوفر: ${product.qty})
      </button>
    `).join('');

    box.querySelectorAll('[data-id]').forEach(button=>{

      button.onclick=()=>{
        const product=products.find(
          x=>x.id===Number(button.dataset.id)
        );

        if(!product)return;

        addLineToUI({
          productId:product.id,
          qty:1,
          price:isSale?product.price:product.cost
        });

        $('#lineSearch').value='';
        $('#searchResults').innerHTML='';
      };

    });
  };

  /* حسابات التحصيل في فاتورة البيع */
  if(isSale){
    const accounts=await all('cashAccounts');

    function addPaymentRow(payment={}){

      const currency=form.elements.currency.value;

      const available=accounts.filter(
        account=>account.currency===currency
      );

      if(!available.length){
        toast('أضف حساباً مالياً بنفس عملة الفاتورة أولاً');
        return;
      }

      const row=document.createElement('div');

      row.className='payment-row panel';

      row.innerHTML=`
        <div class="form-grid">
          <div class="field">
            <label>حساب التحصيل</label>
            <select name="accountId">
              ${opts(available.map(account=>[
                account.id,
                account.name
              ]))}
            </select>
          </div>

          <div class="field">
            <label>المبلغ المحصل</label>
            <input
              name="paymentAmount"
              type="text"
              inputmode="decimal"
              lang="en"
              dir="ltr"
              data-number
              autocomplete="off"
              min="0"
              step="any"
              value="${num(payment.amount)}"
            >
          </div>
        </div>

        <button type="button" class="btn danger remove-payment">
          حذف
        </button>
      `;

      $('#salePayments').append(row);

      if(payment.accountId){
        row.querySelector('[name=accountId]').value=
          payment.accountId;
      }

      row.querySelector('.remove-payment').onclick=()=>{
        row.remove();
        calcTotal();
      };

      row.querySelector('[name=paymentAmount]').oninput=calcTotal;
      updatePaymentInputs();
    }
    function updatePaymentInputs(){
      const rows=[...$('#salePayments').querySelectorAll('.payment-row')];
      const multi=rows.length>1;
      rows.forEach(row=>{const input=row.querySelector('[name=paymentAmount]');input.closest('.field').hidden=!multi;if(!multi)input.value=String(num($('#invTotal')?.textContent||0));});
      calcTotal();
    }

    if((old?.payments||[]).length)(old.payments||[]).forEach(addPaymentRow);
    else addPaymentRow();

    $('#addSalePayment').onclick=()=>{
      addPaymentRow();updatePaymentInputs();
    };

    form.elements.currency.addEventListener('change',()=>{
      $('#salePayments').innerHTML='';
      calcTotal();
    });
  }

  ['taxEnabled','taxRate','taxMode','currency','discount'].forEach(name=>{
    form.elements[name].addEventListener('change',calcTotal);
  });

  calcTotal();
};/* =====================================
   حساب إجمالي الفاتورة والضريبة والتحصيل
===================================== */

window.calcTotal=()=>{

  const form=$('#invForm');

  if(!form)return;

  const rows=[
    ...$('#lines').querySelectorAll('.line-row')
  ];

  const raw=rows.reduce((sum,row)=>{
    const quantity=num(
      row.querySelector('[name=qty]').value
    );

    const price=num(
      row.querySelector('[name=price]').value
    );

    return sum+quantity*price;
  },0);

  const discount=Math.max(0,num(form.elements.discount?.value));
  const discountedRaw=Math.max(0,raw-discount);
  const enabled=form.elements.taxEnabled.value==='true';
  const rate=Math.max(0,num(form.elements.taxRate.value));
  const mode=form.elements.taxMode.value;

  let subtotal=discountedRaw;
  let tax=0;
  let total=discountedRaw;

  if(enabled&&rate>0){

    if(mode==='inclusive'){
      subtotal=discountedRaw/(1+rate/100);
      tax=discountedRaw-subtotal;
    }else{
      tax=discountedRaw*rate/100;
      total=discountedRaw+tax;
    }
  }

  const currency=form.elements.currency.value;

  $('#subtotal').textContent=money(subtotal,currency);
  if($('#discountAmount'))$('#discountAmount').textContent=money(discount,currency);
  $('#taxAmount').textContent=money(tax,currency);
  $('#invTotal').textContent=money(total,currency);

  /* صف تحصيل واحد: إجمالي الفاتورة تلقائيًا دون إدخال المبلغ */
  if($('#salePayments')){
    const rows=[...$('#salePayments').querySelectorAll('.payment-row')];
    if(rows.length===1&&$('#invForm')?.elements.saleType?.value==='cash')rows[0].querySelector('[name=paymentAmount]').value=String(total);
  }
  /* تحديث المدفوع والمتبقي في فاتورة البيع */
  if($('#salePayments')){

    const paidRows=[
      ...$('#salePayments').querySelectorAll('.payment-row')
    ];

    const paid=paidRows.reduce((sum,row)=>
      sum+num(row.querySelector('[name=paymentAmount]').value)
    ,0);

    $('#paidTotal').textContent=money(paid,currency);

    $('#remainingTotal').textContent=
      money(Math.max(0,total-paid),currency);
  }
};


/* =====================================
   سندات القبض والصرف والمصروفات
===================================== */

function journalAccountKey(type,id){return `${type}:${id}`;}
async function journalAccounts(currency){
 const [cash,customers,suppliers,employees]=await Promise.all([all('cashAccounts'),all('customers'),all('suppliers'),all('employees')]);
 return [
  ...cash.filter(x=>x.currency===currency).map(x=>({type:'cash',id:x.id,name:x.name})),
  ...customers.map(x=>({type:'customers',id:x.id,name:x.name})),
  ...suppliers.map(x=>({type:'suppliers',id:x.id,name:x.name})),
  ...employees.map(x=>({type:'employees',id:x.id,name:x.name})),
  {type:'expense',id:0,name:'المصروفات'}
 ];
}
function journalSideHtml(side,title,type='cash',id=''){
 return `<section class="journal-side" data-side="${side}" style="border:1px solid #dce6df;border-radius:12px;padding:12px;margin:8px 0"><h3>${title}</h3><div class="form-grid"><div class="field"><label>نوع الحساب</label><select name="${side}Type" required><option value="cash">صندوق أو بنك</option><option value="customers">عميل</option><option value="suppliers">مورد</option><option value="employees">موظف</option><option value="expense">المصروفات</option></select></div><div class="field journal-pick"><label>اختر الحساب</label><input name="${side}Search" list="${side}Choices" autocomplete="off" placeholder="ابدأ بكتابة الاسم"><datalist id="${side}Choices"></datalist></div></div></section>`;
}
window.journalForm=async(editId=null)=>{
 const old=editId?(await all('journals')).find(x=>Number(x.id)===Number(editId)):null;
 const currency=old?.currency||currencies[0][0];
 modal(old?'تعديل قيد يومية':'قيد يومية',`<form id="journalForm"><div class="form-grid">${field('التاريخ','date','date',old?.date||today(),true)}${sel('العملة','currency',currencies)}</div><div class="form-grid">${journalSideHtml('debit','الحساب المدين')}${journalSideHtml('credit','الحساب الدائن')}</div><div class="form-grid">${field('المبلغ','amount','number',old?.amount??'',true)}${field('البيان','note','text',old?.note||'',true)}</div><div class="form-actions"><button class="btn" type="submit" value="save">حفظ القيد</button><button class="btn gold" type="submit" value="print">حفظ وطباعة</button></div></form>`,async(form,el,submitter)=>{
  const cur=form.get('currency'),amount=num(form.get('amount'));if(amount<=0)throw Error('أدخل مبلغاً صحيحاً');
  const resolveSide=async side=>{const type=form.get(side+'Type'),raw=form.get(side+'Search').trim();if(type==='expense')return {type,id:0,name:'المصروفات'};const list=await journalAccounts(cur);const matches=list.filter(a=>a.type===type);const found=matches.find(a=>String(a.id)===raw||a.name.replace(/^(عميل|مورد|موظف):?\s*/,'').toLowerCase()===raw.toLowerCase());if(!found)throw Error(type==='customers'?'اختر عميلاً موجوداً من الاقتراحات':type==='suppliers'?'اختر مورداً موجوداً من الاقتراحات':type==='employees'?'اختر موظفاً موجوداً من الاقتراحات':'اختر صندوقاً أو بنكاً موجوداً');return found;};
  const debit=await resolveSide('debit'),credit=await resolveSide('credit');if(debit.type===credit.type&&String(debit.id)===String(credit.id))throw Error('يجب اختيار حسابين مختلفين');
  const data={...(old||{}),date:form.get('date'),currency:cur,debitType:debit.type,debitId:Number(debit.id),debitName:debit.name,creditType:credit.type,creditId:Number(credit.id),creditName:credit.name,amount,note:form.get('note'),updatedAt:new Date().toISOString()};let id;if(old){await put('journals',data);id=old.id;}else id=await add('journals',{...data,createdAt:new Date().toISOString()});if(submitter?.value==='print')await printJournal(id);
 });
 const form=$('#journalForm');form.elements.currency.value=currency;
 const configure=async(side,initialType,initialId)=>{
  const typeEl=form.elements[side+'Type'],input=form.elements[side+'Search'],listEl=$('#'+side+'Choices');typeEl.value=initialType||'cash';
  const refresh=async()=>{const type=typeEl.value;const accounts=await journalAccounts(form.elements.currency.value);const choices=accounts.filter(a=>a.type===type);if(type==='expense'){input.parentElement.style.display='none';input.value='';return;}input.parentElement.style.display='';input.value='';const fillOptions=q=>{const matches=choices.filter(a=>!q||a.name.toLowerCase().startsWith(q));listEl.innerHTML=matches.map(a=>`<option value="${esc(a.name)}"></option>`).join('');};fillOptions('');input.placeholder=type==='cash'?'اختر الصندوق أو البنك':type==='customers'?'اكتب بداية اسم العميل':type==='suppliers'?'اكتب بداية اسم المورد':'اكتب بداية اسم الموظف';input.dataset.accountId='';input.oninput=()=>{const q=input.value.trim().toLowerCase();fillOptions(q);const exact=choices.find(a=>a.name.toLowerCase()===q);input.dataset.accountId=exact?String(exact.id):'';};};
  typeEl.onchange=refresh;await refresh();if(initialType==='expense'){input.value='';}else if(initialId!=null){const a=(await journalAccounts(form.elements.currency.value)).find(x=>x.type===initialType&&Number(x.id)===Number(initialId));if(a)input.value=a.name;}
 };
 await configure('debit',old?.debitType||'cash',old?.debitId);await configure('credit',old?.creditType||'cash',old?.creditId);
 form.elements.currency.onchange=async()=>{await configure('debit',form.elements.debitType.value,null);await configure('credit',form.elements.creditType.value,null);};
};
window.removeJournal=async id=>{if(!confirm('هل تريد حذف القيد؟'))return;await del('journals',id);render();};
window.printJournal=async id=>{const r=(await all('journals')).find(x=>Number(x.id)===Number(id));if(!r)return;printRegister(`قيد يومية رقم ${r.id}`,[{date:r.date,number:r.id,party:`مدين: ${r.debitName} / دائن: ${r.creditName}`,description:r.note,amount:r.amount,currency:r.currency}],['التاريخ','رقم القيد','الحسابان','البيان','المبلغ']);};
function printRegister(title,rows,headers){const w=window.open('','_blank');if(!w){toast('اسمح بالنوافذ المنبثقة للطباعة');return;}const body=rows.slice().sort((a,b)=>String(a.date).localeCompare(String(b.date))).map(r=>`<tr><td>${esc(r.date||'')}</td><td>${esc(r.number??'')}</td><td>${esc(r.party||'')}</td><td>${esc(r.description||'')}</td><td>${money(r.amount,r.currency||'SAR')}</td></tr>`).join('');w.document.write(`<!doctype html><html dir="rtl"><meta charset="utf-8"><title>${title}</title>${printBaseStyles()}<h2>${title}</h2><table><thead><tr>${headers.map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${body||`<tr><td colspan="5">لا توجد بيانات</td></tr>`}</tbody></table><script>window.onload=()=>window.print()<\/script></html>`);w.document.close();}

window.voucherForm=async (store,editId=null)=>{
  const isReceipt=store==='receipts',isPayment=store==='payments',isExpense=store==='expenses';
  const old=editId?(await all(store)).find(x=>Number(x.id)===Number(editId)):null;
  if(editId&&!old){toast('السند غير موجود');return;}
  let people=[],selectedKind='customers';
  const accounts=await all('cashAccounts');
  if(!isExpense){
    const [customers,suppliers,employees]=await Promise.all([all('customers'),all('suppliers'),all('employees')]);
    people=[...customers.map(x=>({...x,kind:'customers',kindName:'عميل'})),...suppliers.map(x=>({...x,kind:'suppliers',kindName:'مورد'})),...employees.map(x=>({...x,kind:'employees',kindName:'موظف'}))];
    if(!people.length){toast('أضف عميلاً أو مورداً أو موظفاً أولاً');return;}
  }
  if(!accounts.length){toast('أضف حساباً مالياً في الصناديق والبنوك أولاً');return;}
  const title={receipts:'سند قبض',payments:'سند صرف',expenses:'سند مصروف'}[store];
  const html=`<form id="voucherForm">
    ${isExpense?field('بيان المصروف','title','text',old?.title||'',true):`
      <div class="form-grid"><div class="field"><label>نوع الطرف</label><select name="partyType"><option value="customers">عميل</option><option value="suppliers">مورد</option><option value="employees">موظف</option></select></div><div class="field"><label>اختر الطرف</label><select name="partyId" id="voucherParty" required></select></div></div>`}
    <div class="form-grid">${field('التاريخ','date','date',old?.date||today(),true)}${sel('العملة','currency',currencies)}${field('المبلغ','amount','number',old?.amount??'',true)}</div>
    <div class="field"><label>الحساب المالي</label><select name="accountId" required>${opts(accounts.map(a=>[a.id,`${a.name} - ${curName(a.currency)}`]))}</select></div>
    ${field('ملاحظات','note','text',old?.note||'')}
    <div class="panel"><p class="hint">${isReceipt?'سيضاف المبلغ إلى الحساب المالي المختار.':isPayment?'سيخصم المبلغ من الحساب المالي المختار.':'سيخصم مبلغ المصروف من الحساب المالي المختار.'}</p></div>
    <div class="form-actions"><button class="btn" type="submit" name="saveAction" value="save">حفظ</button><button class="btn gold" type="submit" name="saveAction" value="print">حفظ وطباعة</button></div></form>`;
  modal(title,html,async (form,formElement,submitter)=>{
    const amount=num(form.get('amount'));if(amount<=0)throw Error('أدخل مبلغاً صحيحاً');
    const account=accounts.find(x=>x.id===Number(form.get('accountId')));if(!account)throw Error('اختر الحساب المالي');
    const currency=form.get('currency');if(account.currency!==currency)throw Error('عملة الحساب المالي يجب أن تطابق عملة السند');
    const partyType=isExpense?null:form.get('partyType');
    const person=isExpense?null:people.find(x=>x.kind===partyType&&x.id===Number(form.get('partyId')));
    if(!isExpense&&!person)throw Error('اختر الطرف');
    const data={...(old||{}),partyId:person?.id||null,partyName:person?.name||'',partyType:person?.kind||null,title:form.get('title'),date:form.get('date'),currency,accountId:account.id,accountName:account.name,amount,note:form.get('note'),updatedAt:new Date().toISOString()};
    let savedId;if(old){await put(store,data);savedId=old.id;}else{savedId=await add(store,{...data,createdAt:new Date().toISOString()});}
    if(submitter?.value==='print') await printDoc(store,savedId);
  });
  const form=$('#voucherForm');
  if(!isExpense){
    const fillPeople=()=>{const kind=form.elements.partyType.value;form.elements.partyId.innerHTML=opts(people.filter(x=>x.kind===kind).map(x=>[x.id,x.name]));};
    form.elements.partyType.onchange=fillPeople;
    form.elements.partyType.value=old?.partyType||(isReceipt?'customers':'suppliers');
    fillPeople();
    if(old?.partyId)form.elements.partyId.value=String(old.partyId);
  }
  const syncAccounts=()=>{const currency=form.elements.currency.value;const list=accounts.filter(a=>a.currency===currency);form.elements.accountId.innerHTML=opts(list.map(a=>[a.id,a.name]));};
  form.elements.currency.addEventListener('change',syncAccounts);
  form.elements.currency.value=old?.currency||accounts[0].currency;syncAccounts();form.elements.accountId.value=String(old?.accountId||accounts.find(a=>a.currency===form.elements.currency.value)?.id||accounts[0].id);
};


// توحيد تصنيف المردود: المردود النقدي لا يظهر في كشف العميل/المورد.
function isCashSettledReturn(record){
  return record?.settlement==='cash' || (num(record?.cashAmount)>0 && record?.accountId!==null && record?.accountId!==undefined && record?.accountId!=='');
}

/* =====================================
   كشف حساب العميل والمورد والموظف
===================================== */

async function ledger(kind,id){

  const [invoices,receipts,payments,expenses,returns,journals]=await Promise.all([
    all(kind==='customers'?'sales':'purchases'),
    all('receipts'),
    all('payments'),
    all('expenses'),all(kind==='customers'?'salesReturns':'purchaseReturns'),all('journals')
  ]);

  let rows=[];

  if(kind==='customers'){

    /*
      فاتورة البيع تزيد مديونية العميل.
      سند القبض يخفض مديونية العميل.
    */
    invoices
      .filter(x=>x.partyId===id)
      .forEach(invoice=>{

        const paid=invoicePaid(invoice);

        rows.push({
          type:'فاتورة بيع',
          id:invoice.id,
          date:invoice.date,
          currency:invoice.currency,
          plus:invoice.total,
          minus:0,
          ref:invoice
        });

        /*
          عرض التحصيل المباشر من الفاتورة
          كحركة مستقلة في كشف الحساب.
        */
        (invoice.payments||[]).forEach(payment=>{
          rows.push({
            type:'تحصيل من فاتورة بيع',
            id:invoice.id,
            date:invoice.date,
            currency:invoice.currency,
            plus:0,
            minus:payment.amount,
            accountName:payment.accountName,
            ref:invoice
          });
        });
      });

    receipts.filter(x=>x.partyId===id&&(!x.partyType||x.partyType==='customers')).forEach(record=>rows.push({type:'سند قبض',id:record.id,date:record.date,currency:record.currency,plus:0,minus:record.amount,accountName:record.accountName,ref:record}));
    payments.filter(x=>x.partyId===id&&x.partyType==='customers').forEach(record=>rows.push({type:'سند صرف للعميل',id:record.id,date:record.date,currency:record.currency,plus:record.amount,minus:0,accountName:record.accountName,ref:record}));
    returns.filter(r=>r.partyId===id&&!isCashSettledReturn(r)&&(r.settlement==='account'||!r.settlement)).forEach(record=>rows.push({type:'مردود مبيعات (تسوية على حساب العميل)',id:record.id,date:record.date,currency:record.currency,plus:0,minus:record.total,accountName:'حساب العميل',ref:record}));

  }else if(kind==='suppliers'){

    /*
      فاتورة الشراء تزيد المبلغ المستحق للمورد.
      سند الصرف يخفض المبلغ المستحق للمورد.
    */
    invoices
      .filter(x=>x.partyId===id)
      .forEach(invoice=>{
        rows.push({
          type:'فاتورة شراء',
          id:invoice.id,
          date:invoice.date,
          currency:invoice.currency,
          plus:invoice.total,
          minus:0,
          ref:invoice
        });
      });

    payments.filter(x=>x.partyId===id&&(!x.partyType||x.partyType==='suppliers')).forEach(record=>rows.push({type:'سند صرف',id:record.id,date:record.date,currency:record.currency,plus:0,minus:record.amount,accountName:record.accountName,ref:record}));
    receipts.filter(x=>x.partyId===id&&x.partyType==='suppliers').forEach(record=>rows.push({type:'سند قبض من المورد',id:record.id,date:record.date,currency:record.currency,plus:record.amount,minus:0,accountName:record.accountName,ref:record}));

    returns.filter(r=>r.partyId===id&&!isCashSettledReturn(r)&&(r.settlement==='account'||!r.settlement)).forEach(record=>rows.push({type:'مردود مشتريات (تسوية على حساب المورد)',id:record.id,date:record.date,currency:record.currency,plus:0,minus:record.total,accountName:'حساب المورد',ref:record}));

  }else if(kind==='employees'){

    payments.filter(x=>x.partyId===id&&x.partyType==='employees').forEach(record=>rows.push({type:record.title==='سلفة موظف'?'سلفة موظف':'سند صرف للموظف',id:record.id,date:record.date,currency:record.currency,plus:record.amount,minus:0,accountName:record.accountName,ref:record}));
    receipts.filter(x=>x.partyId===id&&x.partyType==='employees').forEach(record=>rows.push({type:'سند قبض من الموظف',id:record.id,date:record.date,currency:record.currency,plus:0,minus:record.amount,accountName:record.accountName,ref:record}));
  }

  journals.forEach(j=>{
    const matchesDebit=j.debitType===kind&&Number(j.debitId)===Number(id),matchesCredit=j.creditType===kind&&Number(j.creditId)===Number(id);
    if(matchesDebit||matchesCredit){let plus=0,minus=0;if(kind==='suppliers'){plus=matchesCredit?j.amount:0;minus=matchesDebit?j.amount:0;}else{plus=matchesDebit?j.amount:0;minus=matchesCredit?j.amount:0;}rows.push({type:`قيد يومية #${j.id} (${matchesDebit?'مدين':'دائن'})`,id:j.id,date:j.date,currency:j.currency,plus,minus,accountName:matchesDebit?j.creditName:j.debitName,ref:j});}
  });
  return rows.sort((a,b)=>a.date.localeCompare(b.date)||a.id-b.id);
}


window.accountFor=async(kind,id)=>{

  const person=(await all(kind)).find(x=>x.id===id);

  if(!person)return;

  const rows=await ledger(kind,id);

  showLedger(person,rows,kind);
};


window.showAccount=async()=>{

  const kind=$('[name=kind]').value;
  const id=Number($('#accountPerson').value);

  if(!id){
    toast('اختر الحساب أولاً');
    return;
  }

  const person=(await all(kind)).find(x=>x.id===id);

  if(!person)return;

  const rows=await ledger(kind,id);

  // اربط زر الطباعة بكشف الحساب المعروض في صفحة الاستعلام.
  window.printLedgerFromPage=()=>printLedger(person.name,rows,kind);

  $('#accountResult').innerHTML=ledgerHTML(person,rows,kind);
};


/* =====================================
   عرض كشف الحساب
===================================== */

function ledgerHTML(person,rows,kind='customers'){

  const balances={};

  const body=rows.map(row=>{

    let balance=balances[row.currency]||0;

    balance+=num(row.plus)-num(row.minus);

    balances[row.currency]=balance;

    const direction=balance===0?'متوازن':
      kind==='suppliers'
        ?(balance>0?'دائن':'مدين')
        :(balance>0?'مدين':'دائن');

    const documentStore=
      row.type.includes('بيع')?'sales':
      row.type.includes('شراء')?'purchases':
      row.type.includes('قبض')?'receipts':
      row.type.includes('صرف')?'payments':
      'payments';

    return `
      <tr>
        <td>${row.date}</td>
        <td>${row.type} #${row.id}</td>
        <td>${row.accountName||'—'}</td>
        <td>${row.currency}</td>
        <td>${money(kind==='suppliers'?row.minus:row.plus,row.currency)}</td>
        <td>${money(kind==='suppliers'?row.plus:row.minus,row.currency)}</td>
        <td>
          ${money(Math.abs(balance),row.currency)}
          ${direction}
        </td>
        <td>
          <button class="btn light"
            onclick="printDoc('${documentStore}',${row.id})">
            عرض
          </button>
        </td>
      </tr>
    `;

  }).join('');

  const totals=currencies.map(currency=>{

    const balance=balances[currency[0]]||0;

    return `
      <span class="pill">
        ${currency[1]}:
        ${money(Math.abs(balance),currency[0])}
        ${balance===0?'متوازن':
          kind==='suppliers'
            ?(balance>0?'دائن':'مدين')
            :(balance>0?'مدين':'دائن')}
      </span>
    `;

  }).join(' ');

  return `
    <div class="panel" style="margin-top:14px">

      <div class="section-head">
        <h3>كشف حساب: ${esc(person?.name||'')}</h3>

        <button class="btn" onclick="printLedgerFromPage()">
          طباعة كشف الحساب
        </button>
      </div>

      <div>${totals}</div>

      ${table(
        ['التاريخ','الحركة','الحساب المالي','العملة','مدين','دائن','الرصيد','تفاصيل'],
        body
      )}

    </div>
  `;
}


let movementReportRows=[],movementReportRange={from:'',to:'',currency:'SAR'};
function paymentCategory(account){
  if(!account)return 'نقدي';
  if(account.type==='mada'||/مدى/i.test(account.name||''))return 'مدى';
  if(account.type==='bank')return 'بنكي';
  if(account.type==='transfer')return 'تحويل';
  return 'نقدي';
}
window.generateMovementReport=async()=>{
  const from=$('#reportFrom')?.value||today(),to=$('#reportTo')?.value||from,currency=$('#reportCurrency')?.value||'SAR';
  if(from>to){toast('تاريخ البداية يجب ألا يتجاوز تاريخ النهاية');return;}
  movementReportRange={from,to,currency};
  const [sales,purchases,receipts,payments,expenses,accounts,transfers]=await Promise.all([all('sales'),all('purchases'),all('receipts'),all('payments'),all('expenses'),all('cashAccounts'),all('cashTransfers')]);
  const accountById=new Map(accounts.map(a=>[Number(a.id),a]));const rows=[];
  const inRange=date=>date>=from&&date<=to;
  sales.filter(x=>x.currency===currency&&inRange(x.date)).forEach(inv=>{
    (inv.payments||[]).forEach(pay=>{const account=accountById.get(Number(pay.accountId));rows.push({date:inv.date,category:'بيع '+paymentCategory(account),type:'بيع',label:`فاتورة بيع رقم ${inv.id} - ${inv.partyName||''}`,amount:num(pay.amount),direction:'in',store:'sales',id:inv.id,accountName:pay.accountName||account?.name||''});});
    const paid=invoicePaid(inv);const due=Math.max(0,num(inv.total)-paid);if(due>0)rows.push({date:inv.date,category:'مبيعات آجلة',type:'بيع آجل',label:`فاتورة بيع رقم ${inv.id} - ${inv.partyName||''}`,amount:due,direction:'debt',store:'sales',id:inv.id,accountName:'آجل'});
  });
  purchases.filter(x=>x.currency===currency&&inRange(x.date)).forEach(inv=>rows.push({date:inv.date,category:'مشتريات',type:'شراء',label:`فاتورة شراء رقم ${inv.id} - ${inv.partyName||''}`,amount:num(inv.total),direction:'purchase',store:'purchases',id:inv.id,accountName:'آجل'}));
  receipts.filter(x=>x.currency===currency&&inRange(x.date)).forEach(x=>rows.push({date:x.date,category:'سندات قبض',type:'قبض',label:`سند قبض رقم ${x.id} - ${x.partyName||''}`,amount:num(x.amount),direction:'in',store:'receipts',id:x.id,accountName:x.accountName||''}));
  payments.filter(x=>x.currency===currency&&inRange(x.date)).forEach(x=>rows.push({date:x.date,category:'سندات صرف',type:'صرف',label:`سند صرف رقم ${x.id} - ${x.partyName||x.title||''}`,amount:num(x.amount),direction:'out',store:'payments',id:x.id,accountName:x.accountName||''}));
  expenses.filter(x=>x.currency===currency&&inRange(x.date)).forEach(x=>rows.push({date:x.date,category:'مصروفات',type:'مصروف',label:`مصروف رقم ${x.id} - ${x.title||x.note||''}`,amount:num(x.amount),direction:'out',store:'expenses',id:x.id,accountName:x.accountName||''}));
  transfers.filter(x=>x.currency===currency&&inRange(x.date)).forEach(x=>rows.push({date:x.date,category:'تحويلات بين الحسابات',type:'تحويل',label:`تحويل من ${x.fromAccountName} إلى ${x.toAccountName}`,amount:num(x.amount),direction:'transfer',store:'cashTransfers',id:x.id,accountName:x.fromAccountName+' ← '+x.toAccountName}));
  rows.sort((a,b)=>a.date.localeCompare(b.date)||a.id-b.id);movementReportRows=rows;
  const groups={};rows.forEach(r=>{groups[r.category]=(groups[r.category]||0)+r.amount;});
  const groupCards=Object.entries(groups).map(([name,total])=>`<button class="card report-card" onclick="showReportCategory('${esc(name)}')"><small>${esc(name)} · اضغط للتفاصيل</small><strong>${money(total,currency)}</strong></button>`).join('');
  const body=rows.map((r,i)=>`<tr><td>${esc(westernDigits(r.date))}</td><td>${esc(r.category)}</td><td>${esc(r.label)}</td><td>${esc(r.accountName)}</td><td>${money(r.amount,currency)}</td><td><button class="btn light" onclick="openReportDocument(${i})">عرض</button></td></tr>`).join('');
  $('#reportResult').innerHTML=`<div class="panel"><h3>ملخص الحركة من ${westernDigits(from)} إلى ${westernDigits(to)}</h3><div class="cards">${groupCards||'<p>لا توجد حركات في الفترة المحددة.</p>'}</div></div><div class="panel"><h3>تفاصيل جميع العمليات</h3>${table(['التاريخ','نوع الحركة','البيان','الحساب المالي','المبلغ','التفاصيل'],body)}</div>`;
  normalizeVisibleDigits();
};
window.showReportCategory=name=>{const rows=movementReportRows.filter(r=>r.category===name);$('#reportResult').insertAdjacentHTML('beforeend',`<div class="panel"><h3>تفاصيل ${esc(name)}</h3>${table(['التاريخ','البيان','الحساب المالي','المبلغ','فتح'],rows.map(r=>{const i=movementReportRows.indexOf(r);return `<tr><td>${esc(westernDigits(r.date))}</td><td>${esc(r.label)}</td><td>${esc(r.accountName)}</td><td>${money(r.amount,movementReportRange.currency)}</td><td><button class="btn light" onclick="openReportDocument(${i})">عرض المستند</button></td></tr>`;}).join(''))}</div>`);};
window.openReportDocument=(index)=>{const r=movementReportRows[index];if(r)printDoc(r.store,r.id);};
window.printMovementReport=async()=>{
  const currency=movementReportRange.currency;const groups={};movementReportRows.forEach(r=>groups[r.category]=(groups[r.category]||0)+r.amount);
  const header=await organizationPrintHeader();const body=movementReportRows.map(r=>`<tr><td>${esc(westernDigits(r.date))}</td><td>${esc(r.category)}</td><td>${esc(r.label)}</td><td>${esc(r.accountName)}</td><td>${money(r.amount,currency)}</td></tr>`).join('');
  const summary=Object.entries(groups).map(([k,v])=>`<tr><td>${esc(k)}</td><td>${money(v,currency)}</td></tr>`).join('');
  openPrintWindow(`<html dir="rtl"><head><meta charset="UTF-8"><title>تقرير الحركة</title>${printBaseStyles('@page{size:A4;margin:12mm}')}</head><body>${header}<h2>تقرير الحركة اليومية</h2><p>الفترة: ${westernDigits(movementReportRange.from)} إلى ${westernDigits(movementReportRange.to)} | العملة: ${esc(curName(currency))}</p><h3>ملخص حسب نوع الحركة</h3><table><thead><tr><th>النوع</th><th>الإجمالي</th></tr></thead><tbody>${summary}</tbody></table><h3>تفاصيل العمليات</h3><table><thead><tr><th>التاريخ</th><th>نوع الحركة</th><th>البيان</th><th>الحساب المالي</th><th>المبلغ</th></tr></thead><tbody>${body||'<tr><td colspan="5">لا توجد عمليات</td></tr>'}</tbody></table></body></html>`);
};
function openPrintWindow(html){const win=window.open('','_blank');if(!win){toast('اسمح بفتح النوافذ المنبثقة للطباعة');return;}win.document.write(html);win.document.close();}

function showLedger(person,rows,kind='customers'){

  $('#modalTitle').textContent='كشف حساب '+person.name;

  $('#modalBody').innerHTML=ledgerHTML(person,rows,kind);

  $('#modal').classList.remove('hidden');

  $('#closeModal').onclick=()=>{
    $('#modal').classList.add('hidden');
  };

  window.printLedgerFromPage=()=>{
    printLedger(person.name,rows,kind);
  };
}/* =====================================
   طباعة كشف الحساب
===================================== */

window.printLedger=async(personName,rows,kind='customers')=>{

  // افتح نافذة الطباعة مباشرة من ضغطة المستخدم قبل أي await،
  // حتى لا يمنع المتصفح النافذة باعتبارها منبثقة تلقائياً.
  const win=window.open('','_blank');
  if(!win){
    toast('اسمح بفتح النوافذ المنبثقة لهذا الموقع ثم أعد الطباعة');
    return;
  }

  const balances={};

  const body=rows.map(row=>{

    const currency=row.currency;

    balances[currency]=
      (balances[currency]||0)+
      num(row.plus)-num(row.minus);

    const balance=balances[currency];

    return `
      <tr>
        <td>${esc(westernDigits(row.date))}</td>
        <td>${esc(row.type)}</td>
        <td>${esc(row.accountName||'—')}</td>
        <td>${esc(currency)}</td>
        <td>${money(row.plus,currency)}</td>
        <td>${money(row.minus,currency)}</td>
        <td>${money(Math.abs(balance),currency)}
          ${balance>0?'مدين':balance<0?'دائن':'متوازن'}
        </td>
      </tr>
    `;
  }).join('');

  const totals=Object.entries(balances).map(([currency,balance])=>`
    <p>
      <strong>${esc(currency)}:</strong>
      ${money(Math.abs(balance),currency)}
      ${balance===0?'متوازن':
        kind==='suppliers'
          ?(balance>0?'دائن':'مدين')
          :(balance>0?'مدين':'دائن')}
    </p>
  `).join('');

  let orgHeader='';
  try{orgHeader=await organizationPrintHeader();}
  catch(error){console.error('تعذر تحميل ترويسة المؤسسة للطباعة',error);}
  const html=`
    <html dir="rtl">
    <head>
      <meta charset="UTF-8">
      <title>كشف حساب ${esc(personName)}</title>
      ${printBaseStyles('@page{size:A4;margin:12mm}')}
    </head>
    <body>
      ${orgHeader}
      <h2>كشف حساب ${esc(personName)}</h2>
      <p>تاريخ الطباعة: ${today()}</p>
      <table>
        <thead>
          <tr>
            <th>التاريخ</th>
            <th>الحركة</th>
            <th>الحساب المالي</th>
            <th>العملة</th>
            <th>مدين</th>
            <th>دائن</th>
            <th>الرصيد</th>
          </tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
      <div class="summary">
        <h3>الرصيد النهائي</h3>
        ${totals}
      </div>
      <script>window.onload=()=>window.print();<\/script>
    </body>
    </html>
  `;

  win.document.write(html);
  win.document.close();
};


/* إدارة مردودات الفواتير - شاشة تحرير كاملة مرتبطة بالمستند الأصلي */
window.returnForm=async(returnStore,invoiceId=null)=>{
  const isSale=returnStore==='salesReturns', sourceStore=isSale?'sales':'purchases';
  const invoices=await all(sourceStore);
  let invoice=invoices.find(x=>Number(x.id)===Number(invoiceId));
  if(!invoice){
    const query=prompt('ابحث برقم الفاتورة أو اسم العميل/المورد أو كود/اسم الصنف:');
    if(query===null)return;
    const q=query.trim().toLowerCase();
    const matches=invoices.filter(x=>(`${x.id} ${x.supplierInvoiceNo||''} ${x.partyName||''} ${(x.lines||[]).map(l=>`${l.code||''} ${l.name||''}`).join(' ')}`).toLowerCase().includes(q));
    if(matches.length===1)invoice=matches[0];
    else if(matches.length>1){const pick=prompt('اختر رقم الفاتورة من النتائج:\n'+matches.map(x=>`#${x.id} | ${x.partyName} | ${x.date}`).join('\n'));if(pick===null)return;invoice=matches.find(x=>String(x.id)===pick.trim());}
  }
  if(!invoice){toast('لم يتم العثور على الفاتورة الأصلية');return;}
  await buildReturn(returnStore,invoice,null);
};
window.editReturn=async(returnStore,id)=>{
  const record=(await all(returnStore)).find(x=>Number(x.id)===Number(id));if(!record)return;
  const source=returnStore==='salesReturns'?'sales':'purchases';
  const invoice=(await all(source)).find(x=>Number(x.id)===Number(record.originalInvoiceId));
  if(!invoice){toast('الفاتورة الأصلية غير موجودة');return;}
  await buildReturn(returnStore,invoice,record);
};
window.buildReturn=async(returnStore,invoice,editing=null)=>{
  const isSale=returnStore==='salesReturns', allReturns=await all(returnStore);
  const oldByKey=new Map((editing?.lines||[]).map(l=>[String(l.productId??l.code??l.name),num(l.qty)]));
  const returned={};
  allReturns.filter(r=>Number(r.originalInvoiceId)===Number(invoice.id)&&(!editing||Number(r.id)!==Number(editing.id))).forEach(r=>(r.lines||[]).forEach(l=>{const k=String(l.productId??l.code??l.name);returned[k]=(returned[k]||0)+num(l.qty);}));
  const accounts=(await all('cashAccounts')).filter(a=>a.currency===invoice.currency);
  const accountOptions=accounts.map(a=>`<option value="${a.id}" ${Number(editing?.accountId)===Number(a.id)?'selected':''}>${esc(a.name)} — ${esc(a.currency)}</option>`).join('');
  const lineRows=(invoice.lines||[]).map((l,i)=>{
    const key=String(l.productId??l.code??l.name), available=Math.max(0,num(l.qty)-(returned[key]||0)), initial=oldByKey.get(key)||0;
    return `<tr><td>${esc(l.code||'—')}</td><td>${esc(l.name)}</td><td>${num(l.qty)}</td><td>${num(returned[key]||0)}</td><td>${available+initial}</td><td><input class="return-qty" data-index="${i}" data-key="${esc(key)}" data-max="${available+initial}" type="number" min="0" max="${available+initial}" step="any" value="${initial}" style="width:90px" ${available+initial<=0?'disabled':''}></td><td>${money(l.price,invoice.currency)}</td></tr>`;
  }).join('');
  const html=`<form id="returnEditor">
    <div class="panel"><b>الفاتورة الأصلية: #${invoice.id}</b><p>الطرف: ${esc(invoice.partyName||'—')} | التاريخ: ${esc(invoice.date||'')} | العملة: ${esc(invoice.currency||'')}</p><p class="hint">حدد كمية كل صنف تريد إرجاعها. الكمية المتاحة محسوبة بعد خصم جميع المردودات السابقة.</p></div>
    <div class="table-wrap"><table><thead><tr><th>الكود</th><th>الصنف</th><th>الأصلية</th><th>مرتجع سابق</th><th>المتاح</th><th>كمية المردود</th><th>السعر</th></tr></thead><tbody>${lineRows}</tbody></table></div>
    <div class="form-grid"><div class="field"><label>تاريخ المردود</label><input type="date" name="date" value="${esc(editing?.date||today())}" required></div><div class="field"><label>تسوية المردود</label><select name="settlement" id="returnSettlement"><option value="account" ${editing?.settlement!=='cash'?'selected':''}>تسوية على حساب ${isSale?'العميل':'المورد'}</option><option value="cash" ${editing?.settlement==='cash'?'selected':''}>حركة في صندوق/بنك</option></select></div><div class="field" id="returnAccountField"><label>${isSale?'حساب رد المبلغ':'حساب استلام المبلغ'}</label><select name="accountId"><option value="">اختر الحساب</option>${accountOptions}</select></div></div>
    <div class="panel"><b>إجمالي المردود: <span id="returnTotal">0</span></b></div>
    <button class="btn" type="submit">${editing?'حفظ التعديلات':'حفظ المردود'}</button>
  </form>`;
  modal(editing?'تعديل مردود':'إنشاء مردود من الفاتورة الأصلية',html,async(fd,form)=>{
    const qtyInputs=[...form.querySelectorAll('.return-qty')], lines=[];
    qtyInputs.forEach(input=>{const i=Number(input.dataset.index),l=invoice.lines[i],qty=Number(input.value||0);if(!Number.isFinite(qty)||qty<0||qty>Number(input.dataset.max))throw new Error(`الكمية غير صحيحة للصنف ${l.name}؛ الحد المتاح ${input.dataset.max}`);if(qty>0)lines.push({...l,qty,total:qty*num(l.price)});});
    if(!lines.length)throw new Error('أدخل كمية مرتجعة لصنف واحد على الأقل');
    const total=lines.reduce((sum,l)=>sum+num(l.qty)*num(l.price),0);
    const settlement=String(fd.get('settlement')||'account').trim().toLowerCase()==='cash'?'cash':'account';
    let account=null;
    if(settlement==='cash'){account=accounts.find(a=>Number(a.id)===Number(fd.get('accountId')));if(!account)throw new Error('اختر حسابًا ماليًا صحيحًا بنفس عملة الفاتورة');}
    const products=await all('products'), updates=[];
    const oldLines=editing?.lines||[];
    const deltaByProduct=new Map();
    oldLines.forEach(l=>{const id=Number(l.productId);deltaByProduct.set(id,(deltaByProduct.get(id)||0)+(isSale?-num(l.qty):num(l.qty)));});
    lines.forEach(l=>{const id=Number(l.productId);deltaByProduct.set(id,(deltaByProduct.get(id)||0)+(isSale?num(l.qty):-num(l.qty)));});
    for(const [id,delta] of deltaByProduct){const product=products.find(p=>Number(p.id)===id);if(!product)throw new Error('الصنف غير موجود في المخزون: '+id);const next=num(product.qty)+delta;if(next<0)throw new Error(`المخزون غير كافٍ للصنف ${product.name}`);updates.push({...product,qty:next});}
    // سجل المردود نفسه هو القيد الوحيد: إما تسوية على الطرف أو حركة نقدية.
    // عند التحويل من نقدي إلى حساب (أو العكس) تزال بيانات التسوية القديمة تماماً.
    const rec={...(editing||{}),originalInvoiceId:invoice.id,partyId:invoice.partyId,partyName:invoice.partyName,date:fd.get('date'),currency:invoice.currency,lines,total,cashAmount:settlement==='cash'?total:0,accountId:settlement==='cash'?account.id:null,accountName:settlement==='cash'?account.name:null,settlementAccountName:settlement==='cash'?account.name:'تسوية على الحساب',settlement,note:'مردود مرتبط بالفاتورة الأصلية'};
    if(settlement==='account'){
      rec.cashAmount=0;rec.accountId=null;rec.accountName=null;
    }
    if(editing)await put(returnStore,{...rec,id:editing.id});else rec.id=await add(returnStore,rec);
    for(const product of updates)await put('products',product);
  });
  const updateTotal=()=>{const total=[...$('#modalBody').querySelectorAll('.return-qty')].reduce((sum,input)=>{const l=invoice.lines[Number(input.dataset.index)];return sum+Math.max(0,Number(input.value)||0)*num(l.price);},0);$('#returnTotal').textContent=money(total,invoice.currency);};
  $('#modalBody').querySelectorAll('.return-qty').forEach(input=>input.addEventListener('input',updateTotal));
  const settlementSelect=$('#returnSettlement'),accountField=$('#returnAccountField');
  const toggleAccount=()=>accountField.style.display=settlementSelect.value==='cash'?'':'none';settlementSelect.addEventListener('change',toggleAccount);toggleAccount();updateTotal();
};
window.removeReturn=async(returnStore,id)=>{
  const record=(await all(returnStore)).find(x=>Number(x.id)===Number(id));if(!record)return;
  if(!confirm('سيتم حذف المردود وعكس أثره على المخزون والأرصدة المحسوبة. هل تريد المتابعة؟'))return;
  const isSale=returnStore==='salesReturns',products=await all('products');
  for(const l of record.lines||[]){const product=products.find(p=>Number(p.id)===Number(l.productId));if(!product)continue;product.qty+=isSale?-num(l.qty):num(l.qty);await put('products',product);}
  await del(returnStore,Number(id));toast('تم حذف المردود وعكس أثره');await render();
};

/* =====================================
   طباعة الفواتير والسندات
===================================== */

window.printDoc=async(store,id)=>{
  if(store==='journals'){await printJournal(id);return;}
  const record=(await all(store)).find(item=>item.id===Number(id));if(!record){toast('المستند غير موجود');return;}
  const isSale=store==='sales'||store==='salesReturns',isPurchase=store==='purchases'||store==='purchaseReturns',isReturn=store==='salesReturns'||store==='purchaseReturns',isReceipt=store==='receipts',isPayment=store==='payments',isExpense=store==='expenses',isTransfer=store==='cashTransfers';
  const printAmount=value=>new Intl.NumberFormat('en-US',{maximumFractionDigits:2}).format(num(value));
  const title=store==='salesReturns'?'مردود مبيعات':store==='purchaseReturns'?'مردود مشتريات':isSale?'فاتورة ضريبية مبسطة':isPurchase?'فاتورة شراء':isReceipt?'سند قبض':isPayment?'سند صرف':isExpense?'سند مصروف':isTransfer?'سند تحويل':'مستند';
  const orgHeader=await organizationPrintHeader();
  const lines=(record.lines||[]).map(item=>{
    const raw=num(item.qty)*num(item.price);let beforeTax=raw,lineTax=0,lineTotal=raw;
    if(record.taxEnabled&&num(record.taxRate)>0){
      const rate=num(record.taxRate)/100;
      if(record.taxMode==='inclusive'){
        beforeTax=raw/(1+rate);lineTax=raw-beforeTax;lineTotal=raw;
      }else{
        beforeTax=raw;lineTax=raw*rate;lineTotal=raw+lineTax;
      }
    }
    return isSale
      ? `<tr><td>${esc(item.name||'')}</td><td>${westernDigits(item.qty)}</td><td>${printAmount(beforeTax)}</td><td>${printAmount(lineTax)}</td><td>${printAmount(lineTotal)}</td></tr>`
      : `<tr><td>${esc(westernDigits(item.code||''))}</td><td>${esc(item.name||'')}</td><td>${westernDigits(item.qty)}</td><td>${printAmount(item.price)}</td><td>${printAmount(lineTax)}</td><td>${printAmount(lineTotal)}</td></tr>`;
  }).join('');
  const paid=isSale?invoicePaid(record):0,remaining=isSale?Math.max(0,num(record.total)-paid):0;
  const partyName=record.partyName||record.customerName||record.supplierName||'';
  const isThermal=isSale||isReceipt||isPayment||isTransfer;
  const paymentDetails=isSale?(record.payments||[]).map(p=>`<tr><td>${esc(p.accountName||'')}</td><td>${printAmount(p.amount)}</td></tr>`).join(''):'';
  const printSettings=await getSettings();
  const invoiceNotes=isSale?printSettings.invoiceNotes||'':'';
  const invoiceFooterImage=isSale?printSettings.invoiceFooterImage||'':'';
  const barcode=isSale?code39Svg(record.id):'';
  const detailBlock=isSale||isPurchase?`<div class="info"><div>الطرف: ${esc(partyName||'—')}</div><div>التاريخ: ${esc(westernDigits(record.date||''))}</div><div>رقم الفاتورة: ${westernDigits(record.id)}</div></div>`:isTransfer?`<div class="info"><div>رقم التحويل: ${westernDigits(record.id)}</div><div>التاريخ: ${esc(westernDigits(record.date||''))}</div><div>من حساب: ${esc(record.fromAccountName)}</div><div>إلى حساب: ${esc(record.toAccountName)}</div><div>العملة: ${esc(record.currency)}</div><div>المبلغ: ${printAmount(record.amount)}</div><div>البيان: ${esc(record.note||'—')}</div></div>`:`<div class="info"><div>رقم السند: ${westernDigits(record.id)}</div><div>التاريخ: ${esc(westernDigits(record.date||''))}</div><div>الطرف: ${esc(partyName||'—')}</div><div>الحساب المالي: ${esc(record.accountName||'—')}</div><div>العملة: ${esc(record.currency||'')}</div><div>المبلغ: ${printAmount(record.amount)}</div><div>البيان: ${esc(record.title||record.note||'—')}</div></div>`;
  const notesText=String(record.note||'').trim();
  const notesBlock=notesText?`<div class="invoice-notes"><b>ملاحظات</b>${notesText.split(/\r?\n/).filter(Boolean).map(line=>`<div>${esc(line)}</div>`).join('')}</div>`:'';
  const discountBlock=(isSale||isPurchase)&&num(record.discount)>0?`<div>الخصم: ${printAmount(record.discount)}</div>`:'';
  const itemBlock=isSale||isPurchase?`<table class="invoice-items"><thead><tr>${isSale?'':'<th>رقم الصنف</th>'}<th>اسم الصنف</th><th>الكمية</th><th>السعر</th><th>الضريبة</th><th>الإجمالي</th></tr></thead><tbody>${lines}</tbody></table><div class="total"><div>الإجمالي قبل الضريبة: ${printAmount(record.subtotal)}</div>${discountBlock}<div>الضريبة (${westernDigits(record.taxRate||0)}%): ${printAmount(record.tax)}</div><h3>الإجمالي مع الضريبة: ${printAmount(record.total)}</h3>${isSale?`<div>المدفوع: ${printAmount(paid)}</div><div>المتبقي: ${printAmount(remaining)}</div><h4>تفاصيل التحصيل</h4><table><thead><tr><th>الحساب المالي</th><th>المبلغ</th></tr></thead><tbody>${paymentDetails}</tbody></table>`:''}</div>`:'';
  const thermalCss='@page{size:70mm auto;margin:0}html,body{width:70mm!important;min-width:70mm!important;max-width:70mm!important;margin:0!important;padding:0!important}body{box-sizing:border-box;width:58mm!important;padding:1.5mm!important;font-size:9.5px;line-height:1.2;overflow:visible!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}.org-header{display:block;width:100%;text-align:center;border:0;border-bottom:1px solid #555;padding:0 0 1mm;margin:0 0 1mm;break-inside:avoid;page-break-inside:avoid}.org-logo{display:block;width:100%!important;max-width:100%!important;max-height:22mm!important;height:auto!important;object-fit:contain;margin:0 auto 1mm}.org-details h2{font-size:13px;font-weight:800;line-height:1.2;margin:0 0 .5mm}.org-details div{font-size:9.5px;font-weight:700;line-height:1.2;margin:.15mm 0}.sale-title{font-size:13.5px;font-weight:800;text-align:center;border:1px solid #333;border-radius:1.5mm;padding:.8mm;margin:1mm 0 1mm;break-inside:avoid;page-break-inside:avoid}.info{width:100%;margin:.8mm 0;padding:.5mm 0;border:0;border-radius:0;font-size:9px;line-height:1.2;text-align:center;break-inside:avoid;page-break-inside:avoid}.info div{margin:.2mm 0;text-align:center}.center{width:100%;text-align:center;break-inside:avoid;page-break-inside:avoid}.barcode{display:block;width:92%!important;max-width:92%!important;height:10mm!important;margin:.5mm auto}.center>div{font-size:9px;font-weight:700}h1{font-size:13.5px;margin:.8mm 0}.invoice-items{width:100%!important;max-width:100%!important;table-layout:fixed;border-collapse:collapse;margin:.8mm 0;font-size:8.8px;break-inside:auto}.invoice-items th,.invoice-items td{border:0!important;border-bottom:.25mm solid #777!important;padding:.65mm .25mm;text-align:center!important;vertical-align:middle;overflow-wrap:normal;word-break:normal;white-space:normal;line-height:1.18}.invoice-items thead{border-top:.3mm solid #333;border-bottom:.4mm solid #333}.invoice-items th{font-size:8.5px;font-weight:800;background:transparent!important}.invoice-items th:nth-child(1),.invoice-items td:nth-child(1){width:40%;text-align:center!important;overflow-wrap:anywhere}.invoice-items th:nth-child(2),.invoice-items td:nth-child(2){width:10%;white-space:nowrap}.invoice-items th:nth-child(3),.invoice-items td:nth-child(3){width:16%;white-space:nowrap}.invoice-items th:nth-child(4),.invoice-items td:nth-child(4){width:16%;white-space:nowrap}.invoice-items th:nth-child(5),.invoice-items td:nth-child(5){width:18%;white-space:nowrap}.invoice-items tr{break-inside:avoid;page-break-inside:avoid}.total{width:100%;padding:.5mm 0;margin-top:.8mm;border:0;border-radius:0;font-size:9px;line-height:1.2;break-inside:avoid;page-break-inside:avoid}.total>div{margin:.25mm 0;text-align:center}.total h3{font-size:12px;font-weight:800;overflow-wrap:anywhere;white-space:normal;margin:.7mm 0;text-align:center;border:1px solid #333;border-radius:1mm;padding:1mm}.total h4{font-size:9px;margin:.6mm 0 .3mm;text-align:center}.total table{font-size:8.8px;margin:.3mm 0}.total table th,.total table td{border:0!important;border-bottom:.2mm solid #aaa!important;padding:.5mm;text-align:center}.invoice-notes{width:100%;border-top:1px dashed #555;padding-top:.8mm;margin-top:.8mm;font-size:9.2px;font-weight:700;line-height:1.3;text-align:center;overflow-wrap:anywhere;break-inside:auto}.invoice-notes b{display:block;text-align:center;font-size:10px;font-weight:800;margin-bottom:.5mm}.invoice-notes div{margin:.25mm 0;text-align:center;font-weight:700}.footer{text-align:center;margin:.7mm 0;font-size:8.5px;line-height:1.15;break-inside:avoid;page-break-inside:avoid}.footer p{margin:.25mm 0}.decorative-barcode-wrap{width:100%;margin:.6mm 0 0;break-inside:avoid;page-break-inside:avoid}.decorative-barcode{display:block;width:92%;height:7mm;margin:auto}.invoice-footer-image{display:block!important;width:106%!important;max-width:106%!important;min-width:0!important;height:auto!important;max-height:21mm!important;object-fit:contain!important;margin:.5mm auto 0;padding:0;break-inside:avoid;page-break-inside:avoid}img{max-width:100%;height:auto}*{box-sizing:border-box}';
  const css=isThermal?thermalCss:'@page{size:A4;margin:12mm}';
  const html=`<html dir="rtl"><head><meta charset="UTF-8"><title>${title}</title>${printBaseStyles(css)}</head><body class="${isSale?'sale-thermal':''}">${orgHeader}<h1 class="${isSale?'sale-title':''}">${title}</h1>${isSale?`<div class="center">${barcode}<div>رقم الفاتورة: ${westernDigits(record.id)}</div></div>`:''}${detailBlock}${itemBlock}${notesBlock}<div class="footer"><p>شكراً لتعاملكم معنا</p><p>تاريخ الطباعة: ${westernDigits(today())}</p></div>${isSale&&invoiceFooterImage?`<div class="decorative-barcode-wrap"><img class="invoice-footer-image" src="${invoiceFooterImage}" alt="صورة أسفل الفاتورة"></div>`:''}</body></html>`;
  openPrintWindow(html);
};


window.removeOrderItem=async id=>{await del('orders',Number(id));toast('تم حذف الصنف من كشف الطلبات');if(typeof window.refreshOrderListAfterDelete==='function')window.refreshOrderListAfterDelete(Number(id));};

/* =====================================
   حذف السجلات
===================================== */

window.removeRow=async(store,id)=>{

  if(!confirm('هل أنت متأكد من حذف هذا السجل؟'))return;

  await del(store,Number(id));

  toast('تم حذف السجل');

  await render();
};


/* =====================================
   حذف الفواتير مع تحديث المخزون
===================================== */

window.removeInvoice=async(store,id)=>{

  if(!confirm('سيتم حذف الفاتورة وإلغاء أثرها على المخزون. هل تريد المتابعة؟'))return;

  const invoice=(await all(store)).find(
    item=>item.id===Number(id)
  );

  if(!invoice)return;

  // لا تسمح بحذف فاتورة مرتبطة بأي مردود؛ احذف المردودات أولاً.
  const returnStore=store==='sales'?'salesReturns':store==='purchases'?'purchaseReturns':null;
  if(returnStore){
    const linkedReturns=(await all(returnStore)).filter(r=>Number(r.originalInvoiceId)===Number(id));
    if(linkedReturns.length){
      toast(`لا يمكن حذف الفاتورة رقم ${id} لأنها مرتبطة بـ ${linkedReturns.length} مردود. احذف المردودات المرتبطة أولاً ثم أعد المحاولة.`);
      return;
    }
  }

  const products=await all('products');

  // جهّز التغييرات أولاً حتى لا نحذف الفاتورة إذا تعذر عكس المخزون.
  const changes=[];

  for(const line of invoice.lines||[]){

    const product=products.find(
      p=>Number(p.id)===Number(line.productId)
    );

    if(!product)continue;

    const currentQty=num(product.qty);
    const nextQty=store==='sales'
      ?currentQty+num(line.qty)
      :currentQty-num(line.qty);

    // لا نحذف فاتورة شراء إذا كان ذلك سيجعل المخزون سالباً.
    if(store==='purchases'&&nextQty<0){
      throw new Error(
        'لا يمكن حذف فاتورة الشراء؛ الكمية الموجودة من الصنف '+
        product.name+' أقل من كمية الفاتورة. راجع فواتير البيع أولاً.'
      );
    }

    product.qty=nextQty;
    changes.push(product);
  }

  for(const product of changes){
    await put('products',product);
  }

  await del(store,Number(id));

  toast('تم حذف الفاتورة وتحديث المخزون');

  await render();
};


/* =====================================
   حذف الصنف
===================================== */

window.removeProduct=async id=>{

  const product=(await all('products')).find(
    item=>item.id===Number(id)
  );

  if(!product)return;

  const sales=await all('sales');
  const purchases=await all('purchases');

  const used=[...sales,...purchases].some(invoice=>
    (invoice.lines||[]).some(item=>
      item.productId===Number(id)
    )
  );

  if(used){
    toast('لا يمكن حذف صنف مستخدم في فواتير سابقة');
    return;
  }

  if(!confirm(`هل تريد حذف الصنف ${product.name}؟`))return;

  await del('products',Number(id));

  toast('تم حذف الصنف');

  await render();
};


/* =====================================
   حذف العميل أو المورد
===================================== */

window.removePerson=async(kind,id)=>{

  const person=(await all(kind)).find(
    item=>item.id===Number(id)
  );

  if(!person)return;

  if(kind==='employees'){
    const [payments,receipts]=await Promise.all([all('payments'),all('receipts')]);
    const hasMovement=[...payments,...receipts].some(item=>Number(item.partyId)===Number(id)&&item.partyType==='employees');
    if(hasMovement){toast('لا يمكن حذف موظف لديه سلف أو حركات مسجلة');return;}
  }else{
    const store=kind==='customers'?'sales':'purchases';
    const invoices=await all(store);

    const used=invoices.some(
      invoice=>Number(invoice.partyId)===Number(id)
    );

    if(used){
      toast('لا يمكن حذف طرف لديه فواتير مسجلة');
      return;
    }

    const [receipts,payments]=await Promise.all([all('receipts'),all('payments')]);
    const expectedType=kind;
    const hasVoucher=[...receipts,...payments].some(item=>Number(item.partyId)===Number(id)&&(!item.partyType||item.partyType===expectedType));

    if(hasVoucher){
      toast('لا يمكن حذف طرف لديه سندات مسجلة');
      return;
    }
  }

  if(!confirm(`هل تريد حذف ${person.name}؟`))return;

  await del(kind,Number(id));

  toast('تم الحذف');

  await render();
};/* =====================================
   إضافة حساب مالي: صندوق أو بنك
===================================== */

window.cashForm=()=>{

  const html=`
    <form id="cashForm">

      ${field('اسم الحساب','name','text','',true)}

      <div class="form-grid">
        ${sel('نوع الحساب','type',[
          ['cash','صندوق نقدي'],
          ['bank','حساب بنكي'],
          ['mada','شبكة مدى'],
          ['transfer','تحويلات']
        ])}

        ${sel('العملة','currency',currencies)}
      </div>

      ${field('الرصيد الافتتاحي','openingBalance','number','0')}

      ${field('ملاحظات','note')}

      <button class="btn">حفظ الحساب</button>

    </form>
  `;

  modal('إضافة حساب مالي',html,async form=>{

    const name=form.get('name').trim();

    if(!name)throw Error('اكتب اسم الحساب');

    const openingBalance=num(form.get('openingBalance'));

    await add('cashAccounts',{
      name,
      type:form.get('type'),
      currency:form.get('currency'),
      openingBalance,
      note:form.get('note'),
      createdAt:new Date().toISOString()
    });

    toast('تمت إضافة الحساب المالي');

    await render();
  });
};



/* تعديل وحذف الحسابات المالية مع حماية الحسابات المرتبطة بحركات */
async function cashAccountUsage(id){
 const [sales,receipts,payments,expenses,salesReturns,purchaseReturns,transfers,journals]=await Promise.all([
  all('sales'),all('receipts'),all('payments'),all('expenses'),all('salesReturns'),all('purchaseReturns'),all('cashTransfers'),all('journals')
 ]);
 let count=0;
 sales.forEach(r=>(r.payments||[]).forEach(x=>{if(Number(x.accountId)===Number(id))count++;}));
 [receipts,payments,expenses,salesReturns,purchaseReturns].forEach(rows=>rows.forEach(r=>{if(Number(r.accountId)===Number(id))count++;}));
 transfers.forEach(r=>{if(Number(r.fromAccountId)===Number(id)||Number(r.toAccountId)===Number(id))count++;});
 journals.forEach(r=>{if((r.debitType==='cash'&&Number(r.debitId)===Number(id))||(r.creditType==='cash'&&Number(r.creditId)===Number(id)))count++;});
 return count;
}
window.editCashAccount=async id=>{
 const account=(await all('cashAccounts')).find(a=>Number(a.id)===Number(id));if(!account)return;
 const html=`<form><div class="field"><label>اسم الحساب</label><input name="name" value="${esc(account.name)}" required></div><p class="hint">النوع والعملة لا يتغيران حتى لا تتأثر الحركات السابقة.</p><button class="btn">حفظ الاسم</button></form>`;
 modal('تعديل اسم الحساب',html,async form=>{const name=String(form.get('name')||'').trim();if(!name)throw Error('اكتب اسم الحساب');const allAccounts=await all('cashAccounts');if(allAccounts.some(a=>a.id!==account.id&&a.currency===account.currency&&a.type===account.type&&String(a.name).trim().toLowerCase()===name.toLowerCase()))throw Error('يوجد حساب آخر بالاسم نفسه والنوع والعملة');await put('cashAccounts',{...account,name});
  // تحديث أسماء الحسابات المحفوظة في التحويلات دون المساس بالمبالغ.
  for(const tr of await all('cashTransfers')){let changed=false;if(Number(tr.fromAccountId)===Number(id)){tr.fromAccountName=name;changed=true;}if(Number(tr.toAccountId)===Number(id)){tr.toAccountName=name;changed=true;}if(changed)await put('cashTransfers',tr);}
 });
};
window.deleteCashAccount=async id=>{
 const account=(await all('cashAccounts')).find(a=>Number(a.id)===Number(id));if(!account)return;
 const used=await cashAccountUsage(id);
 if(used){alert(`لا يمكن حذف الحساب «${account.name}» لوجود ${used} عملية مرتبطة به. احتفظ به حتى لا تتأثر السجلات المحاسبية.`);return;}
 if(!confirm(`هل تريد حذف الحساب «${account.name}»؟ لا يمكن التراجع عن الحذف.`))return;
 await del('cashAccounts',account.id);await render();toast('تم حذف الحساب');
};


/* تحويل بين الصناديق والبنوك */
window.cashTransferForm=async()=>{
  const accounts=await all('cashAccounts');
  if(accounts.length<2){toast('أضف حسابين ماليين على الأقل لإجراء التحويل');return;}
  const html=`<form id="cashTransferForm">
    <div class="form-grid">
      ${field('التاريخ','date','date',today(),true)}
      ${sel('العملة','currency',currencies)}
    </div>
    ${sel('من حساب','fromAccountId',accounts.map(a=>[a.id,a.name+' - '+curName(a.currency)]))}
    ${sel('إلى حساب','toAccountId',accounts.map(a=>[a.id,a.name+' - '+curName(a.currency)]))}
    ${field('المبلغ','amount','number','',true)}
    ${field('البيان','note','text','تحويل بين الحسابات')}
    <div class="form-actions"><button class="btn" type="submit" name="saveAction" value="save">حفظ</button><button class="btn gold" type="submit" name="saveAction" value="print">حفظ وطباعة</button></div>
  </form>`;
  modal('تحويل بين الصناديق والبنوك',html,async (form,formElement,submitter)=>{
    const currency=form.get('currency'),from=accounts.find(a=>a.id===Number(form.get('fromAccountId'))),to=accounts.find(a=>a.id===Number(form.get('toAccountId'))),amount=num(form.get('amount'));
    if(!from||!to||from.id===to.id)throw Error('اختر حسابين مختلفين');
    if(from.currency!==currency||to.currency!==currency)throw Error('يجب أن تكون عملة الحسابين مطابقة لعملة التحويل');
    if(amount<=0)throw Error('أدخل مبلغاً صحيحاً');
    const savedId=await add('cashTransfers',{date:form.get('date'),currency,fromAccountId:from.id,fromAccountName:from.name,toAccountId:to.id,toAccountName:to.name,amount,note:form.get('note'),createdAt:new Date().toISOString()});
    if(submitter?.value==='print') await printDoc('cashTransfers',savedId);
  });
  const form=$('#cashTransferForm');
  const sync=()=>{const currency=form.elements.currency.value;for(const name of ['fromAccountId','toAccountId']){const list=accounts.filter(a=>a.currency===currency);form.elements[name].innerHTML=opts(list.map(a=>[a.id,a.name]));}};
  form.elements.currency.value=accounts[0].currency;sync();form.elements.currency.onchange=sync;
};

/* =====================================
   حساب أرصدة الصناديق والبنوك
===================================== */

window.calculateCashBalances=async()=>computeCashBalances();

/* =====================================
   عرض أرصدة الصناديق والبنوك
===================================== */

window.renderCashBalances=async()=>{

  const accounts=await computeCashBalances();

  const container=$('#cashBalances');

  if(!container)return;

  if(!accounts.length){
    container.innerHTML=`
      <div class="empty">
        لا توجد حسابات مالية حتى الآن
      </div>
    `;
    return;
  }

  container.innerHTML=accounts.map(account=>`

    <div class="panel">

      <div class="section-head">
        <h3>${esc(account.name)}</h3>

        <span class="pill">
          ${
            account.type==='bank'?'بنك':
            account.type==='mada'?'مدى':
            account.type==='transfer'?'تحويلات':
            'صندوق'
          }
        </span>
      </div>

      <h2>${moneyWithCurrency(account.balance,account.currency)}</h2>

      <p class="hint">
        الرصيد الافتتاحي:
        ${moneyWithCurrency(account.openingBalance,account.currency)}
      </p>

      <p class="hint">
        العملة: ${esc(curName(account.currency))}
      </p>

      <button class="btn light" onclick="cashStatement(${account.id})">عرض كشف الحساب</button>
      <button class="btn" onclick="printCashStatement(${account.id})">طباعة كشف</button>

    </div>

  `).join('');
};


/* =====================================
   كشف حركة حساب مالي
===================================== */

window.cashStatement=async id=>{

  const account=(await all('cashAccounts')).find(
    item=>item.id===Number(id)
  );

  if(!account)return;

  const [sales,receipts,payments,expenses,transfers,salesReturns,purchaseReturns,purchases]=await Promise.all([
    all('sales'), all('receipts'), all('payments'), all('expenses'),
    all('cashTransfers'), all('salesReturns'), all('purchaseReturns'), all('purchases')
  ]);

  const rows=[];

  sales.forEach(invoice=>{

    if(invoice.currency!==account.currency)return;

    (invoice.payments||[]).forEach(payment=>{

      if(Number(payment.accountId)!==account.id)return;

      rows.push({
        date:invoice.date,
        type:'تحصيل فاتورة بيع',
        description:`فاتورة بيع رقم ${invoice.id}`,
        plus:num(payment.amount),
        minus:0
      });

    });
  });

  receipts.forEach(record=>{

    if(
      Number(record.accountId)!==account.id||
      record.currency!==account.currency
    )return;

    rows.push({
      date:record.date,
      type:'سند قبض',
      description:record.partyName||'قبض',
      plus:num(record.amount),
      minus:0
    });

  });

  payments.forEach(record=>{

    if(
      Number(record.accountId)!==account.id||
      record.currency!==account.currency
    )return;

    rows.push({
      date:record.date,
      type:'سند صرف',
      description:record.partyName||'صرف',
      plus:0,
      minus:num(record.amount)
    });

  });

  expenses.forEach(record=>{

    if(
      Number(record.accountId)!==account.id||
      record.currency!==account.currency
    )return;

    rows.push({
      date:record.date,
      type:'مصروف',
      description:record.title||record.note||'مصروف',
      plus:0,
      minus:num(record.amount)
    });

  });

  // مردود المبيعات المدفوع من هذا الحساب: خروج نقدي من الصندوق/البنك.
  salesReturns.forEach(record=>{
    if(record.currency!==account.currency || record.settlement!=='cash' || Number(record.accountId)!==Number(account.id))return;
    rows.push({date:record.date,type:'مردود مبيعات (رد نقدي)',description:`مردود رقم ${record.id} من فاتورة بيع ${record.originalInvoiceId} - ${record.partyName||''}`,plus:0,minus:(num(record.cashAmount)||num(record.total))});
  });
  // مردود المشتريات المستلم نقداً: دخول نقدي إلى الحساب.
  purchaseReturns.forEach(record=>{
    if(record.currency!==account.currency || record.settlement!=='cash' || Number(record.accountId)!==Number(account.id))return;
    rows.push({date:record.date,type:'مردود مشتريات (استرداد نقدي)',description:`مردود رقم ${record.id} من فاتورة شراء ${record.originalInvoiceId} - ${record.partyName||''}`,plus:(num(record.cashAmount)||num(record.total)),minus:0});
  });

  // فواتير الشراء المدفوعة مباشرة من حساب مالي، إن كانت بيانات الدفع محفوظة بالفاتورة.
  purchases.forEach(invoice=>{
    if(invoice.currency!==account.currency)return;
    (invoice.payments||[]).forEach(payment=>{
      if(Number(payment.accountId)===Number(account.id)) rows.push({date:invoice.date,type:'دفع فاتورة شراء',description:`فاتورة شراء رقم ${invoice.id} - ${invoice.partyName||''}`,plus:0,minus:num(payment.amount)});
    });
  });

  transfers.forEach(record=>{
    if(record.currency!==account.currency)return;
    if(Number(record.fromAccountId)===Number(account.id))rows.push({date:record.date,type:'تحويل صادر',description:`إلى ${record.toAccountName}`,plus:0,minus:num(record.amount)});
    if(Number(record.toAccountId)===Number(account.id))rows.push({date:record.date,type:'تحويل وارد',description:`من ${record.fromAccountName}`,plus:num(record.amount),minus:0});
  });

  rows.sort((a,b)=>a.date.localeCompare(b.date));

  let balance=num(account.openingBalance);

  const body=rows.map(row=>{

    balance+=row.plus-row.minus;

    return`
      <tr>
        <td>${esc(westernDigits(row.date))}</td>
        <td>${esc(row.type)}</td>
        <td>${esc(row.description)}</td>
        <td>${money(row.plus,account.currency)}</td>
        <td>${money(row.minus,account.currency)}</td>
        <td>${moneyWithCurrency(balance,account.currency)}</td>
      </tr>
    `;

  }).join('');

  const html=`
    <div class="panel">

      <h3>كشف حساب: ${esc(account.name)}</h3>

      <p>
        الرصيد الافتتاحي:
        ${moneyWithCurrency(account.openingBalance,account.currency)}
      </p>

      <table>
        <thead>
          <tr>
            <th>التاريخ</th>
            <th>الحركة</th>
            <th>البيان</th>
            <th>داخل</th>
            <th>خارج</th>
            <th>الرصيد</th>
          </tr>
        </thead>
        <tbody>
          ${body}
        </tbody>
      </table>

      <h3>
        الرصيد الحالي:
        ${moneyWithCurrency(balance,account.currency)}
      </h3>

      <button class="btn"
        onclick="printCashStatement(${account.id})">
        طباعة الكشف
      </button>

    </div>
  `;

  $('#modalTitle').textContent='كشف حركة الحساب المالي';
  $('#modalBody').innerHTML=html;
  $('#modal').classList.remove('hidden');
};


/* =====================================
   طباعة كشف حركة الحساب المالي
===================================== */

window.printCashStatement=async id=>{

  const account=(await all('cashAccounts')).find(
    item=>item.id===Number(id)
  );

  if(!account)return;

  const [sales,receipts,payments,expenses,transfers,salesReturns,purchaseReturns,purchases]=await Promise.all([
    all('sales'), all('receipts'), all('payments'), all('expenses'),
    all('cashTransfers'), all('salesReturns'), all('purchaseReturns'), all('purchases')
  ]);

  const rows=[];

  sales.forEach(invoice=>{
    (invoice.payments||[]).forEach(payment=>{
      if(
        Number(payment.accountId)===account.id&&
        invoice.currency===account.currency
      ){
        rows.push({
          date:invoice.date,
          type:'تحصيل فاتورة بيع',
          description:`فاتورة بيع رقم ${invoice.id}`,
          plus:num(payment.amount),
          minus:0
        });
      }
    });
  });

  receipts.forEach(record=>{
    if(
      Number(record.accountId)===account.id&&
      record.currency===account.currency
    ){
      rows.push({
        date:record.date,
        type:'سند قبض',
        description:record.partyName||'قبض',
        plus:num(record.amount),
        minus:0
      });
    }
  });

  payments.forEach(record=>{
    if(
      Number(record.accountId)===account.id&&
      record.currency===account.currency
    ){
      rows.push({
        date:record.date,
        type:'سند صرف',
        description:record.partyName||'صرف',
        plus:0,
        minus:num(record.amount)
      });
    }
  });

  expenses.forEach(record=>{
    if(
      Number(record.accountId)===account.id&&
      record.currency===account.currency
    ){
      rows.push({
        date:record.date,
        type:'مصروف',
        description:record.title||'مصروف',
        plus:0,
        minus:num(record.amount)
      });
    }
  });

  // مردود المبيعات المدفوع من هذا الحساب: خروج نقدي من الصندوق/البنك.
  salesReturns.forEach(record=>{
    if(record.currency!==account.currency || record.settlement!=='cash' || Number(record.accountId)!==Number(account.id))return;
    rows.push({date:record.date,type:'مردود مبيعات (رد نقدي)',description:`مردود رقم ${record.id} من فاتورة بيع ${record.originalInvoiceId} - ${record.partyName||''}`,plus:0,minus:(num(record.cashAmount)||num(record.total))});
  });
  // مردود المشتريات المستلم نقداً: دخول نقدي إلى الحساب.
  purchaseReturns.forEach(record=>{
    if(record.currency!==account.currency || record.settlement!=='cash' || Number(record.accountId)!==Number(account.id))return;
    rows.push({date:record.date,type:'مردود مشتريات (استرداد نقدي)',description:`مردود رقم ${record.id} من فاتورة شراء ${record.originalInvoiceId} - ${record.partyName||''}`,plus:(num(record.cashAmount)||num(record.total)),minus:0});
  });

  // فواتير الشراء المدفوعة مباشرة من حساب مالي، إن كانت بيانات الدفع محفوظة بالفاتورة.
  purchases.forEach(invoice=>{
    if(invoice.currency!==account.currency)return;
    (invoice.payments||[]).forEach(payment=>{
      if(Number(payment.accountId)===Number(account.id)) rows.push({date:invoice.date,type:'دفع فاتورة شراء',description:`فاتورة شراء رقم ${invoice.id} - ${invoice.partyName||''}`,plus:0,minus:num(payment.amount)});
    });
  });

  transfers.forEach(record=>{
    if(record.currency!==account.currency)return;
    if(Number(record.fromAccountId)===Number(account.id))rows.push({date:record.date,type:'تحويل صادر',description:`إلى ${record.toAccountName}`,plus:0,minus:num(record.amount)});
    if(Number(record.toAccountId)===Number(account.id))rows.push({date:record.date,type:'تحويل وارد',description:`من ${record.fromAccountName}`,plus:num(record.amount),minus:0});
  });

  rows.sort((a,b)=>a.date.localeCompare(b.date));

  let balance=num(account.openingBalance);

  const body=rows.map(row=>{

    balance+=row.plus-row.minus;

    return`
      <tr>
        <td>${esc(westernDigits(row.date))}</td>
        <td>${esc(row.type)}</td>
        <td>${esc(row.description)}</td>
        <td>${money(row.plus,account.currency)}</td>
        <td>${money(row.minus,account.currency)}</td>
        <td>${moneyWithCurrency(balance,account.currency)}</td>
      </tr>
    `;
  }).join('');

  const win=window.open('','_blank');

  if(!win){
    toast('اسمح بفتح النوافذ المنبثقة للطباعة');
    return;
  }

  const orgHeader=await organizationPrintHeader();
  win.document.write(`
    <html dir="rtl">
    <head>
      <meta charset="UTF-8">
      <title>كشف ${esc(account.name)}</title>
      ${printBaseStyles('@page{size:A4;margin:12mm}')}
    </head>
    <body>
      ${orgHeader}
      <h2>كشف حركة ${esc(account.name)}</h2>
      <p>الرصيد الافتتاحي: ${moneyWithCurrency(account.openingBalance,account.currency)}</p>
      <table>
        <thead>
          <tr>
            <th>التاريخ</th>
            <th>الحركة</th>
            <th>البيان</th>
            <th>داخل</th>
            <th>خارج</th>
            <th>الرصيد</th>
          </tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
      <h3>الرصيد النهائي: ${moneyWithCurrency(balance,account.currency)}</h3>
      <script>window.onload=()=>window.print();<\/script>
    </body>
    </html>
  `);

  win.document.close();
};


/* =====================================
   النسخ الاحتياطي للبيانات
===================================== */

window.backupData=async()=>{

  const stores=[
    'customers',
    'suppliers',
    'products',
    'sales',
    'purchases',
    'receipts',
    'payments',
    'expenses',
    'settings',
    'employees',
    'cashAccounts',
    'cashTransfers','salesReturns','purchaseReturns','journals','orders'
  ];

  const backup={
    app:'أبو حمزة للمحاسبة والإدارة',
    version:2,
    createdAt:new Date().toISOString(),
    data:{}
  };

  for(const store of stores){
    backup.data[store]=await all(store);
  }

  const blob=new Blob(
    [JSON.stringify(backup,null,2)],
    {type:'application/json'}
  );

  const url=URL.createObjectURL(blob);

  const link=document.createElement('a');

  link.href=url;
  link.download=`abu-hamza-backup-${today()}.json`;

  document.body.appendChild(link);
  link.click();
  link.remove();

  URL.revokeObjectURL(url);

  toast('تم تجهيز النسخة الاحتياطية');
};


/* =====================================
   استعادة نسخة احتياطية
===================================== */

window.restoreBackup=()=>{

  const picker=document.createElement('input');

  picker.type='file';
  picker.accept='.json,application/json';

  picker.onchange=async()=>{

    const file=picker.files[0];

    if(!file)return;

    try{

      const content=await file.text();

      const backup=JSON.parse(content);

      if(
        !backup||
        !backup.data||
        backup.app!=='أبو حمزة للمحاسبة والإدارة'
      ){
        throw Error('الملف ليس نسخة احتياطية صحيحة لهذا النظام');
      }

      const stores=[
        'customers',
        'suppliers',
        'products',
        'sales',
        'purchases',
        'receipts',
        'payments',
        'expenses',
        'settings',
        'employees',
        'cashAccounts',
        'cashTransfers','salesReturns','purchaseReturns','journals','orders'
      ];

      for(const store of stores){
        if(!Array.isArray(backup.data[store])){
          if(['cashTransfers','salesReturns','purchaseReturns','journals','orders'].includes(store)){backup.data[store]=[];continue;}
          throw Error(`بيانات ${store} غير موجودة أو غير صحيحة`);
        }
      }

      if(!confirm(
        'تحذير: استعادة النسخة ستستبدل البيانات الحالية بالكامل. هل تريد المتابعة؟'
      ))return;

      for(const store of stores){

        await clearStore(store);

        for(const record of backup.data[store]){
          await put(store,record);
        }
      }

      toast('تمت استعادة النسخة الاحتياطية');

      location.reload();

    }catch(error){

      alert(error.message||'تعذر استعادة النسخة الاحتياطية');

    }
  };

  picker.click();
};


/* =====================================
   مسح بيانات جدول من قاعدة البيانات
===================================== */

async function clearStore(storeName){

  if(stores.includes(storeName)){
    const existing=await all(storeName);
    for(const record of existing){if(record?.id!=null)await queueSyncChange(storeName,record.id,null,true);}
  }
  return new Promise((resolve,reject)=>{

    const transaction=db.transaction(
      storeName,
      'readwrite'
    );

    const request=transaction.objectStore(storeName).clear();

    request.onsuccess=()=>resolve();
    request.onerror=()=>reject(request.error);
    transaction.onerror=()=>reject(transaction.error);

  });
}/* =====================================
   سلفة الموظف
===================================== */

window.employeeAdvanceForm=async()=>{

  const employees=await all('employees');
  const accounts=await all('cashAccounts');

  if(!employees.length){
    toast('أضف موظفاً أولاً');
    return;
  }

  if(!accounts.length){
    toast('أضف حساباً مالياً أولاً');
    return;
  }

  const html=`
    <form id="employeeAdvanceForm">

      ${sel(
        'الموظف',
        'partyId',
        employees.map(employee=>[
          employee.id,
          employee.name
        ])
      )}

      <div class="form-grid">
        ${field('التاريخ','date','date',today(),true)}
        ${sel('العملة','currency',currencies)}
      </div>

      ${field('مبلغ السلفة','amount','number','',true)}

      <div class="field">
        <label>الحساب المالي الذي ستخرج منه السلفة</label>
        <select name="accountId" required>
          ${opts(accounts.map(account=>[
            account.id,
            `${account.name} - ${curName(account.currency)}`
          ]))}
        </select>
      </div>

      ${field('ملاحظات','note')}

      <div class="form-actions"><button class="btn" type="submit" name="saveAction" value="save">حفظ</button><button class="btn gold" type="submit" name="saveAction" value="print">حفظ وطباعة</button></div>

    </form>
  `;

  modal('سلفة موظف',html,async (form,formElement,submitter)=>{

    const employee=employees.find(
      item=>item.id===Number(form.get('partyId'))
    );

    const account=accounts.find(
      item=>item.id===Number(form.get('accountId'))
    );

    const amount=num(form.get('amount'));
    const currency=form.get('currency');

    if(!employee)throw Error('اختر الموظف');

    if(!account)throw Error('اختر الحساب المالي');

    if(amount<=0)throw Error('أدخل مبلغاً صحيحاً');

    if(account.currency!==currency){
      throw Error('عملة الحساب يجب أن تطابق عملة السلفة');
    }

    const id=await add('payments',{
      partyId:employee.id,
      partyName:employee.name,
      partyType:'employees',
      title:'سلفة موظف',
      date:form.get('date'),
      currency,
      accountId:account.id,
      accountName:account.name,
      amount,
      note:form.get('note'),
      createdAt:new Date().toISOString()
    });

    toast('تم تسجيل سلفة الموظف');

    if(submitter?.value==='print') await printDoc('payments',id);

    await render();
  });

  const form=$('#employeeAdvanceForm');

  form.elements.currency.value=accounts[0].currency;
  form.elements.accountId.value=accounts[0].id;

  form.elements.currency.addEventListener('change',()=>{

    const currency=form.elements.currency.value;

    const available=accounts.filter(
      account=>account.currency===currency
    );

    form.elements.accountId.innerHTML=
      opts(available.map(account=>[
        account.id,
        account.name
      ]));
  });
};


/* =====================================
   كشف حساب الموظف
===================================== */

window.showEmployeeLedger=async id=>{

  const employee=(await all('employees')).find(
    item=>item.id===Number(id)
  );

  if(!employee)return;

  const rows=await ledger('employees',employee.id);

  showLedger(employee,rows,'employees');
};


/* =====================================
   تقرير أرصدة الأطراف
===================================== */

window.getPartyBalances=async(kind)=>{

  const people=await all(kind);

  const result=[];

  for(const person of people){

    const rows=await ledger(kind,person.id);

    const balances={};

    rows.forEach(row=>{

      balances[row.currency]=
        (balances[row.currency]||0)+
        num(row.plus)-num(row.minus);

    });

    result.push({
      id:person.id,
      name:person.name,
      balances
    });
  }

  return result;
};


/* =====================================
   تحديث عرض الصناديق عند فتح الصفحة
===================================== */

window.refreshCashBalances=async()=>{

  if($('#cashBalances')){
    await renderCashBalances();
  }
};


/* =====================================
   أدوات فحص البيانات
===================================== */

window.checkAppData=async()=>{

  const stores=[
    'customers',
    'suppliers',
    'products',
    'sales',
    'purchases',
    'receipts',
    'payments',
    'expenses',
    'employees',
    'cashAccounts'
  ];

  const result={};

  for(const store of stores){
    result[store]=(await all(store)).length;
  }

  console.table(result);

  return result;
};


/* =====================================
   تشغيل التطبيق
===================================== */

async function repairDuplicateCashAccounts(){
 const accounts=await all('cashAccounts'),groups=new Map();
 const norm=v=>String(v||'').trim().replace(/\s+/g,' ').toLocaleLowerCase();
 for(const a of accounts){const key=[norm(a.name),a.currency,norm(a.type)].join('|');if(!groups.has(key))groups.set(key,[]);groups.get(key).push(a);}
 const duplicateGroups=[...groups.values()].filter(g=>g.length>1);if(!duplicateGroups.length)return;
 const refs=[
  ['sales',['payments'],'accountId'],['receipts',null,'accountId'],['payments',null,'accountId'],['expenses',null,'accountId'],
  ['salesReturns',null,'accountId'],['purchaseReturns',null,'accountId'],['cashTransfers',null,'fromAccountId'],['cashTransfers',null,'toAccountId'],['journals',null,'debitId'],['journals',null,'creditId']
 ];
 for(const group of duplicateGroups){
  group.sort((a,b)=>Number(a.id)-Number(b.id));const keep=group[0];let opening=num(keep.openingBalance);
  for(const dup of group.slice(1)){
   opening+=num(dup.openingBalance);
   for(const [store,nested,field] of refs){
    const rows=await all(store);for(const row of rows){let changed=false;
     if(nested){const arr=row[nested]||[];for(const item of arr){if(Number(item[field])===Number(dup.id)){item[field]=keep.id;changed=true;}}}
     else if(Number(row[field])===Number(dup.id)){row[field]=keep.id;changed=true;}
     if(changed)await put(store,row);
    }
   }
   await del('cashAccounts',dup.id);
  }
  if(num(keep.openingBalance)!==opening)await put('cashAccounts',{...keep,openingBalance:opening});
 }
}

window.addEventListener('load',async()=>{

  try{

    // يجب فتح قاعدة البيانات قبل أي قراءة أو كتابة.
    db=await openDB();

    const authenticated=await initializeAuthentication();
    if(!authenticated)return;
    await render();
    normalizeVisibleDigits();
    if(navigator.onLine)scheduleCloudSync();
    window.addEventListener('online',scheduleCloudSync);

    if($('#cashBalances')){
      await renderCashBalances();
    }

  }catch(error){

    console.error('App startup error:',error);

    const message=error?.message||'خطأ غير معروف';
    toast('تعذر تشغيل النظام: '+message);

    alert('تعذر تشغيل النظام: '+message);

  }

});
