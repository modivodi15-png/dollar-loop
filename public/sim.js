/* Dollar loop model v2: a small quarterly macro system, Q1 2027 to Q4 2030.
   Judgement-calibrated, not estimated. Shared by the page and by Node. */
(function(root){
const T=16,N=2500,K=13;
const DRIVERS={
 oil:{g:"Economy",name:"Brent by end-2027",base:85,min:45,max:150,step:1,unit:"$"},
 fed:{g:"Economy",name:"Fed bias above its normal rule",base:.25,min:-1.5,max:2,step:.05,unit:"pts"},
 world:{g:"Economy",name:"World growth in 2027",base:3.3,min:0,max:4.5,step:.05,unit:"%"},
 demand:{g:"Economy",name:"Weak world demand index",base:35,min:0,max:100,step:1,unit:"/100"},
 supply:{g:"Economy",name:"Supply shocks: tariffs, migration, food",base:30,min:0,max:100,step:1,unit:"/100"},
 slack:{g:"Economy",name:"Hidden unemployment",base:0,min:0,max:4,step:.1,unit:"pts"},
 ai:{g:"AI",name:"AI drag on core prices, a year",base:.1,min:0,max:1.5,step:.05,unit:"pts"},
 jobs:{g:"AI",name:"AI push on unemployment by 2028",base:.2,min:0,max:4,step:.1,unit:"pts"},
 aicap:{g:"AI",name:"Risk of an AI spending bust",base:30,min:0,max:100,step:1,unit:"/100"},
 aidebt:{g:"AI",name:"AI borrowing index",base:30,min:0,max:100,step:1,unit:"/100"},
 prod:{g:"AI",name:"AI productivity gains",base:30,min:0,max:100,step:1,unit:"/100"},
 frag:{g:"Credit and markets",name:"US credit fragility",base:35,min:0,max:100,step:1,unit:"/100"},
 bank:{g:"Credit and markets",name:"Banking stress index",base:25,min:0,max:100,step:1,unit:"/100"},
 refi:{g:"Credit and markets",name:"Refinancing squeeze index",base:25,min:0,max:100,step:1,unit:"/100"},
 mkt:{g:"Credit and markets",name:"Market and lender stress index",base:27,min:0,max:100,step:1,unit:"/100"},
 lev:{g:"Credit and markets",name:"Market leverage index",base:45,min:0,max:100,step:1,unit:"/100"},
 japan:{g:"Credit and markets",name:"Yen carry and forced selling",base:35,min:0,max:100,step:1,unit:"/100"},
 geo:{g:"Governments and the world",name:"Geopolitics and trade war index",base:25,min:0,max:100,step:1,unit:"/100"},
 dstress:{g:"Governments and the world",name:"Dollar debt stress abroad",base:35,min:0,max:100,step:1,unit:"/100"},
 debt:{g:"Governments and the world",name:"US government debt stress",base:35,min:0,max:100,step:1,unit:"/100"},
 china:{g:"Economy",name:"China export strain index",base:20,min:0,max:100,step:1,unit:"/100"},
 auct:{g:"Governments and the world",name:"Weak demand for US debt index",base:28,min:0,max:100,step:1,unit:"/100"},
 euro:{g:"Governments and the world",name:"Euro area stress",base:30,min:0,max:100,step:1,unit:"/100"},
 rescue:{g:"Governments and the world",name:"Size of government rescues",base:50,min:0,max:100,step:1,unit:"/100"},
 push:{g:"Governments and the world",name:"Washington's push for a weaker dollar",base:30,min:0,max:100,step:1,unit:"/100"}
};
const START={dxy:106.5,ff:4.125,core:2.9,u:4.0,oil:90,cpi:3.7,hy:3.55,y10:5.02,gold:3594,btc:48600,spx:7419,nifty:25275,inr:93.64,dots:4.6};
const OIL26=[78,108,95,103]; // approximate 2026 quarters; EIA year average is $96
/* Refinancing: share of a normal year's risky and property debt that companies must rework each quarter.
   They refinance about a year early, so the 2028 wall is felt through 2027 and 2028. */
const WALL=[.7,.8,1,1.1,1.2,1.2,1.1,1.1,1,1,1.1,1.1,1.1,1.1,1,1];
const ASSETS=[["gold","Gold"],["btc","Bitcoin"],["spx","S&P 500"],["nifty","Nifty 50"],["inr","Rupees per dollar"],["dxy","Dollar index"],["y10","US 10-year yield"]];
let seed=20261230;
const rnd=()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
const Z=new Float32Array(N*T*K),U=new Float32Array(N*T*4);
for(let i=0;i<Z.length;i++)Z[i]=Math.sqrt(-2*Math.log(rnd()+1e-12))*Math.cos(6.283185*rnd());
for(let i=0;i<U.length;i++)U[i]=rnd();
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x)),exp=Math.exp;
// Indexes: each part scored 0 (calm) to 100 (extreme), then weighted.
function score(r){const f=r.log?x=>Math.log(Math.max(x,.001)):x=>x;return clamp((f(+r.now)-f(+r.lo))/(f(+r.hi)-f(+r.lo))*100,0,100)}
function index(rows){let s=0,w=0;for(const r of rows||[])if(Number.isFinite(+r.now)){s+=score(r)*r.w;w+= +r.w}return w?s/w:undefined}
function drivers(evidence,local,idx){
 const d={};
 for(const k in DRIVERS){let v=DRIVERS[k].base;
  for(const e of evidence){const x=e.effects&&Number(e.effects[k]);if(Number.isFinite(x))v+=x}
  if(idx&&Number.isFinite(idx[k])&&evidence.some(e=>e.index===k))v=idx[k];
  if(local&&Number.isFinite(local[k]))v=local[k];
  d[k]=clamp(v,DRIVERS[k].min,DRIVERS[k].max)}
 return d}
function run(d,full,start){
 const S={...START};if(start)for(const k in S)if(Number.isFinite(start[k]))S[k]=start[k];
 const past=start&&start.past||OIL26;
 const keys=["dxy","cpi","ff","u","hy","y10","gold","btc","spx","nifty","inr"],P={};
 if(full)for(const k of keys)P[k]=Array.from({length:T},()=>new Float32Array(N));
 const c={neg28:0,last:0,cut27:0,hike27:0,bust28:0,ai28:0,debt28:0,plaza27:0,plaza30:0,down27:0,down30:0,up27:0,rec28:0},story=[0,0,0,0,0];
 const ev=Array.from({length:13},()=>[]),react={bust:{},debt:{},ai:{},good:{}};
 const add=(o,k,v)=>(o[k]=o[k]||[]).push(v);
 for(let n=0;n<N;n++){
  let {dxy,ff,core,u,oil,hy,y10,gold,btc,spx,nifty,inr}=S,bust=-1,ab=-1,tb=-1,pl=-1,neg=0,maxNeg=0,peak=ff,sev=1,infl=0;
  const h=past.slice(),dx=[dxy],f={},lv=[{gold,btc,spx,nifty,inr,dxy,y10}];let c28=0,u28=0,cut28=0,roll=0,gov=0;const rq=Math.max(0,d.refi-25)/50,wd=d.world-(d.demand-35)*.015-(d.geo-25)*.004-(d.china-20)*.004,sup=d.supply+(d.geo-25)*.1-(d.china-20)*.15; // tariffs and conflict: slower growth, dearer goods
  for(let t=0;t<T;t++){
   const z=j=>Z[(n*T+t)*K+j],un=j=>U[(n*T+t)*4+j];
   const real=ff-core-1.3,tight=(d.lev-45)/100;
   // cheap old debt is replaced at today's rates, so the burden adds up each quarter rates stay high
   roll+=rq*WALL[t]*.03*Math.max(0,(ff+y10)/2+hy-6.1);gov+=rq*.06*Math.max(0,.7*ff+.3*y10-3.6);
   // AI spending bust
   if(ab<0&&un(2)<Math.min(.4,.011*exp((d.aicap-30)/28+.25*real+(d.aidebt-30)/150+(d.prod-30)/200)))ab=t;
   const as=ab<0?99:t-ab;
   // US debt crisis: the dollar falls first
   if(tb<0&&un(3)<Math.min(.3,.0022*exp((d.debt-35)/24+(d.auct-28)/50+.35*Math.max(0,y10-4.5)+.5*(d.japan-35)/100+(core-2.5)*.25+gov)))tb=t;
   const ts=tb<0?99:t-tb;
   // credit bust
   if(bust<0){
    const loop=d.dstress/50*Math.max(0,dxy-104)/10;
    const hz=.0072*exp((d.frag-35)/26+.55*real+.5*loop+.5*(3.3-wd)+.35*(u+d.slack-4.2)+(d.bank-25+8*(ff-S.ff))/60+(d.mkt-27)/55-(d.prod-30)/70+roll+(as<5?Math.max(.4,1+(d.aidebt-30)/40):0)+(ts<5?.8:0));
    if(un(0)<Math.min(.5,hz)){bust=t;sev=exp(.85*z(4)-.2)*(1+(d.bank-25)/200)*(1+tight*.6)*(1+(d.japan-35)/300)*(ab>=0?1.1+Math.max(0,d.aidebt-30)/200:1)*(1+.4*Math.min(1,roll))}}
   const s=bust<0?99:t-bust,aid=(d.rescue-50)/100,hot=s<4*sev*(1-.5*aid);
   if(s===1||ts===1)infl=.05+.12*d.rescue/100; // rescues add inflation later
   // oil
   const tgt=t<4?S.oil+(d.oil-S.oil)*(t+1)/4:d.oil,o0=oil;
   oil=clamp(oil+.55*(tgt*(s<6?.6:as<4?.88:1)-oil)+oil*.09*(1+(d.geo-25)/150)*z(0),20,220);h.push(oil);const oy=(oil/h[h.length-5]-1)*100;
   // unemployment
   u+=.05*real-(s>4&&s<99?.2:.10)*(u-4.2)+(t<8?d.jobs/8:0)*1.3+.05*(3.3-wd)+(hot?.42*Math.min(2.2,sev):0)+(as<4?.17:0)+(ts<4?.2:0)-(d.prod-30)*.0006+.11*z(1);u=clamp(u,2.8,14);
   // core inflation
   const dch=dx.length>4?(dxy/dx[dx.length-5]-1)*100:3,anchor=core<1?1.8:2.55;
   core+=(core<1.2?.16:.10)*(anchor-core)-.045*(u+d.slack-4.2)-d.ai*.13-(d.prod-30)*.0014+(t<8?(sup-30)*.0022:0)+.0018*oy-.003*dch-(hot?.12*sev:0)-(as<4?.04:0)+((s>5&&s<12)||(ts>1&&ts<9)?infl:0)+.13*z(2);
   const cpi=.93*core+oy*(oy>0?.02:.035)+.12*z(3);
   // Fed
   const prev=ff,taylor=1.3+core+.5*(core-2)-.9*(u-4.2)+d.fed,w=s<6?0:Math.max(0,.75-.1*t);
   const rule=s<6?taylor-d.fed-1.5*Math.min(1.3,sev):w*(S.dots+d.fed*.6)+(1-w)*taylor-(as<4?.5:0)-(ts<6?.6:0);
   ff=clamp(ff+clamp(.42*(rule-ff)+.13*z(6),s<6?-1:-.4,.4),.1,9);peak=Math.max(peak,ff);
   // spread and long yield
   hy=clamp(hy+.35*((3.6+(d.frag-35)*.012+(s<5?5.2*Math.min(1.6,sev):0)+(as<4?1.4:0)+(ts<4?1.8:0))-hy)+.28*z(4),2.3,20);
   const y0=y10,capped=ts>2&&ts<10?-.7*d.rescue/50:0;
   y10=clamp(y10+.3*(.55*ff+2.45+(d.debt-35)*.008+(d.auct-28)*.006+(d.japan-35)*.004+(ts<3?1.3:capped)-(s<5?.5:0)-y10)+.17*z(7),.4,12);
   // push to weaken the dollar
   if(pl<0&&un(1)<Math.min(.4,.0052*exp((d.push-30)/26+Math.max(0,dxy-104)/9)))pl=t;
   const ps=pl<0?99:t-pl;
   let g=1.6*(ff-prev)+(ff>=prev-.1&&s>8&&ts>8?d.dstress/100*.9:0)-.034*(dxy-99)+.12*(3.3-wd)+(d.euro-30)*.012+(t<6?(d.geo-25)*.006:0); // money seeks safety in dollars at first
   if(ts<4)g-=3.2;else if(s<2)g+=1.6+d.dstress/100*3;else if(s<8)g-=1.7+aid;
   if(as<3&&s>8)g-=.8;if(ps<4)g-=4;
   g+=3.3*z(5);dxy=clamp(dxy*(1+g/100),55,175);dx.push(dxy);
   // assets, % a quarter
   const dr=(y10-y0)-.3*(cpi<1?-.1:0),crash=s<2?12*Math.min(1.7,sev):0;
   const eq=2.0+(d.prod-30)*.02-crash-(as<3?9*(1+tight):0)-(ts<3?6:0)+(s>2&&s<7?4.5+4*aid:0)+(as>4&&as<8?2:0)-1.5*dr,qs=eq+6*z(8);
   spx*=exp(qs/100);
   gold*=exp((1.2-4*dr-.5*g+(ts<4?5:0)-(s<1?4:0)+(s>1&&s<8?2.5+3*aid:0)+6*z(9))/100);
   btc*=exp((1+1.7*(qs-2)-.5*g+(s>2&&s<8?7:0)+20*z(10))/100);
   const gi=.6+.33*(g)+(s<2?2.5:0)+(as<2?1:0)+.03*(oil/o0-1)*100+1.4*z(11);inr*=exp(gi/100);
   nifty*=exp((2.4+.6*(qs-2)-.4*(gi-.6)-.03*(oil/o0-1)*100+5.5*z(12))/100);
   lv.push({gold,btc,spx,nifty,inr,dxy,y10});
   // outcomes
   if(cpi<0){neg++;maxNeg=Math.max(maxNeg,neg)}else neg=0;
   if(t<8){if(cpi<0)f.neg28=1;if(u-S.u>=1.5)f.rec28=1;if(bust>=0)f.bust28=1;if(ab>=0)f.ai28=1;if(tb>=0)f.debt28=1}
   if(t===7){c28=core;u28=u;cut28=peak-ff}
   if(t===3&&ff<S.ff-.125)f.cut27=1;if(t<4&&ff>4.325)f.hike27=1;
   if(pl>=0){f.plaza30=1;if(t<4)f.plaza27=1}
   if(dxy*.985<106.5*.9){f.down30=1;if(t<4)f.down27=1}
   if(t<4&&dxy*1.015>=112)f.up27=1;
   if(full){const v={dxy,cpi,ff,u,hy,y10,gold,btc,spx,nifty,inr};for(const k of keys)P[k][t][n]=v[k]}
  }
  if(maxNeg>=8)f.last=1;for(const k in f)c[k]++;
  const st=f.debt28?1:f.bust28?0:f.ai28?2:(c28<=2.75&&cut28>=.4&&u28<5.3)?3:4;story[st]++;
  if(full){
   if(bust>=4&&bust<=T-9&&tb<0)for(let q=-4;q<=8;q++)ev[q+4].push(dx[bust+q]/dx[bust]*100);
   const note=(o,t0)=>{if(t0<0||t0>T-4)return;const a=lv[t0],b=lv[t0+4];for(const[k]of ASSETS)add(o,k,k==="y10"?b[k]-a[k]:(b[k]/a[k]-1)*100)};
   if(tb<0)note(react.bust,bust);note(react.debt,tb);if(bust<0||bust-ab>4)note(react.ai,ab);if(st===3)note(react.good,0)}
 }
 const out={p:{},d,story:story.map(x=>x/N*100)};for(const k in c)out.p[k]=c[k]/N*100;
 if(full){const q=(a,p)=>a[Math.floor(p*(a.length-1))],srt=a=>Float32Array.from(a).sort();
  out.fan={};for(const k of keys)out.fan[k]=P[k].map(a=>{const s=srt(a);return[.1,.25,.5,.75,.9].map(p=>q(s,p))});
  out.event=ev.map(a=>{if(a.length<25)return null;const s=srt(a);return[.1,.25,.5,.75,.9].map(p=>q(s,p))});
  out.react={};for(const e in react){out.react[e]={};for(const[k]of ASSETS){const a=react[e][k];out.react[e][k]=a&&a.length>=25?q(srt(a),.5):null}}}
 return out}
/* History test. Approximate values for each January from 1997 to 2025, set from the public record.
   2001, 2003 and 2009 are left out because the spread was already above 8.
   hit: the high-yield spread went above 8 points within two years. Only measurable inputs are used:
   rates, inflation, jobs, dollar, oil, share valuations. Every judgement slider stays at its starting value. */
const PAST=[
 [1997,5.25,2.5,5.3,89,25,3.0,28,0],[1998,5.5,2.3,4.6,100,16,1.6,33,0],[1999,4.75,2.4,4.3,96,11,1.7,40,1],[2000,5.5,2.0,4.0,102,25,2.7,44,1],
 [2002,1.75,2.6,5.7,117,20,1.1,30,1],[2004,1.0,1.1,5.7,87,31,1.9,27,0],[2005,2.25,2.3,5.3,82,44,3.0,27,0],[2006,4.25,2.1,4.7,89,63,4.0,26,0],
 [2007,5.25,2.7,4.6,85,54,2.1,27,1],[2008,4.25,2.5,5.0,76,92,4.3,26,1],[2010,.12,1.6,9.8,78,76,2.6,20,1],[2011,.13,1.0,9.1,78,95,1.6,23,1],
 [2012,.1,2.3,8.3,80,111,2.9,21,0],[2013,.14,1.9,8.0,80,112,1.6,22,0],[2014,.08,1.6,6.6,80,108,1.6,25,0],[2015,.11,1.6,5.7,94,48,-.1,27,1],
 [2016,.4,2.2,4.8,99,31,1.4,25,1],[2017,.65,2.3,4.7,101,55,2.5,28,0],[2018,1.4,1.8,4.0,92,69,2.1,33,0],[2019,2.4,2.2,4.0,96,60,1.6,28,1],
 [2020,1.6,2.3,3.6,96,64,2.5,31,1],[2021,.08,1.4,6.3,90,55,1.4,35,0],[2022,.08,6.0,4.0,96,86,7.5,37,0],[2023,4.4,5.6,3.4,102,83,6.4,29,0],
 [2024,5.33,3.9,3.7,103,80,3.1,33,0],[2025,4.33,3.3,4.0,108.5,79,3.0,37,0]];
function history(tweak){
 const rows=PAST.map(r=>{
  let [y,ff,core,u,dxy,oil,cpi,cape,hit]=r;if(tweak)({ff=ff,u=u,cape=cape,dxy=dxy}=tweak({ff,core,u,cape,dxy}));
  const s={ff,core,u,dxy,oil,cpi,hy:4,y10:Math.max(2,.55*ff+2.45),dots:ff,past:[oil,oil,oil,oil]};
  return{y,hit,p:run(drivers([],{oil,fed:0,lev:clamp((cape-15)/30*100,0,100)}),false,s).p.bust28}});
 const base=rows.reduce((a,r)=>a+r.hit,0)/rows.length,brier=f=>rows.reduce((a,r)=>a+(f(r)-r.hit)**2,0)/rows.length;
 const mean=h=>{const a=rows.filter(r=>r.hit===h);return a.reduce((x,r)=>x+r.p,0)/a.length};
 let win=0,all=0;for(const a of rows)for(const b of rows)if(a.hit&&!b.hit){all++;win+=a.p>b.p?1:a.p===b.p?.5:0}
 return{rows,base:base*100,score:brier(r=>r.p/100),naive:brier(()=>base),hitMean:mean(1),missMean:mean(0),rank:win/all*100}}
root.Model={index,score,DRIVERS,START,ASSETS,T,N,drivers,run,history};
})(typeof window!=="undefined"?window:globalThis);
