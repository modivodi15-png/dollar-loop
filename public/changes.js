/* Dollarloop: works out what changed between two states of the data. Used by the page and by GitHub's hourly update. */
(root=>{
const M=()=>root.Model;
const IX={bank:["Banking stress","banking"],refi:["Refinancing squeeze","refi"],aidebt:["AI borrowing","aidebt"],demand:["Weak world demand","demand"],geo:["Geopolitics and trade war","geo"],lev:["Market leverage","leverage"],china:["China export strain","chinaexp"],auct:["Weak demand for US debt","auctions"],credit:["Credit fragility","credit"],mkt:["Market and lender stress","market"]};
const ODDS={bust28:"US credit bust by end-2028",rec28:"US unemployment up 1.5 points by end-2028",ai28:"AI spending bust by end-2028",debt28:"US debt crisis by end-2028",neg28:"Falling US prices by end-2028",hike27:"Fed hikes again in 2027",cut27:"Fed rate lower than now at end-2027",up27:"Dollar index reaches 112 in 2027",down30:"Dollar index down 10% by 2030",plaza30:"Deal to weaken the dollar by 2030"};
// name, smallest move worth telling (a share of the value if below 0), format
const MKT={dxy:["Dollar index",.5,v=>v.toFixed(1)],ff:["Fed funds rate",.01,v=>v.toFixed(2)+"%"],y10:["US 10-year yield",.1,v=>v.toFixed(2)+"%"],hy:["Credit spread",.1,v=>v.toFixed(2)],oil:["Brent crude",-.02,v=>"$"+v.toFixed(1)],gold:["Gold",-.02,v=>"$"+Math.round(v).toLocaleString("en-US")],btc:["Bitcoin",-.04,v=>"$"+Math.round(v).toLocaleString("en-US")],spx:["S&P 500",-.015,v=>Math.round(v).toLocaleString("en-US")],nifty:["Nifty 50",-.015,v=>Math.round(v).toLocaleString("en-US")],inr:["Rupees per dollar",-.01,v=>v.toFixed(2)],core:["US core inflation",.1,v=>v.toFixed(1)+"%"],cpi:["US inflation",.1,v=>v.toFixed(1)+"%"],u:["US unemployment",.1,v=>v.toFixed(1)+"%"]};
// crisis map flags
const pp=r=>["fell","minority","protest","violence"].reduce((s,k)=>s+(+r[k]?1:0),0);
const FLAG={rs:["rate and currency stress",r=>[+r.rr>=.75,+r.yc>=.75,+r.def===1,+r.fx<=-10].filter(Boolean).length>1],hs:["housing slump",r=>+r.hy<=-5||+r.hr<=-20&&+r.hry<=-1],fs:["factory slump",r=>+r.ir<=-10&&+r.iy<0],ms:["market stress",r=>+r.fx<=-10||+r.eq<=-30],rec:["recession",r=>+r.down>=2],pp:["political pressure",r=>r.pol!==0&&pp(r)>1]};
const num=v=>typeof v==="number"&&Number.isFinite(v),show=(r,v)=>(r.pre||"")+v.toFixed(r.dec||0).replace("-","−")+(r.unit||"");
const parts=db=>Object.entries(IX).flatMap(([k,[,c]])=>(db[c]||[]).map(r=>[k,c+"/"+r.id,r]));

function snap(db){
 const s={},ix={},start=[...(db.readings||[])].sort((a,b)=>String(b.date).localeCompare(String(a.date)))[0];
 for(const k in IX){const v=M().index(db[IX[k][1]]);if(v!=null){ix[k]=v;s["idx/"+k]=+v.toFixed(2)}}
 if(start&&db.evidence?.length){const p=M().run(M().drivers([...db.evidence].sort((a,b)=>a.n-b.n),null,ix),false,start).p;for(const k in ODDS)if(num(p[k]))s["odds/"+k]=+p[k].toFixed(2)}
 for(const[,id,r]of parts(db))if(num(r.now))s["part/"+id]=r.now;
 for(const w of db.watch||[])if(num(w.now)&&num(w.trig)&&num(w.from))s["alarm/"+w.id]=(w.now-w.from)/(w.trig-w.from)>=1?1:0;
 if(start)for(const k in MKT)if(num(start[k]))s["mkt/"+k]=start[k];
 for(const r of db.politics||[])for(const f in FLAG)s["map/"+r.id+"/"+f]=FLAG[f][1](r)?1:0;
 for(const r of db.ratings||[])s["rate/"+r.id]=1;
 return s}

/* Compares the state last told with the state now. Small moves stay in the old state, so they add up until they are worth telling. */
function diff(was,now,db){
 const out=[],keep={},add=(g,to,t,d,big)=>out.push({g,to,t,d,...(big?{big:1}:{})});
 const P=Object.fromEntries(parts(db).map(([k,id,r])=>[id,[k,r]])),C=Object.fromEntries((db.politics||[]).map(r=>[r.id,r])),had={};for(const k in was)had[k.split("/")[0]]=1;
 const arrow=(a,b)=>b>a?"up":"down";
 for(const k in now){
  const[g,a,b]=k.split("/"),v=now[k],o=was[k],id=a+"/"+b;keep[k]=v;
  if(o===undefined){
   if(g==="rate"&&had.rate){const r=db.ratings.find(r=>r.id===a);if(r)add("Credit ratings","indexes/credit/rt",`${r.company}: ${r.agency} rating ${r.from} to ${r.to}`,r.why||"",r.dir==="down")}
   if(g==="map"&&v&&had.map&&C[a])add("Crisis map","map/"+a,`${C[a].name}: ${FLAG[b][0]} flag on`,"",1);
   continue}
  if(v===o)continue;
  if(g==="idx"){if(Math.abs(v-o)<1){keep[k]=o;continue}add("Indexes","indexes/"+a,`${IX[a][0]} ${arrow(o,v)} to ${Math.round(v)}`,`Was ${Math.round(o)===Math.round(v)?o.toFixed(1)+", now "+v.toFixed(1):Math.round(o)}, out of 100. ${v>o?"More":"Less"} stress.`,Math.abs(v-o)>=5)}
  else if(g==="odds"){if(Math.abs(v-o)<1){keep[k]=o;continue}add("Odds","overview/odds",`${ODDS[a]}: ${Math.round(v)}%`,`${v>o?"Up":"Down"} from ${Math.round(o)===Math.round(v)?o.toFixed(1):Math.round(o)}%.`,a==="bust28"||Math.abs(v-o)>=5)}
  else if(g==="part"){const x=P[id];if(!x)continue;const f=show(x[1],o),t=show(x[1],v);if(f===t){keep[k]=o;continue}add("Index parts","indexes/"+x[0]+"/idP",`${x[1].name}: ${t}`,`Was ${f}. Part of ${IX[x[0]][0]}.`)}
  else if(g==="alarm"){const w=db.watch.find(w=>w.id===a);if(w)add("Alarms","overview/near",v?`${w.name} has reached its alarm level`:`${w.name} is back below its alarm level`,`Now ${show(w,w.now)}. The alarm is at ${show(w,w.trig)}.`,1)}
  else if(g==="mkt"){const[n,step,f]=MKT[a],need=step<0?Math.abs(o)*-step:step;if(Math.abs(v-o)<need-1e-9){keep[k]=o;continue}add("Markets and economy","overview/tk",`${n} ${arrow(o,v)} to ${f(v)}`,`Was ${f(o)}.`,a==="ff")}
  else if(g==="map"){const c=C[a];if(c)add("Crisis map","map/"+a,`${c.name}: ${FLAG[b][0]} flag ${v?"on":"off"}`,"",1)}
 }
 const rank=["Alarms","Odds","Indexes","Crisis map","Credit ratings","Index parts","Markets and economy"];
 out.sort((a,b)=>rank.indexOf(a.g)-rank.indexOf(b.g));
 return{list:out,snap:keep}}
root.Changes={snap,diff,IX,FLAG};
// GitHub: node changes.js data.json alerts.json
if(typeof module!=="undefined"&&typeof require!=="undefined"&&require.main===module){
 const fs=require("fs"),path=require("path");require(path.join(__dirname,"sim.js"));
 const[,,dataF,alertF]=process.argv,db=JSON.parse(fs.readFileSync(dataF,"utf8")),at=new Date().toISOString().slice(0,19)+"Z";
 let old={};try{old=JSON.parse(fs.readFileSync(alertF,"utf8"))}catch(e){}
 // the last file came back from the public site, so take only what has the right shape
 const S=o=>typeof o==="string"&&o.length<400,was=Object.fromEntries(Object.entries(old&&typeof old.snap==="object"&&old.snap||{}).filter(([k,v])=>/^[\w./-]{3,90}$/.test(k)&&num(v)));
 const before=(Array.isArray(old?.list)?old.list:[]).filter(x=>x&&S(x.t)&&S(x.d)&&S(x.g)&&/^[a-z]+(\/[A-Za-z]+){0,2}$/.test(x.to)&&/^20\d\d-\d\d-\d\dT[\d:]{8}Z$/.test(x.at)).map(x=>({g:x.g,to:x.to,t:x.t,d:x.d,at:x.at,...(x.big?{big:1}:{})}));
 const r=diff(was,snap(db),db),cut=new Date(Date.now()-30*864e5).toISOString();
 const list=[...r.list.map(x=>({...x,at})),...before].filter(x=>x.at>cut).slice(0,200);
 fs.writeFileSync(alertF,JSON.stringify({snap:r.snap,list}));fs.writeFileSync(alertF+".new",JSON.stringify(list.filter(x=>x.at===at)));db.changes=list;db.watching=1;fs.writeFileSync(dataF,JSON.stringify(db));
 console.log(r.list.length,"changes:",r.list.slice(0,12).map(x=>x.t).join("; "))}
})(typeof window!=="undefined"?window:globalThis);
