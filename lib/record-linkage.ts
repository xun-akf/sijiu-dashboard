import { calculateOperatingMetrics, hasMismatchedWeeklySegments, type EnergyRecord, type MetricConfig } from "./operating-metrics";
type RecordValue = EnergyRecord & {serviceRevenue?:number|null;electricityRevenue?:number|null;profit?:number|null;[key:string]:unknown};
const periods = ["peak","high","flat","valley"] as const;
export function editWeeklyRecord<T extends RecordValue>(original:T, patch:Partial<T>, config:MetricConfig, monthly:MetricConfig, preserveActual=false):T {
  const next:RecordValue={...original,...patch};
  const energyChanged=periods.some(k=>patch[k]!==undefined && Math.abs(Number(patch[k])-Number(original[k]))>0.00051);
  next.charge=periods.reduce((sum,k)=>sum+Number(next[k]||0),0);
  const moneyOnly = !periods.some(key => patch[key] !== undefined) && (patch.serviceRevenue !== undefined || patch.profit !== undefined);
  if(!moneyOnly && (energyChanged || hasMismatchedWeeklySegments(next))){
    // A weekly total cannot provide the missing daily split of a changed cross-month week.
    const months=new Set(original.weeklySegments?.map(s=>(s.date||s.week).slice(0,7)));
    if(months.size>1)throw new Error("跨月周修改电量需要同步补充每日分段电量，不能用旧日明细核算新总量");
    delete next.weeklySegments;
  }
    if(!preserveActual && !moneyOnly){
      const m=calculateOperatingMetrics(next,config,monthly);
      if(m.profit==null || m.serviceRevenue==null || m.electricityRevenue==null)throw new Error("该周缺少有效价格或成本，请补齐后保存");
      const manualAmounts:string[]=[];
      for(const field of ["serviceRevenue","profit"] as const) {
        const manual=(patch[field]!==undefined && (patch[field]===null || original[field]===null ? patch[field]!==original[field] : Math.abs(Number(patch[field])-Number(original[field]))>0.00051));
        if(manual)manualAmounts.push(field);
        next[field]=manual?patch[field]:m[field];
      }
      next.manualAmounts=manualAmounts;
      next.electricityRevenue=m.electricityRevenue;
      for(const key of periods){next[key+"ServiceRevenue"]=m.periodService[key];next[key+"Profit"]=m.periodProfit[key];}
    }
  // Explicit totals are authoritative. Never leave contradictory period subtotals.
  for(const [field,suffix] of [["serviceRevenue","ServiceRevenue"],["profit","Profit"]] as const){
    const sum=periods.reduce((n,k)=>n+Number(next[k+suffix]||0),0);
    if(next[field]!=null && Math.abs(sum-Number(next[field]))>0.02)for(const k of periods)next[k+suffix]=null;
  }
  return next as T;
}
export function linkRecordMetrics<T extends {name:string;records:RecordValue[]}>(stations:T[]):T[]{
  const order=(w:string)=>{const m=w.match(/(\d{4})年(\d+)月(?:第)?(\d+)周/);return m?+m[1]*1000 + +m[2]*10 + +m[3]:0;};
  const weeks=[...new Set(stations.flatMap(s=>s.records.map(r=>r.week)))].sort((a,b)=>order(a)-order(b));
  return stations.map(s=>({...s,records:s.records.map(r=>{
    const p=s.records.find(p=>p.week===weeks[weeks.indexOf(r.week)-1]);
    const ratio=(key:"charge"|"serviceRevenue")=>r[key]!=null && p?.[key]!=null && Number(p[key])!==0?Number(r[key])/Number(p[key])-1:null;
    const charge=periods.every(k=>typeof r[k]==="number")?periods.reduce((n,k)=>n+Number(r[k]),0):r.charge;
    return {...r,charge,chargeChange:ratio("charge"),serviceChange:ratio("serviceRevenue"),
      servicePerKwh:charge && r.serviceRevenue!=null?r.serviceRevenue/charge:null,
      electricityProfitPerKwh:charge && r.profit!=null && r.serviceRevenue!=null?(r.profit-r.serviceRevenue)/charge:null};
  })})) as T[];
}
