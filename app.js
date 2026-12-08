
/* أبو حمزة - نظام الإدارة والحسابات */
const DB='abu_hamza_db', VER=3;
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

    request.onsuccess=()=>resolve(request.result);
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

/* لوحة التحكم والصفحات */
async function render(){
  const root=$('#page');

  if(page==='dashboard'){
    const [customers,suppliers,products,sales,purchases]=
      await Promise.all([
        all('customers'),
        all('suppliers'),
        all('products'),
        all('sales'),
        all('purchases')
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
        </div>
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
        ['رقم','التاريخ','الطرف/البيان','العملة','المبلغ','إجراء'],
        records.map(record=>`
          <tr>
            <td>${record.id}</td>
            <td>${record.date}</td>
            <td>${esc(record.partyName||record.title||'')}</td>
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
    const [sales,purchases,receipts,payments]=await Promise.all([
      all('sales'),
      all('purchases'),
      all('receipts'),
      all('payments')
    ]);

    root.innerHTML=head('التقارير')+
      `<p class="hint">ملخص أولي للحركات المسجلة حسب العملة.</p>`+
      currencies.map(currency=>`
        <div class="panel" style="margin:12px 0">
          <b>${currency[1]}</b>
          <div class="cards">
            ${[
              ['المبيعات',sales],
              ['المشتريات',purchases],
              ['القبض',receipts],
              ['الصرف',payments]
            ].map(([label,list])=>{
              const total=list
                .filter(x=>x.currency===currency[0])
                .reduce((sum,x)=>sum+(x.total||x.amount||0),0);

              return `
                <div class="card">
                  <small>${label}</small>
                  <strong>${money(total,currency[0])}</strong>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `).join('');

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

          <button class="btn" onclick="backup()">تصدير نسخة احتياطية</button>

          <label class="btn light">
            استعادة نسخة
            <input hidden type="file" accept="application/json" onchange="restore(event)">
          </label>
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
    const accounts=await all('cashAccounts');

    root.innerHTML=
      head('الصناديق والبنوك','＋ إضافة حساب','cashForm()')+
      table(
        ['الرقم','اسم الحساب','النوع','العملة'],
        accounts.map(account=>`
          <tr>
            <td>${account.id}</td>
            <td>${esc(account.name)}</td>
            <td>${esc(account.type)}</td>
            <td>${account.currency}</td>
          </tr>
        `).join('')
      );
  }
}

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
    ['رقم الفاتورة','التاريخ','الطرف','الأصناف','الإجمالي','إجراءات'],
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
        عند تعديل فاتورة قديمة:
        نعيد أثرها السابق على المخزون أولاً.
      */

      if(old){
        for(const line of old.lines||[]){
          const product=productMap.get(line.productId);

          if(product){
            product.qty+=isSale
              ?num(line.qty)
              :-num(line.qty);
          }
        }
      }

      /*
        نجمع الكميات إذا تكرر الصنف
        في أكثر من سطر.
      */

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

      /*
        حساب الإجمالي والضريبة.
      */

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
        تطبيق حركة المخزون:
        البيع ينقص الكمية.
        الشراء يزيد الكمية.
      */

      for(const line of currentLines){
        const product=productMap.get(line.productId);

        product.qty+=isSale
          ?-line.qty
          :line.qty;
      }

      /*
        حفظ الأصناف المتأثرة.
      */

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

  /* تعبئة البيانات القديمة عند التعديل */

  const form=$('#invForm');

  form.elements.partyId.value=
    old?.partyId??people[0].id;

  form.elements.currency.value=
    old?.currency||'SAR';

  form.elements.taxEnabled.value=
    String(taxEnabled);

  form.elements.taxRate.value=taxRate;
  form.elements.taxMode.value=taxMode;

  /* إضافة سطر صنف إلى الفاتورة */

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

  /*
    البحث الفوري عن الأصناف:
    برقم الصنف أو الاسم أو جزء منه.
  */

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

  ['taxEnabled','taxRate','taxMode','currency'].forEach(name=>{
    form.elements[name].addEventListener('change',calcTotal);
  });

  calcTotal();
};


/* =====================================
   حساب إجمالي الفاتورة والضريبة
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
};

/* =====================================
   سندات القبض والصرف والمصروفات
===================================== */

window.voucherForm=async store=>{

  const isExpense=store==='expenses';

  const people=isExpense
    ?[]
    :await all(store==='receipts'?'customers':'suppliers');

  if(!isExpense&&!people.length){
    toast('أضف الطرف أولاً');
    return;
  }

  const title={
    receipts:'سند قبض',
    payments:'سند صرف',
    expenses:'مصروف جديد'
  }[store];

  modal(
    title,
    `
      <form>

        ${
          isExpense
            ?field('بيان المصروف','title','text','',true)
            :sel(
              'الطرف',
              'partyId',
              people.map(person=>[person.id,person.name])
            )
        }

        <div class="form-grid">
          ${field('التاريخ','date','date',today(),true)}
          ${sel('العملة','currency',currencies)}
          ${field('المبلغ','amount','number','',true)}
        </div>

        ${field('ملاحظات','note')}

        <button class="btn">حفظ السند</button>

      </form>
    `,
    async form=>{

      const amount=num(form.get('amount'));

      if(amount<=0){
        throw Error('أدخل مبلغاً صحيحاً');
      }

      const person=people.find(
        x=>x.id===Number(form.get('partyId'))
      );

      const id=await add(store,{
        partyId:person?.id||null,
        partyName:person?.name||'',
        title:form.get('title'),
        date:form.get('date'),
        currency:form.get('currency'),
        amount,
        note:form.get('note'),
        createdAt:new Date().toISOString()
      });

      setTimeout(()=>{
        printDoc(store,id);
      },250);
    }
  );
};


/* =====================================
   كشف حساب العميل والمورد
===================================== */

async function ledger(kind,id){

  if(kind==='employees'){
    return [];
  }

  const invoiceStore=
    kind==='customers'?'sales':'purchases';

  const voucherStore=
    kind==='customers'?'receipts':'payments';

  const [invoices,vouchers]=await Promise.all([
    all(invoiceStore),
    all(voucherStore)
  ]);

  const invoiceRows=invoices
    .filter(x=>x.partyId===id)
    .map(x=>({
      type:kind==='customers'?'فاتورة بيع':'فاتورة شراء',
      id:x.id,
      date:x.date,
      currency:x.currency,
      plus:x.total,
      minus:0,
      ref:x
    }));

  const voucherRows=vouchers
    .filter(x=>x.partyId===id)
    .map(x=>({
      type:kind==='customers'?'سند قبض':'سند صرف',
      id:x.id,
      date:x.date,
      currency:x.currency,
      plus:0,
      minus:x.amount,
      ref:x
    }));

  return [...invoiceRows,...voucherRows].sort((a,b)=>
    a.date.localeCompare(b.date)||a.id-b.id
  );
}


window.accountFor=async(kind,id)=>{

  const person=(await all(kind)).find(x=>x.id===id);

  if(!person)return;

  const rows=await ledger(kind,id);

  showLedger(person,rows);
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

  $('#accountResult').innerHTML=ledgerHTML(person,rows);
};


function ledgerHTML(person,rows){

  const balances={};

  const body=rows.map(row=>{

    let balance=balances[row.currency]||0;

    balance+=num(row.plus)-num(row.minus);

    balances[row.currency]=balance;

    const direction=
      balance>0?'مدين':
      balance<0?'دائن':'متوازن';

    const documentStore=
      row.type.includes('بيع')?'sales':
      row.type.includes('شراء')?'purchases':
      row.type.includes('قبض')?'receipts':'payments';

    return `
      <tr>
        <td>${row.date}</td>
        <td>${row.type} #${row.id}</td>
        <td>${row.currency}</td>
        <td>${money(row.plus,row.currency)}</td>
        <td>${money(row.minus,row.currency)}</td>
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
        ${balance>0?'مدين':balance<0?'دائن':'متوازن'}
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
        ['التاريخ','الحركة','العملة','مدين','دائن','الرصيد','تفاصيل'],
        body
      )}

    </div>
  `;
}


function showLedger(person,rows){

  $('#modalTitle').textContent='كشف حساب '+person.name;

  $('#modalBody').innerHTML=ledgerHTML(person,rows);

  $('#modal').classList.remove('hidden');

  $('#closeModal').onclick=()=>{
    $('#modal').classList.add('hidden');
  };

  window.printLedgerFromPage=()=>{
    printLedger(person.name,rows);
  };
}


/* =====================================
   طباعة كشف الحساب
===================================== */

window.printLedger=(name,rows)=>{

  const balances={};

  const body=rows.map(row=>{

    const balance=(balances[row.currency]||0)
      +num(row.plus)-num(row.minus);

    balances[row.currency]=balance;

    return `
      <tr>
        <td>${row.date}</td>
        <td>${row.type}</td>
        <td>${row.currency}</td>
        <td>${money(row.plus,row.currency)}</td>
        <td>${money(row.minus,row.currency)}</td>
        <td>${money(Math.abs(balance),row.currency)}</td>
      </tr>
    `;

  }).join('');

  printHTML(`
    <h2>أبو حمزة - كشف حساب</h2>
    <h3>${esc(name)}</h3>

    <table>
      <tr>
        <th>التاريخ</th>
        <th>الحركة</th>
        <th>العملة</th>
        <th>مدين</th>
        <th>دائن</th>
        <th>الرصيد</th>
      </tr>

      ${body}
    </table>
  `);
};


/* =====================================
   طباعة الفواتير والسندات
===================================== */

window.printDoc=async(store,id)=>{

  const record=(await all(store)).find(x=>x.id===id);

  if(!record)return;

  const titles={
    sales:'فاتورة مبيعات',
    purchases:'فاتورة مشتريات',
    receipts:'سند قبض',
    payments:'سند صرف',
    expenses:'سند مصروف'
  };

  const rows=(record.lines||[]).map(line=>`
    <tr>
      <td>${esc(line.code||'')}</td>
      <td>${esc(line.name)}</td>
      <td>${line.qty}</td>
      <td>${money(line.price,record.currency)}</td>
      <td>${money(line.qty*line.price,record.currency)}</td>
    </tr>
  `).join('');

  const body=record.lines
    ?`
      <table>
        <tr>
          <th>رقم الصنف</th>
          <th>الصنف</th>
          <th>الكمية</th>
          <th>السعر</th>
          <th>الإجمالي</th>
        </tr>
        ${rows}
      </table>

      <p>قبل الضريبة: ${money(record.subtotal??record.total,record.currency)}</p>

      <p>الضريبة: ${money(record.tax||0,record.currency)}</p>
    `
    :`
      <p>المبلغ: <b>${money(record.amount,record.currency)}</b></p>
    `;

  printHTML(`
    <div class="paper-head">
      <h1>أبو حمزة</h1>
      <h2>${titles[store]||'مستند'}</h2>
    </div>

    <p>
      رقم المستند:
      <b>${String(id).padStart(6,'0')}</b>
      التاريخ: ${record.date}
    </p>

    <p>الطرف: ${esc(record.partyName||record.title||'—')}</p>

    ${body}

    <h3>
      الإجمالي:
      ${money(record.total??record.amount,record.currency)}
    </h3>

    <p>ملاحظات: ${esc(record.note||'')}</p>

    <div class="signatures">
      <span>المستلم</span>
      <span>المحاسب</span>
      <span>الختم</span>
    </div>
  `);
};


function printHTML(html){

  const win=window.open('','_blank');

  if(!win){
    alert('اسمح بالنوافذ المنبثقة حتى تتمكن من الطباعة');
    return;
  }

  win.document.write(`
    <html lang="ar" dir="rtl">

      <head>
        <meta charset="utf-8">

        <title>أبو حمزة</title>

        <style>
          body{
            font-family:Arial,sans-serif;
            color:#222;
            padding:20mm;
          }

          h1{color:#123d32}

          table{
            width:100%;
            border-collapse:collapse;
            margin:20px 0;
          }

          td,th{
            border:1px solid #aaa;
            padding:10px;
            text-align:right;
          }

          .paper-head{
            text-align:center;
            border-bottom:3px double #123d32;
            padding-bottom:12px;
          }

          .signatures{
            display:flex;
            justify-content:space-between;
            margin-top:90px;
          }

          @page{
            size:A4;
            margin:15mm;
          }
        </style>

      </head>

      <body>

        ${html}

        <script>
          window.onload=()=>window.print();
        <\/script>

      </body>
    </html>
  `);

  win.document.close();
}


/* =====================================
   حذف السجلات والفواتير
===================================== */

window.removeRow=async(store,id)=>{

  if(!confirm('هل تريد حذف هذا السجل؟'))return;

  await del(store,id);

  await render();

  toast('تم الحذف');
};


window.removeInvoice=async(store,id)=>{

  if(!confirm(
    'سيتم حذف الفاتورة وإلغاء أثرها على المخزون. هل تريد المتابعة؟'
  ))return;

  const invoice=(await all(store)).find(x=>x.id===id);

  if(!invoice)return;

  const products=await all('products');

  const changes=new Map(
    products.map(product=>[
      product.id,
      {...product}
    ])
  );

  /*
    حذف فاتورة البيع يعيد الكمية للمخزون.
    حذف فاتورة الشراء ينقص الكمية من المخزون.
  */

  for(const line of invoice.lines||[]){

    const product=changes.get(line.productId);

    if(!product)continue;

    product.qty+=store==='sales'
      ?num(line.qty)
      :-num(line.qty);

    if(product.qty<0){

      alert(
        'لا يمكن حذف الفاتورة لأن مخزون الصنف '+
        product.name+
        ' سيصبح بالسالب.'
      );

      return;
    }
  }

  for(const product of changes.values()){

    const original=products.find(x=>x.id===product.id);

    if(original&&product.qty!==original.qty){
      await put('products',product);
    }
  }

  await del(store,id);

  await render();

  toast('تم حذف الفاتورة وتحديث المخزون');
};


window.removeProduct=async id=>{

  const sales=await all('sales');
  const purchases=await all('purchases');

  const used=[...sales,...purchases].some(invoice=>
    (invoice.lines||[]).some(line=>line.productId===id)
  );

  if(used){
    alert('لا يمكن حذف صنف مستخدم في فاتورة. يمكنك تعديل بياناته بدلاً من ذلك.');
    return;
  }

  if(confirm('هل تريد حذف الصنف؟')){
    await del('products',id);
    await render();
  }
};


window.removePerson=async(store,id)=>{

  let documents=[];

  if(store==='customers'){
    documents=await all('sales');
  }

  if(store==='suppliers'){
    documents=await all('purchases');
  }

  if(documents.some(x=>x.partyId===id)){
    alert('لا يمكن حذف طرف لديه فواتير مسجلة');
    return;
  }

  if(confirm('هل تريد حذف هذا السجل؟')){
    await del(store,id);
    await render();
  }
};


/* =====================================
   الصناديق والحسابات البنكية
===================================== */

window.cashForm=()=>{

  modal(
    'إضافة حساب صندوق أو بنك',

    `
      <form>

        <div class="form-grid">

          ${field('اسم الحساب','name','text','',true)}

          ${sel('نوع الحساب','type',[
            ['cash','صندوق نقدي'],
            ['mada','مدى'],
            ['bank','حساب بنكي'],
            ['transfer','تحويل بنكي']
          ])}

          ${sel('العملة','currency',currencies)}

        </div>

        <button class="btn">حفظ الحساب</button>

      </form>
    `,

    async form=>{

      const name=form.get('name').trim();

      if(!name)throw Error('اسم الحساب مطلوب');

      await add('cashAccounts',{
        name,
        type:form.get('type'),
        currency:form.get('currency'),
        openingBalance:0
      });
    }
  );
};


/* =====================================
   النسخ الاحتياطي والاستعادة
===================================== */

window.backup=async()=>{

  const data={
    app:'abu-hamza',
    version:3,
    createdAt:new Date().toISOString(),
    stores:{}
  };

  for(const store of stores){
    data.stores[store]=await all(store);
  }

  const blob=new Blob(
    [JSON.stringify(data,null,2)],
    {type:'application/json'}
  );

  const url=URL.createObjectURL(blob);

  const link=document.createElement('a');

  link.href=url;
  link.download='abu-hamza-backup.json';

  link.click();

  setTimeout(()=>{
    URL.revokeObjectURL(url);
  },1000);

  toast('تم تجهيز النسخة الاحتياطية');
};


window.restore=async event=>{

  try{

    const file=event.target.files?.[0];

    if(!file)return;

    const data=JSON.parse(await file.text());

    if(!data.stores){
      throw Error('ملف غير صالح');
    }

    if(!confirm(
      'سيتم استيراد البيانات وإضافتها إلى البيانات الحالية. متابعة؟'
    ))return;

    for(const store of stores){

      for(const record of data.stores[store]||[]){

        const copy={...record};

        delete copy.id;

        await add(store,copy);
      }
    }

    toast('تم استيراد البيانات');

    await render();

  }catch(error){

    alert(error.message||'تعذر استيراد الملف');

  }finally{

    event.target.value='';
  }
};


/* =====================================
   تشغيل النظام
===================================== */

$('#backupTop').onclick=backup;

(async()=>{

  try{

    db=await openDB();

    $('#connection').textContent=
      navigator.onLine?'● متصل':'● دون اتصال';

    await render();

    if('serviceWorker' in navigator){

      navigator.serviceWorker
        .register('./sw.js')
        .catch(error=>console.error(error));
    }

  }catch(error){

    console.error(error);

    alert('تعذر فتح قاعدة البيانات المحلية');

  }

})();
