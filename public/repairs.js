// صفحة الصيانة
const REPAIR_STATUSES=['تم الاستلام','بانتظار قطعة غيار','جاهز للاستلام','تعذر الإصلاح'];
const stClass=s=>({'جاهز للاستلام':'ready','تم التسليم':'done','تعذر الإصلاح':'fail'})[s]||'';
const dateValue=d=>d?new Date(d).toISOString().slice(0,10):'';

function openDialog(html,wide){
 const d=$('#dlg'),f=d.querySelector('form');
 f.onsubmit=null;f.innerHTML=html;d.classList.toggle('wide-dialog',!!wide);
 const x=f.querySelector('#cx');if(x)x.onclick=()=>d.close();
 d.showModal();return f}
// يمنع الضغط المكرر على الحفظ
function onSave(f,fn){f.onsubmit=async e=>{e.preventDefault();const b=f.querySelector('.gold');if(b.disabled)return;b.disabled=true;try{await fn()}catch(err){console.error(err)}finally{b.disabled=false}}}

pages.repairs=async()=>{
 const isAdmin=user.role==='admin';
 let list=await api('repairs'),filter='';
 main.innerHTML=`<div class="bar"><button class="gold" id="newRepair">إضافة جهاز للصيانة</button><input id="rs" placeholder="بحث برقم الاستلام أو العميل أو الهاتف أو الجهاز"></div><div class="bar chips" id="rf"></div><div id="repairTable" class="rep-table"></div>`;
 const reload=async()=>{list=await api('repairs');draw()};
 const chips=()=>$('#rf').innerHTML=['',...REPAIR_STATUSES,'تم التسليم'].map(s=>`<button data-f="${s}" class="${s===filter?'gold':''}">${s||'الكل'} (${s?list.filter(x=>x.status===s).length:list.length})</button>`).join('');
 const row=x=>{
  const cells=[
   ['رقم',x.ticketNo||'—'],
   ['العميل',`${esc(x.customer)}<small dir="ltr">${esc(x.phone)}</small>${x.waSent===false?`<small title="${esc(x.waError)}">⚠ الواتساب لم يُرسل</small>`:''}`],
   ['الجهاز',`${esc(x.device)}${x.serial?`<small dir="ltr">S/N: ${esc(x.serial)}</small>`:''}`],
   ['العطل',esc(x.details)],
   ['الفني / الموعد',`${esc(x.technician||'—')}<small>${x.expectedDate?fmtDate(x.expectedDate):''}</small>`],
   ['الحالة',`<span class="st ${stClass(x.status)}">${esc(x.status)}</span>`],
   ['التكلفة',money(x.price)],
   ...(isAdmin?[['ملاحظاتي',x.notes?`<small>${esc(x.notes.slice(0,60))}${x.notes.length>60?'…':''}</small>`:'—']]:[]),
   ['إجراء',`<div class="rep-acts"><button data-a="edit">تحديث</button>${x.received?'':'<button class="gold" data-a="deliver">تسليم</button>'}${x.hasImage?'<button data-a="image">الصورة</button>':''}${x.received?'':'<button data-a="wa">واتساب</button>'}${x.received&&x.price>0?'<button data-a="invoice">الفاتورة</button>':''}${isAdmin?'<button class="del" data-a="delete">حذف</button>':''}</div>`]];
  return `<tr data-id="${x._id}">${cells.map(([l,v])=>`<td data-l="${l}"><div>${v}</div></td>`).join('')}</tr>`};
 const draw=()=>{chips();const q=$('#rs').value.trim().toLowerCase();
  const f=list.filter(x=>(!filter||x.status===filter)&&[x.ticketNo,x.customer,x.phone,x.device,x.serial,x.details].join(' ').toLowerCase().includes(q));
  $('#repairTable').innerHTML=table(['رقم','العميل','الجهاز','العطل','الفني / الموعد','الحالة','التكلفة',...(isAdmin?['ملاحظاتي']:[]),'إجراء'],f.map(row))};
 let t;$('#rs').oninput=()=>{clearTimeout(t);t=setTimeout(()=>$('#repairTable')&&draw(),150)};
 $('#rf').onclick=e=>{const s=e.target.dataset.f;if(s!==undefined){filter=s;draw()}};
 draw();

 const notesBox=v=>isAdmin?`<label class="private">🔒 ملاحظات المدير (خاصة، مش بتوصل للعميل ولا للكاشير)<textarea name="notes" placeholder="داتا شيت الجهاز، قطع الغيار، القياسات...">${esc(v||'')}</textarea></label>`:'';

 $('#newRepair').onclick=()=>{
  const f=openDialog(`<h3>تسجيل جهاز صيانة</h3><label>اسم العميل بالكامل<input name="customer" required></label><label>رقم الواتساب<input name="phone" required inputmode="tel" dir="ltr" placeholder="01012345678"></label><label>نوع الجهاز<input name="device" required list="deviceList" autocomplete="off" placeholder="اكتب نوع الجهاز (مثال: شاشة سامسونج 43)"><datalist id="deviceList"><option value="شاشة"><option value="رسيفر"><option value="لوحة أم"></datalist></label><label>الرقم التسلسلي<input name="serial" autocomplete="off"></label><label>الفني المسؤول<input name="technician"></label><label>موعد التسليم المتوقع<input name="expectedDate" type="date"></label><label>تفاصيل العطل<textarea name="details" required></textarea></label><label>صورة الجهاز<input name="image" type="file" accept="image/*"></label>${notesBox('')}<div class="form-actions"><button class="gold">تسجيل الاستلام</button><button type="button" id="cx">إلغاء</button></div>`,true);
  onSave(f,async()=>{const d=Object.fromEntries(new FormData(f));delete d.image;
   if(f.image.files[0])d.image=await toWebp(f.image.files[0]);
   const v=await api('repairs','POST',d);$('#dlg').close();toast('تم تسجيل الجهاز وجاري إرسال الواتساب');await reload()})};

 // الخطوة التانية: بعد الكود بيظهر المطلوب ويتكتب المدفوع
 const payStep=(x,m)=>{
  $('#dlg').close();
  const f=openDialog(`<h3>✔ الكود صحيح</h3><p>${esc(x.customer)} - ${esc(x.device)}</p><p>التكلفة: ${money(m.price)}${m.before?`<br>مدفوع قبل كده: ${money(m.before)}`:''}</p><div class="total">المطلوب: ${money(m.due)}</div>${m.due>0?`<label>المدفوع<input name="paid" type="number" min="0" max="${m.due}" step="any" value="${m.due}" required></label>`:''}<div class="form-actions"><button class="gold">تأكيد التسليم</button><button type="button" id="cx">إلغاء</button></div>`);
  onSave(f,async()=>{await api('repairs/'+x._id+'/deliver','POST',m.due>0?{paid:f.paid.value}:{});$('#dlg').close();toast('تم تسليم الجهاز');await reload()})};

 const actions={
  async edit(x){
   const options=[...(x.received?['تم التسليم']:[]),...(!x.received||isAdmin?REPAIR_STATUSES:[])];
   if(!options.includes(x.status))options.unshift(x.status);
   const labor=x.laborCost||(x.partsCost?0:x.price)||0;
   const num=(n,l,v)=>`<label>${l}<input name="${n}" type="number" min="0" step="any" value="${v||0}"></label>`;
   const f=openDialog(`<h3>تحديث: ${esc(x.device)} (رقم ${x.ticketNo||'—'})</h3><p>${esc(x.customer)} - ${esc(x.phone)}<br>العطل: ${esc(x.details)}</p><label>حالة الصيانة<select name="status">${options.map(s=>`<option ${s===x.status?'selected':''}>${esc(s)}</option>`).join('')}</select></label><label id="priceBox" hidden>المبلغ المطلوب من العميل<input name="price" type="number" min="0" step="any" value="${x.price||0}"></label><label id="faultBox" hidden>العطل كان إيه؟ (بيتبعت للعميل)<textarea name="fixedFault" placeholder="مثال: تغيير مكثفات الباور">${esc(x.fixedFault)}</textarea></label><label>الفني المسؤول<input name="technician" value="${esc(x.technician)}"></label><label>الرقم التسلسلي<input name="serial" value="${esc(x.serial)}" autocomplete="off"></label><label>موعد التسليم المتوقع<input name="expectedDate" type="date" value="${dateValue(x.expectedDate)}"></label>${isAdmin?num('partsCost','تكلفة قطع الغيار',x.partsCost)+num('laborCost','أجرة الإصلاح',labor):''}${notesBox(x.notes)}<div class="form-actions"><button class="gold">حفظ</button><button type="button" id="cx">إلغاء</button></div>`,true);
   const toggle=()=>{const r=f.status.value==='جاهز للاستلام';f.querySelector('#faultBox').hidden=!r;f.querySelector('#priceBox').hidden=!r};f.status.onchange=toggle;toggle();
   if(isAdmin){const P=f.price,pc=f.partsCost,lc=f.laborCost,n=e=>Number(e.value)||0;P.value=n(pc)+n(lc);P.oninput=()=>{lc.value=Math.max(0,n(P)-n(pc))};pc.oninput=lc.oninput=()=>{P.value=n(pc)+n(lc)}}
   onSave(f,async()=>{const v=await api('repairs/'+x._id,'PUT',Object.fromEntries(new FormData(f)));$('#dlg').close();toast(v.waPending?'تم الحفظ وجاري إرسال الواتساب':'تم الحفظ');await reload()})},
  deliver(x){
   const f=openDialog(`<h3>تسليم الجهاز: ${esc(x.device)}</h3><p>${esc(x.customer)} - ${esc(x.phone)}</p><label>كود الاستلام<input name="code" inputmode="numeric" autocomplete="off" ${isAdmin?'placeholder="الأدمن يقدر يسيبه فاضي"':'required'} style="font-size:1.4rem;text-align:center"></label><button type="button" id="sendOtp">العميل نسي الكود؟ ابعت رمز تحقق</button><label id="otpBox" hidden>رمز التحقق (صالح 5 دقائق)<input name="otp" inputmode="numeric" autocomplete="one-time-code" style="font-size:1.4rem;text-align:center"></label><div class="form-actions"><button class="gold">تأكيد الكود</button><button type="button" id="cx">إلغاء</button></div>`);
   f.querySelector('#sendOtp').onclick=async e=>{const b=e.target;b.disabled=true;try{await api('repairs/'+x._id+'/otp','POST',{});f.querySelector('#otpBox').hidden=false;f.code.required=false;f.code.value='';f.code.closest('label').hidden=true;b.textContent='إعادة إرسال الرمز';toast('تم إرسال الرمز على واتساب العميل');f.otp.focus()}catch{}finally{b.disabled=false}};
   onSave(f,async()=>{const otp=f.otp.value.trim();if(!f.querySelector('#otpBox').hidden&&!otp){toast('اكتب رمز التحقق');return}
    const m=await api('repairs/'+x._id+'/check','POST',otp?{otp}:{code:f.code.value});payStep(x,m)})},
  async image(x){
   const {image}=await api('repairs/'+x._id+'/image');
   openDialog(`<h3>صورة الجهاز: ${esc(x.device)}</h3><img class="repair-full" src="${esc(image)}" alt="صورة الجهاز"><button type="button" id="cx">إغلاق</button>`)},
  async wa(x){toast('جاري الإرسال...');await api('repairs/'+x._id+'/resend','POST',{});toast('تم إرسال رسالة الواتساب');await reload()},
  async invoice(x){await receipt(await api('repairs/'+x._id+'/invoice','POST',{}))},
  delete(x){
   const f=openDialog(`<h3>حذف جهاز رقم ${x.ticketNo||'—'}</h3><p>${esc(x.device)} - ${esc(x.customer)}<br>متأكد من الحذف؟</p><div class="form-actions"><button class="gold">نعم، احذف</button><button type="button" id="cx">إلغاء</button></div>`);
   onSave(f,async()=>{await api('repairs/'+x._id,'DELETE');$('#dlg').close();toast('تم الحذف');await reload()})}
 };
 $('#repairTable').onclick=async e=>{const b=e.target.closest('[data-a]');if(!b||b.disabled)return;
  const x=list.find(z=>z._id===b.closest('tr').dataset.id);b.disabled=true;
  try{await actions[b.dataset.a](x)}catch(err){console.error(err)}finally{b.disabled=false}};
};

/* الإعدادات: تبويبات فرعية (الإعدادات / المستخدمين / السجل) */
(()=>{const subs=[['settings','الإعدادات'],['categories','الأقسام'],['users','المستخدمين'],['log','السجل']];
for(const [k] of subs){const orig=pages[k];if(!orig)continue;
 pages[k]=async(...a)=>{const r=await orig(...a);
  if(user.role!=='admin')return r;
  document.querySelectorAll('nav button').forEach(b=>b.className=b.dataset.p==='settings'?'on':'');
  main.insertAdjacentHTML('afterbegin',`<div class="subtabs">${subs.map(([id,l])=>`<button type="button" data-sub="${id}" class="${id===k?'gold':''}">${l}</button>`).join('')}</div>`);
  main.querySelector('.subtabs').onclick=e=>{const b=e.target.closest('[data-sub]');if(b&&b.dataset.sub!==k){page=b.dataset.sub;pages[b.dataset.sub]()}};
  return r}}})();

/* ألوان الوضع الداكن: لون عشوائي يتحرك تدريجياً (بدون بنفسجي) */
(()=>{if(matchMedia('(prefers-reduced-motion:reduce)').matches)return;
 const root=document.documentElement,MAX=250;let h=Math.random()*60,t=Math.random()*MAX;
 setInterval(()=>{if(document.hidden||root.dataset.theme!=='dark')return;
  if(Math.abs(t-h)<1)t=Math.random()*MAX;
  h+=Math.sign(t-h)*.5;root.style.setProperty('--h',h.toFixed(1))},150)})();
