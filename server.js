require('dotenv').config({path:__dirname+'/.env'});
const express=require('express'),session=require('express-session'),mongoose=require('mongoose'),bcrypt=require('bcryptjs'),crypto=require('crypto');
const helmet=require('helmet'),_cm=require('connect-mongo'),MongoStore=_cm.default||_cm;
// DNS على Cloudflare (1.1.1.1) عشان رابط mongodb+srv يتحل بسرعة ومن غير مشاكل مزود النت
const dns=require('dns');
try{dns.setServers(['1.1.1.1','1.0.0.1']);dns.promises.setServers(['1.1.1.1','1.0.0.1'])}catch(e){console.error('DNS:',e.message)}
const URI=process.env.MONGODB_URI;
if(!URI){console.error('MONGODB_URI مش موجود في ملف .env');process.exit(1)}
const SECRET=process.env.SECRET;
if(!SECRET||SECRET.length<32){console.error('SECRET مش موجود (أو أقصر من 32 حرف) في ملف .env. ولّده بالأمر: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"');process.exit(1)}
const {Schema,model}=mongoose;
const User=model('User',new Schema({name:String,username:{type:String,unique:true,required:true},password:String,role:{type:String,enum:['admin','cashier'],default:'cashier'},permissions:{type:[String],default:[]}}));
const Item=model('Item',new Schema({name:{type:String,required:true},code:String,category:String,price:{type:Number,min:0,required:true},minPrice:{type:Number,min:0,default:0},cost:{type:Number,min:0,default:0},stock:{type:Number,min:0,default:0},image:{type:String,maxlength:700000,match:/^(data:image\/webp;base64,[A-Za-z0-9+/=]+)?$/}},{timestamps:true}));
const InvoiceSchema=new Schema({number:Number,lines:[{item:Schema.Types.ObjectId,name:String,price:Number,cost:Number,qty:Number}],subtotal:Number,discount:Number,tax:Number,total:Number,paid:Number,cashierId:String,cashier:String,method:{type:String,default:'نقدي'},customer:String,phone:String,customerId:Schema.Types.ObjectId,remaining:{type:Number,default:0},debtStatus:{type:String,default:'none'},returns:[{lineIndex:Number,item:Schema.Types.ObjectId,name:String,qty:Number,amount:Number,reason:String,by:String,byId:String,at:{type:Date,default:Date.now}}],returnedTotal:{type:Number,default:0},refundDue:{type:Number,default:0},status:{type:String,default:'active'},deletedAt:Date},{timestamps:true});
InvoiceSchema.index({deletedAt:1,number:-1});InvoiceSchema.index({deletedAt:1,createdAt:-1});InvoiceSchema.index({cashierId:1,deletedAt:1,number:-1});InvoiceSchema.index({customerId:1});InvoiceSchema.index({remaining:1});const Invoice=model('Invoice',InvoiceSchema);
const Counter=model('Counter',new Schema({_id:String,n:Number}));
const Log=model('Log',new Schema({user:String,userId:String,action:String,details:String},{timestamps:true}));
const Customer=model('Customer',new Schema({name:{type:String,required:true},phone:{type:String,index:true},address:String,notes:String,archivedAt:Date},{timestamps:true}));
const Supplier=model('Supplier',new Schema({name:{type:String,required:true},phone:String,address:String,notes:String,archivedAt:Date},{timestamps:true}));
const Purchase=model('Purchase',new Schema({number:Number,supplierId:Schema.Types.ObjectId,supplier:String,lines:[{item:Schema.Types.ObjectId,name:String,qty:Number,cost:Number}],total:Number,paid:Number,remaining:Number,cashier:String,cashierId:String,notes:String,voidedAt:Date},{timestamps:true}));
const Payment=model('Payment',new Schema({customerId:Schema.Types.ObjectId,customer:String,phone:String,amount:{type:Number,required:true},kind:{type:String,default:'تحصيل'},note:String,by:String,byId:String},{timestamps:true}));
const RepairSchema=new Schema({customer:{type:String,required:true},phone:{type:String,required:true},device:{type:String,required:true},details:{type:String,required:true},image:String,status:{type:String,default:'تم الاستلام'},notes:String,price:{type:Number,default:0},received:{type:Boolean,default:false},cashier:String,cashierEdited:{type:Boolean,default:false},fixedFault:String,invoiceId:Schema.Types.ObjectId,customerId:Schema.Types.ObjectId,ticketNo:Number,expectedDate:Date,technician:String,partsCost:{type:Number,default:0},laborCost:{type:Number,default:0},paid:{type:Number,default:0},balance:{type:Number,default:0},pickupCode:String,serial:String,deliveredAt:Date,deliveredBy:String,waSent:Boolean,waError:String,waAt:Date,deletedAt:Date},{timestamps:true});
RepairSchema.index({deletedAt:1,createdAt:-1});RepairSchema.index({customerId:1});const Repair=model('Repair',RepairSchema);


// ===== WhatsApp (WPSender) =====
// المفتاح بيتقرأ من ملف .env (WPS_API_KEY) ومش بيتكتب جوه الكود
const WPS_BASE=String(process.env.WPS_API_URL||'https://backendapi.wpsenderx.com/api').replace(/\/messages\/send\/?$/,'').replace(/\/$/,'');
const COUNTRY_CODE=String(process.env.DEFAULT_COUNTRY_CODE||'20').replace(/\D/g,'');
// يحوّل أي صيغة (01012345678 / +201012345678 / 00201012345678 / 1012345678) إلى 201012345678
function normalizePhone(raw){
 let d=String(raw||'').replace(/[٠-٩]/g,c=>'٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace(/\D/g,'');
 if(!d)return '';
 if(d.startsWith('00'))d=d.slice(2);
 else if(d.startsWith(COUNTRY_CODE)&&d.length>=COUNTRY_CODE.length+9)return d;
 else if(d.startsWith('0'))d=COUNTRY_CODE+d.slice(1);
 else d=COUNTRY_CODE+d;
 return d;
}
// طلب موحد لكل مسارات WPSender
async function wps(method,path,body){
 const key=process.env.WPS_API_KEY;
 if(!key)return {ok:false,error:'WPS_API_KEY غير موجود في ملف .env'};
 try{
  const res=await fetch(WPS_BASE+path,{method,headers:{'X-API-Key':key,'Content-Type':'application/json',Accept:'application/json'},body:body&&JSON.stringify(body),signal:AbortSignal.timeout(12000)});
  const text=await res.text();let j=null;try{j=JSON.parse(text)}catch{}
  if(res.ok&&j&&j.status==='success')return {ok:true,data:j.data};
  const why=res.status===401||res.status===403?'المفتاح مرفوض':res.status===404?'المسار أو الجلسة غير موجودة':j?.message||j?.error||'رد غير متوقع من WPSender';
  return {ok:false,status:res.status,error:`${String(why).slice(0,200)} (HTTP ${res.status})`};
 }catch(e){return {ok:false,error:e.name==='TimeoutError'?'انتهت المهلة - WPSender مش بيرد':'تعذر الاتصال بـ WPSender'}}
}
const validPhone=raw=>{const n=normalizePhone(raw);return n.length>=10&&n.length<=15?n:''};
async function sendWhatsApp(phone,message){
 const number=validPhone(phone);
 if(!number)return {ok:false,error:'رقم الواتساب غير صحيح'};
 const cfg=await Setting.findById('shop').lean().catch(()=>null),sender=validPhone(cfg?.waSender);
 const r=await wps('POST','/messages/send',{to:number,phone:number,message,...(sender?{sender_number:sender}:{})});
 return r.ok?{ok:true,number,messageId:r.data?.message_id}:r;
}
const fmtDay=d=>d?new Date(d).toLocaleDateString('ar-EG',{timeZone:'Africa/Cairo',year:'numeric',month:'long',day:'numeric',weekday:'long'}):'سيتم تحديده لاحقاً';
const fmtNow=d=>new Date(d||Date.now()).toLocaleString('ar-EG',{timeZone:'Africa/Cairo',year:'numeric',month:'long',day:'numeric',hour:'numeric',minute:'2-digit'});
// الرسايل: التفاصيل في رسالة، وكود الاستلام لوحده في رسالة (زي الـ OTP) عشان العميل ينسخه بضغطة مطولة
const READY='جاهز للاستلام';
const OPEN_STATUSES=['تم الاستلام','بانتظار قطعة غيار',READY,'تعذر الإصلاح'];
const shopInfo=async()=>await Setting.findById('shop').lean().catch(()=>null)||{};
const shopLines=s=>['',`🏪 *${s.name||'مركز العميد'}*`,...(s.address?[`📍 ${s.address}`]:[]),...(s.phone?[`📞 ${s.phone}`]:[])];
const priceLine=v=>Number(v.price)>0?[`💰 التكلفة: ${v.price} ج.م`]:[];
const CODE_NOTE=['','🔐 كود الاستلام في الرسالة اللي جاية. اضغط عليها مطولاً واختار "نسخ".','متديش الكود لحد، مش هنسلم الجهاز من غيره.'];
const priceRecv=v=>Number(v.price)>0?[`• التكلفة › ${v.price} ج.م`]:[];
function receivedMessage(v,shop){return [
 `السلام عليكم , أ/ ${v.customer}`,'∵ *تم استلام جهازك للصيانة* ✓','',
 `ꗃ رقم الاستلام › ${v.ticketNo}`,`• الجهاز › ${v.device}`,
 ...(v.serial?[`• الرقم التسلسلي › ${v.serial}`]:[]),
 `• العطل › ${v.details}`,`• تاريخ الاستلام › ${fmtNow(v.createdAt)}`,`• موعد التسليم المتوقع › ${fmtDay(v.expectedDate)}`,
 ...(v.technician?[`• الفني › ${v.technician}`]:[]),...priceRecv(v)].join('\n')}
function readyMessage(v,shop){return [
 `السلام عليكم , أ/ ${v.customer}`,`${v.device} *جاهز للاستلام* ✓`,'','',
 `ꗃ رقم الاستلام › ${v.ticketNo}`,`• العطل اللي كان في الجهاز › ${v.fixedFault||v.details}`,
 ...(Number(v.price)>0?[`❃ *التكلفة › ${v.price} ج.م*`]:[]),'',
 '⎋ كود الاستلام مش هنسلم الجهاز من غيره'].join('\n')}
function thanksMessage(v,shop){return [
 'تم الدفع والتسليم بنجاح ✓','',
 `• الجهاز › ${v.device}`,'',
 `نشكرك على ثقتك في *${shop?.name||'مركز العميد'}* ❃`,
 'يسعدنا نخدمك دايماً، وفي أي وقت تحتاج أي مساعدة إحنا تحت أمرك.'].join('\n')}
function changeMessage(v,ch,shop){return [
 `أهلاً ${v.customer} 👋`,`تحديث على جهازك (${v.device}):`,`${ch.status?'الحالة الجديدة':'الحالة'}: *${v.status}*`,
 ...(ch.expected&&v.expectedDate?[`⏳ موعد التسليم المتوقع: ${fmtDay(v.expectedDate)}`]:[]),
 ...(ch.price?priceLine(v):[]),...shopLines(shop)].join('\n')}
async function sendRepair(v,text,withCode){
 if(withCode&&!v.pickupCode){v.pickupCode=String(crypto.randomInt(1000,10000));await v.save()}
 let r=await sendWhatsApp(v.phone,text);
 if(r.ok&&withCode)r=await sendWhatsApp(v.phone,`*كود الاستلام الخاص بجهازك › _${v.pickupCode}_*`);
 await Repair.updateOne({_id:v._id},{$set:{waSent:r.ok,waError:r.ok?'':r.error,waAt:new Date()}});
 if(!r.ok)console.error('WhatsApp failed (ticket '+v.ticketNo+'):',r.error);
 return r;
}
// الرسالة المناسبة لحالة الجهاز الحالية (تسجيل جديد / إعادة إرسال)
async function notifyRepair(v){const shop=await shopInfo();return sendRepair(v,v.status===READY?readyMessage(v,shop):receivedMessage(v,shop),true)}
async function notifyRepairUpdate(v,ch){const shop=await shopInfo(),ready=v.status===READY;return sendRepair(v,ready?readyMessage(v,shop):changeMessage(v,ch,shop),ready)}

const app=express();
app.set('trust proxy',1);
app.use(express.json({limit:'1mb'}));
app.disable('x-powered-by');
// رؤوس الأمان. الواجهة بتستخدم onclick جوه HTML وخطوط Google، فالـ CSP متظبط على كده.
// upgradeInsecureRequests متعطل عشان الدخول من الشبكة المحلية بـ http يفضل شغال.
app.use(helmet({contentSecurityPolicy:{useDefaults:true,directives:{
 defaultSrc:["'self'"],scriptSrc:["'self'"],scriptSrcAttr:["'unsafe-inline'"],
 styleSrc:["'self'",'https://fonts.googleapis.com',"'unsafe-inline'"],fontSrc:["'self'",'https://fonts.gstatic.com','data:'],
 imgSrc:["'self'",'data:','blob:'],connectSrc:["'self'"],objectSrc:["'none'"],frameAncestors:["'none'"],upgradeInsecureRequests:null}}}));
// الجلسات: محفوظة في MongoDB (collection اسمها sessions) فمتضيعش مع إعادة تشغيل السيرفر.
// بتتركّب بعد ما الاتصال بقاعدة البيانات يجهز (شوف connect().then تحت)
let sessionMw=null;
app.use((q,r,n)=>sessionMw?sessionMw(q,r,n):r.status(503).json({error:'السيرفر بيجهز، جرّب بعد ثواني'}));
try{app.use(require('compression')())}catch{console.log('compression غير مثبت - شغّل: npm install (بيسرّع الموقع)')}
app.use(express.static(__dirname+'/public',{setHeaders:(res,f)=>{if(/\.(png|webp|jpe?g|woff2?)$/i.test(f))res.setHeader('Cache-Control','public, max-age=604800')}}));
const h=f=>(q,r)=>f(q,r).catch(e=>r.status(400).json({error:e.code===11000?'اسم المستخدم موجود بالفعل':e.message}));
const fail=m=>{throw new Error(m)};
// كود الاستلام بيتشال من أي رد للواجهة (للأدمن والكاشير)، العميل بياخده من الواتساب بس
const strip=(o,u)=>{if(!o)return o;const x=o.toObject?o.toObject():o;delete x.pickupCode;if(u.role!=='admin')delete x.notes;return x};
// قوائم الصيانة من غير الصور (الصورة بتتحمل لوحدها عند الطلب) - ده سبب التعليق الأساسي
const repairList=(filter,u)=>Repair.aggregate([{$match:filter},{$sort:{createdAt:-1}},{$addFields:{hasImage:{$gt:[{$strLenBytes:{$ifNull:['$image','']}},0]}}},{$project:{image:0}}]).then(l=>l.map(x=>strip(x,u)));
const noImage=(v,u)=>{const o=v.toObject?v.toObject():{...v};o.hasImage=!!o.image;delete o.image;return strip(o,u)};
async function ensureCustomer(name,phone){name=String(name||'').trim();phone=String(phone||'').trim();if(!name&&!phone)return null;let c=phone?await Customer.findOne({phone}):await Customer.findOne({name});if(c){if(name)c.name=name;await c.save();return c}return Customer.create({name:name||phone,phone})}
const userCache=new Map();
const getUser=async id=>{const c=userCache.get(id);if(c&&Date.now()-c.at<20000)return c.u;const u=await User.findById(id).catch(()=>null);if(u)userCache.set(id,{u,at:Date.now()});else userCache.delete(id);return u};
const auth=(h0,permission)=>[async(q,r,next)=>{const u=q.session.uid&&await getUser(q.session.uid);if(!u)return r.status(401).json({error:'سجل الدخول أولاً'});q.user=u;if(h0&&u.role!=='admin')return r.status(403).json({error:'للأدمن فقط'});const defaults=['sell','repair','clients','invoices','alerts'];if(permission&&u.role!=='admin'&&!((u.permissions||[]).length?(u.permissions||[]).includes(permission):defaults.includes(permission)))return r.status(403).json({error:'لا تملك صلاحية تنفيذ هذه العملية'});next()}];
const me=u=>({id:u.id,name:u.name,role:u.role,permissions:u.permissions||[]});

// حماية تسجيل الدخول: 5 محاولات غلط لنفس (الجهاز + اسم المستخدم) = قفل 15 دقيقة،
// وأي جهاز ليه حد أقصى 30 محاولة غلط كل 15 دقيقة مهما غيّر اسم المستخدم
const LOGIN_WINDOW=15*60e3,LOGIN_MAX_USER=5,LOGIN_MAX_IP=30,loginFails=new Map(),ipFails=new Map();
setInterval(()=>{const n=Date.now();for(const [k,v] of loginFails)if(n-v.at>LOGIN_WINDOW&&(v.until||0)<n)loginFails.delete(k);for(const [k,v] of ipFails)if(n-v.at>LOGIN_WINDOW)ipFails.delete(k)},60e3).unref();
const lockLeft=(m,k,max,now)=>{const e=m.get(k);if(!e)return 0;if(e.until&&e.until>now)return e.until-now;if(now-e.at>LOGIN_WINDOW)m.delete(k);return 0};
const bump=(m,k,max,now)=>{let e=m.get(k);if(!e||now-e.at>LOGIN_WINDOW)e={n:0,at:now};e.n++;e.at=now;if(e.n>=max){e.until=now+LOGIN_WINDOW;e.n=0}m.set(k,e)};
// ===== سجل النظام (آخر 400 عملية، الأقدم بيتمسح تلقائياً) =====
const LOG_MAX=400;
const L_ENT={invoices:'فاتورة',items:'صنف',debts:'مديونية',repairs:'صيانة',customers:'عميل',suppliers:'مورد',purchases:'فاتورة شراء',expenses:'مصروف',users:'مستخدم',categories:'قسم',settings:'الإعدادات',password:'كلمة المرور'};
const L_SUB={returns:'مرتجع على',pay:'سداد',payments:'تحصيل من',otp:'إرسال كود تسليم',check:'فحص',deliver:'تسليم',invoice:'إنشاء فاتورة من',resend:'إعادة إرسال واتساب'};
const L_VERB={POST:'إضافة',PUT:'تعديل',DELETE:'حذف'};
const logLabel=(m,path)=>{const p=path.replace(/^\/api\//,'').split('/').filter(Boolean),ent=L_ENT[p[0]]||p[0];
 if(p[0]==='login')return 'تسجيل دخول';if(p[0]==='logout')return 'تسجيل خروج';if(p[0]==='restore')return 'استعادة نسخة احتياطية';
 if(p[0]==='invoices'&&m==='POST'&&p.length===1)return 'عملية بيع';
 if(p.length>=3&&L_SUB[p[2]])return L_SUB[p[2]]+' '+ent;
 return (L_VERB[m]||m)+' '+ent};
const pruneLog=async()=>{const cut=await Log.find().sort({_id:-1}).skip(LOG_MAX).limit(1).select('_id').lean();if(cut[0])await Log.deleteMany({_id:{$lte:cut[0]._id}})};
app.use('/api',(q,r,n)=>{
 if(q.method==='GET'||q.method==='HEAD')return n();
 const send=r.json.bind(r);let out;r.json=b=>{out=b;return send(b)};
 r.on('finish',()=>{try{
  if(r.statusCode>=400)return;
  const path=q.originalUrl.split('?')[0],b=out&&typeof out==='object'?out:{},rb=q.body&&typeof q.body==='object'&&!Buffer.isBuffer(q.body)?q.body:{},u=q.user,bits=[];
  for(const [k,l] of [['number','رقم'],['name',''],['customer','العميل'],['title',''],['device','الجهاز'],['total','الإجمالي'],['amount','المبلغ'],['price','السعر']]){const v=b[k]??b.payment?.[k]??rb[k];if(v!==undefined&&v!==null&&v!==''&&typeof v!=='object'&&String(v).length<80)bits.push((l?l+' ':'')+v)}
  Log.create({user:u?u.name:String(b.name||rb.username||''),userId:u?u.id:'',action:logLabel(q.method,path),details:[...new Set(bits)].join(' · ').slice(0,300)}).then(pruneLog).catch(()=>{});
 }catch{}});
 n()});
app.get('/api/logs',auth(true),h(async(q,r)=>r.json(await Log.find().sort({_id:-1}).limit(LOG_MAX).lean())));

// ===== نسخة احتياطية ZIP كاملة (بيانات + صور) واستعادة =====
const zlib=require('zlib'),{ObjectId}=mongoose.Types;
const CRC=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
const crc32=b=>{let c=0xFFFFFFFF;for(let i=0;i<b.length;i++)c=CRC[(c^b[i])&255]^(c>>>8);return (c^0xFFFFFFFF)>>>0};
function makeZip(files){const parts=[],cen=[];let off=0;
 for(const f of files){const nm=Buffer.from(f.name,'utf8'),crc=crc32(f.data),comp=f.store?f.data:zlib.deflateRawSync(f.data),method=f.store?0:8;
  const lh=Buffer.alloc(30);lh.writeUInt32LE(0x04034b50,0);lh.writeUInt16LE(20,4);lh.writeUInt16LE(0x0800,6);lh.writeUInt16LE(method,8);lh.writeUInt16LE(0x21,12);lh.writeUInt32LE(crc,14);lh.writeUInt32LE(comp.length,18);lh.writeUInt32LE(f.data.length,22);lh.writeUInt16LE(nm.length,26);
  parts.push(lh,nm,comp);
  const ch=Buffer.alloc(46);ch.writeUInt32LE(0x02014b50,0);ch.writeUInt16LE(20,4);ch.writeUInt16LE(20,6);ch.writeUInt16LE(0x0800,8);ch.writeUInt16LE(method,10);ch.writeUInt16LE(0x21,14);ch.writeUInt32LE(crc,16);ch.writeUInt32LE(comp.length,20);ch.writeUInt32LE(f.data.length,24);ch.writeUInt16LE(nm.length,28);ch.writeUInt32LE(off,42);
  cen.push(ch,nm);off+=30+nm.length+comp.length}
 const cd=Buffer.concat(cen),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(off,16);
 return Buffer.concat([...parts,cd,end])}
function readZip(buf){let e=buf.length-22;while(e>=0&&buf.readUInt32LE(e)!==0x06054b50)e--;if(e<0)fail('الملف ليس ZIP صالح');
 const n=buf.readUInt16LE(e+10);let p=buf.readUInt32LE(e+16);const out=new Map();
 for(let i=0;i<n;i++){if(buf.readUInt32LE(p)!==0x02014b50)fail('ملف ZIP تالف');
  const method=buf.readUInt16LE(p+10),csize=buf.readUInt32LE(p+20),nl=buf.readUInt16LE(p+28),el=buf.readUInt16LE(p+30),cl=buf.readUInt16LE(p+32),lo=buf.readUInt32LE(p+42),name=buf.toString('utf8',p+46,p+46+nl);
  const ds=lo+30+buf.readUInt16LE(lo+26)+buf.readUInt16LE(lo+28),raw=buf.subarray(ds,ds+csize);
  if(method!==0&&method!==8)fail('نوع ضغط غير مدعوم');
  out.set(name,method===0?Buffer.from(raw):zlib.inflateRawSync(raw));p+=46+nl+el+cl}
 return out}
// ObjectId و Date بيتحفظوا بعلامات عشان الاستعادة ترجّعهم زي ما كانوا بالظبط
const bsonOut=function(k,v){const o=this[k];if(o instanceof ObjectId)return {$oid:String(o)};if(o instanceof Date)return {$date:o.toISOString()};return v};
const bsonIn=(k,v)=>{if(v&&typeof v==='object'&&!Array.isArray(v)){const ks=Object.keys(v);if(ks.length===1&&ks[0]==='$oid')return new ObjectId(v.$oid);if(ks.length===1&&ks[0]==='$date')return new Date(v.$date)}return v};
const backupModels=()=>[['users',User],['items',Item],['invoices',Invoice],['counters',Counter],['customers',Customer],['suppliers',Supplier],['purchases',Purchase],['payments',Payment],['repairs',Repair],['expenses',Expense],['settings',Setting],['categories',Category],['logs',Log]];
const IMG_RE=/^data:([\w.+-]+\/[\w.+-]+);base64,([A-Za-z0-9+/=]+)$/,IMG_EXT={'image/webp':'webp','image/jpeg':'jpg','image/png':'png','image/gif':'gif'};
app.get('/api/backup',auth(true),h(async(q,r)=>{
 const files=[],counts={};
 for(const [name,M] of backupModels()){const docs=await M.find().lean();counts[name]=docs.length;
  if(name==='items'||name==='repairs')for(const d of docs){const m=typeof d.image==='string'&&IMG_RE.exec(d.image);
   if(m&&Buffer.from(m[2],'base64').toString('base64')===m[2]){const fn=`images/${name}/${d._id}.${IMG_EXT[m[1]]||'bin'}`;files.push({name:fn,data:Buffer.from(m[2],'base64'),store:true});d.image={$file:fn,$mime:m[1]}}}
  files.push({name:`data/${name}.json`,data:Buffer.from(JSON.stringify(docs,bsonOut),'utf8')})}
 files.unshift({name:'manifest.json',data:Buffer.from(JSON.stringify({app:'al-ameed-pos',version:1,createdAt:new Date().toISOString(),counts},null,1))});
 r.set({'Content-Type':'application/zip','Content-Disposition':`attachment; filename="backup-${new Date().toISOString().slice(0,10)}.zip"`,'Cache-Control':'no-store'});
 r.send(makeZip(files))}));
// الاستعادة: بتتحقق من الملف كله الأول، وبعدها تمسح كل اللي موجود وتركّب اللي في النسخة
app.post('/api/restore',auth(true),express.raw({type:()=>true,limit:'500mb'}),h(async(q,r)=>{
 if(!Buffer.isBuffer(q.body)||!q.body.length)fail('لم يتم رفع ملف');
 const z=readZip(q.body),mf=z.get('manifest.json');if(!mf)fail('هذا ليس ملف نسخة احتياطية صالح');
 let man;try{man=JSON.parse(mf.toString('utf8'))}catch{fail('ملف النسخة تالف')}if(man.app!=='al-ameed-pos')fail('هذا ليس ملف نسخة احتياطية صالح');
 const data=[];
 for(const [name,M] of backupModels()){const f=z.get(`data/${name}.json`);if(!f){if(name==='logs'||name==='categories'){data.push([M,[]]);continue}fail('الملف ناقص: '+name)}
  let docs;try{docs=JSON.parse(f.toString('utf8'),bsonIn)}catch{fail('ملف تالف: '+name)}if(!Array.isArray(docs))fail('ملف تالف: '+name);
  for(const d of docs)if(d&&d.image&&d.image.$file){const b=z.get(d.image.$file);if(!b)fail('صورة ناقصة: '+d.image.$file);d.image=`data:${d.image.$mime};base64,${b.toString('base64')}`}
  data.push([M,docs])}
 for(const [M,docs] of data){await M.collection.deleteMany({});for(let i=0;i<docs.length;i+=500)await M.collection.insertMany(docs.slice(i,i+500))}
 userCache.clear();r.json({ok:true})}));

app.post('/api/login',async(q,r)=>{
 try{
  const now=Date.now(),ip=q.ip||'?',username=String(q.body.username??'').slice(0,100),key=ip+'|'+username.toLowerCase();
  const wait=Math.max(lockLeft(ipFails,ip,LOGIN_MAX_IP,now),lockLeft(loginFails,key,LOGIN_MAX_USER,now));
  if(wait>0){r.set('Retry-After',String(Math.ceil(wait/1000)));return r.status(429).json({error:`محاولات دخول غلط كتير، جرّب بعد ${Math.ceil(wait/60000)} دقيقة`})}
  const u=await User.findOne({username});
  if(!u||!await bcrypt.compare(String(q.body.password??''),u.password)){bump(loginFails,key,LOGIN_MAX_USER,now);bump(ipFails,ip,LOGIN_MAX_IP,now);return r.status(400).json({error:'بيانات الدخول غير صحيحة'})}
  loginFails.delete(key);
  q.session.regenerate(err=>{if(err)return r.status(500).json({error:'تعذر إنشاء الجلسة'});q.session.uid=u.id;q.session.save(e2=>e2?r.status(500).json({error:'تعذر حفظ الجلسة'}):r.json(me(u)))});
 }catch(e){r.status(400).json({error:e.message})}
});
app.post('/api/logout',auth(),(q,r)=>q.session.destroy(()=>r.json({})));
app.get('/api/me',auth(),(q,r)=>r.json(me(q.user)));

// صور الأصناف: كل صورة برابط مستقل والمتصفح بيحفظها
const itemList=filter=>Item.aggregate([{$match:filter},{$sort:{name:1}},{$addFields:{imgLen:{$strLenBytes:{$ifNull:['$image','']}}}},{$project:{image:0}}]).then(l=>l.map(({imgLen,...i})=>({...i,image:imgLen?`/api/items/${i._id}/image?v=${i.updatedAt?+new Date(i.updatedAt):0}-${imgLen}`:''})));
app.get('/api/items/:id/image',h(async(q,r)=>{if(!q.session.uid)return r.status(401).end();const i=await Item.findById(q.params.id).select('image').lean();if(!i?.image)return r.status(404).end();r.set('Cache-Control','private, max-age=31536000, immutable').type('image/webp').send(Buffer.from(i.image.split(',')[1],'base64'))}));
app.get('/api/items',auth(),h(async(q,r)=>{const l=await itemList({});if(q.user.role!=='admin'&&!(q.user.permissions||[]).includes('profit'))l.forEach(i=>delete i.cost);r.json(l)}));
const pick=b=>({name:b.name,code:b.code,category:b.category,price:b.price,minPrice:Math.min(Math.max(0,Number(b.minPrice)||0),Number(b.price)||0),cost:b.cost||0,stock:b.stock||0,image:b.image||''});
app.post('/api/items',auth(true),h(async(q,r)=>{await checkCat(q.body);r.json(await Item.create(pick(q.body)))}));
app.put('/api/items/:id',auth(false,'price'),h(async(q,r)=>{const v=await Item.findById(q.params.id);if(!v)fail('الصنف غير موجود');if(q.user.role==='admin'){await checkCat(q.body);const d=pick(q.body);if(d.image&&!d.image.startsWith('data:'))delete d.image;Object.assign(v,d)}else{const np=Math.max(0,Number(q.body.price)||0);if(v.minPrice>0&&np<v.minPrice)fail('السعر أقل من الحد الأدنى للبيع ('+v.minPrice+')');v.price=np}await v.save();r.json(v)}));
app.delete('/api/items/:id',auth(true),h(async(q,r)=>r.json(await Item.findByIdAndDelete(q.params.id))));

app.post('/api/invoices',auth(false,'sell'),h(async(q,r)=>{
 const done=[];
 try{
  for(const l of q.body.lines||[]){const qty=Number(l.qty);if(!Number.isInteger(qty)||qty<1)fail('كمية غير صحيحة');
   const i=await Item.findOneAndUpdate({_id:l.item,stock:{$gte:qty}},{$inc:{stock:-qty}});if(!i)fail('المخزون لا يكفي');
   const row={item:i._id,name:i.name,price:i.price,cost:i.cost,qty};done.push(row);
   if(l.price!==undefined&&l.price!==null&&l.price!==''){const np=Number(l.price);if(!Number.isFinite(np)||np<0)fail('سعر غير صحيح');const floor=q.user.role==='admin'?0:(i.minPrice>0?i.minPrice:i.price);if(np<floor)fail('السعر أقل من الحد الأدنى المسموح للصنف '+i.name+' ('+floor+')');row.price=np}}
  if(!done.length)fail('الفاتورة فارغة');
  const subtotal=done.reduce((s,l)=>s+l.price*l.qty,0),discount=Number(q.body.discount)||0;
  if(discount&&q.user.role!=='admin')fail('الخصم للأدمن فقط');if(discount<0||discount>subtotal)fail('خصم غير صحيح');
  const rate=(await Setting.findById('shop').lean())?.taxRate||0,tax=Math.round((subtotal-discount)*rate)/100,total=subtotal-discount+tax,paid0=(q.body.paid===undefined||q.body.paid==='')?total:Number(q.body.paid);if(!Number.isFinite(paid0)||paid0<0)fail('قيمة المدفوع غير صحيحة');const paid=Math.min(paid0,total);if((q.body.method==='دفع لاحقاً'||paid<total)&&(!String(q.body.customer||'').trim()||!String(q.body.phone||'').trim()))fail('البيع الآجل (المدفوع أقل من الإجمالي) يتطلب اسم العميل ورقم الهاتف');
  const customerRec=await ensureCustomer(q.body.customer,q.body.phone);
  const c=await Counter.findByIdAndUpdate('invoice',{$inc:{n:1}},{upsert:true,returnDocument:'after'});
  r.json(await Invoice.create({number:c.n,lines:done,subtotal,discount,tax,total,paid,cashierId:q.user.id,cashier:q.user.name,method:q.body.method,customer:q.body.customer,phone:q.body.phone,customerId:customerRec?._id,remaining:Math.max(0,total-paid),debtStatus:paid<total?'unpaid':'none'}));
 }catch(e){for(const l of done)await Item.updateOne({_id:l.item},{$inc:{stock:l.qty}});throw e}
}));

app.get('/api/debts',auth(true),h(async(q,r)=>r.json(await Invoice.find({remaining:{$gt:0}}).sort('-createdAt').lean())));
app.post('/api/debts/:id/pay',auth(true),h(async(q,r)=>{const v=await Invoice.findById(q.params.id);if(!v)fail('الفاتورة غير موجودة');const amount=Number(q.body.amount);if(!Number.isFinite(amount)||amount<=0||amount>v.remaining)fail('مبلغ السداد غير صحيح');v.paid+=amount;v.remaining-=amount;v.debtStatus=v.remaining?'unpaid':'paid';await v.save();r.json(v)}));
app.get('/api/repairs',auth(),h(async(q,r)=>r.json(await repairList({deletedAt:null},q.user))));
app.get('/api/repairs/:id/image',auth(),h(async(q,r)=>{const v=await Repair.findById(q.params.id).select('image deletedAt').lean();if(!v||v.deletedAt)fail('طلب الصيانة غير موجود');r.json({image:v.image||''})}));
const findRepair=async id=>{const v=await Repair.findById(id);if(!v||v.deletedAt)fail('طلب الصيانة غير موجود');return v};
const money2=x=>Math.max(0,Number(x)||0);
app.post('/api/repairs',auth(false,'repair'),h(async(q,r)=>{
 const b=q.body;
 if(normalizePhone(b.phone).length<10)fail('رقم الواتساب غير صحيح');
 const data={};for(const k of ['customer','phone','device','details','serial','technician'])data[k]=String(b[k]||'').trim();
 if(typeof b.image==='string'&&b.image.startsWith('data:image/'))data.image=b.image;
 if(b.expectedDate)data.expectedDate=b.expectedDate;
 if(q.user.role==='admin')data.notes=String(b.notes||'').trim();
 await new Repair({...data}).validate();
 const c=await ensureCustomer(data.customer,data.phone),n=await Counter.findByIdAndUpdate('repair',{$inc:{n:1}},{upsert:true,returnDocument:'after'});
 const v=await Repair.create({...data,pickupCode:String(crypto.randomInt(1000,10000)),customerId:c?._id,ticketNo:n.n,cashier:q.user.name,status:'تم الاستلام'});
 notifyRepair(v).catch(e=>console.error('WhatsApp error:',e.message));
 r.json({...noImage(v,q.user),waPending:true})
}));
app.post('/api/repairs/:id/resend',auth(false,'repair'),h(async(q,r)=>{const v=await findRepair(q.params.id);if(v.received)fail('الجهاز اتسلم خلاص');const wa=await notifyRepair(v);if(!wa.ok)fail('فشل إرسال الواتساب: '+wa.error);r.json({ok:true})}));
app.put('/api/repairs/:id',auth(false,'repair'),h(async(q,r)=>{
 const b=q.body,v=await findRepair(q.params.id),isAdmin=q.user.role==='admin';
 const old={fault:v.fixedFault||'',status:v.status,exp:String(v.expectedDate||''),price:Number(v.price)||0};
 if(b.status!==undefined&&b.status!==v.status){
  if(!OPEN_STATUSES.includes(b.status))fail('حالة غير صحيحة (التسليم من زر "تسليم")');
  if(v.received&&!isAdmin)fail('الجهاز اتسلم خلاص، الأدمن بس يقدر يرجّعه');
  v.status=b.status;v.received=false;v.deliveredAt=undefined;v.deliveredBy=undefined;
 }
 if(b.fixedFault!==undefined)v.fixedFault=String(b.fixedFault).trim();
 if(b.serial!==undefined)v.serial=String(b.serial).trim();
 if(b.technician!==undefined)v.technician=String(b.technician).trim();
 if(b.expectedDate!==undefined)v.expectedDate=b.expectedDate||null;
 if(isAdmin){
  if(b.notes!==undefined)v.notes=String(b.notes);
  if(b.partsCost!==undefined||b.laborCost!==undefined){
   const parts=money2(b.partsCost??v.partsCost),labor=money2(b.laborCost??v.laborCost),total=parts+labor,paid=Number(v.paid)||0;
   if(v.received&&total!==(Number(v.price)||0))fail('الجهاز اتسلم، مينفعش تعديل التكلفة');
   if(paid>total)fail('التكلفة أقل من المبلغ اللي اتدفع');
   Object.assign(v,{partsCost:parts,laborCost:labor,price:total,balance:total-paid});
  }
 }else{
  v.cashierEdited=true;
  if(b.price!==undefined&&b.price!==''){
   const total=money2(b.price),paid=Number(v.paid)||0,parts=Math.min(money2(v.partsCost),total);
   if(v.received&&total!==(Number(v.price)||0))fail('الجهاز اتسلم، مينفعش تعديل التكلفة');
   if(paid>total)fail('التكلفة أقل من المبلغ اللي اتدفع');
   Object.assign(v,{partsCost:parts,laborCost:total-parts,price:total,balance:total-paid});
  }
 }
 await v.save();
 const ch={status:v.status!==old.status,expected:String(v.expectedDate||'')!==old.exp,price:(Number(v.price)||0)!==old.price};
 const notify=ch.status||ch.expected||ch.price||(v.status===READY&&(v.fixedFault||'')!==old.fault);
 // الواتساب بيتبعت في الخلفية عشان الصفحة متعلقش
 if(notify&&!v.received)notifyRepairUpdate(v,ch).catch(e=>console.error('WhatsApp error:',e.message));
 r.json({...noImage(v,q.user),waPending:notify&&!v.received})
}));
const otpSent=new Map();
app.post('/api/repairs/:id/otp',auth(false,'repair'),h(async(q,r)=>{
 const v=await findRepair(q.params.id);if(v.received)fail('الجهاز ده اتسلم قبل كده');
 const phone=validPhone(v.phone);if(!phone)fail('رقم الواتساب غير صحيح');
 const wait=60000-(Date.now()-(otpSent.get(v.id)||0));if(wait>0)fail(`استنى ${Math.ceil(wait/1000)} ثانية قبل ما تبعت رمز جديد`);
 otpSent.set(v.id,Date.now());
 const shop=await Setting.findById('shop').lean();
 const res=await wps('POST','/otp/send',{to:phone,phone,template:`⎋ رمز استلام جهازك من ${shop?.name||'مركز العميد'} › *_{{code}}_*`});
 if(!res.ok){otpSent.delete(v.id);fail('فشل إرسال الرمز: '+res.error)}
 r.json({ok:true})
}));
// التسليم على خطوتين: التأكد من الكود الأول، وبعدها يظهر المطلوب ويتسجل المدفوع
const checked=new Map(),tries=new Map();
const digits=x=>String(x||'').replace(/[٠-٩]/g,c=>'٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace(/\D/g,'');
app.post('/api/repairs/:id/check',auth(false,'repair'),h(async(q,r)=>{
 const v=await findRepair(q.params.id);
 if(v.received)fail('الجهاز ده اتسلم قبل كده');
 const code=digits(q.body.code),otp=digits(q.body.otp),t=tries.get(v.id);
 if(t&&t.n>=5&&Date.now()-t.at<600000)fail('محاولات غلط كتير، استنى 10 دقايق');
 const wrong=m=>{tries.set(v.id,{n:t&&Date.now()-t.at<600000?t.n+1:1,at:Date.now()});fail(m)};
 if(otp){
  if(!(Date.now()-(otpSent.get(v.id)||0)<300000))fail('ابعت رمز جديد للعميل، الرمز القديم انتهى');
  const res=await wps('POST','/otp/verify',{phone:validPhone(v.phone),code:otp});
  if(!res.ok||res.data?.verified!==true)wrong('رمز التحقق غير صحيح'+(res.ok?'':': '+res.error));
  otpSent.delete(v.id);
 }else if(!(q.user.role==='admin'&&!code)){ // الأدمن يقدر يسلم من غير كود
  if(!v.pickupCode)fail('الجهاز ده مالوش كود استلام. ابعت واتساب للعميل (زر واتساب) أو خلي الأدمن يسلمه');
  if(code!==v.pickupCode)wrong('كود الاستلام غير صحيح');
 }
 tries.delete(v.id);checked.set(v.id,{by:q.user.id,at:Date.now()});
 const price=Number(v.price)||0,before=Math.min(price,Number(v.paid)||0);
 r.json({price,before,due:price-before})
}));
app.post('/api/repairs/:id/deliver',auth(false,'repair'),h(async(q,r)=>{
 const v=await findRepair(q.params.id),ok=checked.get(v.id);
 if(v.received)fail('الجهاز ده اتسلم قبل كده');
 if(!ok||ok.by!==q.user.id||Date.now()-ok.at>600000)fail('اكتب كود الاستلام الأول');
 const price=Number(v.price)||0,before=Math.min(price,Number(v.paid)||0),due=price-before;
 const now=q.body.paid===undefined||q.body.paid===''?due:Number(q.body.paid);
 if(!Number.isFinite(now)||now<0||now>due)fail('المبلغ المدفوع غير صحيح');
 checked.delete(v.id);
 Object.assign(v,{paid:before+now,balance:price-before-now,status:'تم التسليم',received:true,deliveredAt:new Date(),deliveredBy:q.user.name});
 await v.save();await syncInvoice(v,q.user);
 // رسالة الشكر بتتبعت في الخلفية عشان التسليم ميتعطلش
 shopInfo().then(shop=>sendWhatsApp(v.phone,thanksMessage(v,shop))).then(w=>{if(!w.ok)console.error('WhatsApp thanks failed (ticket '+v.ticketNo+'):',w.error)}).catch(e=>console.error('WhatsApp error:',e.message));
 r.json(noImage(v,q.user))
}));
// فاتورة الإصلاح: بتتعمل أو تتحدث وقت التسليم عشان الفلوس تظهر في المبيعات والمديونيات
async function syncInvoice(v,user){
 const total=Number(v.price)||0;if(total<=0)return null;
 const paid=Math.min(total,Number(v.paid)||0),money={subtotal:total,discount:0,tax:0,total,paid,remaining:total-paid,debtStatus:paid<total?'unpaid':'paid'},lines=[{name:'خدمة إصلاح '+v.device,price:total,cost:0,qty:1}];
 let inv=v.invoiceId&&await Invoice.findById(v.invoiceId);
 if(inv){if(!inv.returns.length){Object.assign(inv,money,{lines});await inv.save()}return inv}
 const c=await Counter.findByIdAndUpdate('invoice',{$inc:{n:1}},{upsert:true,returnDocument:'after'});
 inv=await Invoice.create({...money,lines,number:c.n,cashierId:user.id,cashier:user.name,method:'نقدي',customer:v.customer,phone:v.phone,customerId:v.customerId});
 v.invoiceId=inv._id;await v.save();return inv
}
app.post('/api/repairs/:id/invoice',auth(false,'repair'),h(async(q,r)=>{
 const v=await findRepair(q.params.id);
 if(!v.received)fail('الفاتورة بتطلع بعد التسليم');
 const inv=v.invoiceId&&await Invoice.findById(v.invoiceId)||await syncInvoice(v,q.user);
 if(!inv)fail('مفيش تكلفة مسجلة على الجهاز');r.json(inv)
}));
app.delete('/api/repairs/:id',auth(true),h(async(q,r)=>{const v=await findRepair(q.params.id);v.deletedAt=new Date();v.status='مؤرشف';await v.save();r.json({ok:true})}));

// ===== Pagination / فلترة من السيرفر =====
const TZ=process.env.SHOP_TZ||'Africa/Cairo';
const escRe=s=>String(s).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const pageOf=(q,def=25,max=100)=>{const limit=Math.min(max,Math.max(1,parseInt(q.limit)||def)),page=Math.max(1,parseInt(q.page)||1);return {limit,page,skip:(page-1)*limit}};
const canProfit=u=>u.role==='admin'||(u.permissions||[]).includes('profit');
const NET={$max:[0,{$subtract:[{$ifNull:['$total',0]},{$ifNull:['$returnedTotal',0]}]}]};
const NETCOST={$sum:{$map:{input:{$range:[0,{$size:{$ifNull:['$lines',[]]}}]},as:'i',in:{$let:{vars:{l:{$arrayElemAt:['$lines','$$i']}},in:{$multiply:[{$ifNull:['$$l.cost',0]},{$max:[0,{$subtract:[{$ifNull:['$$l.qty',0]},{$sum:{$map:{input:{$filter:{input:{$ifNull:['$returns',[]]},as:'r',cond:{$eq:['$$r.lineIndex','$$i']}}},as:'r',in:{$ifNull:['$$r.qty',0]}}}}]}]}]}}}}}};
const isDay=s=>/^\d{4}-\d{2}-\d{2}$/.test(String(s||''));
const invFilter=(qs,u)=>{
 const f=canProfit(u)?{deletedAt:null}:{cashierId:u.id,deletedAt:null};
 const {from,to,status}=qs;
 if(isDay(from)||isDay(to)){f.createdAt={};if(isDay(from))f.createdAt.$gte=new Date(from+'T00:00:00');if(isDay(to))f.createdAt.$lte=new Date(to+'T23:59:59.999')}
 if(status==='returned'||status==='partially_returned')f.status=status;else if(status==='active')f.status={$nin:['returned','partially_returned']};
 const s=String(qs.q||'').trim().slice(0,60);
 if(s){const rx=new RegExp(escRe(s),'i'),or=[{customer:rx},{phone:rx},{cashier:rx}];if(/^\d+$/.test(s))or.push({number:Number(s)});f.$or=or}
 return f};
// لوحة التحكم: كل الحسابات بتتم في MongoDB والمتصفح بيستلم أرقام جاهزة بس
app.get('/api/dashboard',auth(false,'profit'),h(async(q,r)=>{
 const fmt=d=>new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
 const today=fmt(new Date()),month=today.slice(0,7);
 const since=new Date(Math.min(new Date(month+'-01T00:00:00Z').getTime(),Date.now()-8*864e5)-864e5);
 const dayExpr={$dateToString:{format:'%Y-%m-%d',date:'$createdAt',timezone:TZ}};
 const threshold=(await Setting.findById('shop').lean())?.lowStock??5;
 const [days,exp,lowStock,lowCount]=await Promise.all([
  Invoice.aggregate([{$match:{deletedAt:null,createdAt:{$gte:since}}},{$group:{_id:dayExpr,sales:{$sum:NET},cost:{$sum:NETCOST},count:{$sum:1}}}]),
  Expense.aggregate([{$match:{createdAt:{$gte:since}}},{$group:{_id:dayExpr,amount:{$sum:'$amount'}}}]),
  Item.find({stock:{$lte:threshold}}).select('name stock').sort('stock').limit(50).lean(),
  Item.countDocuments({stock:{$lte:threshold}})]);
 let todaySales=0,todayCount=0,monthSales=0,monthCost=0,monthSpent=0;const byDay=new Map();
 for(const d of days){byDay.set(d._id,d.sales);if(d._id===today){todaySales=d.sales;todayCount=d.count}if(d._id.startsWith(month)){monthSales+=d.sales;monthCost+=d.cost}}
 for(const e of exp)if(e._id.startsWith(month))monthSpent+=e.amount;
 const last7=[...Array(7)].map((_,i)=>{const date=fmt(new Date(Date.now()-(6-i)*864e5));return {date,value:byDay.get(date)||0}});
 r.json({todaySales,todayCount,monthSales,monthProfit:monthSales-monthCost,monthSpent,last7,lowStock,lowCount})}));
// الفواتير: صفحة واحدة في المرة + بحث وفلترة من السيرفر
app.get('/api/invoices/export',auth(),h(async(q,r)=>r.json(await Invoice.find(invFilter(q.query,q.user)).sort('-number').limit(20000).select('number createdAt cashier customer method discount total returnedTotal').lean())));
app.get('/api/invoices',auth(),h(async(q,r)=>{
 const f=invFilter(q.query,q.user),{limit,page,skip}=pageOf(q.query);
 const [rows,agg]=await Promise.all([Invoice.find(f).sort('-number').skip(skip).limit(limit).lean(),Invoice.aggregate([{$match:f},{$group:{_id:null,n:{$sum:1},sum:{$sum:NET}}}])]);
 if(!canProfit(q.user))rows.forEach(v=>v.lines.forEach(x=>delete x.cost));
 const total=agg[0]?.n||0;
 r.json({rows,total,page,limit,pages:Math.max(1,Math.ceil(total/limit)),sum:agg[0]?.sum||0})}));
app.delete('/api/invoices/:id',auth(true),h(async(q,r)=>{fail('تم إيقاف الحذف النهائي. استخدم المرتجع الجزئي أو الكلي للحفاظ على الفاتورة والسجل')}));

app.get('/api/users',auth(true),h(async(q,r)=>r.json(await User.find().select('-password'))));
const saveUser=h(async(q,r)=>{const {name,username,password,role}=q.body;const u=q.params.id?await User.findById(q.params.id):new User();
 if(!password&&!u.password)fail('اكتب كلمة المرور');if(u.id===q.user.id&&role!=='admin')fail('لا يمكنك إلغاء صلاحيتك');
 Object.assign(u,{name,username,role,permissions:Array.isArray(q.body.permissions)?q.body.permissions:String(q.body.permissions||'').split(',').map(x=>x.trim()).filter(Boolean)});if(password)u.password=await bcrypt.hash(String(password),10);await u.save();r.json({})});
app.use('/api/users',(q,r,n)=>{if(q.method!=='GET')r.on('finish',()=>userCache.clear());n()});
app.use('/api/password',(q,r,n)=>{r.on('finish',()=>userCache.clear());n()});
app.post('/api/users',auth(true),saveUser);app.put('/api/users/:id',auth(true),saveUser);
app.delete('/api/users/:id',auth(true),h(async(q,r)=>{if(q.params.id===q.user.id)fail('لا يمكنك حذف حسابك');await User.findByIdAndDelete(q.params.id);r.json({})}));

const Expense=model('Expense',new Schema({title:{type:String,required:true},amount:{type:Number,min:0,required:true}},{timestamps:true}));
const Setting=model('Setting',new Schema({_id:String,name:String,phone:String,address:String,footer:String,waSender:String,waSession:String,taxRate:{type:Number,min:0,max:100,default:0},lowStock:{type:Number,min:0,default:5}}));
app.get('/api/expenses',auth(false,'profit'),h(async(q,r)=>r.json(await Expense.find().sort('-createdAt'))));
const exp=b=>({title:b.title,amount:b.amount});
app.post('/api/expenses',auth(true),h(async(q,r)=>r.json(await Expense.create(exp(q.body)))));
app.put('/api/expenses/:id',auth(true),h(async(q,r)=>r.json(await Expense.findByIdAndUpdate(q.params.id,exp(q.body),{runValidators:true}))));
app.delete('/api/expenses/:id',auth(true),h(async(q,r)=>r.json(await Expense.findByIdAndDelete(q.params.id))));
// الأقسام: بتتدار من الإعدادات، والصنف بيختار قسم منها بدل ما يتكتب باليد
const Category=model('Category',new Schema({name:{type:String,required:true,trim:true,maxlength:60,unique:true}},{timestamps:true}));
const catName=v=>String(v??'').trim().replace(/\s+/g,' ');
// أول مرة: نكوّن قائمة الأقسام من الأقسام المكتوبة قبل كده على الأصناف
const seedCats=async()=>{if(await Category.estimatedDocumentCount())return;const old=(await Item.distinct('category')).map(catName).filter(Boolean);if(old.length)await Category.insertMany([...new Set(old)].map(name=>({name})),{ordered:false}).catch(()=>{})};
async function checkCat(b){b.category=catName(b.category);if(!b.category)return;await seedCats();if(!await Category.exists({name:b.category}))fail('القسم "'+b.category+'" غير موجود، أضفه أولاً من الإعدادات ← الأقسام')}
app.get('/api/categories',auth(),h(async(q,r)=>{await seedCats();const [list,counts]=await Promise.all([Category.find().sort('name').lean(),Item.aggregate([{$match:{category:{$nin:[null,'']}}},{$group:{_id:'$category',n:{$sum:1}}}])]),m=new Map(counts.map(x=>[x._id,x.n]));r.json(list.map(c=>({...c,count:m.get(c.name)||0})))}));
app.post('/api/categories',auth(true),h(async(q,r)=>{const name=catName(q.body.name);if(!name)fail('اكتب اسم القسم');if(name.length>60)fail('اسم القسم طويل');if(await Category.exists({name}))fail('القسم موجود بالفعل');r.json(await Category.create({name}))}));
app.put('/api/categories/:id',auth(true),h(async(q,r)=>{const c=await Category.findById(q.params.id);if(!c)fail('القسم غير موجود');const name=catName(q.body.name);if(!name)fail('اكتب اسم القسم');if(name.length>60)fail('اسم القسم طويل');if(name!==c.name){if(await Category.exists({name,_id:{$ne:c._id}}))fail('القسم موجود بالفعل');const old=c.name;c.name=name;await c.save();await Item.updateMany({category:old},{$set:{category:name}})}r.json(c)}));
app.delete('/api/categories/:id',auth(true),h(async(q,r)=>{const c=await Category.findByIdAndDelete(q.params.id);if(c)await Item.updateMany({category:c.name},{$set:{category:''}});r.json({})}));
app.get('/api/settings',auth(),h(async(q,r)=>r.json(await Setting.findById('shop')||{})));
app.put('/api/settings',auth(true),h(async(q,r)=>{const {name,phone,address,footer}=q.body,taxRate=Math.min(100,Math.max(0,Number(q.body.taxRate)||0)),lowStock=q.body.lowStock===''||q.body.lowStock===undefined?5:Math.max(0,Number(q.body.lowStock)||0);await Setting.updateOne({_id:'shop'},{name,phone,address,footer,taxRate,lowStock},{upsert:true});r.json({})}));
app.put('/api/password',auth(true),h(async(q,r)=>{if(!await bcrypt.compare(String(q.body.old),q.user.password))fail('كلمة المرور الحالية غير صحيحة');if(String(q.body.password).length<4)fail('كلمة المرور قصيرة');q.user.password=await bcrypt.hash(String(q.body.password),10);await q.user.save();r.json({})}));


// Customer directory and complete customer ledger
app.get('/api/customers',auth(false,'clients'),h(async(q,r)=>{
 const {limit,page,skip}=pageOf(q.query),f={archivedAt:null},s=String(q.query.q||'').trim().slice(0,60);
 if(s){const rx=new RegExp(escRe(s),'i');f.$or=[{name:rx},{phone:rx}]}
 const [total,cs]=await Promise.all([Customer.countDocuments(f),Customer.find(f).sort('name').skip(skip).limit(limit).lean()]);
 const ids=cs.map(c=>c._id),phones=[...new Set(cs.map(c=>c.phone).filter(Boolean))];
 const byRef=[{customerId:{$in:ids}}];if(phones.length)byRef.push({customerId:null,phone:{$in:phones}});
 const key={c:'$customerId',p:'$phone'};
 // إحصائيات عملاء الصفحة الحالية بس (مش كل العملاء)
 const [ivs,reps,pays]=cs.length?await Promise.all([
  Invoice.aggregate([{$match:{deletedAt:null,$or:byRef}},{$group:{_id:key,n:{$sum:1},purchases:{$sum:NET},debt:{$sum:{$ifNull:['$remaining',0]}}}}]),
  Repair.aggregate([{$match:{deletedAt:null,$or:byRef}},{$group:{_id:key,n:{$sum:1}}}]),
  Payment.aggregate([{$match:{customerId:{$in:ids}}},{$group:{_id:'$customerId',amount:{$sum:'$amount'}}}])]):[[],[],[]];
 const mine=(g,c)=>g.filter(x=>String(x._id.c||'')===String(c._id)||(!x._id.c&&c.phone&&x._id.p===c.phone)),sum=(a,k)=>a.reduce((t,x)=>t+(x[k]||0),0);
 const rows=cs.map(c=>{const a=mine(ivs,c),b=mine(reps,c),p=pays.find(x=>String(x._id)===String(c._id));return {...c,invoiceCount:sum(a,'n'),purchases:sum(a,'purchases'),debt:sum(a,'debt'),payments:p?p.amount:0,repairs:sum(b,'n')}});
 r.json({rows,total,page,limit,pages:Math.max(1,Math.ceil(total/limit))})}));
app.post('/api/customers',auth(false,'clients'),h(async(q,r)=>r.json(await Customer.create(q.body))));
app.put('/api/customers/:id',auth(false,'clients'),h(async(q,r)=>r.json(await Customer.findByIdAndUpdate(q.params.id,{name:q.body.name,phone:q.body.phone,address:q.body.address,notes:q.body.notes},{returnDocument:'after',runValidators:true}))));
app.get('/api/customers/:id/ledger',auth(false,'clients'),h(async(q,r)=>{const c=await Customer.findById(q.params.id);if(!c)fail('العميل غير موجود');const match={ $or:[{customerId:c._id},{customerId:{$exists:false},phone:c.phone}]};const [invoices,repairs,payments]=await Promise.all([Invoice.find({...match,deletedAt:null}).sort('-createdAt').lean(),repairList({$or:match.$or,deletedAt:null},q.user),Payment.find({customerId:c._id}).sort('-createdAt').lean()]);r.json({customer:c,invoices,repairs,payments})}));
app.post('/api/customers/:id/payments',auth(false,'clients'),h(async(q,r)=>{const c=await Customer.findById(q.params.id);if(!c)fail('العميل غير موجود');const amount=Number(q.body.amount);if(!Number.isFinite(amount)||amount<=0)fail('مبلغ غير صحيح');const p=await Payment.create({customerId:c._id,customer:c.name,phone:c.phone,amount,kind:'تحصيل مديونية',note:q.body.note,by:q.user.name,byId:q.user.id});let left=amount;const debts=await Invoice.find({$or:[{customerId:c._id},{customerId:{$exists:false},phone:c.phone}],remaining:{$gt:0},deletedAt:null}).sort('createdAt');for(const v of debts){if(left<=0)break;const x=Math.min(left,v.remaining);v.paid+=x;v.remaining-=x;v.debtStatus=v.remaining?'unpaid':'paid';await v.save();left-=x}r.json({payment:p,unallocated:left})}));
// Suppliers and purchase invoices
app.get('/api/suppliers',auth(),h(async(q,r)=>{const [sup,buys]=await Promise.all([Supplier.find({archivedAt:null}).sort('name').lean(),Purchase.find({voidedAt:null}).select('supplierId total paid remaining').lean()]);r.json(sup.map(s=>{const b=buys.filter(x=>String(x.supplierId||'')===String(s._id));return {...s,purchaseTotal:b.reduce((a,x)=>a+x.total,0),purchasePaid:b.reduce((a,x)=>a+x.paid,0),purchaseRemaining:b.reduce((a,x)=>a+x.remaining,0)}}))}));
app.post('/api/suppliers',auth(true),h(async(q,r)=>r.json(await Supplier.create(q.body))));
app.put('/api/suppliers/:id',auth(true),h(async(q,r)=>r.json(await Supplier.findByIdAndUpdate(q.params.id,q.body,{returnDocument:'after',runValidators:true}))));
app.delete('/api/suppliers/:id',auth(true),h(async(q,r)=>{const v=await Supplier.findById(q.params.id);if(!v)fail('المورد غير موجود');v.archivedAt=new Date();await v.save();r.json(v)}));
app.get('/api/purchases',auth(true),h(async(q,r)=>r.json(await Purchase.find({voidedAt:null}).sort('-createdAt').lean())));
app.post('/api/purchases',auth(true),h(async(q,r)=>{const lines=[];for(const l of q.body.lines||[]){const item=await Item.findById(l.item);const qty=Number(l.qty),cost=Number(l.cost);if(!item||!Number.isInteger(qty)||qty<1||!Number.isFinite(cost)||cost<0)fail('بيانات صنف الشراء غير صحيحة');lines.push({item:item._id,name:item.name,qty,cost});}if(!lines.length)fail('فاتورة الشراء فارغة');const total=lines.reduce((a,l)=>a+l.qty*l.cost,0),paid=Number(q.body.paid)||0;if(paid<0||paid>total)fail('المدفوع غير صحيح');for(const l of lines){const item=await Item.findById(l.item);if(!item)fail('الصنف غير موجود أثناء ترحيل المشتريات');const oldQty=Number(item.stock)||0,oldCost=Number(item.cost)||0,newQty=oldQty+l.qty,avg=newQty?((oldQty*oldCost)+(l.qty*l.cost))/newQty:l.cost;await Item.updateOne({_id:l.item},{$inc:{stock:l.qty},$set:{cost:avg}})}const n=await Counter.findByIdAndUpdate('purchase',{$inc:{n:1}},{upsert:true,returnDocument:'after'});const v=await Purchase.create({number:n.n,supplierId:q.body.supplierId,supplier:q.body.supplier,lines,total,paid,remaining:total-paid,cashier:q.user.name,cashierId:q.user.id,notes:q.body.notes});r.json(v)}));
app.post('/api/purchases/:id/pay',auth(true),h(async(q,r)=>{const v=await Purchase.findById(q.params.id);if(!v||v.voidedAt)fail('فاتورة الشراء غير موجودة');const amount=Number(q.body.amount);if(!Number.isFinite(amount)||amount<=0||amount>v.remaining)fail('مبلغ السداد غير صحيح');v.paid+=amount;v.remaining-=amount;await v.save();r.json(v)}));
// Partial / full sales returns; original invoice is preserved permanently
app.post('/api/invoices/:id/returns',auth(false,'return'),h(async(q,r)=>{const v=await Invoice.findById(q.params.id);if(!v||v.deletedAt)fail('الفاتورة غير موجودة');const requests=q.body.lines||[];if(!requests.length)fail('حدد الأصناف المرتجعة');let amount=0;const added=[],seen=new Map();for(const req of requests){const ix=Number(req.lineIndex),line=v.lines[ix],qty=Number(req.qty);if(!line||!Number.isInteger(qty)||qty<1)fail('بيانات المرتجع غير صحيحة');const prior=(v.returns||[]).filter(x=>x.lineIndex===ix).reduce((a,x)=>a+x.qty,0)+(seen.get(ix)||0);seen.set(ix,(seen.get(ix)||0)+qty);if(qty>line.qty-prior)fail('الكمية المرتجعة أكبر من المتاح');const gross=v.subtotal||v.lines.reduce((a,l)=>a+l.price*l.qty,0),val=line.price*qty*(gross?((v.total||gross)/gross):1);amount+=val;added.push({lineIndex:ix,item:line.item,name:line.name,qty,amount:val,reason:String(req.reason||q.body.reason||''),by:q.user.name,byId:q.user.id,at:new Date()});}v.returns.push(...added);v.returnedTotal=(v.returnedTotal||0)+amount;const allReturned=v.lines.every((line,ix)=>line.qty<=((v.returns||[]).filter(x=>x.lineIndex===ix).reduce((a,x)=>a+x.qty,0)));v.status=allReturned?'returned':'partially_returned';const netTotal=Math.max(0,v.total-v.returnedTotal);v.remaining=Math.max(0,netTotal-v.paid);v.refundDue=Math.max(0,v.paid-netTotal);v.debtStatus=v.remaining?'unpaid':(v.refundDue?'refund_due':'paid');await v.save();for(const x of added)if(x.item)await Item.updateOne({_id:x.item},{$inc:{stock:x.qty}});r.json(v)}));
app.get('/api/alerts',auth(),h(async(q,r)=>{const threshold=(await Setting.findById('shop').lean())?.lowStock??5;const [items,repairs,invoices]=await Promise.all([Item.find({stock:{$lte:threshold}}).select('-image').lean(),repairList({deletedAt:null,status:'جاهز للاستلام'},q.user),Invoice.find({deletedAt:null,remaining:{$gt:0}}).select('customer phone number remaining').lean()]);r.json({lowStock:items,readyRepairs:repairs,debts:invoices})}));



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

const connect=async()=>{for(;;){try{return await mongoose.connect(URI,{dbName:'al_ameed',maxPoolSize:10,minPoolSize:2,serverSelectionTimeoutMS:10000})}catch(e){console.error('تعذر الاتصال بـ MongoDB، هحاول تاني بعد 5 ثواني:',e.message);await new Promise(r=>setTimeout(r,5000))}}};
connect().then(async()=>{
 // secure:'auto' => الكوكي تبقى Secure لما الاتصال https (ngrok/دومين)، وبتفضل شغالة على http المحلي
 sessionMw=session({secret:SECRET,resave:false,saveUninitialized:false,
  store:MongoStore.create({client:mongoose.connection.getClient(),dbName:'al_ameed',collectionName:'sessions',ttl:12*3600,autoRemove:'native'}),
  cookie:{httpOnly:true,sameSite:'strict',secure:'auto',maxAge:12*3600e3}});
 // السجل اتلغى: مسح بياناته القديمة من MongoDB
 await mongoose.connection.db.dropCollection('audits').catch(e=>{if(e.codeName!=='NamespaceNotFound')console.error('تعذر مسح السجل:',e.message)});
 // تصحيح فواتير قديمة اتسجل فيها مدفوع أكبر من الإجمالي (paid = min(paid,total)) وإعادة حساب refundDue
 await Invoice.collection.updateMany({$expr:{$gt:['$paid','$total']}},[{$set:{paid:'$total',refundDue:{$max:[0,{$subtract:['$total',{$max:[0,{$subtract:['$total',{$ifNull:['$returnedTotal',0]}]}]}]}]}}}]).catch(e=>console.error('تعذر تصحيح المدفوع الزيادة:',e.message));
 // توحيد حالات الصيانة القديمة المكررة
 await Repair.updateMany({deletedAt:null,received:true,status:{$ne:'تم التسليم'}},{$set:{status:'تم التسليم'}});
 await Repair.updateMany({deletedAt:null,status:'تم التسليم'},{$set:{received:true}});
 await Repair.updateMany({status:'تمت الصيانة'},{$set:{status:'جاهز للاستلام'}});
 await Repair.updateMany({status:{$in:['قيد الفحص','قيد الصيانة']}},{$set:{status:'تم الاستلام'}});
 if(!await User.countDocuments())await User.create({name:'المدير',username:'admin',role:'admin',password:await bcrypt.hash('admin123',10)});
 // Associate legacy customer records with the new customer directory; historical audit events cannot be reconstructed.
 const oldInvoices=await Invoice.find({customerId:{$exists:false},$or:[{customer:{$nin:[null,'']}},{phone:{$nin:[null,'']}}]}).select('_id customer phone');
 for(const v of oldInvoices){const c=await ensureCustomer(v.customer,v.phone);if(c)await Invoice.updateOne({_id:v._id,customerId:{$exists:false}},{$set:{customerId:c._id}})}
 const oldRepairs=await Repair.find({customerId:{$exists:false},$or:[{customer:{$nin:[null,'']}},{phone:{$nin:[null,'']}}]}).select('_id customer phone');
 for(const v of oldRepairs){const c=await ensureCustomer(v.customer,v.phone);if(c)await Repair.updateOne({_id:v._id,customerId:{$exists:false}},{$set:{customerId:c._id}})}
 const legacyRepairs=await Repair.find({ticketNo:{$exists:false}}).select('_id');for(const v of legacyRepairs){const n=await Counter.findByIdAndUpdate('repair',{$inc:{n:1}},{upsert:true,returnDocument:'after'});await Repair.updateOne({_id:v._id,ticketNo:{$exists:false}},{$set:{ticketNo:n.n}})}
 const port=process.env.PORT||3000;
 app.listen(port,()=>{
  console.log('\n✔ محلي:   http://localhost:'+port);
  for(const l of Object.values(require('os').networkInterfaces()).flat())if(l&&l.family==='IPv4'&&!l.internal)console.log('✔ الشبكة: http://'+l.address+':'+port);
  startNgrok(port);
 });
}).catch(e=>{console.error('خطأ أثناء التشغيل:',e.message);process.exit(1)});
