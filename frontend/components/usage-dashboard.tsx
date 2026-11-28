"use client"

import * as React from "react"
import { Activity, ArrowDownRight, ArrowUpRight, ChevronDown, ChevronUp, CircleAlert, Clock3, RefreshCw, SlidersHorizontal, DollarSign } from "lucide-react"
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { Separator } from "@/components/ui/separator"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { StatusData } from "@/components/status-dashboard"

type Range = "all" | "live" | "hour" | "day" | "week" | "fortnight"
type ApiKey = { id:number; label:string; active:boolean }
type Bucket = {
 bucket:number; key_id:number; requests:number; input_tokens:number; output_tokens:number; cost_usd:number;
 failures:number; cancelled:number; successes:number; successful_duration:number
}
type RequestRow = {
 id:number; key_id:number; profile:string; upstream?:string; status:number; cost_usd:number; input_tokens:number;
 output_tokens:number; ms:number; created:number
}
type Summary = {
 requests:number; input_tokens:number; output_tokens:number; failures:number;
 cancelled:number; successes:number; avg_ms:number|null; in_flight:number; cost_usd:number; unknown_cache_requests:number; cached_input_tokens:number
}
type KeyActivity = {
 key_id:number;label:string;active_key:boolean;last_started:number|null;
 last_completed:number|null;in_flight:number
}
type LiveRequest = {
 key_id:number;profile:string;protocol:string;started:number;elapsed_ms:number
}
type UsageSeries = {
 range:Range;step_seconds:number;first_bucket:number;end_bucket:number;
 generated_at:number;keys:ApiKey[];selected_keys:number[]|null;
 summary:Summary;all_time?:{cost_usd:number};rows:Bucket[];pricing?:{source:string;currency:string;price_basis:string;not_invoice:boolean};
 key_activity?:KeyActivity[];active_requests?:LiveRequest[];
 by_key:{key_id:number;requests:number;input_tokens:number;output_tokens:number;failures:number;cost_usd:number;cached_input_tokens:number}[];
 recent:RequestRow[];more_recent:boolean
}
export type UsageStats = {
 total:{requests:number;input_tokens:number;output_tokens:number}
 byDay:{day:number;requests:number;input_tokens:number;output_tokens:number}[]
 bySecond?:{second:number;requests:number;input_tokens:number;output_tokens:number}[]
 performance?:{requests:number;avg_ms:number|null;error_percent:number|null}
 generated_at?:number;in_flight?:number
 active_requests?:{profile:string;started:number;protocol:string}[]
 byModel:{profile:string;requests:number;input_tokens:number;output_tokens:number}[]
 keys:{id:number;label:string;requests:number;input_tokens:number;output_tokens:number;active:boolean}[]
}
type Model = {id:number;alias:string;upstream:string}
const RANGES:{id:Range;label:string}[]=[
 {id:"all",label:"Gesamte Zeit"},{id:"live",label:"60 s"},{id:"hour",label:"1 Std."},
 {id:"day",label:"24 Std."},{id:"week",label:"7 Tage"},{id:"fortnight",label:"14 Tage"}
]
const COLORS=["#7BA7F9","#3FC9AD","#B294F5","#E6B65E","#E284AC","#63C4D4","#D89C7C","#A3C472","#A6A1F4","#E57C88"]
const color=(id:number)=>COLORS[(id-1)%COLORS.length] || "#7BA7F9"
const number=(v:number)=>new Intl.NumberFormat("de-DE").format(v||0)
const compact=(v:number)=>new Intl.NumberFormat("de-DE",{notation:"compact",maximumFractionDigits:1}).format(v||0)
const money=(v:number,precise=false)=>"$"+new Intl.NumberFormat("en-US",{
 minimumFractionDigits:precise&&v>0&&v<0.01?4:2,maximumFractionDigits:precise&&v>0&&v<0.01?6:2
}).format(v||0)
const dateTime=(v:number)=>new Date(v).toLocaleString("de-DE",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit"})
const age=(timestamp:number|null,now:number)=>{
 if(!timestamp)return "–"
 const sec=Math.max(0,Math.round((now-timestamp)/1000))
 if(sec<60)return "vor "+sec+" s"
 const min=Math.floor(sec/60)
 if(min<60)return "vor "+min+" Min."
 const h=Math.floor(min/60)
 if(h<24)return "vor "+h+" Std."
 return "vor "+Math.floor(h/24)+" Tg."
}
const axisLabel=(ms:number,range:Range,stepSeconds:number)=>{
 const d=new Date(ms)
 if(range==="live")return d.toLocaleTimeString("de-DE",{minute:"2-digit",second:"2-digit"})
 if(range==="hour"||range==="day")return d.toLocaleTimeString("de-DE",{hour:"2-digit",minute:"2-digit"})
 if(range==="all"&&stepSeconds>=86400)return d.toLocaleDateString("de-DE",{day:"2-digit",month:"2-digit",year:"2-digit"})
 const shortDate=d.toLocaleDateString("de-DE",{day:"2-digit",month:"2-digit"})
 if(range==="all"&&stepSeconds<3600)return shortDate+" "+d.toLocaleTimeString("de-DE",{hour:"2-digit",minute:"2-digit"})
 return shortDate
}
const detailedDate=(ms:number)=>new Date(ms).toLocaleString("de-DE",{
 day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"
})

function Metric({title,value,icon}:{title:string;value:string;icon:React.ReactNode}){
 return <Card size="sm" className="gap-3"><CardHeader><div className="flex items-center justify-between text-xs text-muted-foreground"><span>{title}</span>{icon}</div></CardHeader><CardContent className="font-heading text-[27px] font-semibold leading-none tracking-tight tabular-nums">{value}</CardContent></Card>
}
export function UsageDashboard({stats,models,status,refreshTick,onStatus}:{
 stats:UsageStats;models:Model[];status:StatusData|null;refreshTick:number;onStatus:()=>void
}){
 const [range,setRange]=React.useState<Range>("all")
 const [chosen,setChosen]=React.useState<number[]|null>(null)
 const [series,setSeries]=React.useState<UsageSeries|null>(null)
 const [error,setError]=React.useState<string|null>(null)
 const [expanded,setExpanded]=React.useState(false)
 const [additional,setAdditional]=React.useState<RequestRow[]>([])
 const [pageBusy,setPageBusy]=React.useState(false)
 const [more,setMore]=React.useState(false)
 const [offset,setOffset]=React.useState(100)
 const [tick,setTick]=React.useState(0)
 const filter=chosen===null?"all":chosen.length===0?"none":[...chosen].sort((a,b)=>a-b).join(",")
 const query="range="+encodeURIComponent(range)+"&keys="+encodeURIComponent(filter)
 React.useEffect(()=>{
  let alive=true,working=false
  const ctrl=new AbortController()
  const pull=async()=>{
   if(working || document.visibilityState==="hidden")return
   working=true
   try{
    const response=await fetch("/admin-api/usage/series?"+query,{cache:"no-store",credentials:"same-origin",signal:ctrl.signal})
    if(!response.ok)throw new Error("HTTP "+response.status)
    const data=await response.json() as UsageSeries
    if(alive){setSeries(data);setError(null)}
   }catch(e){if(alive && !ctrl.signal.aborted)setError(e instanceof Error?e.message:"Abfrage fehlgeschlagen")}
   finally{working=false}
  }
  void pull()
  const timer=setInterval(()=>void pull(),1000)
  return()=>{alive=false;clearInterval(timer);ctrl.abort()}
 },[query,tick,refreshTick])
 React.useEffect(()=>{setAdditional([]);setExpanded(false);setMore(false);setOffset(100)},[query])

 const keys=series?.keys || stats.keys
 const keyName=(id:number)=>keys.find(k=>k.id===id)?.label||"Key #"+id
 const shown=keys.filter(x=>chosen===null||chosen.includes(x.id))
 const shownIds=shown.map(k=>k.id)
 const toggleKey=(id:number)=>{
  const list=chosen===null?keys.map(k=>k.id):[...chosen]
  setChosen(list.includes(id)?list.filter(k=>k!==id):[...list,id])
 }
 const timeline=React.useMemo(()=>{
  if(!series)return []
  const rows=new Map<number,Record<string,number|string>>()
  for(let bucket=series.first_bucket;bucket<=series.end_bucket;bucket++){
   const ms=bucket*series.step_seconds*1000
   rows.set(bucket,{bucket,label:axisLabel(ms,range,series.step_seconds),time:ms})
  }
  for(const row of series.rows){
   const point=rows.get(row.bucket)
   if(point){
    point["req_"+row.key_id]=row.requests
    point["tok_"+row.key_id]=row.input_tokens+row.output_tokens
    point["cost_"+row.key_id]=row.cost_usd||0
   }
  }
  for(const point of rows.values())for(const key of shown){
   point["req_"+key.id]??=0
   point["tok_"+key.id]??=0
   point["cost_"+key.id]??=0
  }
  return [...rows.values()]
 },[series,range,shownIds.join(",")])
 const chartConfig=React.useMemo(()=>{
  const cfg:ChartConfig={}
  for(const key of shown){
   const label=key.label+" (#"+key.id+")"
   cfg["req_"+key.id]={label,color:color(key.id)}
   cfg["tok_"+key.id]={label,color:color(key.id)}
   cfg["cost_"+key.id]={label,color:color(key.id)}
  }
  return cfg
 },[shownIds.join(","),keys.map(k=>k.label).join("|")])
 const summary=series?.summary||{requests:0,input_tokens:0,output_tokens:0,failures:0,cancelled:0,successes:0,avg_ms:null,in_flight:0,cost_usd:0,unknown_cache_requests:0,cached_input_tokens:0}
 const allRequests=React.useMemo(()=>{
  const uniq=new Map<number,RequestRow>()
  for(const r of [...(series?.recent||[]),...additional])uniq.set(r.id,r)
  return [...uniq.values()].sort((a,b)=>b.created-a.created||b.id-a.id)
 },[series?.recent,additional])
 const displayed=expanded?allRequests:allRequests.slice(0,12)
 const hasMore=(series?.more_recent&&!expanded)||(expanded&&(more||series?.more_recent&&additional.length===0))
 const loadMore=async()=>{
  if(!expanded){setExpanded(true);setMore(Boolean(series?.more_recent));return}
  setPageBusy(true)
  try{
   const res=await fetch("/admin-api/usage/requests?"+query+"&offset="+offset,{cache:"no-store",credentials:"same-origin"})
   if(!res.ok)throw new Error("HTTP "+res.status)
   const page=await res.json() as {items:RequestRow[];next_offset:number|null}
   setAdditional(prev=>[...prev,...page.items])
   setMore(page.next_offset!==null)
   setOffset(page.next_offset??offset+page.items.length)
  }catch(e){setError(e instanceof Error?e.message:"Abfrage fehlgeschlagen")}
  finally{setPageBusy(false)}
 }
 const affected=(status?.services||[]).filter(s=>s.level==="down"||s.level==="warning")
 const remaining=series?.generated_at?Math.max(0,Date.now()-series.generated_at):null
 const keyTotals=new Map((series?.by_key||[]).map(x=>[x.key_id,x.requests]))
 const keyValues=new Map((series?.by_key||[]).map(x=>[x.key_id,x.cost_usd]))
 const keyActivity=(series?.key_activity||[]).filter(k=>chosen===null||chosen.includes(k.key_id))
 const activeRequests=series?.active_requests||[]

 const fallbackKeys=keys.length===0
 return <div className="flex min-w-0 flex-col gap-4 lg:gap-5">
  <div className="flex flex-wrap items-center justify-between gap-3">
   <div className="flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg border border-border/60 bg-muted/20 p-1" role="group" aria-label="Zeitraum">
    {RANGES.map(r=><Button key={r.id} size="sm" variant={range===r.id?"secondary":"ghost"}
      aria-pressed={range===r.id} className={"h-8 shrink-0 whitespace-nowrap rounded-md px-3 text-xs "+(range===r.id?"bg-background font-medium shadow-sm":"text-muted-foreground hover:text-foreground")}
      onClick={()=>setRange(r.id)}>{r.label}</Button>)}
   </div>
   <span className="text-xs tabular-nums text-muted-foreground">{series?number(summary.requests)+" Anfragen im Zeitraum":"Lade Daten"}{error&&<span className="ml-2 text-rose-400">· {error}</span>}</span>
  </div>
  <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-border/50 bg-card/40 px-3 py-2.5">
   <div className="mr-2 flex items-center gap-2 text-xs text-muted-foreground">
    <SlidersHorizontal className="size-3.5"/>API-Keys
   </div>
   <div className="flex flex-1 flex-wrap items-center gap-2">
    {keys.map(key=>{
     const active=chosen===null||chosen.includes(key.id)
     return <div key={key.id} className="flex items-center rounded-lg border border-border/70 bg-muted/20">
      <button type="button" onClick={()=>toggleKey(key.id)} aria-pressed={active} title={active?"Ausblenden":"Einblenden"}
        className={"flex items-center gap-2 rounded-l-lg px-2.5 py-1.5 text-xs transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring "+(active?"":"opacity-35")}>
       <span className="size-2.5 rounded-[3px]" style={{backgroundColor:color(key.id)}}/>
       <span className="max-w-[140px] truncate">{key.label} <span className="text-muted-foreground">#{key.id}</span></span>
      </button>
      <button type="button" onClick={()=>setChosen([key.id])} title={"Nur "+key.label+" anzeigen"}
       className="border-l border-border/50 px-2 py-1.5 text-[10px] text-muted-foreground hover:text-foreground">Nur</button>
     </div>
    })}
    {fallbackKeys&&<span className="text-xs text-muted-foreground">Keine API-Keys</span>}
   </div>
   <Button variant="ghost" size="xs" className="ml-auto shrink-0" onClick={()=>setChosen(null)}>Alle</Button>
  </div>
  <p className="text-xs text-muted-foreground">GLM 5.4: Listenpreis noch nicht veröffentlicht; dessen Tokens werden gezählt, aber nicht in den API-Gegenwert eingerechnet.</p>
  <div className={"grid min-w-0 gap-3 sm:grid-cols-2 "+(range==="all"?"xl:grid-cols-5":"xl:grid-cols-3")}>
   <Metric title="Bekannter API-Gegenwert · USD" value={money(series?.all_time?.cost_usd||0)} icon={<DollarSign className="size-4"/>}/>
   {range!=="all"&&<Metric title="Bekannter API-Gegenwert im Zeitraum" value={money(summary.cost_usd||0)} icon={<DollarSign className="size-4"/>}/>}
   <Metric title={range==="all"?"Anfragen gesamt":"Anfragen im Zeitraum"} value={number(summary.requests)} icon={<Activity className="size-4"/>}/>
   <Metric title="Input Tokens" value={compact(summary.input_tokens)} icon={<ArrowDownRight className="size-4"/>}/>
   <Metric title="Output Tokens" value={compact(summary.output_tokens)} icon={<ArrowUpRight className="size-4"/>}/>
   <Metric title="Aktive Requests" value={number(summary.in_flight)} icon={<Clock3 className="size-4"/>}/>
  </div>

  <Card className="gap-3">
   <CardHeader><CardTitle className="text-sm">Live-Aktivität je API-Key</CardTitle>

   </CardHeader>
   <CardContent className="space-y-2">
    {keyActivity.map(key=><div key={key.key_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/50 bg-muted/15 px-3 py-2.5">
     <div className="flex min-w-[145px] items-center gap-2.5">
      <span className="size-2.5 shrink-0 rounded-[3px]" style={{backgroundColor:color(key.key_id)}}/>
      <span className="truncate text-xs font-medium">{key.label} <span className="text-muted-foreground">#{key.key_id}</span></span>
     </div>
     <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs">
      <span className={key.in_flight>0?"font-semibold text-emerald-400":"text-muted-foreground"}>
       {key.in_flight>0?key.in_flight+" laufend":"Keine laufenden"}
      </span>
      <span className="text-muted-foreground">Eingang: <span className="text-foreground">{age(key.last_started,series?.generated_at||Date.now())}</span></span>
      <span className="text-muted-foreground">Abschluss: <span className="text-foreground">{age(key.last_completed,series?.generated_at||Date.now())}</span></span>
     </div>
    </div>)}
    {!keyActivity.length&&<p className="py-3 text-xs text-muted-foreground">Kein API-Key ausgewählt</p>}
    {activeRequests.length>0&&<div className="space-y-1 pt-2">{activeRequests.map((request,index)=><div key={request.key_id+"-"+request.started+"-"+index} className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-muted/35 px-3 py-2 text-[11px]">
     <span className="flex items-center gap-2"><span className="size-1.5 animate-pulse rounded-full bg-emerald-400"/>{keyName(request.key_id)} · {request.profile}</span>
     <span className="font-mono text-muted-foreground">{Math.floor(request.elapsed_ms/1000)} s · {request.protocol}</span>
    </div>)}</div>}
   </CardContent>
  </Card>
  <div className="grid min-w-0 items-stretch gap-3 xl:grid-cols-2">
  <Card className="min-w-0 gap-1">
   <CardHeader><CardTitle className="text-sm">Anfragen</CardTitle>
    <CardAction className="text-[11px] text-muted-foreground">{range==="all"?"Gesamte Historie":range==="live"?"Sekundengenau":range==="hour"?"Minutengenau":range==="day"?"15-Min.-Intervalle":"Stundenintervalle"} · Live</CardAction>
   </CardHeader>
   <CardContent>
    <ChartContainer config={chartConfig} className="aspect-auto h-[275px] w-full">
     <AreaChart data={timeline} margin={{left:-19,right:8,top:12,bottom:0}}>
      <CartesianGrid strokeDasharray="2 7" vertical={false} stroke="var(--border)" opacity={0.35}/>
      <XAxis dataKey="time" type="number" scale="time" domain={["dataMin","dataMax"]}
        tickLine={false} axisLine={false} tickMargin={12} minTickGap={36} tickCount={5}
        tickFormatter={v=>axisLabel(Number(v),range,series?.step_seconds||60)} tick={{fontSize:11}}/>
      <YAxis allowDecimals={false} tickLine={false} axisLine={false} tickMargin={7} width={37} tick={{fontSize:10}}/>
      <ChartTooltip content={<ChartTooltipContent indicator="dot" labelFormatter={(_,payload)=>{
        const t=payload?.[0]?.payload?.time
        return typeof t==="number"?detailedDate(t):""
       }}/>}/>
      {shown.map(key=><Area key={key.id} dataKey={"req_"+key.id} type="monotone" stackId="requests" stroke={color(key.id)}
        fill={color(key.id)} fillOpacity={0.10} strokeWidth={1.8} activeDot={{r:3}} dot={false} isAnimationActive={false}/>)}
     </AreaChart>
    </ChartContainer>
   </CardContent>
  </Card>
  <Card className="min-w-0 gap-1">
   <CardHeader><CardTitle className="text-sm">Bekannter API-Gegenwert im Zeitverlauf</CardTitle>
    <CardAction className="text-[11px] text-muted-foreground">{money(summary.cost_usd||0)} · USD</CardAction>
   </CardHeader>
   <CardContent>
    <ChartContainer config={chartConfig} className="aspect-auto h-[275px] w-full">
     <AreaChart data={timeline} margin={{left:-12,right:8,top:10,bottom:0}}>
      <CartesianGrid strokeDasharray="2 7" vertical={false} stroke="var(--border)" opacity={0.35}/>
      <XAxis dataKey="time" type="number" scale="time" domain={["dataMin","dataMax"]}
        tickLine={false} axisLine={false} tickMargin={12} minTickGap={36} tickCount={5}
        tickFormatter={v=>axisLabel(Number(v),range,series?.step_seconds||60)} tick={{fontSize:11}}/>
      <YAxis tickLine={false} axisLine={false} tickMargin={7} width={48} tick={{fontSize:10}} tickFormatter={v=>money(Number(v),true)}/>
      <ChartTooltip content={<ChartTooltipContent indicator="dot" labelFormatter={(_,payload)=>{
        const t=payload?.[0]?.payload?.time
        return typeof t==="number"?detailedDate(t):""
       }} formatter={(value,name)=>{
        const keyId=Number(String(name).split("_").pop())
        return <div className="flex w-full min-w-[165px] items-center justify-between gap-4 text-xs">
         <span className="flex items-center gap-2 text-muted-foreground">
          <span className="size-2 rounded-sm" style={{backgroundColor:color(keyId)}}/>{keyName(keyId)}
         </span><span className="font-mono tabular-nums">{money(Number(value),true)}</span>
        </div>
       }}/>}/>
      {shown.map(key=><Area key={key.id} dataKey={"cost_"+key.id} type="monotone" stackId="value"
       stroke={color(key.id)} fill={color(key.id)} fillOpacity={0.10} strokeWidth={1.6} dot={false} isAnimationActive={false}/>)}
     </AreaChart>
    </ChartContainer>
   </CardContent>
  </Card>
  </div>
  <div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1.65fr)_minmax(320px,1fr)]">
   <Card className="gap-1">
    <CardHeader><CardTitle className="text-sm">Token-Verbrauch</CardTitle>
     <CardAction className="text-[11px] text-muted-foreground">{compact(summary.input_tokens+summary.output_tokens)} Tokens</CardAction></CardHeader>
    <CardContent>
     <ChartContainer config={chartConfig} className="aspect-auto h-[190px] w-full">
      <AreaChart data={timeline} margin={{left:-12,right:6,top:10,bottom:0}}>
       <CartesianGrid strokeDasharray="2 7" vertical={false} stroke="var(--border)" opacity={0.35}/>
       <XAxis dataKey="time" type="number" scale="time" domain={["dataMin","dataMax"]}
        tickLine={false} axisLine={false} tickMargin={12} minTickGap={36} tickCount={5}
        tickFormatter={v=>axisLabel(Number(v),range,series?.step_seconds||60)} tick={{fontSize:11}}/>
       <YAxis allowDecimals={false} tickLine={false} axisLine={false} tickMargin={7} tickFormatter={compact} width={43} tick={{fontSize:10}}/>
       <ChartTooltip content={<ChartTooltipContent indicator="dot" labelFormatter={(_,payload)=>{
        const t=payload?.[0]?.payload?.time
        return typeof t==="number"?detailedDate(t):""
       }}/>}/>
       {shown.map(key=><Area key={key.id} dataKey={"tok_"+key.id} type="monotone" stackId="tokens"
        stroke={color(key.id)} fill={color(key.id)} fillOpacity={0.10} strokeWidth={1.6} dot={false} isAnimationActive={false}/>)}
      </AreaChart>
     </ChartContainer>
    </CardContent>
   </Card>
   <Card className="gap-3">
    <CardHeader><CardTitle className="text-sm">Übersicht</CardTitle><CardAction><Button size="xs" variant="ghost" onClick={onStatus}>Status</Button></CardAction></CardHeader>
    <CardContent className="space-y-3">
     <div className="flex justify-between gap-3 text-xs"><span className="text-muted-foreground">Durchschnittliche Modellantwort</span><span className="tabular-nums">{summary.avg_ms===null?"—":number(summary.avg_ms)+" ms"}</span></div>
     <Separator/>
     <div className="flex justify-between gap-3 text-xs"><span className="text-muted-foreground">Serverfehler (5xx)</span><span className={"tabular-nums "+(summary.failures?"text-rose-400":"")}>{number(summary.failures)}</span></div>
     <div className="flex justify-between gap-3 text-xs"><span className="text-muted-foreground">Client-Abbrüche</span><span className="tabular-nums">{number(summary.cancelled)}</span></div>
     <div className="flex justify-between gap-3 text-xs"><span className="text-muted-foreground">API-Roundtrip</span><span className="tabular-nums">{status?.summary.avg_latency_ms==null?"—":number(status.summary.avg_latency_ms)+" ms"}</span></div>
     {affected.length>0&&<div className="flex gap-2 pt-1 text-xs text-amber-400"><CircleAlert className="size-4 shrink-0"/>{affected.length} auffällige Endpunkte</div>}
     <Separator/>
     <div className="space-y-2">{shown.map(key=><div key={key.id} className="flex items-center justify-between gap-3 text-xs">
      <span className="flex min-w-0 items-center gap-2"><span className="size-2 rounded-sm" style={{backgroundColor:color(key.id)}}/><span className="truncate">{key.label} #{key.id}</span></span>
      <span className="tabular-nums text-muted-foreground">{money(keyValues.get(key.id)||0,true)} <span className="ml-1 opacity-65">· {number(keyTotals.get(key.id)||0)}</span></span>
     </div>)}</div>
    </CardContent>
   </Card>
  </div>
  <Card className="gap-1">
   <CardHeader className="flex flex-row items-center justify-between gap-3">
    <CardTitle className="text-sm">Einzelne API-Anfragen</CardTitle>
    <CardAction className="text-xs text-muted-foreground">Neueste zuerst</CardAction>
   </CardHeader>
   <CardContent className="px-0!">
    <div className="overflow-x-auto">
     <Table className="min-w-[840px]">
      <TableHeader><TableRow>
       <TableHead className="pl-6">Zeit</TableHead><TableHead>API Key</TableHead><TableHead>Modell</TableHead>
       <TableHead>Status</TableHead><TableHead className="text-right">Dauer</TableHead>
       <TableHead className="text-right">Input</TableHead><TableHead className="text-right">Output</TableHead><TableHead className="pr-6 text-right">API-Wert</TableHead>
      </TableRow></TableHeader>
      <TableBody>{displayed.map(row=><TableRow key={row.id}>
       <TableCell className="pl-6 font-mono text-xs tabular-nums text-muted-foreground">{dateTime(row.created)}</TableCell>
       <TableCell><span className="flex items-center gap-2 text-xs"><span className="size-2 rounded-sm" style={{backgroundColor:color(row.key_id)}}/>{keyName(row.key_id)} #{row.key_id}</span></TableCell>
       <TableCell className="max-w-[210px] truncate font-mono text-xs">{row.profile}</TableCell>
       <TableCell className={"text-xs tabular-nums "+(row.status>=500?"text-rose-400":row.status===499?"text-amber-400":"text-muted-foreground")}>{row.status}</TableCell>
       <TableCell className="text-right text-xs tabular-nums">{row.ms===null?"—":number(row.ms)+" ms"}</TableCell>
       <TableCell className="text-right text-xs tabular-nums">{number(row.input_tokens)}</TableCell>
       <TableCell className="text-right text-xs tabular-nums">{number(row.output_tokens)}</TableCell>
       <TableCell className="pr-6 text-right text-xs tabular-nums">{row.upstream==="glm-5.4"&&row.status===200?"Preis offen":money(row.cost_usd||0,true)}</TableCell>
      </TableRow>)}</TableBody>
     </Table>
     {!displayed.length&&<div className="py-14 text-center text-sm text-muted-foreground">Keine Anfragen in diesem Zeitraum</div>}
    </div>
    <div className="flex justify-center border-t pt-3">
     {!expanded&&allRequests.length>12?<Button variant="ghost" size="sm" onClick={()=>void loadMore()}>Mehr anzeigen <ChevronDown className="size-4"/></Button>
      :expanded&&more?<Button variant="ghost" size="sm" disabled={pageBusy} onClick={()=>void loadMore()}>Weitere laden <ChevronDown className="size-4"/></Button>
      :expanded&&<Button variant="ghost" size="sm" onClick={()=>setExpanded(false)}>Weniger anzeigen <ChevronUp className="size-4"/></Button>}
    </div>
   </CardContent>
  </Card>
 </div>
}
