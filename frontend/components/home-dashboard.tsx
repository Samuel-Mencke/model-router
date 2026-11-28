"use client"

import * as React from "react"
import {Activity, ArrowUpRight, Database, KeyRound, RefreshCw} from "lucide-react"
import {Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis} from "recharts"
import {Button} from "@/components/ui/button"
import {Card, CardContent, CardHeader, CardTitle} from "@/components/ui/card"
import type {StatusData} from "@/components/status-dashboard"

type QuotaWindow={used_percent:number;remaining_percent:number;resets_at:number|null}
type Quota={available:boolean;plan?:string|null;five_hour:QuotaWindow|null;weekly?:QuotaWindow|null;fetched_at:number;error?:string}
type KeyActivity={key_id:number;label:string;active_key:boolean;in_flight:number;last_started:number|null}
type RecentRequest={id:number;key_id:number;profile:string;status:number;created:number;ms:number|null}
type DayUsage={
 first_bucket:number;end_bucket:number;step_seconds:number;generated_at:number;
 summary:{requests:number;in_flight:number;cost_usd:number};
 all_time:{cost_usd:number};key_activity:KeyActivity[];recent:RecentRequest[];
 rows:{bucket:number;requests:number}[]
}
type HomeProps={status:StatusData|null;refreshTick:number;activeModels:number;activeKeys:number;onUsage:()=>void;onKeys:()=>void;onStatus:()=>void}
const num=(v:number)=>new Intl.NumberFormat("de-DE").format(v||0)
const usd=(v:number)=>"$"+new Intl.NumberFormat("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}).format(v||0)
const clock=(ms:number)=>new Date(ms).toLocaleTimeString("de-DE",{hour:"2-digit",minute:"2-digit"})
function resetLabel(at:number|null){
 if(!at||at<=Date.now())return null
 const mins=Math.ceil((at-Date.now())/60000)
 return mins>=60?Math.floor(mins/60)+" Std. "+mins%60+" Min.":mins+" Min."
}
function ageLabel(at:number|null,now:number){
 if(!at)return "–"
 const ms=Math.max(0,now-at)
 if(ms<60000)return "Gerade eben"
 if(ms<3600000)return "vor "+Math.floor(ms/60000)+" Min."
 if(ms<86400000)return "vor "+Math.floor(ms/3600000)+" Std."
 return new Date(at).toLocaleDateString("de-DE",{day:"2-digit",month:"2-digit"})
}
function OverviewMetric({title,value,icon,onClick}:{title:string;value:string;icon:React.ReactNode;onClick:()=>void}){
 return <button type="button" onClick={onClick} className="flex min-h-[113px] min-w-0 flex-col justify-between rounded-xl border border-border bg-card p-4 text-left transition-colors hover:bg-muted/30">
  <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">{title}{icon}</span>
  <span className="font-heading text-[26px] font-semibold leading-none tracking-tight tabular-nums">{value}</span>
 </button>
}
export function HomeDashboard({status,refreshTick,activeModels,activeKeys,onUsage,onKeys,onStatus}:HomeProps){
 const [usage,setUsage]=React.useState<DayUsage|null>(null)
 const [quota,setQuota]=React.useState<Quota|null>(null)
 const [usageError,setUsageError]=React.useState(false)
 const [quotaError,setQuotaError]=React.useState(false)
 React.useEffect(()=>{
  let alive=true,working=false
  const controller=new AbortController()
  const pull=async()=>{
   if(working||document.visibilityState==="hidden")return
   working=true
   try{
    const r=await fetch("/admin-api/usage/series?range=day&keys=all",{cache:"no-store",credentials:"same-origin",signal:controller.signal})
    if(!r.ok)throw Error("usage_http_"+r.status)
    const data=await r.json() as DayUsage
    if(alive){setUsage(data);setUsageError(false)}
   }catch{if(alive&&!controller.signal.aborted)setUsageError(true)}
   finally{working=false}
  }
  void pull()
  const timer=setInterval(()=>void pull(),1000)
  return()=>{alive=false;clearInterval(timer);controller.abort()}
 },[refreshTick])
 React.useEffect(()=>{
  let alive=true,working=false
  const controller=new AbortController()
  const pull=async()=>{
   if(working||document.visibilityState==="hidden")return
   working=true
   try{
    const r=await fetch("/admin-api/quota",{cache:"no-store",credentials:"same-origin",signal:controller.signal})
    if(!r.ok)throw Error("quota_http_"+r.status)
    const data=await r.json() as Quota
    if(alive){setQuota(data);setQuotaError(!data.available)}
   }catch{if(alive&&!controller.signal.aborted){setQuota(null);setQuotaError(true)}}
   finally{working=false}
  }
  void pull()
  const timer=setInterval(()=>void pull(),60000)
  return()=>{alive=false;clearInterval(timer);controller.abort()}
 },[refreshTick])

 const chart=React.useMemo(()=>{
  if(!usage)return []
  const sum=new Map<number,number>()
  for(const row of usage.rows)sum.set(row.bucket,(sum.get(row.bucket)||0)+row.requests)
  const length=Math.min(160,Math.max(0,usage.end_bucket-usage.first_bucket+1))
  return Array.from({length},(_,i)=>{
   const bucket=usage.first_bucket+i
   return {time:bucket*usage.step_seconds*1000,requests:sum.get(bucket)||0}
  })
 },[usage])
 const incidents=(status?.services||[]).filter(x=>x.level==="down"||x.level==="warning")
 const used=quota?.available&&quota.five_hour?quota.five_hour.used_percent:null
 const reset=quota?.available?resetLabel(quota.five_hour?.resets_at||null):null
 const recent=(usage?.key_activity||[]).filter(x=>x.active_key)
  .sort((a,b)=>b.in_flight-a.in_flight||(b.last_started||0)-(a.last_started||0)).slice(0,5)
 return <section className="flex w-full min-w-0 flex-col gap-4 lg:gap-5">

  {incidents.length>0&&<button type="button" onClick={onStatus} className="flex items-center justify-between gap-3 rounded-xl border border-rose-400/30 bg-rose-400/5 px-4 py-3.5 text-left transition-colors hover:bg-rose-400/10">
   <span className="flex items-center gap-3 text-sm font-medium text-rose-300">
    <span className="size-2 rounded-full bg-rose-400"/>
    {incidents.length} {incidents.length===1?"auffälliger Endpunkt":"auffällige Endpunkte"}
   </span><ArrowUpRight className="size-4 text-rose-300"/>
  </button>}

  <div className="grid items-stretch gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
   <Card className="min-w-0 gap-5">
    <CardHeader className="flex flex-row items-center justify-between gap-3">
     <CardTitle className="text-[13px] font-medium">Z.ai · 5 Stunden</CardTitle>
     <span className="text-[11px] font-mono text-muted-foreground">{quota?.available?quota.plan?.toUpperCase():""}</span>
    </CardHeader>
    <CardContent className="flex flex-col gap-6">
     <div className="flex items-end justify-between gap-4">
      <div className="flex items-baseline gap-2">
       <span className="font-heading text-[44px] font-semibold leading-none tracking-tight tabular-nums">{used===null?"—":num(used)+"%"}</span>
       {used!==null&&<span className="text-xs text-muted-foreground">genutzt</span>}
      </div>
      {reset&&<span className="shrink-0 text-xs tabular-nums text-muted-foreground">Reset in {reset}</span>}
     </div>
     <div className="space-y-2">
      <div className="h-[7px] overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="5-Stunden-Limit genutzt" aria-valuemin={0} aria-valuemax={100} aria-valuenow={used??undefined}>
       {used!==null&&<div className={"h-full rounded-full transition-[width] duration-300 "+(used>=90?"bg-rose-400":used>=70?"bg-amber-400":"bg-white")} style={{width:String(used)+"%"}}/>}
      </div>
      <div className="flex justify-between text-[11px] text-muted-foreground">
       <span>{used===null?(quotaError?"Nicht verfügbar":"…"):num(100-used)+"% frei"}</span>
       {quota?.weekly&&<span>Woche: {num(quota.weekly.used_percent)}%</span>}
      </div>
     </div>
    </CardContent>
   </Card>
   <div className="grid grid-cols-2 gap-3">
    <OverviewMetric title="Bekannter API-Gegenwert" value={usage?usd(usage.all_time.cost_usd):"—"} icon={<ArrowUpRight className="size-3.5"/>} onClick={onUsage}/>
    <OverviewMetric title="Anfragen · 24h" value={usage?num(usage.summary.requests):"—"} icon={<Activity className="size-3.5"/>} onClick={onUsage}/>
    <OverviewMetric title="Aktive Requests" value={usage?num(usage.summary.in_flight):"—"} icon={<Activity className="size-3.5"/>} onClick={onUsage}/>
    <OverviewMetric title="API-Keys" value={num(activeKeys)} icon={<KeyRound className="size-3.5"/>} onClick={onKeys}/>
   </div>
  </div>

  <div className="grid min-w-0 items-stretch gap-3 xl:grid-cols-[minmax(0,1.5fr)_minmax(300px,1fr)]">
   <Card className="min-w-0 gap-2">
    <CardHeader className="flex flex-row items-center justify-between gap-3">
     <CardTitle className="text-[13px] font-medium">Anfragen</CardTitle>
     <button type="button" onClick={onUsage} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">24 Stunden <ArrowUpRight className="size-3.5"/></button>
    </CardHeader>
    <CardContent>
     {chart.length>0?<div className="h-[clamp(290px,43dvh,490px)] w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
       <AreaChart data={chart} margin={{left:-24,right:5,top:10,bottom:0}}>
        <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="2 6" opacity={0.35}/>
        <XAxis dataKey="time" type="number" scale="time" domain={["dataMin","dataMax"]} tickLine={false} axisLine={false} tick={{fontSize:10}} tickMargin={12} minTickGap={30} tickFormatter={clock}/>
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{fontSize:10}} width={35}/>
        <Tooltip cursor={{stroke:"rgba(255,255,255,0.15)",strokeDasharray:"3 3"}}
         content={({active,payload})=>active&&payload?.length?<div className="rounded-md border border-border bg-card px-3 py-2 text-xs shadow-lg">
          <span className="text-muted-foreground">{clock(Number(payload[0].payload.time))}</span>
          <div className="mt-1 font-semibold tabular-nums">{num(Number(payload[0].value))} Anfragen</div>
         </div>:null}/>
        <Area dataKey="requests" type="monotone" stroke="#C4C4C4" fill="#999999" fillOpacity={0.11} strokeWidth={1.7} dot={false} activeDot={{r:3}} isAnimationActive={false}/>
       </AreaChart>
      </ResponsiveContainer>
     </div>:<div className="flex h-[clamp(290px,43dvh,490px)] items-center justify-center text-xs text-muted-foreground">{usageError?"Nicht verfügbar":"…"}</div>}
    </CardContent>
   </Card>
   <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-1 xl:grid-rows-2">
    <Card className="min-w-0 gap-1">
    <CardHeader className="flex flex-row items-center justify-between gap-3">
     <CardTitle className="text-[13px] font-medium">API-Keys</CardTitle>
     <button type="button" aria-label="API-Keys verwalten" onClick={onKeys} className="text-muted-foreground hover:text-foreground"><ArrowUpRight className="size-4"/></button>
    </CardHeader>
    <CardContent className="space-y-1">
     {recent.map(k=><div key={k.key_id} className="flex items-center justify-between gap-3 border-b border-border/45 py-3 last:border-0">
      <div className="flex min-w-0 items-center gap-2.5">
       <span className={"size-1.5 shrink-0 rounded-full "+(k.in_flight>0?"bg-emerald-400":"bg-muted-foreground/35")}/>
       <span className="truncate text-xs font-medium">{k.label}</span>
      </div>
      <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{k.in_flight>0?num(k.in_flight)+" laufend":ageLabel(k.last_started,usage?.generated_at||Date.now())}</span>
     </div>)}
     {!recent.length&&<div className="py-10 text-center text-xs text-muted-foreground">Keine API-Keys</div>}
     <div className="flex justify-between border-t border-border/60 pt-3 text-xs text-muted-foreground">
      <span>Modelle</span><span className="tabular-nums text-foreground">{num(activeModels)}</span>
     </div>
    </CardContent>
    </Card>
    <Card className="min-w-0 gap-1">
     <CardHeader className="flex flex-row items-center justify-between gap-3">
      <CardTitle className="text-[13px] font-medium">Letzte Anfragen</CardTitle>
      <button type="button" onClick={onUsage} aria-label="Nutzungsdetails öffnen" className="text-muted-foreground hover:text-foreground"><ArrowUpRight className="size-4"/></button>
     </CardHeader>
     <CardContent className="space-y-1">
      {(usage?.recent||[]).slice(0,3).map(request=><div key={request.id} className="flex min-w-0 items-center justify-between gap-3 border-b border-border/45 py-2.5 last:border-b-0">
       <div className="flex min-w-0 items-center gap-2">
        <span className={"size-1.5 shrink-0 rounded-full "+(request.status>=500?"bg-rose-400":request.status>=400?"bg-amber-400":"bg-muted-foreground/50")}/>
        <span className="truncate font-mono text-[11px]">{request.profile}</span>
       </div>
       <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">{ageLabel(request.created,usage?.generated_at||Date.now())}</span>
      </div>)}
      {!usage?.recent.length&&<div className="py-3 text-xs text-muted-foreground">Keine Anfragen</div>}
     </CardContent>
    </Card>
   </div>
  </div>
 </section>
}
