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
 const lead="本周电量"+n(r.charge||0)+"度"+(p?.charge? "，环比"+(Number(r.charge)>=p.charge?"增长":"下降")+Math.abs(Number(pct(r.charge||0,p.charge)?.replace("%",""))).toFixed(1)+"%":"")+
 (r.profit==null?"，毛利待核算。":p?.profit!=null?"，毛利"+(r.profit>=p.profit?"增加":"减少")+n(Math.abs(r.profit-p.profit))+"元（"+(pct(r.profit,p.profit)||"上周基数不可比")+"）。":"，毛利"+n(r.profit)+"元。");
 const parts:string[]=[];
 const keys=["peak","high","flat","valley"] as const,labels={peak:"尖",high:"峰",flat:"平",valley:"谷"};
 const changes=keys.map(k=>({k,delta:Number(r[k]||0)-Number(p?.[k]||0)})).sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta));
 if(p && changes[0].delta){const {k,delta}=changes[0];parts.push(labels[k]+"段"+(delta>0?"增加":"减少")+n(Math.abs(delta))+"度，是主要"+(delta>0?"增量":"减量")+"时段"+(r.charge?"；"+labels[k]+"段电量占本站本周总电量的"+(Number(r[k]||0)/r.charge*100).toFixed(1)+"%。":"。"));}
 const scope=members?.scopes?.[station.name]?.modes.all,now=scope?.[week],before=p?scope?.[p.week]:undefined;
 if(now && before){const sameScale=r.charge && p?.charge && now.energy!=null && before.energy!=null && now.energy>0 && before.energy>0;
 parts.push("有效订单由"+before.orders+"笔变为"+now.orders+"笔"+(sameScale?"；复购会员电量贡献率由"+(before.energy!*100).toFixed(1)+"%变为"+(now.energy!*100).toFixed(1)+"%":"")+
 (now.repeat!=null && before.repeat!=null?"；会员复购率由"+(before.repeat*100).toFixed(1)+"%变为"+(now.repeat*100).toFixed(1)+"%":"")+"。");
 if(p?.charge && r.charge && now.orders && before.orders && now.coverage===1 && before.coverage===1)parts.push("每笔电量由"+(p.charge/before.orders).toFixed(1)+"度变为"+(r.charge/now.orders).toFixed(1)+"度。");
 }
 const weather=parse<Record<string,string>>(cfg.weatherByWeekJson,{} )[week],event=parse<Record<string,string>>(cfg.eventByWeekJson,{})[week];
 if(weather)parts.push("当周天气："+weather+"。");
 if(event)parts.push("当周事件："+event+"。");
 const history=parse<Record<string,Array<{name:string;distance?:string;total?:Record<string,string>;[key:string]:unknown}>>>(cfg.competitorsByWeekJson,{});
 // Only exact-week competitor observations support a current pricing judgment.
 const competitors=history[week]||[];
 const imported=parse<Record<string,unknown>>(cfg.marketPricesByPlatformJson,{})["已导入"];
 const prices=resolveWeeklyPrice(imported?JSON.stringify(imported):String(cfg.externalPricesJson||""),week);
 const gaps=prices?keys.flatMap(k=>{const own=Number(prices[k]);const vals=competitors.map(c=>({name:c.name,v:Number((c.total||c)[k])})).filter(c=>c.v>0);const low=vals.sort((a,b)=>a.v-b.v)[0];return own>0&&low?[{k,d:own-low.v,own,low}]:[];}):[];
 if(gaps.length){const g=gaps.sort((a,b)=>b.d-a.d)[0];parts.push("当周"+labels[g.k]+"段价格"+g.own.toFixed(3)+"元/度，"+(g.d>0?"高于":"低于")+g.low.name+Math.abs(g.d).toFixed(3)+"元/度。");}

 const yieldNow=r.charge&&r.profit!=null?r.profit/r.charge:null,yieldPrev=p?.charge&&p.profit!=null?p.profit/p.charge:null;
 if(yieldNow!=null&&yieldPrev!=null&&Math.abs(yieldNow-yieldPrev)>=0.001)parts.push("单度毛利由"+yieldPrev.toFixed(3)+"元变为"+yieldNow.toFixed(3)+"元。");
 if(r.charge && Number(r.guns)>0)parts.push("单枪日均"+(r.charge/(Number(r.guns)*7)).toFixed(1)+"度。");
 if(now?.orders && now.orders<10)parts.push("本周仅"+now.orders+"笔有效订单，环比受低基数影响较大。");

 const volumeChange=p?.charge?Number(r.charge)/p.charge-1:null;
 const profitChange=p?.profit && r.profit!=null?r.profit/p.profit-1:null;
 const orderChange=now && before?.orders?now.orders/before.orders-1:null;
 const repeatChange=now?.repeat!=null&&before?.repeat!=null?now.repeat-before.repeat:null;
 const dominant=changes[0],label=labels[dominant.k];
 const lowUse=r.charge && r.guns?r.charge/(r.guns*7):null;
 let judgment="",action="";
 if(!r.charge){judgment=p?.charge?"本站由有量转为零电量，先按停运或数据异常排查。":"本站本周无充电交易。";action="先确认供电、设备在线及订单上传状态，再安排恢复运营。";}
 else if(now?.orders && now.orders<10){judgment="订单样本较少，本周波动不足以说明需求趋势。";action="先观察连续两周订单转化，优先提升点位曝光与到站指引，避免仅凭本周涨跌调价。";}
 else if(volumeChange!=null&&volumeChange>0&&profitChange!=null&&profitChange<0){judgment="电量增长但毛利下降，增量未抵消单度收益收窄。";action="拆分活动让利与购电成本变化，先收紧低贡献时段的优惠，保留能带来有效毛利的订单。";}
 else if(volumeChange!=null&&volumeChange<0&&orderChange!=null&&orderChange>=0){judgment="订单未减少但电量下降，变化主要来自单笔充电量收缩。";action="重点看"+label+"段订单时长与大电量订单占比，优先恢复深度充电需求，暂不全面降价。";}
 else if(volumeChange!=null&&volumeChange<0&&gaps.some(g=>g.k===dominant.k&&g.d>0.02)){judgment=label+"段减量同时存在同段价格劣势，具备局部试价的条件，仍需验证实际转化。";action="仅对"+label+"段测算服务费调整，试行一周后比较电量增量与毛利变化。";}
 else if(volumeChange!=null&&volumeChange<0&&repeatChange!=null&&repeatChange<-.03){judgment="电量回落伴随复购率下降，固定客群稳定性转弱。";action="优先回访流失会员，检查常用时段设备和支付体验，再考虑定向复购优惠。";}
 else if(volumeChange!=null&&volumeChange>0&&orderChange!=null&&orderChange>volumeChange+.03){judgment="订单增幅高于电量增幅，增长更偏向小电量订单。";action="跟踪新客下一周留存，保留当前获客入口，按复购与单笔电量评估活动质量。";}
 else if(volumeChange!=null&&volumeChange>0&&profitChange!=null&&profitChange>volumeChange+.03){judgment="毛利增幅高于电量，增长质量改善。";action="保持当前计费，重点维护"+label+"段设备可用率，延续高贡献时段的订单增长。";}
 else if(lowUse!=null&&lowUse<20){judgment="单枪日均电量偏低，当前核心问题是设备利用率。";action="先核查站点曝光、入口指引和停车便利性，按新增有效订单评估改善，再决定是否让利。";}
 else if(volumeChange!=null&&volumeChange<0){judgment="本周主要压力集中在"+label+"段，需优先恢复该时段电量。";action="核对"+label+"段设备停机与订单变化，优先解决已确认的运营问题，再复盘价格。";}
 else {judgment="本周增量主要来自"+label+"段"+(repeatChange!=null&&repeatChange>.03?"，复购改善也支持客群稳定性提升":"")+"。";action="保持现有计费，优先保障"+label+"段接待能力，以后续订单和单度毛利检验增长能否延续。";}
 return lead+"主要原因："+inferMainReason(station,week,cfg,members)+parts.join("")+action;
}

/** Keep an existing editorial analysis verbatim and append only its current driver. */
export function withMainReason(existing:string|undefined, generated:string):string {
 if(existing===undefined)return generated;

 const reason=generated.match(/主要原因：([^。]+。)/)?.[0];
 return reason?existing.replace(/(?:\\n)?主要原因[：:][^。]*。?/g,"").trim()+"\n"+reason:existing;
}

/** Explain observed demand drivers, with explicit uncertainty for contextual links. */
export function inferMainReason(station:{name:string;records:Row[]},week:string,cfg:Config,members?:Members):string {
 const sortKey=(w:string)=>{const m=w.match(/(\d{4})年(\d+)月(?:第)?(\d+)周/);return m?+m[1]*1000 + +m[2]*10 + +m[3]:0;};
 const r=station.records.find(r=>r.week===week),p=station.records.filter(r=>sortKey(r.week)<sortKey(week)).sort((a,b)=>sortKey(b.week)-sortKey(a.week))[0];
 if(!r)return "当前没有经营记录。";
 const scope=members?.scopes?.[station.name]?.modes.all,now=scope?.[week],before=p?scope?.[p.week]:undefined;
 const change=p?.charge?Number(r.charge)/p.charge-1:null;
 const orders=now && before?.orders?now.orders/before.orders-1:null;
 const repeat=now?.repeat!=null&&before?.repeat!=null?now.repeat-before.repeat:null;
 const evidence:string[]=[];
 const pc=(v:number)=>Math.abs(v*100).toFixed(1)+"%";
 if(!r.charge && p?.charge)return "充电交易由有量转为零，优先核查停运和订单漏传，不能直接归因为需求下降。";
 if(now && before && now.orders<10)evidence.push("有效订单仅"+now.orders+"笔（上周"+before.orders+"笔），少量订单变动放大环比，属于低基数波动");
 else if(orders!=null && change!=null){
  if(change<0 && orders>=0)evidence.push("已统计订单"+(orders>0?"增加"+pc(orders):"持平")+"而总电量下降，变化指向单笔补能量收缩");
  else if(change>0 && orders<=0)evidence.push("已统计订单"+(orders<0?"减少"+pc(orders):"持平")+"而总电量增长，变化指向单笔补能量增加");
  else if(change>0)evidence.push("已统计订单增加"+pc(orders)+(repeat!=null&&repeat>.02?"、复购率提升"+(repeat*100).toFixed(1)+"个百分点，更多交易及回头客共同支持需求增长":"，更多有效交易支持需求增长"));
  else if(change<0)evidence.push("已统计订单减少"+pc(orders)+(repeat!=null&&repeat<-.02?"、复购率回落"+Math.abs(repeat*100).toFixed(1)+"个百分点，交易量与回头客活跃度同步走弱":"，交易减少是电量回落的重要线索"));
 }
 const weather=parse<Record<string,string>>(cfg.weatherByWeekJson,{})[week];
 const event=parse<Record<string,string>>(cfg.eventByWeekJson,{})[week];
 const history=parse<Record<string,Array<{name:string;total?:Record<string,string>;[k:string]:unknown}>>>(cfg.competitorsByWeekJson,{})[week]||[];
 const imported=parse<Record<string,unknown>>(cfg.marketPricesByPlatformJson,{})["已导入"];
 const own=resolveWeeklyPrice(imported?JSON.stringify(imported):String(cfg.externalPricesJson||""),week);
 const keys=["peak","high","flat","valley"] as const;
 const direction=change!=null && change<0?-1:1;
 const period=keys.map(k=>({k,d:(Number(r[k]||0)-Number(p?.[k]||0))*direction})).sort((a,b)=>b.d-a.d)[0];
 const prices=history.map(c=>({name:c.name,value:Number((c.total||c)[period.k])})).filter(x=>x.value>0).sort((a,b)=>a.value-b.value);
 const lowest=prices[0],ownValue=Number(own[period.k]),labels={peak:"尖",high:"峰",flat:"平",valley:"谷"};
 if(lowest && ownValue>0 && change!=null && change<0 && ownValue-lowest.value>.02)evidence.push(labels[period.k]+"段较"+lowest.name+"高"+(ownValue-lowest.value).toFixed(2)+"元/度，价格劣势可能加剧该时段分流");
 else if(lowest && ownValue>0 && change!=null && change>0 && lowest.value-ownValue>.02)evidence.push(labels[period.k]+"段低于周边最低价"+(lowest.value-ownValue).toFixed(2)+"元/度，价格优势可能支持订单转化");
 if(evidence.length<2 && weather && change!=null && change<0 && /雨|雪|低温|寒|冻/.test(weather))evidence.push("当周"+weather+"，可能压制出行与到站需求");
 if(evidence.length<2 && event)evidence.push("当周记录“"+event+"”，可能影响交易规模");
 if(!evidence.length){
  const margin=r.charge&&r.profit!=null?r.profit/r.charge:null,oldMargin=p?.charge&&p.profit!=null?p.profit/p.charge:null;
  if(margin!=null&&oldMargin!=null&&Math.abs(margin-oldMargin)>.001)evidence.push("单度毛利由"+oldMargin.toFixed(3)+"元变为"+margin.toFixed(3)+"元，收益变化与单位电量盈利能力变化有关");
  else if(change!=null&&Math.abs(change)<.03)evidence.push("电量变化在3%以内，本周经营基本稳定");
  else evidence.push("当前可确认电量变化，尚不能区分客流变化与单笔补能变化");
 }
 return evidence.slice(0,2).join("；")+"。";
}
