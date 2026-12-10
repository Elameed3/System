let shop={},cat='';
function store(k,v){try{if(v===undefined)return JSON.parse(localStorage.getItem(k));localStorage.setItem(k,JSON.stringify(v))}catch{return null}}
const setTheme=t=>{document.documentElement.dataset.theme=t;store('theme',t);$('#theme').textContent=t==='dark'?'☀︎ نهاري':'⏾ ليلي'};
setTheme('dark');
$('#theme').onclick=()=>setTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');
const pic=(i,c='')=>i.image?`<img class="pic ${c}" src="${esc(i.image)}" alt="">`:'';
async function toWebp(file){
 const img=await createImageBitmap(file,{imageOrientation:'from-image'}).catch(()=>{toast('الملف ليس صورة صالحة');throw new Error('img')}),k=Math.min(1,1600/Math.max(img.width,img.height)),c=document.createElement('canvas');
 c.width=Math.round(img.width*k);c.height=Math.round(img.height*k);c.getContext('2d').drawImage(img,0,0,c.width,c.height);
 let q=.9,url;do{url=c.toDataURL('image/webp',q);q-=.1}while(url.length>600000&&q>.2);
 if(!url.startsWith('data:image/webp')){toast('المتصفح لا يدعم WebP، استخدم Chrome أو Edge');throw new Error('webp')}return url}
$('#dlg').addEventListener('change',async e=>{const t=e.target;if(t.type!=='file'||!t.files[0])return;let p=t.parentNode.querySelector('.pv');if(!p){p=document.createElement('small');p.className='pv';p.style.display='block';t.parentNode.append(p)}
 try{const u=await toWebp(t.files[0]);p.innerHTML=`<img class="pic prod" src="${u}" alt=""><br>تم التحويل إلى WebP: ${Math.round(t.files[0].size/1024)} ك.ب ← ${Math.round(u.length*.75/1024)} ك.ب`}catch{p.textContent=''}});
const spent=l=>{const n=new Date();return l.filter(x=>{const d=new Date(x.createdAt);return d.getMonth()===n.getMonth()&&d.getFullYear()===n.getFullYear()}).reduce((s,x)=>s+x.amount,0)};
function charts(inv){
 const days=[...Array(7)].map((_,i)=>{const d=new Date();d.setDate(d.getDate()-6+i);return[d.toLocaleDateString('ar-EG',{weekday:'long'}),inv.filter(v=>new Date(v.createdAt).toDateString()===d.toDateString()).reduce((s,v)=>s+netInvoiceTotal(v),0)]});
 const sold={};inv.forEach(v=>v.lines.forEach(l=>sold[l.name]=(sold[l.name]||0)+l.qty));
 const bars=l=>{const max=Math.max(1,...l.map(x=>x[1]));return l.map(([n,v])=>`<div class="row"><span>${esc(n)}</span><i style="width:${v/max*55}%"></i>${v}</div>`).join('')||'لا توجد مبيعات بعد'};
 return `<h3>مبيعات آخر 7 أيام</h3>${bars(days)}`}
pages.expenses=async()=>crud('expenses',await api('expenses'),[['title','البيان'],['amount','المبلغ','number']],['البيان','المبلغ','التاريخ',''],x=>[x.title,x.amount,fmtDT(x.createdAt)],x=>x.title);
const beep=()=>{if(store('beep')===false)return;try{const a=new AudioContext(),o=a.createOscillator();o.connect(a.destination);o.frequency.value=880;o.start();o.stop(a.currentTime+.12)}catch{}};
pages.pos=async()=>{items=await api('items');cat='';let method='نقدي';
 main.innerHTML=`<div class="pos"><section><div class="bar"><input id="s" placeholder="ابحث بالاسم أو امسح الباركود (F3)" style="flex:1"></div><div class="bar chips" id="cats"></div><div class="grid"></div></section><aside class="cart glass"><div class="cart-head"><b>الفاتورة الحالية</b><span id="cnt"></span></div><div id="c" class="lines"></div><div class="two"><input id="cust" placeholder="اسم العميل"><input id="phone" placeholder="موبايل العميل"></div><div class="seg" id="m">${['نقدي','محفظة إلكترونية'].map((m,i)=>`<button data-m="${m}" class="${i?'':'on'}">${m}</button>`).join('')}</div><div class="two"><input id="disc" type="number" min="0" placeholder="الخصم"><input id="paid" type="number" min="0" placeholder="المدفوع"></div><div class="total"></div><div id="change"></div><button class="gold big" id="pay">إتمام البيع (F2)</button><button class="del" id="clear">إلغاء الفاتورة</button></aside></div><button class="gold" id="fab" hidden></button>`;
 const low=i=>i.stock<=(shop.lowStock??5);
 const grid=()=>$('.grid').innerHTML=items.filter(i=>(!cat||i.category===cat)&&(i.name+(i.code||'')+(i.category||'')).includes($('#s').value)).map((i,n)=>`<button data-id="${i._id}" style="animation-delay:${Math.min(n,20)*25}ms" ${i.stock?'':'disabled'}>${pic(i,'big')}<b>${esc(i.name)}</b><br>${money(i.price)}<br><small><span class="badge ${low(i)?'low':'ok'}">${i.stock?'متاح '+i.stock:'نفد'}</span></small></button>`).join('')||'<p class="empty">لا توجد أصناف</p>';
 const cats=()=>$('#cats').innerHTML=['',...new Set(items.map(i=>i.category).filter(Boolean))].map(c=>`<button data-c="${esc(c)}" class="${c===cat?'gold':''}">${esc(c)||'الكل'}</button>`).join('');
 const total=()=>{const b=Math.max(0,cart.reduce((s,l)=>s+l.price*l.qty,0)-Number($('#disc').value));return b+Math.round(b*(shop.taxRate||0))/100};
 const sums=()=>{const t=total(),n=cart.reduce((s,l)=>s+l.qty,0),fb=$('#fab');if(fb){fb.textContent=`🧾 الفاتورة (${n}) — ${money(t)}`;fb.disabled=!n}$('.total').textContent=money(t);$('#cnt').textContent=cart.reduce((s,l)=>s+l.qty,0)+' قطعة';$('#change').textContent=(shop.taxRate?`شامل ضريبة ${shop.taxRate}% - `:'')+'الباقي: '+money(Math.max(0,($('#paid').value||t)-t))};
 const draw=()=>{$('#c').innerHTML=cart.map((l,n)=>`<div class="ln"><div><b>${esc(l.name)}</b><small>${money(l.price)}</small></div><div class="qty"><button data-d="${n}" data-v="-1">-</button><span>${l.qty}</span><button data-d="${n}" data-v="1">+</button></div><b>${money(l.price*l.qty)}</b><button class="del" data-rm="${n}">x</button></div>`).join('')||'<p class="empty">السلة فاضية - اختر صنف</p>';sums()};
 const add=id=>{const i=items.find(x=>x._id===id),l=cart.find(x=>x._id===id);if((l?l.qty:0)>=i.stock)return toast('المخزون لا يكفي');l?l.qty++:cart.push({...i,qty:1});draw()};
 $('#cats').onclick=e=>{if(e.target.dataset.c!==undefined){cat=e.target.dataset.c;cats();grid()}};
 $('#m').onclick=e=>{if(e.target.dataset.m){method=e.target.dataset.m;document.querySelectorAll('#m button').forEach(b=>b.classList.toggle('on',b===e.target))}};
 $('#s').oninput=grid;
 $('#s').onkeydown=e=>{if(e.key!=='Enter')return;const v=e.target.value.trim(),i=items.find(x=>x.code&&x.code===v);if(i){add(i._id);e.target.value='';grid()}};
$('.grid').onclick=e=>{const b=e.target.closest('[data-id]');if(!b)return;const i=items.find(x=>x._id===b.dataset.id),f=$('#dlg form');$('#dlg').classList.add('zoom-dialog');f.innerHTML=`${i.image?`<img class="pic big prod" src="${esc(i.image)}" alt="">`:'<div class="noimg">لا توجد صورة للمنتج</div>'}<h3 style="margin:0">${esc(i.name)}</h3><p style="margin:0">${money(i.price)} - متاح ${i.stock}</p><button type="button" class="gold" id="ad">إضافة إلى الفاتورة</button><button type="button" class="del" id="cx">إلغاء</button>`;$('#ad').onclick=()=>{add(i._id);$('#dlg').close()};$('#cx').onclick=()=>$('#dlg').close();$('#dlg').showModal()};
 $('#c').onclick=e=>{const b=e.target.closest('button');if(!b)return;const d=b.dataset;if(d.rm!==undefined)cart.splice(d.rm,1);else if(d.d!==undefined){const l=cart[d.d],q=l.qty+Number(d.v);if(q<1)cart.splice(d.d,1);else if(q>l.stock)return toast('المخزون لا يكفي');else l.qty=q}draw()};
 $('#disc').oninput=$('#paid').oninput=sums;
 $('#clear').onclick=()=>{cart=[];draw()};
 $('#pay').onclick=async e=>{const b=e.target;b.disabled=true;try{const v=await api('invoices','POST',{lines:cart.map(l=>({item:l._id,qty:l.qty})),discount:$('#disc').value,paid:$('#paid').value,method,customer:$('#cust').value,phone:$('#phone').value});cart=[];beep();
  const f=$('#dlg form');f.innerHTML=`<h3 style="color:var(--gold);margin:0">تمت العملية بنجاح</h3><p>فاتورة رقم ${v.number}<br>الإجمالي: <b>${money(v.total)}</b><br>الباقي: ${money(v.paid-v.total)}</p><button type="button" class="gold" id="pr">طباعة الفاتورة</button><button type="button" id="nx">فاتورة جديدة</button>`;
  $('#pr').onclick=()=>receipt(v);$('#nx').onclick=()=>$('#dlg').close();$('#dlg').onclose=()=>{$('#dlg').onclose=null;go('pos')};$('#dlg').showModal()}finally{b.disabled=false}};
 cats();grid();draw();
 $('#fab').onclick=()=>$('.cart').scrollIntoView({behavior:'smooth',block:'start'});
 if('IntersectionObserver'in window)new IntersectionObserver(([x])=>$('#fab')&&($('#fab').hidden=x.isIntersecting),{threshold:.15}).observe($('.cart'))};
pages.settings=()=>{const s=shop,fld=(k,l,t='text')=>`<label>${l}<input name="${k}" type="${t}" ${t==='number'?'min="0" step="any"':''} value="${esc(s[k])}"></label>`;
 main.innerHTML=`<form id="sf" class="cards"><section class="glass"><h3>بيانات الفاتورة</h3>${fld('address','العنوان')}${fld('phone','التليفون')}${fld('footer','رسالة أسفل الفاتورة')}</section><section class="glass"><h3>الضريبة والمخزون</h3>${fld('taxRate','نسبة الضريبة %','number')}${fld('lowStock','حد تنبيه نفاد المخزون','number')}</section><section class="glass"><h3>النظام</h3><label class="sw"><input type="checkbox" id="bp" ${store('beep')===false?'':'checked'}>صوت عند إتمام البيع</label><button type="button" id="bk">تحميل نسخة احتياطية (JSON)</button></section><button class="gold full big">حفظ الإعدادات</button></form>`;
 $('#bp').onchange=e=>store('beep',e.target.checked);
 $('#bk').onclick=async()=>{const d=await api('backup'),a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(d)],{type:'application/json'}));a.download='backup-'+new Date().toISOString().slice(0,10)+'.json';a.click()};
 $('#sf').onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));await api('settings','PUT',{...shop,...d});shop={...shop,...d,taxRate:+d.taxRate||0,lowStock:+d.lowStock||5};toast('تم حفظ الإعدادات')}};
const tick=()=>{const c=$('#clk'),n=new Date();if(c)c.innerHTML=`<span class="t">${fmtTime(n)}</span><span class="d">${fmtDate(n)}</span>`};tick();setInterval(tick,10000);
document.addEventListener('keydown',e=>{if(e.key==='F2'&&$('#pay')){e.preventDefault();$('#pay').click()}if(e.key==='F3'&&$('#s')){e.preventDefault();$('#s').focus()}});
$('#dlg').addEventListener('close',()=>$('#dlg').classList.remove('zoom-dialog'));
const baseShow=show;
show=async u=>{if(u)shop=await api('settings').catch(()=>({}));baseShow(u);if(u)$('header b').textContent=shop.name||'مركز العميد'};
api('me').then(show).catch(()=>show(null));
