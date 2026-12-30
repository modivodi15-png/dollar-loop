import {readFileSync} from "fs";
const g=async(n,u)=>{try{const r=await fetch(u,{headers:{"User-Agent":"Mozilla/5.0 (compatible; Dollarloop/2.0; +https://dollarloop.pages.dev)"},signal:AbortSignal.timeout(20000)});const t=await r.text();console.log("==",n,r.status,t.length);return t}catch(e){console.log("==",n,e.name);return""}};
let t=await g("clev","https://www.clevelandfed.org/indicators-and-data/inflation-nowcasting");
for(const m of [...t.matchAll(/year-over-year/gi)].slice(0,6))console.log(m.index,JSON.stringify(t.slice(m.index-60,m.index+200)));
let i=t.indexOf("<table");console.log("table",i,JSON.stringify(t.slice(i,i+900)));
console.log([...new Set(t.match(/[\w\/.:-]+\.(json|csv|xlsx)/g)||[])].slice(0,20));
for(const f of ["nowcast_year","nowcast_month"]){t=await g(f,`https://www.clevelandfed.org/-/media/files/webcharts/inflationnowcasting/${f}.json`);try{const j=JSON.parse(t),a=[].concat(j),x=a.at(-1);console.log(a.length,Object.keys(x),JSON.stringify(x.chart).slice(0,300),JSON.stringify(x.categories).slice(0,200));for(const d of x.dataset||[])console.log(d.seriesname,JSON.stringify(d.data.slice(-3)))}catch(e){console.log(t.slice(0,200))}}
t=await g("nse2","https://archives.nseindia.com/content/indices/ind_close_all_29122026.csv");console.log(t.slice(0,250));
t=await g("ni","https://niftyindices.com/Daily_Snapshot/ind_close_all_29122026.csv");console.log(t.slice(0,250));
const l=JSON.parse(readFileSync("live.json"));console.log(JSON.stringify(l.values),JSON.stringify(l.figs),JSON.stringify(l.held));
const m=JSON.parse(readFileSync("data/model.json"));for(const r of m.calendar)if(r.country=="US"&&r.key)console.log(JSON.stringify([r.id,r.period,r.exp,r.act,r.proj,r.prev]));
