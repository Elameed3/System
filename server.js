require('dotenv').config({path:__dirname+'/.env'});
const express=require('express'),session=require('express-session'),mongoose=require('mongoose'),bcrypt=require('bcryptjs'),crypto=require('crypto');
const URI='mongodb+srv://imgde2812_db_user:BEZ8E7OCzgjbx4yO@ameed.ymhfqvk.mongodb.net';
const {Schema,model}=mongoose;
const User=model('User',new Schema({name:String,username:{type:String,unique:true,required:true},password:String,role:{type:String,enum:['admin','cashier'],default:'cashier'},permissions:{type:[String],default:[]}}));
const Item=model('Item',new Schema({name:{type:String,required:true},code:String,category:String,price:{type:Number,min:0,required:true},cost:{type:Number,min:0,default:0},stock:{type:Number,min:0,default:0},image:{type:String,maxlength:700000,match:/^(data:image\/webp;base64,[A-Za-z0-9+/=]+)?$/}}));
const Invoice=model('Invoice',new Schema({number:Number,lines:[{item:Schema.Types.ObjectId,name:String,price:Number,cost:Number,qty:Number}],subtotal:Number,discount:Number,tax:Number,total:Number,paid:Number,cashierId:String,cashier:String,method:{type:String,default:'نقدي'},customer:String,phone:String,customerId:Schema.Types.ObjectId,remaining:{type:Number,default:0},debtStatus:{type:String,default:'none'},returns:[{lineIndex:Number,item:Schema.Types.ObjectId,name:String,qty:Number,amount:Number,reason:String,by:String,byId:String,at:{type:Date,default:Date.now}}],returnedTotal:{type:Number,default:0},refundDue:{type:Number,default:0},status:{type:String,default:'active'},deletedAt:Date},{timestamps:true}));
const Counter=model('Counter',new Schema({_id:String,n:Number}));
const Customer=model('Customer',new Schema({name:{type:String,required:true},phone:{type:String,index:true},address:String,notes:String,archivedAt:Date},{timestamps:true}));
const Supplier=model('Supplier',new Schema({name:{type:String,required:true},phone:String,address:String,notes:String,archivedAt:Date},{timestamps:true}));
const Purchase=model('Purchase',new Schema({number:Number,supplierId:Schema.Types.ObjectId,supplier:String,lines:[{item:Schema.Types.ObjectId,name:String,qty:Number,cost:Number}],total:Number,paid:Number,remaining:Number,cashier:String,cashierId:String,notes:String,voidedAt:Date},{timestamps:true}));
const Audit=model('Audit',new Schema({actorId:String,actor:String,role:String,action:String,entity:String,entityId:String,summary:String,details:Schema.Types.Mixed,ip:String,at:{type:Date,default:Date.now,immutable:true}},{timestamps:false,versionKey:false}));
const Payment=model('Payment',new Schema({customerId:Schema.Types.ObjectId,customer:String,phone:String,amount:{type:Number,required:true},kind:{type:String,default:'تحصيل'},note:String,by:String,byId:String},{timestamps:true}));
const Repair=model('Repair',new Schema({customer:{type:String,required:true},phone:{type:String,required:true},device:{type:String,required:true},details:{type:String,required:true},image:String,status:{type:String,default:'قيد الصيانة'},notes:String,price:{type:Number,default:0},cleaned:{type:Boolean,default:false},received:{type:Boolean,default:false},cashier:String,cashierEdited:{type:Boolean,default:false},invoiceId:Schema.Types.ObjectId,customerId:Schema.Types.ObjectId,ticketNo:Number,expectedDate:Date,technician:String,partsCost:{type:Number,default:0},laborCost:{type:Number,default:0},paid:{type:Number,default:0},balance:{type:Number,default:0},deletedAt:Date},{timestamps:true}));

const app=express();
app.set('trust proxy',1);
app.use(express.json({limit:'1mb'}));
app.use(session({secret:process.env.SECRET||crypto.randomBytes(32).toString('hex'),resave:false,saveUninitialized:false,cookie:{sameSite:'strict',maxAge:12*3600e3}}));
app.use(express.static(__dirname+'/public'));
const h=f=>(q,r)=>f(q,r).catch(e=>r.status(400).json({error:e.code===11000?'اسم المستخدم موجود بالفعل':e.message}));
const fail=m=>{throw new Error(m)};
async function ensureCustomer(name,phone){name=String(name||'').trim();phone=String(phone||'').trim();if(!name&&!phone)return null;let c=phone?await Customer.findOne({phone}):await Customer.findOne({name});if(c){if(name)c.name=name;await c.save();return c}return Customer.create({name:name||phone,phone})}
const auth=(h0,permission)=>[async(q,r,next)=>{const u=q.session.uid&&await User.findById(q.session.uid).catch(()=>null);if(!u)return r.status(401).json({error:'سجل الدخول أولاً'});q.user=u;if(h0&&u.role!=='admin')return r.status(403).json({error:'للأدمن فقط'});const defaults=['sell','repair','clients','invoices','alerts'];if(permission&&u.role!=='admin'&&!((u.permissions||[]).length?(u.permissions||[]).includes(permission):defaults.includes(permission)))return r.status(403).json({error:'لا تملك صلاحية تنفيذ هذه العملية'});if(!q._auditWrapped){q._auditWrapped=true;const send=r.json.bind(r);r.json=(data)=>{if(['POST','PUT','PATCH','DELETE'].includes(q.method)&&q.path!=='/login'&&r.statusCode<400){const route=q.path.split('/').filter(Boolean);const safeResult=Array.isArray(data)?data.map(x=>x&&typeof x.toJSON==='function'?x.toJSON():x):(data&&typeof data.toJSON==='function'?data.toJSON():data);const snapshot=cleanDetails({request:q.body,result:safeResult});audit(q,q.method,route[1]||'system',data?._id||route[2]||'',route.join(' / '),snapshot).finally(()=>send(data));return r}return send(data)}}next()}];
const me=u=>({id:u.id,name:u.name,role:u.role,permissions:u.permissions||[]});
const cleanDetails=value=>{if(value instanceof Date)return value.toISOString();if(value&&value._bsontype==='ObjectId')return String(value);if(Array.isArray(value))return value.map(cleanDetails);if(value&&typeof value==='object'){const out={};for(const [k,v] of Object.entries(value))out[k]=['password','old','image'].includes(k)?'[محجوب]':cleanDetails(v);return out}return value};
async function audit(q,action,entity,entityId,summary,details){try{await Audit.create({actorId:q.user?.id||'',actor:q.user?.name||'النظام',role:q.user?.role||'system',action,entity,entityId:String(entityId||''),summary,details:cleanDetails(details),ip:q.ip,at:new Date()})}catch(e){console.error('Audit write failed:',e.message)}}

app.post('/api/login',h(async(q,r)=>{const u=await User.findOne({username:String(q.body.username)});if(!u||!await bcrypt.compare(String(q.body.password),u.password)){await Audit.create({actor:'محاولة دخول غير ناجحة',role:'system',action:'LOGIN_FAILED',entity:'User',summary:'فشل تسجيل الدخول',details:{username:String(q.body.username||'').slice(0,100)},ip:q.ip,at:new Date()});fail('بيانات الدخول غير صحيحة')};q.session.uid=u.id;q.user=u;await audit(q,'LOGIN','User',u.id,'تسجيل دخول ناجح',{username:u.username});r.json(me(u))}));
app.post('/api/logout',auth(),(q,r)=>q.session.destroy(()=>r.json({})));
app.get('/api/me',auth(),(q,r)=>r.json(me(q.user)));

app.get('/api/items',auth(),h(async(q,r)=>{const l=await Item.find().sort('name').lean();if(q.user.role!=='admin'&&!(q.user.permissions||[]).includes('profit'))l.forEach(i=>delete i.cost);r.json(l)}));
const pick=b=>({name:b.name,code:b.code,category:b.category,price:b.price,cost:b.cost||0,stock:b.stock||0,image:b.image||''});
app.post('/api/items',auth(true),h(async(q,r)=>r.json(await Item.create(pick(q.body)))));
app.put('/api/items/:id',auth(false,'price'),h(async(q,r)=>{const v=await Item.findById(q.params.id);if(!v)fail('الصنف غير موجود');if(q.user.role==='admin')Object.assign(v,pick(q.body));else v.price=Math.max(0,Number(q.body.price)||0);await v.save();r.json(v)}));
app.delete('/api/items/:id',auth(true),h(async(q,r)=>r.json(await Item.findByIdAndDelete(q.params.id))));

app.post('/api/invoices',auth(false,'sell'),h(async(q,r)=>{
 const done=[];
 try{
  for(const l of q.body.lines||[]){const qty=Number(l.qty);if(!Number.isInteger(qty)||qty<1)fail('كمية غير صحيحة');
   const i=await Item.findOneAndUpdate({_id:l.item,stock:{$gte:qty}},{$inc:{stock:-qty}});if(!i)fail('المخزون لا يكفي');
   done.push({item:i._id,name:i.name,price:i.price,cost:i.cost,qty})}
  if(!done.length)fail('الفاتورة فارغة');
  const subtotal=done.reduce((s,l)=>s+l.price*l.qty,0),discount=Number(q.body.discount)||0;
  if(discount<0||discount>subtotal)fail('خصم غير صحيح');
  const rate=(await Setting.findById('shop').lean())?.taxRate||0,tax=Math.round((subtotal-discount)*rate)/100,total=subtotal-discount+tax,paid=(q.body.paid===undefined||q.body.paid==='')?total:Number(q.body.paid);if(paid<0)fail('قيمة المدفوع غير صحيحة');if(q.body.method==='دفع لاحقاً'&&(!String(q.body.customer||'').trim()||!String(q.body.phone||'').trim()))fail('الدفع لاحقاً يتطلب اسم العميل بالكامل ورقم الهاتف');
  const customerRec=await ensureCustomer(q.body.customer,q.body.phone);
  const c=await Counter.findByIdAndUpdate('invoice',{$inc:{n:1}},{upsert:true,new:true});
  r.json(await Invoice.create({number:c.n,lines:done,subtotal,discount,tax,total,paid,cashierId:q.user.id,cashier:q.user.name,method:q.body.method,customer:q.body.customer,phone:q.body.phone,customerId:customerRec?._id,remaining:Math.max(0,total-paid),debtStatus:paid<total?'unpaid':'none'}));
 }catch(e){for(const l of done)await Item.updateOne({_id:l.item},{$inc:{stock:l.qty}});throw e}
}));

app.get('/api/debts',auth(true),h(async(q,r)=>r.json(await Invoice.find({remaining:{$gt:0}}).sort('-createdAt').lean())));
app.post('/api/debts/:id/pay',auth(true),h(async(q,r)=>{const v=await Invoice.findById(q.params.id);if(!v)fail('الفاتورة غير موجودة');const amount=Number(q.body.amount);if(!Number.isFinite(amount)||amount<=0||amount>v.remaining)fail('مبلغ السداد غير صحيح');v.paid+=amount;v.remaining-=amount;v.debtStatus=v.remaining?'unpaid':'paid';await v.save();r.json(v)}));
app.get('/api/repairs',auth(),h(async(q,r)=>r.json(await Repair.find({deletedAt:null}).sort('-createdAt').lean())));
app.post('/api/repairs',auth(false,'repair'),h(async(q,r)=>{const c=await ensureCustomer(q.body.customer,q.body.phone),n=await Counter.findByIdAndUpdate('repair',{$inc:{n:1}},{upsert:true,new:true});const v=await Repair.create({...q.body,customerId:c?._id,ticketNo:n.n,cashier:q.user.name,status:'تم الاستلام',price:Number(q.body.price)||0,paid:Number(q.body.paid)||0,balance:Math.max(0,(Number(q.body.price)||0)-(Number(q.body.paid)||0))});r.json(v)}));
app.put('/api/repairs/:id',auth(false,'repair'),h(async(q,r)=>{
 const b=q.body,v=await Repair.findById(q.params.id);if(!v)fail('طلب الصيانة غير موجود');
 
 const upd={status:b.status,notes:b.notes,cleaned:!!b.cleaned,received:!!b.received};if(b.expectedDate!==undefined)upd.expectedDate=b.expectedDate||null;if(b.technician!==undefined)upd.technician=b.technician;if(q.user.role==='admin'){if(b.partsCost!==undefined)upd.partsCost=Math.max(0,Number(b.partsCost)||0);if(b.laborCost!==undefined)upd.laborCost=Math.max(0,Number(b.laborCost)||0);if(b.paid!==undefined)upd.paid=Math.max(0,Number(b.paid)||0)}if(q.user.role==='admin'&&(b.partsCost!==undefined||b.laborCost!==undefined||b.paid!==undefined)){const parts=upd.partsCost??v.partsCost,lab=upd.laborCost??v.laborCost,paid=upd.paid??v.paid;if(paid>parts+lab)fail('المدفوع لا يمكن أن يتجاوز إجمالي تكلفة الإصلاح');upd.price=parts+lab;upd.balance=Math.max(0,parts+lab-paid)}
 if(q.user.role==='admin'&&b.price!==undefined&&b.price!=='')upd.price=Number(b.price);
 if(b.status==='تم التسليم')upd.received=true;Object.assign(v,upd);if(q.user.role!=='admin')v.cashierEdited=true;
 await v.save();r.json(v)
}));
app.post('/api/repairs/:id/invoice',auth(),h(async(q,r)=>{
 const v=await Repair.findById(q.params.id);if(!v)fail('طلب الصيانة غير موجود');
 if(!['جاهز للاستلام','تم التسليم','تمت الصيانة'].includes(v.status))fail('يجب إنهاء الإصلاح قبل إصدار الفاتورة');
 if(v.invoiceId){const old=await Invoice.findById(v.invoiceId);if(old)return r.json(old)}
 const total=Number(v.price)||0,c=await Counter.findByIdAndUpdate('invoice',{$inc:{n:1}},{upsert:true,new:true});
 const inv=await Invoice.create({number:c.n,lines:[{name:'خدمة إصلاح '+v.device,price:total,cost:0,qty:1}],subtotal:total,discount:0,tax:0,total,paid:Math.min(total,Number(v.paid)||0),cashierId:q.user.id,cashier:q.user.name,method:'نقدي',customer:v.customer,phone:v.phone,customerId:v.customerId,remaining:Math.max(0,total-(Number(v.paid)||0)),debtStatus:(Number(v.paid)||0)<total?'unpaid':'none'});
 v.invoiceId=inv._id;await v.save();r.json(inv)
}));
app.delete('/api/repairs/:id',auth(true),h(async(q,r)=>{const v=await Repair.findById(q.params.id);if(!v)fail('طلب الصيانة غير موجود');v.deletedAt=new Date();v.status='مؤرشف';await v.save();r.json(v)}));

app.get('/api/invoices',auth(),h(async(q,r)=>{const f=q.user.role==='admin'||(q.user.permissions||[]).includes('profit')?{deletedAt:null}:{cashierId:q.user.id,deletedAt:null};
 const {from,to}=q.query;if(from||to){f.createdAt={};if(from)f.createdAt.$gte=new Date(from+'T00:00:00');if(to)f.createdAt.$lte=new Date(to+'T23:59:59.999')}
 const l=await Invoice.find(f).sort('-number').lean();if(q.user.role!=='admin'&&!(q.user.permissions||[]).includes('profit'))l.forEach(v=>v.lines.forEach(x=>delete x.cost));r.json(l)}));
app.delete('/api/invoices/:id',auth(true),h(async(q,r)=>{fail('تم إيقاف الحذف النهائي. استخدم المرتجع الجزئي أو الكلي للحفاظ على الفاتورة والسجل')}));

app.get('/api/users',auth(true),h(async(q,r)=>r.json(await User.find().select('-password'))));
const saveUser=h(async(q,r)=>{const {name,username,password,role}=q.body;const u=q.params.id?await User.findById(q.params.id):new User();
 if(!password&&!u.password)fail('اكتب كلمة المرور');if(u.id===q.user.id&&role!=='admin')fail('لا يمكنك إلغاء صلاحيتك');
 Object.assign(u,{name,username,role,permissions:Array.isArray(q.body.permissions)?q.body.permissions:String(q.body.permissions||'').split(',').map(x=>x.trim()).filter(Boolean)});if(password)u.password=await bcrypt.hash(String(password),10);await u.save();r.json({})});
app.post('/api/users',auth(true),saveUser);app.put('/api/users/:id',auth(true),saveUser);
app.delete('/api/users/:id',auth(true),h(async(q,r)=>{if(q.params.id===q.user.id)fail('لا يمكنك حذف حسابك');await User.findByIdAndDelete(q.params.id);r.json({})}));

const Expense=model('Expense',new Schema({title:{type:String,required:true},amount:{type:Number,min:0,required:true}},{timestamps:true}));
const Setting=model('Setting',new Schema({_id:String,name:String,phone:String,address:String,footer:String,taxRate:{type:Number,min:0,max:100,default:0},lowStock:{type:Number,min:0,default:5}}));
app.get('/api/expenses',auth(false,'profit'),h(async(q,r)=>r.json(await Expense.find().sort('-createdAt'))));
const exp=b=>({title:b.title,amount:b.amount});
app.post('/api/expenses',auth(true),h(async(q,r)=>r.json(await Expense.create(exp(q.body)))));
app.put('/api/expenses/:id',auth(true),h(async(q,r)=>r.json(await Expense.findByIdAndUpdate(q.params.id,exp(q.body),{runValidators:true}))));
app.delete('/api/expenses/:id',auth(true),h(async(q,r)=>r.json(await Expense.findByIdAndDelete(q.params.id))));
app.get('/api/settings',auth(),h(async(q,r)=>r.json(await Setting.findById('shop')||{})));
app.put('/api/settings',auth(true),h(async(q,r)=>{const {name,phone,address,footer}=q.body,taxRate=Math.min(100,Math.max(0,Number(q.body.taxRate)||0)),lowStock=Math.max(0,Number(q.body.lowStock)||5);await Setting.updateOne({_id:'shop'},{name,phone,address,footer,taxRate,lowStock},{upsert:true});r.json({})}));
app.put('/api/password',auth(true),h(async(q,r)=>{if(!await bcrypt.compare(String(q.body.old),q.user.password))fail('كلمة المرور الحالية غير صحيحة');if(String(q.body.password).length<4)fail('كلمة المرور قصيرة');q.user.password=await bcrypt.hash(String(q.body.password),10);await q.user.save();r.json({})}));


// Customer directory and complete customer ledger
app.get('/api/customers',auth(false,'clients'),h(async(q,r)=>{const [cs,ivs,reps,pays]=await Promise.all([Customer.find({archivedAt:null}).sort('name').lean(),Invoice.find({deletedAt:null}).lean(),Repair.find({deletedAt:null}).lean(),Payment.find().lean()]);r.json(cs.map(c=>{const inv=ivs.filter(v=>String(v.customerId||'')===String(c._id)||(!v.customerId&&c.phone&&v.phone===c.phone)),rep=reps.filter(v=>String(v.customerId||'')===String(c._id)||(!v.customerId&&c.phone&&v.phone===c.phone)),pay=pays.filter(v=>String(v.customerId||'')===String(c._id));return {...c,invoiceCount:inv.length,purchases:inv.reduce((a,v)=>a+Math.max(0,v.total-(v.returnedTotal||0)),0),debt:inv.reduce((a,v)=>a+(v.remaining||0),0),payments:pay.reduce((a,v)=>a+v.amount,0),repairs:rep.length}}))}));
app.post('/api/customers',auth(false,'clients'),h(async(q,r)=>r.json(await Customer.create(q.body))));
app.put('/api/customers/:id',auth(false,'clients'),h(async(q,r)=>r.json(await Customer.findByIdAndUpdate(q.params.id,{name:q.body.name,phone:q.body.phone,address:q.body.address,notes:q.body.notes},{new:true,runValidators:true}))));
app.get('/api/customers/:id/ledger',auth(false,'clients'),h(async(q,r)=>{const c=await Customer.findById(q.params.id);if(!c)fail('العميل غير موجود');const match={ $or:[{customerId:c._id},{customerId:{$exists:false},phone:c.phone}]};const [invoices,repairs,payments]=await Promise.all([Invoice.find({...match,deletedAt:null}).sort('-createdAt').lean(),Repair.find({...match,deletedAt:null}).sort('-createdAt').lean(),Payment.find({customerId:c._id}).sort('-createdAt').lean()]);r.json({customer:c,invoices,repairs,payments})}));
app.post('/api/customers/:id/payments',auth(false,'clients'),h(async(q,r)=>{const c=await Customer.findById(q.params.id);if(!c)fail('العميل غير موجود');const amount=Number(q.body.amount);if(!Number.isFinite(amount)||amount<=0)fail('مبلغ غير صحيح');const p=await Payment.create({customerId:c._id,customer:c.name,phone:c.phone,amount,kind:'تحصيل مديونية',note:q.body.note,by:q.user.name,byId:q.user.id});let left=amount;const debts=await Invoice.find({$or:[{customerId:c._id},{customerId:{$exists:false},phone:c.phone}],remaining:{$gt:0},deletedAt:null}).sort('createdAt');for(const v of debts){if(left<=0)break;const x=Math.min(left,v.remaining);v.paid+=x;v.remaining-=x;v.debtStatus=v.remaining?'unpaid':'paid';await v.save();left-=x}r.json({payment:p,unallocated:left})}));
// Suppliers and purchase invoices
app.get('/api/suppliers',auth(),h(async(q,r)=>{const [sup,buys]=await Promise.all([Supplier.find({archivedAt:null}).sort('name').lean(),Purchase.find({voidedAt:null}).lean()]);r.json(sup.map(s=>{const b=buys.filter(x=>String(x.supplierId||'')===String(s._id));return {...s,purchaseTotal:b.reduce((a,x)=>a+x.total,0),purchasePaid:b.reduce((a,x)=>a+x.paid,0),purchaseRemaining:b.reduce((a,x)=>a+x.remaining,0)}}))}));
app.post('/api/suppliers',auth(true),h(async(q,r)=>r.json(await Supplier.create(q.body))));
app.put('/api/suppliers/:id',auth(true),h(async(q,r)=>r.json(await Supplier.findByIdAndUpdate(q.params.id,q.body,{new:true,runValidators:true}))));
app.delete('/api/suppliers/:id',auth(true),h(async(q,r)=>{const v=await Supplier.findById(q.params.id);if(!v)fail('المورد غير موجود');v.archivedAt=new Date();await v.save();r.json(v)}));
app.get('/api/purchases',auth(true),h(async(q,r)=>r.json(await Purchase.find({voidedAt:null}).sort('-createdAt').lean())));
app.post('/api/purchases',auth(true),h(async(q,r)=>{const lines=[];for(const l of q.body.lines||[]){const item=await Item.findById(l.item);const qty=Number(l.qty),cost=Number(l.cost);if(!item||!Number.isInteger(qty)||qty<1||!Number.isFinite(cost)||cost<0)fail('بيانات صنف الشراء غير صحيحة');lines.push({item:item._id,name:item.name,qty,cost});}if(!lines.length)fail('فاتورة الشراء فارغة');const total=lines.reduce((a,l)=>a+l.qty*l.cost,0),paid=Number(q.body.paid)||0;if(paid<0||paid>total)fail('المدفوع غير صحيح');for(const l of lines){const item=await Item.findById(l.item);if(!item)fail('الصنف غير موجود أثناء ترحيل المشتريات');const oldQty=Number(item.stock)||0,oldCost=Number(item.cost)||0,newQty=oldQty+l.qty,avg=newQty?((oldQty*oldCost)+(l.qty*l.cost))/newQty:l.cost;await Item.updateOne({_id:l.item},{$inc:{stock:l.qty},$set:{cost:avg}})}const n=await Counter.findByIdAndUpdate('purchase',{$inc:{n:1}},{upsert:true,new:true});const v=await Purchase.create({number:n.n,supplierId:q.body.supplierId,supplier:q.body.supplier,lines,total,paid,remaining:total-paid,cashier:q.user.name,cashierId:q.user.id,notes:q.body.notes});r.json(v)}));
app.post('/api/purchases/:id/pay',auth(true),h(async(q,r)=>{const v=await Purchase.findById(q.params.id);if(!v||v.voidedAt)fail('فاتورة الشراء غير موجودة');const amount=Number(q.body.amount);if(!Number.isFinite(amount)||amount<=0||amount>v.remaining)fail('مبلغ السداد غير صحيح');v.paid+=amount;v.remaining-=amount;await v.save();r.json(v)}));
// Partial / full sales returns; original invoice is preserved permanently
app.post('/api/invoices/:id/returns',auth(false,'return'),h(async(q,r)=>{const v=await Invoice.findById(q.params.id);if(!v||v.deletedAt)fail('الفاتورة غير موجودة');const requests=q.body.lines||[];if(!requests.length)fail('حدد الأصناف المرتجعة');let amount=0;const added=[],seen=new Map();for(const req of requests){const ix=Number(req.lineIndex),line=v.lines[ix],qty=Number(req.qty);if(!line||!Number.isInteger(qty)||qty<1)fail('بيانات المرتجع غير صحيحة');const prior=(v.returns||[]).filter(x=>x.lineIndex===ix).reduce((a,x)=>a+x.qty,0)+(seen.get(ix)||0);seen.set(ix,(seen.get(ix)||0)+qty);if(qty>line.qty-prior)fail('الكمية المرتجعة أكبر من المتاح');const gross=v.subtotal||v.lines.reduce((a,l)=>a+l.price*l.qty,0),val=line.price*qty*(gross?((v.total||gross)/gross):1);amount+=val;added.push({lineIndex:ix,item:line.item,name:line.name,qty,amount:val,reason:String(req.reason||q.body.reason||''),by:q.user.name,byId:q.user.id,at:new Date()});}v.returns.push(...added);v.returnedTotal=(v.returnedTotal||0)+amount;const allReturned=v.lines.every((line,ix)=>line.qty<=((v.returns||[]).filter(x=>x.lineIndex===ix).reduce((a,x)=>a+x.qty,0)));v.status=allReturned?'returned':'partially_returned';const netTotal=Math.max(0,v.total-v.returnedTotal);v.remaining=Math.max(0,netTotal-v.paid);v.refundDue=Math.max(0,v.paid-netTotal);v.debtStatus=v.remaining?'unpaid':(v.refundDue?'refund_due':'paid');await v.save();for(const x of added)if(x.item)await Item.updateOne({_id:x.item},{$inc:{stock:x.qty}});r.json(v)}));
app.get('/api/audit',auth(true),h(async(q,r)=>{const limit=Math.min(500,Math.max(1,Number(q.query.limit)||100)),skip=Math.max(0,Number(q.query.skip)||0),filter={};if(q.query.entity)filter.entity=q.query.entity;if(q.query.actorId)filter.actorId=q.query.actorId;if(q.query.from||q.query.to){filter.at={};if(q.query.from)filter.at.$gte=new Date(q.query.from);if(q.query.to)filter.at.$lte=new Date(q.query.to+'T23:59:59.999')}const rows=await Audit.find(filter).sort({at:-1,_id:-1}).skip(skip).limit(limit+1).lean();r.json({rows:rows.slice(0,limit),hasMore:rows.length>limit,total:await Audit.countDocuments(filter)})}));
app.get('/api/alerts',auth(),h(async(q,r)=>{const threshold=(await Setting.findById('shop').lean())?.lowStock??5;const [items,repairs,invoices]=await Promise.all([Item.find({stock:{$lte:threshold}}).lean(),Repair.find({deletedAt:null,status:{$in:['جاهز للاستلام','تمت الصيانة']}}).lean(),Invoice.find({deletedAt:null,remaining:{$gt:0}}).lean()]);r.json({lowStock:items,readyRepairs:repairs,debts:invoices})}));

app.get('/api/backup',auth(true),h(async(q,r)=>r.json({items:await Item.find().lean(),invoices:await Invoice.find().lean(),repairs:await Repair.find().lean(),customers:await Customer.find().lean(),suppliers:await Supplier.find().lean(),purchases:await Purchase.find().lean(),payments:await Payment.find().lean(),audit:await Audit.find().sort({at:1}).lean(),expenses:await Expense.find().lean(),settings:await Setting.findById('shop').lean()})));


// ngrok اختياري: لو مش متثبت أو مفيش توكن بيشتغل محلي عادي
async function startNgrok(port){
 if(/^(0|off|false|no)$/i.test(process.env.NGROK||''))return console.log('ngrok متوقف (NGROK=off) - التشغيل محلي فقط');
 let ngrok;try{ngrok=require('@ngrok/ngrok')}catch{return console.log('ngrok غير مثبت - التشغيل محلي فقط (لتفعيله: npm i @ngrok/ngrok)')}
 const token=process.env.NGROK_AUTHTOKEN;
 if(!token)return console.log('ngrok مثبت لكن NGROK_AUTHTOKEN فاضي في ملف .env - التشغيل محلي فقط');
 try{
  const l=await ngrok.forward({addr:port,authtoken:token,...(process.env.NGROK_DOMAIN?{domain:process.env.NGROK_DOMAIN}:{})});
  console.log('✔ ngrok:  '+l.url()+'\n');
  process.on('SIGINT',async()=>{await ngrok.disconnect().catch(()=>{});process.exit()});
 }catch(e){console.log('تعذر تشغيل ngrok ('+e.message.split('\n')[0]+') - التشغيل محلي فقط')}
}

mongoose.connect(URI,{dbName:'al_ameed'}).then(async()=>{
 if(!await User.countDocuments())await User.create({name:'المدير',username:'admin',role:'admin',password:await bcrypt.hash('admin123',10)});
 // Associate legacy customer records with the new customer directory; historical audit events cannot be reconstructed.
 const oldInvoices=await Invoice.find({customerId:{$exists:false},$or:[{customer:{$nin:[null,'']}},{phone:{$nin:[null,'']}}]}).select('_id customer phone');
 for(const v of oldInvoices){const c=await ensureCustomer(v.customer,v.phone);if(c)await Invoice.updateOne({_id:v._id,customerId:{$exists:false}},{$set:{customerId:c._id}})}
 const oldRepairs=await Repair.find({customerId:{$exists:false},$or:[{customer:{$nin:[null,'']}},{phone:{$nin:[null,'']}}]}).select('_id customer phone');
 for(const v of oldRepairs){const c=await ensureCustomer(v.customer,v.phone);if(c)await Repair.updateOne({_id:v._id,customerId:{$exists:false}},{$set:{customerId:c._id}})}
 const legacyRepairs=await Repair.find({ticketNo:{$exists:false}}).select('_id');for(const v of legacyRepairs){const n=await Counter.findByIdAndUpdate('repair',{$inc:{n:1}},{upsert:true,new:true});await Repair.updateOne({_id:v._id,ticketNo:{$exists:false}},{$set:{ticketNo:n.n}})}
 const port=process.env.PORT||3000;
 app.listen(port,()=>{
  console.log('\n✔ محلي:   http://localhost:'+port);
  for(const l of Object.values(require('os').networkInterfaces()).flat())if(l&&l.family==='IPv4'&&!l.internal)console.log('✔ الشبكة: http://'+l.address+':'+port);
  startNgrok(port);
 });
}).catch(e=>{console.error('تعذر الاتصال بـ MongoDB:',e.message);process.exit(1)});
