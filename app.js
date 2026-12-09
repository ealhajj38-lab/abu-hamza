/* أبو حمزة - نظام الإدارة والحسابات */
const DB='abu_hamza_db', VER=4;

const stores=[
  'customers','suppliers','products','sales','purchases',
  'receipts','payments','expenses','settings','employees','cashAccounts'
];

const currencies=[
  ['SAR','ريال سعودي'],
  ['YER','ريال يمني'],
  ['USD','دولار أمريكي'],
  ['AED','درهم إماراتي']
];

let db,page='dashboard';

const $=s=>document.querySelector(s);
const num=v=>Number(v)||0;
const today=()=>new Date().toISOString().slice(0,10);

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[c]));

const curName=c=>currencies.find(x=>x[0]===c)?.[1]||c;

const money=(n,c)=>new Intl.NumberFormat('ar-SA',{
  maximumFractionDigits:2
}).format(num(n))+' '+curName(c);

/* فتح قاعدة البيانات مع المحافظة على البيانات القديمة */
function openDB(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(DB,VER);

    request.onupgradeneeded=()=>{
      const database=request.result;

      stores.forEach(name=>{
        if(!database.objectStoreNames.contains(name)){
          database.createObjectStore(name,{
            keyPath:'id',
            autoIncrement:true
          });
        }
      });
    };

    request.onsuccess=()=>{
      const database=request.result;
      database.onversionchange=()=>database.close();
      resolve(database);
    };
    request.onerror=()=>reject(request.error);
  });
}

function all(store){
  return new Promise((resolve,reject)=>{
    const request=db.transaction(store).objectStore(store).getAll();
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}

function add(store,data){
  return new Promise((resolve,reject)=>{
    const request=db.transaction(store,'readwrite')
      .objectStore(store).add(data);

    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}

function put(store,data){
  return new Promise((resolve,reject)=>{
    const request=db.transaction(store,'readwrite')
      .objectStore(store).put(data);

    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}

function del(store,id){
  return new Promise((resolve,reject)=>{
    const request=db.transaction(store,'readwrite')
      .objectStore(store).delete(Number(id));

    request.onsuccess=()=>resolve();
    request.onerror=()=>reject(request.error);
  });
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

      try{
        await save(new FormData(form),form);
        $('#modal').classList.add('hidden');
        await render();
        toast('تم الحفظ بنجاح');
      }catch(error){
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
      type="${type}"
      value="${esc(value)}"
      ${required?'required':''}
      ${type==='number'?'step="any"':''}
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

  if(old){
    return put('settings',{...old,...data,key:'main'});
  }

  return add('settings',{...data,key:'main'});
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
async function calculateCashBalances(){
  const [
    accounts,sales,receipts,payments,expenses
  ]=await Promise.all([
    all('cashAccounts'),
    all('sales'),
    all('receipts'),
    all('payments'),
    all('expenses')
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
      if(
        record.currency===account.currency &&
        Number(record.accountId)===account.id
      ){
        balance-=num(record.amount);
      }
    });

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
      calculateCashBalances()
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
              <td><b>${money(account.balance,account.currency)}</b></td>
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
      head('المخزون','＋ إضافة صنف','productForm()')+
      `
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
    const invoices=await all(page);

    root.innerHTML=
      head(
        page==='sales'?'فواتير المبيعات':'فواتير المشتريات',
        '＋ إنشاء فاتورة',
        `invoiceForm('${page}')`
      )+
      `
        <div class="field">
          <label>البحث برقم الفاتورة أو الطرف أو الصنف</label>
          <input id="invoiceSearch" placeholder="اكتب للبحث">
        </div>

        <div id="invoiceTable">${invoiceTable(page,invoices)}</div>
      `;

    $('#invoiceSearch').oninput=event=>{
      const query=event.target.value.trim().toLowerCase();

      const filtered=invoices.filter(invoice=>
        (`${invoice.id} ${invoice.partyName} ${
          (invoice.lines||[]).map(line=>line.name+' '+line.code).join(' ')
        }`).toLowerCase().includes(query)
      );

      $('#invoiceTable').innerHTML=invoiceTable(page,filtered);
    };

  }else if(['receipts','payments','expenses'].includes(page)){
    const records=await all(page);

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
    const [sales,purchases,receipts,payments,expenses]=await Promise.all([
      all('sales'),
      all('purchases'),
      all('receipts'),
      all('payments'),
      all('expenses')
    ]);

    root.innerHTML=head('التقارير')+
      `<p class="hint">ملخص الحركات المسجلة حسب العملة.</p>`+
      currencies.map(currency=>{
        const totalOf=list=>list
          .filter(x=>x.currency===currency[0])
          .reduce((sum,x)=>sum+(x.total||x.amount||0),0);

        return `
          <div class="panel" style="margin:12px 0">
            <b>${currency[1]}</b>
            <div class="cards">
              ${[
                ['المبيعات',totalOf(sales)],
                ['المشتريات',totalOf(purchases)],
                ['القبض',totalOf(receipts)],
                ['الصرف',totalOf(payments)],
                ['المصروفات',totalOf(expenses)]
              ].map(([label,total])=>`
                <div class="card">
                  <small>${label}</small>
                  <strong>${money(total,currency[0])}</strong>
                </div>
              `).join('')}
            </div>
          </div>
        `;
      }).join('');

  }else if(page==='settings'){
    const settings=await getSettings();

    root.innerHTML=
      head('الإعدادات والنسخ الاحتياطي')+
      `
        <div class="panel">
          <h3>إعداد الضريبة</h3>

          <form id="taxSettings">
            <div class="form-grid">
              <div class="field">
                <label>تفعيل الضريبة</label>
                <select name="taxEnabled">
                  <option value="false" ${!settings.taxEnabled?'selected':''}>متوقفة</option>
                  <option value="true" ${settings.taxEnabled?'selected':''}>مفعلة</option>
                </select>
              </div>

              ${field('نسبة الضريبة %','taxRate','number',settings.taxRate??15)}

              <div class="field">
                <label>طريقة السعر</label>
                <select name="taxMode">
                  <option value="inclusive" ${settings.taxMode!=='exclusive'?'selected':''}>السعر شامل الضريبة</option>
                  <option value="exclusive" ${settings.taxMode==='exclusive'?'selected':''}>إضافة الضريبة فوق السعر</option>
                </select>
              </div>
            </div>

            <button class="btn">حفظ إعدادات الضريبة</button>
          </form>

          <hr>

          <button class="btn" onclick="backupData()">تصدير نسخة احتياطية</button>

          <button type="button" class="btn light" onclick="restoreBackup()">
            استعادة نسخة
          </button>
        </div>
      `;

    $('#taxSettings').onsubmit=async event=>{
      event.preventDefault();

      const form=new FormData(event.target);

      await saveSettings({
        taxEnabled:form.get('taxEnabled')==='true',
        taxRate:num(form.get('taxRate')),
        taxMode:form.get('taxMode')
      });

      toast('تم حفظ إعدادات الضريبة');
    };

  }else if(page==='cash'){
    const accounts=await calculateCashBalances();

    root.innerHTML=
      head('الصناديق والبنوك','＋ إضافة حساب','cashForm()')+
      table(
        ['الرقم','اسم الحساب','النوع','العملة','الرصيد'],
        accounts.map(account=>`
          <tr>
            <td>${account.id}</td>
            <td>${esc(account.name)}</td>
            <td>${esc(account.type)}</td>
            <td>${account.currency}</td>
            <td><b>${money(account.balance,account.currency)}</b></td>
          </tr>
        `).join('')
      );
  }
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
          ${field('ملاحظات','note','text',old?.note||'')}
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

      const duplicate=products.some(product=>
        String(product.code||'').toLowerCase()===code.toLowerCase()
        &&product.id!==id
      );

      if(duplicate)throw Error('رقم الصنف موجود مسبقاً');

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

  if(!people.length){
    toast(isSale?'أضف عميلاً أولاً':'أضف مورداً أولاً');
    return;
  }

  if(!products.length){
    toast('أضف أصناف المخزون أولاً');
    return;
  }

  let lines=old?.lines?.map(line=>({...line}))||[
    {
      productId:products[0].id,
      qty:1,
      price:isSale?products[0].price:products[0].cost
    }
  ];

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

      ${sel(
        isSale?'العميل':'المورد',
        'partyId',
        people.map(person=>[person.id,person.name])
      )}

      <div class="form-grid">
        ${field('تاريخ الفاتورة','date','date',old?.date||today(),true)}
        ${sel('العملة','currency',currencies)}
      </div>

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

      <div class="invoice-total">
        المبلغ قبل الضريبة:
        <b id="subtotal">0</b>

        <br>

        قيمة الضريبة:
        <b id="taxAmount">0</b>

        <br>

        إجمالي الفاتورة:
        <b id="invTotal">0</b>
      </div>

      ${
        isSale
          ?`
            <hr>
            <h3>طريقة التحصيل</h3>

            <p class="hint">
              يمكنك توزيع مبلغ الفاتورة على أكثر من صندوق أو بنك.
              أي مبلغ غير محصل يبقى ديناً على العميل.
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

      ${field('ملاحظات الفاتورة','note','text',old?.note||'')}

      <button class="btn">حفظ الفاتورة</button>

    </form>
  `;

  modal(
    old?'تعديل '+title:title,
    html,
    async form=>{

      const currentLines=[
        ...$('#lines').querySelectorAll('.line-row')
      ].map(row=>{
        const productId=Number(
          row.querySelector('[name=productId]').value
        );

        const product=products.find(x=>x.id===productId);

        return {
          productId,
          code:product?.code||'',
          name:product?.name||'',
          qty:num(row.querySelector('[name=qty]').value),
          price:num(row.querySelector('[name=price]').value)
        };

      }).filter(line=>line.productId);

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
          product.id,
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
          throw Error('أحد الأصناف غير موجود');
        }

        if(isSale&&product.qty<quantity){
          throw Error(
            'الكمية غير كافية للصنف: '+product.name+
            '، المتوفر: '+product.qty
          );
        }
      }

      const rawTotal=currentLines.reduce(
        (sum,line)=>sum+line.qty*line.price,
        0
      );

      const enabled=form.get('taxEnabled')==='true';
      const rate=Math.max(0,num(form.get('taxRate')));
      const mode=form.get('taxMode');

      let subtotal=rawTotal;
      let tax=0;
      let total=rawTotal;

      if(enabled&&rate>0){
        if(mode==='inclusive'){
          subtotal=rawTotal/(1+rate/100);
          tax=rawTotal-subtotal;
        }else{
          tax=rawTotal*rate/100;
          total=rawTotal+tax;
        }
      }

      const party=people.find(
        person=>person.id===Number(form.get('partyId'))
      );

      if(!party){
        throw Error('اختر العميل أو المورد');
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

        if(paid>total+0.001){
          throw Error('مجموع التحصيل أكبر من إجمالي الفاتورة');
        }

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

        product.qty+=isSale
          ?-line.qty
          :line.qty;
      }

      for(const [id,product] of productMap){
        const original=latestProducts.find(x=>x.id===id);

        if(original&&product.qty!==original.qty){
          await put('products',product);
        }
      }

      const document={
        ...(old||{}),
        partyId:party.id,
        partyName:party.name,
        date:form.get('date'),
        currency:form.get('currency'),
        lines:currentLines,
        subtotal,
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

      if(old){
        await put(store,document);
      }else{
        await add(store,{
          ...document,
          createdAt:new Date().toISOString()
        });
      }
    }
  );

  /* تعبئة البيانات القديمة */
  const form=$('#invForm');

  form.elements.partyId.value=
    old?.partyId??people[0].id;

  form.elements.currency.value=
    old?.currency||'SAR';

  form.elements.taxEnabled.value=
    String(taxEnabled);

  form.elements.taxRate.value=taxRate;
  form.elements.taxMode.value=taxMode;

  /* إضافة سطر صنف */
  function addLineToUI(line={}){

    const product=products.find(
      x=>x.id===line.productId
    )||products[0];

    const row=document.createElement('div');

    row.className='line-row';

    row.innerHTML=`
      <div class="field">
        <label>الصنف</label>

        <select name="productId">
          ${opts(products.map(p=>[
            p.id,
            `${p.code||''} - ${p.name} (متوفر ${p.qty})`
          ]))}
        </select>
      </div>

      <div class="form-grid">
        ${field('الكمية','qty','number',line.qty??1)}
        ${field(
          'سعر الوحدة',
          'price',
          'number',
          line.price??(isSale?product.price:product.cost)
        )}
      </div>

      <button type="button" class="btn danger remove-line">
        حذف السطر
      </button>
    `;

    $('#lines').append(row);

    row.querySelector('[name=productId]').value=
      line.productId||product.id;

    row.querySelector('.remove-line').onclick=()=>{
      row.remove();
      calcTotal();
    };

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
      box.innerHTML='<p class="hint">لا توجد أصناف مطابقة</p>';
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
              type="number"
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
    }

    (old?.payments||[]).forEach(addPaymentRow);

    $('#addSalePayment').onclick=()=>{
      addPaymentRow();
    };

    form.elements.currency.addEventListener('change',()=>{
      $('#salePayments').innerHTML='';
      calcTotal();
    });
  }

  ['taxEnabled','taxRate','taxMode','currency'].forEach(name=>{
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

  const enabled=form.elements.taxEnabled.value==='true';
  const rate=Math.max(0,num(form.elements.taxRate.value));
  const mode=form.elements.taxMode.value;

  let subtotal=raw;
  let tax=0;
  let total=raw;

  if(enabled&&rate>0){

    if(mode==='inclusive'){
      subtotal=raw/(1+rate/100);
      tax=raw-subtotal;
    }else{
      tax=raw*rate/100;
      total=raw+tax;
    }
  }

  const currency=form.elements.currency.value;

  $('#subtotal').textContent=money(subtotal,currency);
  $('#taxAmount').textContent=money(tax,currency);
  $('#invTotal').textContent=money(total,currency);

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

window.voucherForm=async store=>{

  const isReceipt=store==='receipts';
  const isPayment=store==='payments';
  const isExpense=store==='expenses';

  const people=isExpense
    ?[]
    :await all(isReceipt?'customers':'suppliers');

  const accounts=await all('cashAccounts');

  if(!isExpense&&!people.length){
    toast(isReceipt?'أضف عميلاً أولاً':'أضف مورداً أولاً');
    return;
  }

  if(!accounts.length){
    toast('أضف حساباً مالياً في الصناديق والبنوك أولاً');
    return;
  }

  const title={
    receipts:'سند قبض من عميل',
    payments:'سند صرف لمورد',
    expenses:'سند مصروف'
  }[store];

  const html=`
    <form id="voucherForm">

      ${
        isExpense
          ?field('بيان المصروف','title','text','',true)
          :sel(
            isReceipt?'العميل':'المورد',
            'partyId',
            people.map(person=>[person.id,person.name])
          )
      }

      <div class="form-grid">
        ${field('التاريخ','date','date',today(),true)}
        ${sel('العملة','currency',currencies)}
        ${field('المبلغ','amount','number','',true)}
      </div>

      <div class="field">
        <label>الحساب المالي</label>
        <select name="accountId" required>
          ${opts(accounts.map(account=>[
            account.id,
            `${account.name} - ${curName(account.currency)}`
          ]))}
        </select>
      </div>

      ${field('ملاحظات','note')}

      <div class="panel">
        <p class="hint">
          ${
            isReceipt
              ?'سيتم إضافة المبلغ إلى الحساب المالي المختار وتخفيض مديونية العميل.'
              :isPayment
                ?'سيتم خصم المبلغ من الحساب المالي المختار وتخفيض مديونية المورد.'
                :'سيتم خصم قيمة المصروف من الحساب المالي المختار.'
          }
        </p>
      </div>

      <button class="btn">حفظ السند</button>

    </form>
  `;

  modal(
    title,
    html,
    async form=>{

      const amount=num(form.get('amount'));

      if(amount<=0){
        throw Error('أدخل مبلغاً صحيحاً');
      }

      const accountId=Number(form.get('accountId'));

      const account=accounts.find(
        x=>x.id===accountId
      );

      if(!account){
        throw Error('اختر الحساب المالي');
      }

      const currency=form.get('currency');

      if(account.currency!==currency){
        throw Error('عملة الحساب المالي يجب أن تطابق عملة السند');
      }

      const person=people.find(
        x=>x.id===Number(form.get('partyId'))
      );

      if(!isExpense&&!person){
        throw Error('اختر العميل أو المورد');
      }

      /*
        حفظ السند مع الحساب المالي.
      */
      const id=await add(store,{
        partyId:person?.id||null,
        partyName:person?.name||'',
        title:form.get('title'),
        date:form.get('date'),
        currency,
        accountId:account.id,
        accountName:account.name,
        amount,
        note:form.get('note'),
        createdAt:new Date().toISOString()
      });

      setTimeout(()=>{
        printDoc(store,id);
      },250);
    }
  );

  const form=$('#voucherForm');

  /* اختيار عملة الحساب عند تغيير عملة السند */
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

  /* اختيار عملة الحساب الأولى */
  const firstAccount=accounts[0];

  form.elements.currency.value=firstAccount.currency;

  form.elements.accountId.value=firstAccount.id;
};


/* =====================================
   كشف حساب العميل والمورد والموظف
===================================== */

async function ledger(kind,id){

  const [invoices,receipts,payments,expenses]=await Promise.all([
    all(kind==='customers'?'sales':'purchases'),
    all('receipts'),
    all('payments'),
    all('expenses')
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

    receipts
      .filter(x=>x.partyId===id)
      .forEach(record=>{
        rows.push({
          type:'سند قبض',
          id:record.id,
          date:record.date,
          currency:record.currency,
          plus:0,
          minus:record.amount,
          accountName:record.accountName,
          ref:record
        });
      });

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

    payments
      .filter(x=>x.partyId===id)
      .forEach(record=>{
        rows.push({
          type:'سند صرف',
          id:record.id,
          date:record.date,
          currency:record.currency,
          plus:0,
          minus:record.amount,
          accountName:record.accountName,
          ref:record
        });
      });

  }else if(kind==='employees'){

    const employeePayments=payments.filter(
      x=>x.partyId===id&&x.partyType==='employees'
    );

    employeePayments.forEach(record=>{
      rows.push({
        type:'سلفة موظف',
        id:record.id,
        date:record.date,
        currency:record.currency,
        plus:record.amount,
        minus:0,
        accountName:record.accountName,
        ref:record
      });
    });
  }

  return rows.sort((a,b)=>
    a.date.localeCompare(b.date)||a.id-b.id
  );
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

window.printLedger=(personName,rows,kind='customers')=>{

  const balances={};

  const body=rows.map(row=>{

    const currency=row.currency;

    balances[currency]=
      (balances[currency]||0)+
      num(row.plus)-num(row.minus);

    const balance=balances[currency];

    return `
      <tr>
        <td>${esc(row.date)}</td>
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

  const html=`
    <html dir="rtl">
    <head>
      <meta charset="UTF-8">
      <title>كشف حساب ${esc(personName)}</title>
      <style>
        body{font-family:Arial,sans-serif;padding:25px;color:#222}
        h2{text-align:center;margin-bottom:25px}
        table{width:100%;border-collapse:collapse;margin-top:20px}
        th,td{border:1px solid #aaa;padding:9px;text-align:center}
        th{background:#eee}
        .summary{margin-top:20px;padding:12px;border:1px solid #aaa}
        @media print{button{display:none}}
      </style>
    </head>
    <body>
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

  const win=window.open('','_blank');

  if(!win){
    toast('اسمح بفتح النوافذ المنبثقة للطباعة');
    return;
  }

  win.document.write(html);
  win.document.close();
};


/* =====================================
   طباعة الفواتير والسندات
===================================== */

window.printDoc=async(store,id)=>{

  const record=(await all(store)).find(
    item=>item.id===Number(id)
  );

  if(!record){
    toast('المستند غير موجود');
    return;
  }

  const isSale=store==='sales';
  const isPurchase=store==='purchases';
  const isReceipt=store==='receipts';
  const isPayment=store==='payments';
  const isExpense=store==='expenses';

  let title='مستند';

  if(isSale)title='فاتورة بيع';
  if(isPurchase)title='فاتورة شراء';
  if(isReceipt)title='سند قبض';
  if(isPayment)title='سند صرف';
  if(isExpense)title='سند مصروف';

  let lines='';

  if(isSale||isPurchase){

    lines=(record.lines||[]).map(item=>`
      <tr>
        <td>${esc(item.code||'')}</td>
        <td>${esc(item.name||'')}</td>
        <td>${num(item.qty)}</td>
        <td>${money(item.price,record.currency)}</td>
        <td>${money(item.qty*item.price,record.currency)}</td>
      </tr>
    `).join('');
  }

  const paid=isSale?invoicePaid(record):0;

  const remaining=isSale
    ?Math.max(0,num(record.total)-paid)
    :0;

  const paymentDetails=isSale
    ?(record.payments||[]).map(payment=>`
      <tr>
        <td>${esc(payment.accountName||'')}</td>
        <td>${money(payment.amount,record.currency)}</td>
      </tr>
    `).join('')
    :'';

  const partyName=record.partyName||
    record.customerName||
    record.supplierName||
    '';

  const accountName=record.accountName||'—';

  const details=isReceipt||isPayment||isExpense
    ?`
      <div class="info">
        <p><strong>الطرف:</strong> ${esc(partyName||'—')}</p>
        <p><strong>الحساب المالي:</strong> ${esc(accountName)}</p>
        <p><strong>العملة:</strong> ${esc(record.currency||'')}</p>
        <p><strong>المبلغ:</strong> ${money(record.amount,record.currency)}</p>
        <p><strong>البيان:</strong> ${esc(record.title||record.note||'—')}</p>
      </div>
    `
    :`
      <div class="info">
        <p><strong>الطرف:</strong> ${esc(partyName||'—')}</p>
        <p><strong>التاريخ:</strong> ${esc(record.date||'')}</p>
        <p><strong>رقم الفاتورة:</strong> ${record.id}</p>
      </div>
    `;

  const html=`
    <html dir="rtl">
    <head>
      <meta charset="UTF-8">
      <title>${title}</title>
      <style>
        body{font-family:Arial,sans-serif;padding:25px;color:#222}
        h2{text-align:center}
        .info{border:1px solid #bbb;padding:12px;margin:18px 0}
        table{width:100%;border-collapse:collapse;margin-top:15px}
        th,td{border:1px solid #aaa;padding:9px;text-align:center}
        th{background:#eee}
        .total{margin-top:20px;border:1px solid #aaa;padding:12px}
        .footer{text-align:center;margin-top:35px}
      </style>
    </head>
    <body>
      <h2>${title}</h2>

      ${details}

      ${
        isSale||isPurchase
        ?`
          <table>
            <thead>
              <tr>
                <th>رقم الصنف</th>
                <th>الصنف</th>
                <th>الكمية</th>
                <th>السعر</th>
                <th>الإجمالي</th>
              </tr>
            </thead>
            <tbody>${lines}</tbody>
          </table>

          <div class="total">
            <p>الإجمالي قبل الضريبة: ${money(record.subtotal,record.currency)}</p>
            <p>الضريبة: ${money(record.tax,record.currency)}</p>
            <h3>الإجمالي النهائي: ${money(record.total,record.currency)}</h3>

            ${
              isSale
              ?`
                <h3>المدفوع: ${money(paid,record.currency)}</h3>
                <h3>المتبقي: ${money(remaining,record.currency)}</h3>

                <h4>تفاصيل التحصيل</h4>
                <table>
                  <thead>
                    <tr><th>الحساب المالي</th><th>المبلغ</th></tr>
                  </thead>
                  <tbody>${paymentDetails}</tbody>
                </table>
              `
              :''
            }
          </div>
        `
        :''
      }

      <div class="footer">
        <p>شكراً لتعاملكم معنا</p>
        <p>تاريخ الطباعة: ${today()}</p>
      </div>

      <script>window.onload=()=>window.print();<\/script>
    </body>
    </html>
  `;

  const win=window.open('','_blank');

  if(!win){
    toast('اسمح بفتح النوافذ المنبثقة للطباعة');
    return;
  }

  win.document.write(html);
  win.document.close();
};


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
    const payments=await all('payments');
    const hasAdvance=payments.some(
      item=>Number(item.partyId)===Number(id)&&item.partyType==='employees'
    );
    if(hasAdvance){
      toast('لا يمكن حذف موظف لديه سلف أو حركات مسجلة');
      return;
    }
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

    const voucherStore=kind==='customers'?'receipts':'payments';
    const vouchers=await all(voucherStore);

    const hasVoucher=vouchers.some(
      item=>Number(item.partyId)===Number(id)&&item.partyType!=='employees'
    );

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


/* =====================================
   حساب أرصدة الصناديق والبنوك
===================================== */

window.calculateCashBalances=async()=>{

  const accounts=await all('cashAccounts');

  const [sales,receipts,payments,expenses]=await Promise.all([
    all('sales'),
    all('receipts'),
    all('payments'),
    all('expenses')
  ]);

  return accounts.map(account=>{

    let balance=num(account.openingBalance);

    /*
      تحصيلات فواتير البيع.
    */
    sales.forEach(invoice=>{

      if(invoice.currency!==account.currency)return;

      (invoice.payments||[]).forEach(payment=>{

        if(Number(payment.accountId)===Number(account.id)){
          balance+=num(payment.amount);
        }

      });
    });

    /*
      سندات القبض.
    */
    receipts.forEach(record=>{

      if(
        Number(record.accountId)===Number(account.id)&&
        record.currency===account.currency
      ){
        balance+=num(record.amount);
      }

    });

    /*
      سندات الصرف.
    */
    payments.forEach(record=>{

      if(
        Number(record.accountId)===Number(account.id)&&
        record.currency===account.currency
      ){
        balance-=num(record.amount);
      }

    });

    /*
      المصروفات.
    */
    expenses.forEach(record=>{

      if(
        Number(record.accountId)===Number(account.id)&&
        record.currency===account.currency
      ){
        balance-=num(record.amount);
      }

    });

    return{
      ...account,
      balance
    };

  });
};


/* =====================================
   عرض أرصدة الصناديق والبنوك
===================================== */

window.renderCashBalances=async()=>{

  const accounts=await calculateCashBalances();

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

      <h2>${money(account.balance,account.currency)}</h2>

      <p class="hint">
        الرصيد الافتتاحي:
        ${money(account.openingBalance,account.currency)}
      </p>

      <p class="hint">
        العملة: ${esc(curName(account.currency))}
      </p>

      <button class="btn light"
        onclick="cashStatement(${account.id})">
        كشف حركة الحساب
      </button>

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

  const [sales,receipts,payments,expenses]=await Promise.all([
    all('sales'),
    all('receipts'),
    all('payments'),
    all('expenses')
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

  rows.sort((a,b)=>a.date.localeCompare(b.date));

  let balance=num(account.openingBalance);

  const body=rows.map(row=>{

    balance+=row.plus-row.minus;

    return`
      <tr>
        <td>${esc(row.date)}</td>
        <td>${esc(row.type)}</td>
        <td>${esc(row.description)}</td>
        <td>${money(row.plus,account.currency)}</td>
        <td>${money(row.minus,account.currency)}</td>
        <td>${money(balance,account.currency)}</td>
      </tr>
    `;

  }).join('');

  const html=`
    <div class="panel">

      <h3>كشف حساب: ${esc(account.name)}</h3>

      <p>
        الرصيد الافتتاحي:
        ${money(account.openingBalance,account.currency)}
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
        ${money(balance,account.currency)}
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

  const [sales,receipts,payments,expenses]=await Promise.all([
    all('sales'),
    all('receipts'),
    all('payments'),
    all('expenses')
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

  rows.sort((a,b)=>a.date.localeCompare(b.date));

  let balance=num(account.openingBalance);

  const body=rows.map(row=>{

    balance+=row.plus-row.minus;

    return`
      <tr>
        <td>${esc(row.date)}</td>
        <td>${esc(row.type)}</td>
        <td>${esc(row.description)}</td>
        <td>${money(row.plus,account.currency)}</td>
        <td>${money(row.minus,account.currency)}</td>
        <td>${money(balance,account.currency)}</td>
      </tr>
    `;
  }).join('');

  const win=window.open('','_blank');

  if(!win){
    toast('اسمح بفتح النوافذ المنبثقة للطباعة');
    return;
  }

  win.document.write(`
    <html dir="rtl">
    <head>
      <meta charset="UTF-8">
      <title>كشف ${esc(account.name)}</title>
      <style>
        body{font-family:Arial;padding:25px}
        h2{text-align:center}
        table{width:100%;border-collapse:collapse;margin-top:20px}
        th,td{border:1px solid #aaa;padding:9px;text-align:center}
        th{background:#eee}
      </style>
    </head>
    <body>
      <h2>كشف حركة ${esc(account.name)}</h2>
      <p>الرصيد الافتتاحي: ${money(account.openingBalance,account.currency)}</p>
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
      <h3>الرصيد النهائي: ${money(balance,account.currency)}</h3>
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
    'cashAccounts'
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
        'cashAccounts'
      ];

      for(const store of stores){
        if(!Array.isArray(backup.data[store])){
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

      <button class="btn">حفظ السلفة</button>

    </form>
  `;

  modal('سلفة موظف',html,async form=>{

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

    setTimeout(()=>{
      printDoc('payments',id);
    },250);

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

window.addEventListener('load',async()=>{

  try{

    // يجب فتح قاعدة البيانات قبل أي قراءة أو كتابة.
    db=await openDB();

    await render();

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
