import {calculateOperatingMetrics,hasMismatchedWeeklySegments,type MetricConfig,type EnergyRecord} from "./operating-metrics";
import {linkRecordMetrics} from "./record-linkage";
type Row=EnergyRecord & Record<string,unknown>;
type Station={name:string;records:Row[]};
export type Builder=(data:unknown[],configs:unknown,week:string)=>unknown;
const order=(w:string)=>{const m=w.match(/(\d+)年(\d+)月第?(\d+)周/);return m?+m[1]*1000+ +m[2]*10+ +m[3]:0};
export function checkWeekly(data:Station[],configs:Record<string,MetricConfig>,build:Builder,baseline:Station[]=[]){
 const week=data.flatMap(s=>s.records.map(r=>r.week)).sort((a,b)=>order(b)-order(a))[0];
 if(!week)throw Error("没有周报数据");
 const seen=new Set<string>();
 for(const s of data){
   const prior=baseline.find(x=>x.name===s.name);
   for(const r of s.records){
     const id=s.name+" · "+r.week;
     if(seen.has(id))throw Error(id+" 重复记录");
     seen.add(id);
     const old=prior?.records.find(x=>x.week===r.week);
     const keys=["peak","high","flat","valley"] as const;
     if(r.week!==week && (!baseline.length || old && [...keys,"charge","profit","serviceRevenue","electricityRevenue"].every(k=>old[k]===r[k])))continue;
     if(order(r.week)<=2026092)continue;
     if(keys.some(k=>r[k]==null)){
       if(Number(r.charge)>0)throw Error(id+" 缺少分时电量");
       continue;
     }
     const total=keys.reduce((v,k)=>v+Number(r[k]),0);
     if(!Number.isFinite(total)||Math.abs(total-Number(r.charge))>.02)throw Error(id+" 分时电量与总量不一致");
     if(hasMismatchedWeeklySegments(r))throw Error(id+" 日明细与周电量不一致");
     if(!total && !r.profit && !r.serviceRevenue && !r.electricityRevenue)continue;
     const m=calculateOperatingMetrics(r,configs[s.name]||{},configs.__monthly__||{});
     for(const k of ["serviceRevenue","electricityRevenue","profit"] as const){
       if((r.manualAmounts as string[]|undefined)?.includes(k))continue;
       if(m[k]==null||r[k]==null||!Number.isFinite(Number(r[k]))||Math.abs(Number(r[k])-Number(m[k]))>.02)
         throw Error(id+" "+({serviceRevenue:"服务费",electricityRevenue:"售电收入",profit:"毛利"})[k]+"与计费不一致，请核对电量和价格");
     }
   }
 }
 const stationData=linkRecordMetrics(data);
 return {stationData,configs:build(stationData,configs,week)};
}
export function verifyRows(expected:unknown, actual:unknown,path="周报"):void{
 if(expected===actual)return;
 if(!expected||!actual||typeof expected!=="object"||typeof actual!=="object"||Array.isArray(expected)!==Array.isArray(actual))throw Error(path+" 数据回读不一致，请刷新核对");
 const a=expected as Record<string,unknown>, b=actual as Record<string,unknown>;
 if(Object.keys(a).length!==Object.keys(b).length)throw Error(path+" 字段数量不一致，请刷新核对");
 for(const k of Object.keys(a))verifyRows(a[k],b[k],path+"/"+k);
}
