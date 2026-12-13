// لوحة الواتساب (للأدمن)
const MATCH={contains:'تحتوي على الكلمة',exact:'مطابقة تماماً',catch_all:'أي رسالة'};
pages.whatsapp=async()=>{
 main.innerHTML=`<div class="cards">
 <section class="glass"><h3>حالة الاتصال</h3><div id="wst" class="wa-state">جاري الفحص...</div><button id="wcheck">فحص من جديد</button>
  <form id="wtest"><label>رسالة تجربة لرقم<input name="phone" required inputmode="tel" dir="ltr" placeholder="01012345678"></label><button>إرسال تجربة</button></form></section>
 <section class="glass"><h3>الإعدادات</h3><form id="wcfg"><label>رقم الإرسال (اختياري)<input name="waSender" dir="ltr" value="${esc(shop.waSender)}"></label><label>Session ID (للرد التلقائي)<input name="waSession" dir="ltr" value="${esc(shop.waSession)}"></label><button class="gold">حفظ</button></form></section>
 <section class="glass"><h3>الرد التلقائي</h3><div class="two"><button class="gold" data-on="1">تشغيل</button><button class="del" data-on="0">إيقاف</button></div>
  <form id="wkw"><label>الكلمة المفتاحية<input name="keyword" placeholder="السعر"></label><label>نص الرد<textarea name="response" required></textarea></label><label>طريقة المطابقة<select name="match_type">${Object.entries(MATCH).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label><label>التأخير بالثواني<input name="delay_seconds" type="number" min="0" max="60" value="2"></label><label class="sw"><input type="checkbox" name="typing_enabled" checked>إظهار "يكتب الآن"</label><label class="sw"><input type="checkbox" name="once_per_day">مرة واحدة في اليوم</label><button class="gold">إضافة الرد</button></form></section>
 <section class="glass full"><h3>الردود المحفوظة</h3><div id="wlist"></div></section></div>`;
 const status=async()=>{const el=$('#wst');if(!el)return;el.textContent='جاري الفحص...';
  try{const d=await api('whatsapp/status');el.innerHTML=d.status==='connected'?`<span class="badge ok">متصل</span> <span dir="ltr">${esc(d.phone_number)}</span><br><small>${esc(d.device)}</small>`:`<span class="badge low">غير متصل</span> ${esc(d.status)}`}
  catch(e){el.innerHTML=`<span class="badge low">تعذر الفحص</span> ${esc(e.message)}`}};
 const keywords=async()=>{const el=$('#wlist');if(!el)return;if(!shop.waSession){el.textContent='اكتب Session ID واحفظه عشان تظهر الردود';return}
  try{const l=await api('whatsapp/keywords');el.innerHTML=table(['الكلمة','الرد','المطابقة'],l.map(k=>`<tr><td>${esc(k.keyword)}</td><td>${esc(k.response)}</td><td>${esc(MATCH[k.match_type]||k.match_type)}</td></tr>`))}
  catch(e){el.textContent=e.message}};
 // يمنع تكرار الإرسال لو ضغط مرتين
 const submit=(id,fn)=>$(id).onsubmit=async e=>{e.preventDefault();const f=e.target,b=f.querySelector('button');if(b.disabled)return;b.disabled=true;try{await fn(f,Object.fromEntries(new FormData(f)))}catch{}finally{b.disabled=false}};
 submit('#wtest',async(f,d)=>{await api('whatsapp/test','POST',d);toast('تم إرسال رسالة التجربة')});
 submit('#wcfg',async(f,d)=>{Object.assign(shop,await api('whatsapp/config','PUT',d));toast('تم الحفظ');await keywords()});
 submit('#wkw',async(f,d)=>{await api('whatsapp/keywords','POST',{...d,typing_enabled:f.typing_enabled.checked,once_per_day:f.once_per_day.checked});f.reset();toast('تمت إضافة الرد');await keywords()});
 main.querySelectorAll('[data-on]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{const on=b.dataset.on==='1';await api('whatsapp/auto-reply','PATCH',{enabled:on});toast(on?'تم تشغيل الرد التلقائي':'تم إيقاف الرد التلقائي')}catch{}finally{b.disabled=false}});
 $('#wcheck').onclick=status;
 status();keywords();
};
