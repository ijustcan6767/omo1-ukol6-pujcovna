import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,scryptSync,timingSafeEqual} from 'node:crypto';
import {initialState,execute,roles} from './domain.mjs';

const root=path.dirname(fileURLToPath(import.meta.url));
export function createApp({dataDir=process.env.DATA_DIR||path.join(root,'data-ferraty')}={}) {
  fs.mkdirSync(dataDir,{recursive:true});
  const statePath=path.join(dataDir,'state.json'), userPath=path.join(dataDir,'users.json');
  const save=(file,data)=>{const temp=file+'.tmp';fs.writeFileSync(temp,JSON.stringify(data),{mode:0o600});fs.renameSync(temp,file);};
  let state=fs.existsSync(statePath)?JSON.parse(fs.readFileSync(statePath,'utf8')):initialState();
  if(state.schema!==2) throw new Error('Úložiště nemá formát ferratové půjčovny verze 2. Zvolte samostatný DATA_DIR; stará data se nepřepisují.');
  if(!fs.existsSync(userPath)) {
    save(userPath,Object.entries(roles).map(([role,name])=>{
      const salt=randomBytes(16).toString('hex'),password=process.env['PASSWORD_'+role.toUpperCase()]||'Demo123!';
      return {id:role,login:role,name,role,active:true,salt,hash:scryptSync(password,salt,64).toString('hex')};
    }));
  }
  const users=JSON.parse(fs.readFileSync(userPath,'utf8')),sessions=new Map(),attempts=new Map();
  const commit=out=>{save(statePath,out.state);state=out.state;return out;};
  const tick=()=>commit(execute(state,{id:'timer',role:'recepce',name:'Hlídač lhůt'},'tick'));
  const timer=setInterval(()=>{try{tick();}catch(e){console.error('Chyba ukládání lhůt:',e.message);}},60000);timer.unref();
  const server=http.createServer(async(req,res)=>{
    const headers={'X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"};
    const json=(status,body,extra={})=>{res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...extra});res.end(JSON.stringify(body));};
    try {
      const url=new URL(req.url,'http://localhost');
      if(url.pathname.startsWith('/api/')) {
        const cookie=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('session='))?.slice(8);
        let session=sessions.get(cookie);if(session&&session.expires<Date.now()){sessions.delete(cookie);session=null;}
        if(req.method==='GET') {
          if(!session) return json(401,{error:'Přihlaste se do místní aplikace.'});
          if(url.pathname==='/api/me') return json(200,{user:session.user,csrf:session.csrf});
          if(url.pathname==='/api/state') {tick();return json(200,{state});}
          return json(404,{error:'Neznámá cesta.'});
        }
        if(req.method!=='POST') return json(405,{error:'Nepovolená metoda.'});
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host) return json(403,{error:'Požadavek musí pocházet z této aplikace.'});
        if(!req.headers['content-type']?.startsWith('application/json')) return json(415,{error:'Vyžadován formát JSON.'});
        let text='';for await(const chunk of req){text+=chunk;if(Buffer.byteLength(text)>65536)return json(413,{error:'Požadavek je příliš velký.'});}
        let body;try{body=JSON.parse(text);}catch{return json(400,{error:'Neplatný JSON.'});}
        if(url.pathname==='/api/login') {
          const ip=req.socket.remoteAddress,previous=attempts.get(ip)||{count:0,since:Date.now()};
          if(Date.now()-previous.since>60000){previous.count=0;previous.since=Date.now();}
          if(previous.count>=10)return json(429,{error:'Příliš mnoho pokusů. Počkejte minutu.'});
          const user=users.find(u=>u.login===body.login&&u.active);
          const hash=scryptSync(String(body.password||'').slice(0,200),user?.salt||'dummy',64);
          if(!user||!timingSafeEqual(hash,Buffer.from(user.hash,'hex'))){previous.count++;attempts.set(ip,previous);return json(401,{error:'Nesprávné přihlašovací údaje.'});}
          attempts.delete(ip);const token=randomBytes(32).toString('hex');
          const publicUser={id:user.id,name:user.name,role:user.role};const csrf=randomBytes(24).toString('hex');
          sessions.set(token,{user:publicUser,csrf,expires:Date.now()+8*3600000});
          return json(200,{user:publicUser,csrf},{'Set-Cookie':`session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`});
        }
        if(!session)return json(401,{error:'Přihlaste se do místní aplikace.'});
        if(req.headers['x-csrf-token']!==session.csrf)return json(403,{error:'Neplatné potvrzení relace. Obnovte stránku.'});
        if(url.pathname==='/api/logout'){sessions.delete(cookie);return json(200,{ok:true},{'Set-Cookie':'session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});}
        if(url.pathname==='/api/command') {
          if(typeof body.action!=='string'||typeof body.key!=='string'||body.key.length>100||!body.payload||typeof body.payload!=='object')return json(400,{error:'Chybí operace, údaje nebo klíč opakování.'});
          const out=commit(execute(state,session.user,body.action,body.payload,Date.now(),body.key));
          return json(out.error?.status||200,out.error?{error:out.error.message,state:out.state}:{result:out.result,state:out.state});
        }
        return json(404,{error:'Neznámá cesta.'});
      }
      if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,headers);return res.end();}
      const files={'/':'index.html','/index.html':'index.html','/app.mjs':'app.mjs','/domain.mjs':'domain.mjs','/styles.css':'styles.css','/protokol-overeni.pdf':'protokol-overeni.pdf'};
      const file=files[url.pathname];if(!file||!fs.existsSync(path.join(root,file))){res.writeHead(404,headers);return res.end('Nenalezeno');}
      const type=file.endsWith('.mjs')?'text/javascript; charset=utf-8':file.endsWith('.css')?'text/css; charset=utf-8':file.endsWith('.pdf')?'application/pdf':'text/html; charset=utf-8';
      res.writeHead(200,{...headers,'Content-Type':type,'Cache-Control':'no-cache'});if(req.method==='HEAD')return res.end();fs.createReadStream(path.join(root,file)).pipe(res);
    }catch(e){console.error(e.message);if(!res.headersSent)json(500,{error:'Uložení se nezdařilo. Zkontrolujte místní server.'});else res.end();}
  });
  server.on('close',()=>clearInterval(timer));return server;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const port=Number(process.env.PORT||3000),host=process.env.HOST||'127.0.0.1';
  createApp().listen(port,host,()=>console.log(`Půjčovna OMO1: http://${host}:${port}\nMístní demo: recepce / technik / vedouci, heslo Demo123! (pokud nebylo změněno).`));
}
