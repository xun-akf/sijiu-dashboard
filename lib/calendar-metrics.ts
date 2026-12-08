import { calculateHistoricalModeDay, type MetricConfig, type TouKey } from "./operating-metrics";
import type { CalendarEnergyRow } from "./mode-data";
const keys:TouKey[]=["peak","high","flat","valley"];
const blank={electricityRevenue:null,serviceRevenue:null,profit:null};
/** Calendar and weekly views share accounting prices; market display prices are excluded. */
export function calculateCalendarDay(row:CalendarEnergyRow,config:MetricConfig,monthly:MetricConfig){
  if(row.granularity!=="day") return blank;
  const quantities=keys.map(key=>row[`${key}_kwh`]);
  if(quantities.some(x=>x==null) || Math.abs(quantities.reduce<number>((sum,x)=>sum+Number(x),0)-Number(row.total_kwh))>.02)return blank;
  return calculateHistoricalModeDay({date:row.period_start,charge:Number(row.total_kwh),peak:row.peak_kwh,high:row.high_kwh,flat:row.flat_kwh,valley:row.valley_kwh},config,monthly);
}
