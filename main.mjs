import http from 'node:http'
import fs from 'node:fs'
import crypto from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
const env=process.env, demo=env.DEMO==='1', random=()=>crypto.randomBytes(32).toString('hex')
process.umask(0o077)
const db=new DatabaseSync(demo?':memory:':env.DB||'users.sqlite')
db.exec('CREATE TABLE IF NOT EXISTS users(name TEXT PRIMARY KEY,role TEXT,locked INTEGER,salt TEXT,hash TEXT)')
const get=name=>db.prepare('SELECT * FROM users WHERE name=?').get(name)
function check(ok,msg='Dữ liệu không hợp lệ'){if(!ok)throw Error(msg)}
const hash=(p,s)=>crypto.scryptSync(p,s,64).toString('hex')
function create(name,p,role){
 check(typeof name==='string'&&/^[a-z0-9._-]{3,40}$/.test(name)&&typeof p==='string'&&p.length>=12&&p.length<=128&&['admin','editor','viewer'].includes(role),'Kiểm tra tên, vai trò và mật khẩu (12–128 ký tự).')
 check(!get(name),'Tên đăng nhập đã tồn tại')
 let salt=random()
 db.prepare('INSERT INTO users VALUES (?,?,0,?,?)').run(name,role,salt,hash(p,salt))
}
if(!get('admin'))create('admin',env.ADMIN_PASSWORD,'admin')
delete env.ADMIN_PASSWORD
const sessions=new Map(), attempts=new Map()
setInterval(()=>{for(let m of [sessions,attempts])for(let [k,v] of m)if(v.until<Date.now())m.delete(k)},60000).unref()
const sid=env.SHEET_ID
if(!demo)check(sid&&/^[\w-]+$/.test(sid)&&env.GOOGLE_APPLICATION_CREDENTIALS,'Thiếu cấu hình Sheet')
async function api(path,opts={}){
 const key=JSON.parse(fs.readFileSync(env.GOOGLE_APPLICATION_CREDENTIALS,'utf8')),url='https://oauth2.googleapis.com/token',iat=Math.floor(Date.now()/1000)
 const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url')
 let jwt=enc({alg:'RS256',typ:'JWT'})+'.'+enc({iss:key.client_email,scope:'https://www.googleapis.com/auth/spreadsheets',aud:url,iat,exp:iat+3600})
 jwt+='.'+crypto.sign('RSA-SHA256',Buffer.from(jwt),key.private_key).toString('base64url')
 const token=await fetch(url,{method:'POST',body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:jwt})}).then(r=>r.json())
 check(token.access_token,'Chưa kết nối được tài khoản dịch vụ')
 const res=await fetch('https://sheets.googleapis.com/v4/spreadsheets/'+sid+path,{...opts,headers:{Authorization:'Bearer '+token.access_token,'Content-Type':'application/json'}})
 check(res.ok,'Không đọc hoặc ghi được bảng tính')
 return res.json()
}
const tabs=['May','XetNghiem','HCVT','DinhMuc','Ky','ChiDinhKy','Kho','DuTru','NhatKy'];
const end={May:'D',XetNghiem:'F',HCVT:'O',DinhMuc:'N',Ky:'F',ChiDinhKy:'H',Kho:'H',DuTru:'F',NhatKy:'F'};
const schemas={
 May:'Mã máy|Tên máy|Nhóm máy?|Hoạt động:Có,Không',
 XetNghiem:'Mã xét nghiệm|Tên xét nghiệm|Nhóm?|Giá dịch vụ#|Mã máy sử dụng?|Hoạt động:Có,Không',
 HCVT:'Mã HC-VT|Tên HC-VT|Đơn vị tính|Tên thương mại?|Nhà cung cấp?|Nước sản xuất?|Hãng sản xuất?|Quy cách?|Đơn giá#|Máy sử dụng?|Nhóm?|Cách tính?|Từ ngày@?|Đến ngày@?',
 DinhMuc:'Máy/May|Xét nghiệm/XetNghiem|Hóa chất – vật tư/HCVT|Định mức#|Từ ngày@|Đến ngày@?|Trạng thái:Đang dùng,Ngừng dùng',
 Ky:'Mã kỳ|Tên kỳ|Từ ngày@|Đến ngày@|Ngưỡng phần trăm#|Đang làm việc:Có,Không',
 ChiDinhKy:'Kỳ/Ky||Máy/May|Xét nghiệm/XetNghiem|||Số chỉ định#|Số chạy lại#',
 Kho:'Hóa chất – vật tư/HCVT|Số lô|Hạn dùng@?|Tồn đầu#|Nhập#|Xuất#||Ghi chú?',
 DuTru:'Hóa chất – vật tư/HCVT|Kỳ/Ky|Nhu cầu#|Tồn khả dụng#||Ghi chú?'
};
const keysByTab={May:[0],XetNghiem:[0],HCVT:[0],DinhMuc:[0,1,2,4],Ky:[0],ChiDinhKy:[0,2,3],Kho:[0,1],DuTru:[0,1]};
const keyOf=(n,r)=>keysByTab[n].map(k=>String(r[k]??'').trim().toUpperCase()).join('|');

const fake={title:'BẢN THỬ · Không ghi Google Sheets',sheets:Object.fromEntries(tabs.map((n,k)=>[n,k])),data:Object.fromEntries(tabs.map(n=>[n,[['Mã','Tên']]]))}
async function read(){
 if(demo)return fake
 const state={}
 const info=await api('?fields=properties(title),sheets(properties(sheetId,title))');state.title=info.properties.title;state.sheets=Object.fromEntries(info.sheets.map(s=>[s.properties.title,s.properties.sheetId]));const present=tabs.filter(t=>t in state.sheets);for(const required of tabs.slice(0,6))if(!(required in state.sheets))throw new Error('Thiếu sheet bắt buộc: '+required);let params=new URLSearchParams({valueRenderOption:'UNFORMATTED_VALUE'});for(const n of present)params.append('ranges',n+'!A1:'+end[n]);const b=await api('/values:batchGet?'+params);state.data=Object.fromEntries(present.map((n,i)=>[n,b.valueRanges[i]?.values||[]]));
 return state
}
async function save({n,i,old,values,header},actor){
 check(Object.hasOwn(schemas,n)&&Array.isArray(values)&&Array.isArray(old)&&(i===0||Number.isSafeInteger(i)&&i>=2))
 const state=await read()
 check(Object.hasOwn(state.sheets,n)&&Object.hasOwn(state.sheets,'NhatKy')&&JSON.stringify(header)===JSON.stringify(state.data[n][0])&&JSON.stringify(old)===JSON.stringify(i?state.data[n][i-1]:[]),'Dữ liệu đã thay đổi. Hãy đồng bộ lại.')
 const list=n=>(state.data[n]||[]).slice(1).map((r,i)=>({r,i:i+2})).filter(x=>x.r[0]!==''&&x.r[0]!=null);

 const fields=schemas[n].split('|'),r=old.slice(),changed=[]
 fields.forEach((f,k)=>{
 if(!f)return
 let v=values[k]
 if(i&&keysByTab[n].includes(k)){check(v===old[k]);return}
 if(f.includes('#'))check(Number.isFinite(v)&&v>=0&&(n!=='ChiDinhKy'||Number.isSafeInteger(v)))
 else {
 check(typeof v==='string'&&v.length<=2000&&(f.includes('?')||v.trim()))
 if(f.includes('@')&&v)check(/^\d{4}-\d{2}-\d{2}$/.test(v)&&new Date(v).toISOString().startsWith(v))
 if(f.includes(':'))check(f.split(':')[1].split(',').includes(v))
 }
 r[k]=v
 if(String(v)!==String(old[k]??''))changed.push(k)
 })
 check(changed.length)
  let dates={DinhMuc:4,Ky:2,HCVT:12}[n];if(dates!=null&&r[dates+1]&&r[dates]>r[dates+1])throw Error('Ngày kết thúc phải từ ngày bắt đầu trở đi.');
 if(n==='Kho'&&r[5]>r[3]+r[4])throw Error('Số xuất vượt số tồn và nhập.');

 if(!i&&list(n).some(x=>keyOf(n,x.r)===keyOf(n,r)))throw Error('Đã có bản ghi cùng mã hoặc cùng bộ khóa.');
 const formula=formulaValue=>({formulaValue}),cell=v=>({userEnteredValue:typeof v==='object'?v:typeof v==='number'?{numberValue:v}:{stringValue:String(v??'')}});
 const append=(t,arr)=>({appendCells:{sheetId:state.sheets[t],rows:[{values:Array.from(arr,cell)}],fields:'userEnteredValue'}});
 const req=[];
 if(!i){
 const find=(t,v)=>{let m=list(t).filter(x=>String(x.r[0])===String(v));if(m.length!==1)throw Error('Mã không tồn tại hoặc trùng trong '+t+': '+v);return m[0]};
 fields.forEach((f,k)=>{if(f.includes('/'))find(f.split('/')[1],r[k])});
 if(n==='DinhMuc'){let a=find('May',r[0]).i,b=find('XetNghiem',r[1]).i,c=find('HCVT',r[2]).i;
 r.push(...['=May!B'+a,'=XetNghiem!B'+b,'=HCVT!B'+c,'=HCVT!C'+c,'=HCVT!I'+c,'=INDIRECT("D"&ROW())*INDIRECT("L"&ROW())'].map(formula),'Danh mục XN')}
 if(n==='ChiDinhKy'){r[1]=find('Ky',r[0]).r[1];let z=find('XetNghiem',r[3]).r;r[4]=z[1];r[5]=z[2]||''}
 if(n==='Kho')r[6]=formula('=INDIRECT("D"&ROW())+INDIRECT("E"&ROW())-INDIRECT("F"&ROW())');
 if(n==='DuTru')r[4]=formula('=(INDIRECT("C"&ROW())-INDIRECT("D"&ROW())+ABS(INDIRECT("C"&ROW())-INDIRECT("D"&ROW())))/2');
 req.push(append(n,r))
 }else{
 const update=(k,v)=>req.push({updateCells:{start:{sheetId:state.sheets[n],rowIndex:i-1,columnIndex:k},rows:[{values:[cell(v)]}],fields:'userEnteredValue'}});
 changed.forEach(k=>update(k,r[k]));
 if(n==='Kho')update(6,formula('=D'+i+'+E'+i+'-F'+i));
 if(n==='DuTru')update(4,formula('=(C'+i+'-D'+i+'+ABS(C'+i+'-D'+i+'))/2'))
 }
 const log=(field,before,after)=>req.push(append('NhatKy',[new Date().toISOString(),n,keyOf(n,r),actor+' · '+field,String(before??''),String(after??'')]));
 if(i)changed.forEach(k=>log(fields[k].split(/[?#@:/]/)[0],old[k],r[k]));else log('Thêm mới','',JSON.stringify(r.slice(0,fields.length)));

 if(demo){
 for(const q of req){
 if(q.appendCells){let a=q.appendCells;fake.data[tabs[a.sheetId]].push(a.rows[0].values.map(c=>Object.values(c.userEnteredValue)[0]))}
 else {let a=q.updateCells;fake.data[n][i-1][a.start.columnIndex]=Object.values(a.rows[0].values[0].userEnteredValue)[0]}
 }
 }else await api(':batchUpdate',{method:'POST',body:JSON.stringify({requests:req})})
 return {}
}
let queue=Promise.resolve()
http.createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store')
 res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
 const path=req.url
 if(path==='/'&&req.method==='GET'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(fs.readFileSync(new URL('index.html',import.meta.url)))}
 res.setHeader('Content-Type','application/json')
 const send=v=>res.end(JSON.stringify(v))
 try{
 check(req.method==='POST'&&req.headers['x-kxn']==='1')
 let raw='';req.setEncoding('utf8')
 for await(const c of req){raw+=c;check(raw.length<100000)}
 const b=JSON.parse(raw),id=req.headers.cookie?.match(/(?:^|; *)kxn=([a-f0-9]{64})/i)?.[1],session=sessions.get(id)
 if(path==='/login'){
 const ip=req.socket.remoteAddress
 let a=attempts.get(ip)
 if(!a||a.until<Date.now())attempts.set(ip,a={count:0,until:Date.now()+60000})
 check(++a.count<=20,'Thử lại sau một phút')
 const u=get(b.name)
 check(typeof b.p==='string'&&b.p.length<=128&&hash(b.p,u?.salt||'dummy')===u?.hash&&!u.locked,'Sai tài khoản, mật khẩu hoặc tài khoản bị khóa')
 const token=random();sessions.delete(id);sessions.set(token,{name:u.name,until:Date.now()+28800000})
 res.setHeader('Set-Cookie','kxn='+token+'; Path=/; HttpOnly; SameSite=Strict'+(demo?'':'; Secure'))
 return send({name:u.name,role:u.role})
 }
 if(path==='/logout'){sessions.delete(id);return send({})}
 const u=session&&get(session.name)
 if(!u||u.locked||session.until<Date.now()){res.statusCode=401;return send({})}
 if(path==='/data')return send(await read())
 if(path==='/save'&&['admin','editor'].includes(u.role)){
 const task=queue.then(()=>{check(sessions.has(id));return save(b,u.name)})
 queue=task.catch(()=>{});return send(await task)
 }
 if(u.role!=='admin'){res.statusCode=403;return send({error:'Không đủ quyền'})}
 if(path==='/users')return send(db.prepare('SELECT name,role,locked FROM users ORDER BY name').all())
 if(path==='/create')create(b.name,b.p,b.role)
 else if(path==='/lock'){
 check(b.name!==u.name&&b.name!=='admin'&&get(b.name)&&typeof b.locked==='boolean')
 db.prepare('UPDATE users SET locked=? WHERE name=?').run(+b.locked,b.name)
 for(let [k,v] of sessions)if(v.name===b.name)sessions.delete(k)
 }else throw Error('Không có chức năng này')
 send({})
 }catch(e){res.statusCode=400;send({error:e.constructor===Error?e.message:'Kiểm tra cấu hình hoặc dữ liệu nhập.'})}
}).listen(3210,'127.0.0.1')
