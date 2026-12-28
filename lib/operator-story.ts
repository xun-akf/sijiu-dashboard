type Metrics={charge:number|null;profit:number|null};
type Pair={name:string;now:Metrics;prev?:Metrics};
const fmt=(v:number)=>Math.abs(v).toLocaleString("zh-CN",{maximumFractionDigits:Math.abs(v)<1?2:0});
const short=(s:string)=>s.replace(/^(飞凡|蔚景云)/,"").replace(/充电站$/,"");
export function operatorStory(pairs:Pair[]){
 const rows=pairs.flatMap(({name,now,prev})=>prev?.charge!=null && now.charge!=null ?
   [{name:short(name),q:now.charge,q0:prev.charge,d:now.charge-prev.charge,p:now.profit,p0:prev.profit}]:[]);
 if(!rows.length)return "暂无上周可比电量。";
 const net=rows.reduce((n,r)=>n+r.d,0);
 const up=net>=0;
 const sorted=[...rows].sort((a,b)=>up?b.d-a.d:a.d-b.d);
 const first=sorted[0],last=sorted[sorted.length-1];
 const drivers=sorted.slice(0,2).filter((r,i)=>i===0||r.d*first.d>0&&Math.abs(r.d)>=Math.abs(first.d)*.35);
 const effect=drivers.reduce((n,r)=>n+r.d,0);
 let line=Math.abs(net)<.005?"整体电量持平":("整体"+(up?"增加":"减少")+fmt(net)+"度");
 if(rows.length>1 && Math.abs(effect)>.005){
   line+="，"+drivers.map(r=>r.name).join("、")+(drivers.length>1?"合计":"")+(up?"增充":"少充")+fmt(effect)+"度";
   if(first.d*last.d<0 && Math.abs(last.d)>=Math.abs(effect)*.1)line+="，"+last.name+(up?"少充":"增充")+fmt(last.d)+"度，抵消部分"+(up?"增量":"降幅");
 }
 const money=rows.filter(r=>r.p!=null&&r.p0!=null);
 if(!money.length)return line+"。";
 const [q,q0,p,p0]=money.reduce(([a,b,c,d],r)=>[a+r.q,b+r.q0,c+Number(r.p),d+Number(r.p0)],[0,0,0,0]);
 const dp=p-p0;
 if(!q0||!q||Math.abs(dp)<.005)return line+"。";
 const volume=(q-q0)*p0/q0,unit=dp-volume;
 const lead=money.sort((a,b)=>Math.sign(dp)*((Number(b.p)-Number(b.p0))-(Number(a.p)-Number(a.p0))))[0];
 const driver=Math.abs(volume)>=Math.abs(unit)?"电量"+(q>q0?"增长":"下降"):"平均单度毛利从"+(p0/q0).toFixed(3)+"元"+(unit>0?"升至":"降至")+(p/q).toFixed(3)+"元";
 return line+"。"+(money.length<rows.length?"可比站":"")+"毛利"+(dp>0?"增加":"减少")+fmt(dp)+"元，主要因"+driver+(money.length>1?"，其中"+lead.name+(dp>0?"增加":"减少")+fmt(Number(lead.p)-Number(lead.p0))+"元":"")+"。";
}
