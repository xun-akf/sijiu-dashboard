import { resolveWeeklyPrice } from "./operating-metrics";
type Row={week:string;charge:number|null;profit:number|null;serviceRevenue:number|null;peak:number|null;high:number|null;flat:number|null;valley:number|null;guns?:number|null};
type Config={weatherByWeekJson?:string;eventByWeekJson?:string;competitorsByWeekJson?:string;externalPricesJson?:string;marketPricesByPlatformJson?:string;[key:string]:unknown};
type Member={orders:number;repeat:number|null;coverage?:number|null;energy?:number|null};
export type Members={scopes?:Record<string,{modes:{all:Record<string,Member>}}>};
const parse=<T>(s:unknown,fallback:T):T=>{try{return typeof s==="string"?JSON.parse(s):fallback;}catch{return fallback;}};
const n=(v:number)=>v.toLocaleString("zh-CN",{maximumFractionDigits:0});
const pct=(a:number,b:number)=>b>0?((a/b-1)*100).toFixed(1)+"%":null;
export function weeklyDiagnosis(station:{name:string;records:Row[]},week:string,cfg:Config,members?:Members):string {
 const ordered=[...station.records].sort((a,b)=>{const key=(s:string)=>{const m=s.match(/(\d{4})年(\d+)月(?:第)?(\d+)周/);return m?+m[1]*1000 + +m[2]*10 + +m[3]:0;};return key(a.week)-key(b.week);});
 const i=ordered.findIndex(r=>r.week===week),r=ordered[i],p=ordered[i-1];
 if(!r)return "本周尚无经营数据，待导入后分析。";
 const lead="本周电量"+n(r.charge||0)+"度"+(p?.charge? "，环比"+(Number(r.charge)>=p.charge?"增长":"下降")+Math.abs(Number(pct(r.charge||0,p.charge)?.replace("%",""))).toFixed(1)+"%":"，缺少可比上周")+
 (r.profit==null?"，毛利待核算。":p?.profit!=null?"，毛利"+(r.profit>=p.profit?"增加":"减少")+n(Math.abs(r.profit-p.profit))+"元（"+(pct(r.profit,p.profit)||"上周基数不可比")+"）。":"，毛利"+n(r.profit)+"元。");
 const parts:string[]=[];
 const keys=["peak","high","flat","valley"] as const,labels={peak:"尖",high:"峰",flat:"平",valley:"谷"};
 const changes=keys.map(k=>({k,delta:Number(r[k]||0)-Number(p?.[k]||0)})).sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta));
 if(p && changes[0].delta){const {k,delta}=changes[0];parts.push(labels[k]+"段"+(delta>0?"增加":"减少")+n(Math.abs(delta))+"度，是主要"+(delta>0?"增量":"减量")+"时段"+(r.charge?"；本周占总电量"+(Number(r[k]||0)/r.charge*100).toFixed(1)+"%。":"。"));}
 const scope=members?.scopes?.[station.name]?.modes.all,now=scope?.[week],before=p?scope?.[p.week]:undefined;
 if(now && before){const sameScale=r.charge && p?.charge && now.energy!=null && before.energy!=null && now.energy>0 && before.energy>0;
 parts.push("有效订单由"+before.orders+"笔变为"+now.orders+"笔"+(sameScale?"；复购会员电量贡献率由"+(before.energy!*100).toFixed(1)+"%变为"+(now.energy!*100).toFixed(1)+"%":"")+
 (now.repeat!=null && before.repeat!=null?"；会员复购率由"+(before.repeat*100).toFixed(1)+"%变为"+(now.repeat*100).toFixed(1)+"%":"")+"。");
 if(p?.charge && r.charge && now.orders && before.orders && now.coverage===1 && before.coverage===1)parts.push("每笔电量由"+(p.charge/before.orders).toFixed(1)+"度变为"+(r.charge/now.orders).toFixed(1)+"度。");
 }else parts.push("本周或上周订单、复购明细缺失，暂不能判断客群变化；废弃订单原因需另核验。");
 const weather=parse<Record<string,string>>(cfg.weatherByWeekJson,{} )[week],event=parse<Record<string,string>>(cfg.eventByWeekJson,{})[week];
 if(weather)parts.push("当周天气："+weather+"；需结合分时与订单变化核验影响。");
 if(event)parts.push("当周事件："+event+"。");
 const history=parse<Record<string,Array<{name:string;distance?:string;total?:Record<string,string>;[key:string]:unknown}>>>(cfg.competitorsByWeekJson,{});
 // Only exact-week competitor observations support a current pricing judgment.
 const competitors=history[week]||[];
 const imported=parse<Record<string,unknown>>(cfg.marketPricesByPlatformJson,{})["已导入"];
 const prices=resolveWeeklyPrice(imported?JSON.stringify(imported):String(cfg.externalPricesJson||""),week);
 const gaps=prices?keys.flatMap(k=>{const own=Number(prices[k]);const vals=competitors.map(c=>({name:c.name,v:Number((c.total||c)[k])})).filter(c=>c.v>0);const low=vals.sort((a,b)=>a.v-b.v)[0];return own>0&&low?[{k,d:own-low.v,own,low}]:[];}):[];
 if(gaps.length){const g=gaps.sort((a,b)=>b.d-a.d)[0];parts.push("当周"+labels[g.k]+"段价格"+g.own.toFixed(3)+"元/度，"+(g.d>0?"高于":"低于")+g.low.name+Math.abs(g.d).toFixed(3)+"元/度。");}
 else parts.push("缺少当周可核对的竞站价格，调价空间待核验。");
 const yieldNow=r.charge&&r.profit!=null?r.profit/r.charge:null,yieldPrev=p?.charge&&p.profit!=null?p.profit/p.charge:null;
 if(yieldNow!=null&&yieldPrev!=null)parts.push("单度毛利由"+yieldPrev.toFixed(3)+"元变为"+yieldNow.toFixed(3)+"元。");
 if(r.charge && Number(r.guns)>0)parts.push("单枪日均"+(r.charge/(Number(r.guns)*7)).toFixed(1)+"度。");
 if(now?.orders && now.orders<10)parts.push("本周仅"+now.orders+"笔有效订单，环比受低基数影响较大。");
 const action=!r.charge?"优先核查设备在线、供电和数据漏传，确认恢复后再评估价格。":gaps.some(g=>g.d>0.02)&&p?.charge&&r.charge<p.charge?"优先核验高价时段的流失订单，测算服务费让利后的单度毛利，再决定是否调价。":yieldNow!=null&&yieldPrev!=null&&yieldNow<yieldPrev-0.0005?"优先核查活动让利与分时结构，明确增量是否覆盖单度收益下降。":"建议维持现价，跟踪主要变化时段的订单与复购，验证需求持续性。";
 return lead+parts.join("")+action;
}
