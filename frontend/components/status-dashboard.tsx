"use client"

import * as React from "react"
import { AlertCircle, ArrowUpRight, Check, ChevronRight, Clock3, Globe2, RefreshCw, Search, ShieldAlert, WifiOff } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle, CardAction } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"

export type StatusLevel = "up"|"protected"|"warning"|"down"|"pending"
export type ServiceCheck = {
 hostname:string;url:string;label:string;path:string;method:string;group:string;expected_code:number;level:StatusLevel;latency_ms:number|null;
 http_code:number|null;detail:string;checked:number|null;uptime_24h:number|null;avg_ms:number|null;
 history:{at:number;level:StatusLevel;ms:number|null}[]
}
export type StatusData = {
 summary:{total:number;up:number;warning:number;down:number;pending:number;avg_latency_ms:number|null;checks_running:boolean;last_run:number|null;next_run:number}
 services:ServiceCheck[]
 incidents:{hostname:string;started:number;ended:number|null;detail:string}[]
}
const stateText:Record<StatusLevel,string>={up:"Erreichbar",protected:"Geschützt",warning:"Prüfen",down:"Störung",pending:"Wird geprüft"}
const stateClass:Record<StatusLevel,string>={
 up:"bg-emerald-400",protected:"bg-slate-400",warning:"bg-amber-400",down:"bg-rose-400",pending:"bg-zinc-500"
}
const num=(n:number)=>new Intl.NumberFormat("de-DE").format(n)
const stamp=(x:number|null)=>x?new Date(x).toLocaleString("de-DE",{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"}):"—"

export function StatusDashboard({data,onRefresh}:{data:StatusData|null;onRefresh:()=>void}){
 const [search,setSearch]=React.useState("")
 const [filter,setFilter]=React.useState<"all"|"affected">("all")
 const [selected,setSelected]=React.useState<string|null>(null)
 const services=React.useMemo(()=>data?.services||[],[data])
 const sorted=React.useMemo(()=>[...services].sort((a,b)=>{
  const priority:{[K in StatusLevel]:number}={down:0,warning:1,pending:2,protected:3,up:4}
  return priority[a.level]-priority[b.level]||a.hostname.localeCompare(b.hostname)
 }),[services])
 const visible=sorted.filter(x=>(filter==="all"||x.level==="down"||x.level==="warning")&&(x.label+" "+x.path+" "+x.group).toLowerCase().includes(search.toLowerCase()))
 const current=services.find(x=>x.hostname===selected)||sorted[0]
 const total=data?.summary.total||0
 const failures=(data?.summary.down||0)+(data?.summary.warning||0)
 
 return <div className="flex flex-col gap-6">
  <div className="grid gap-3 sm:grid-cols-3">
   <Card size="sm" className="gap-4"><CardHeader><span className="text-xs text-muted-foreground">Endpunkte</span><CardAction><Globe2 className="size-4 text-muted-foreground"/></CardAction></CardHeader><CardContent className="font-heading text-[27px] font-semibold tabular-nums">{num(total)}</CardContent></Card>
   <Card size="sm" className="gap-4"><CardHeader><span className="text-xs text-muted-foreground">Nicht erreichbar</span><CardAction><WifiOff className="size-4 text-muted-foreground"/></CardAction></CardHeader><CardContent className="font-heading text-[27px] font-semibold tabular-nums">{num(data?.summary.down||0)}</CardContent></Card>
   <Card size="sm" className="gap-4"><CardHeader><span className="text-xs text-muted-foreground">Externer HTTP-Roundtrip</span><CardAction><Clock3 className="size-4 text-muted-foreground"/></CardAction></CardHeader><CardContent className="font-heading text-[27px] font-semibold tabular-nums">{data?.summary.avg_latency_ms===null||!data? "—":num(data.summary.avg_latency_ms)+" ms"}</CardContent></Card>
  </div>
  {failures>0&&<div className="flex items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-400/5 px-4 py-3.5">
    <span className="size-2.5 rounded-full bg-amber-400"/>
    <span className="flex-1 text-sm font-medium">{num(data?.summary.down||0)+" Ausfälle · "+num(data?.summary.warning||0)+" Hinweise"}</span>
    <span className="text-xs text-muted-foreground">{stamp(data?.summary.last_run||null)}</span>
  </div>}
  <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(325px,0.85fr)]">
   <Card className="min-w-0 gap-0">
    <CardHeader className="flex flex-col gap-3 border-b pb-4! sm:flex-row sm:items-center">
      <CardTitle className="shrink-0 text-sm">Endpunkte</CardTitle>
      <div className="flex w-full flex-1 items-center justify-end gap-2">
        <div className="relative max-w-64 flex-1"><Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"/><Input value={search} onChange={e=>setSearch(e.target.value)} className="w-full pl-9 text-xs" placeholder="URL suchen"/></div>
        <Button variant={filter==="affected"?"secondary":"ghost"} size="sm" onClick={()=>setFilter(filter==="all"?"affected":"all")}>Störungen {failures>0&&<span className="tabular-nums">{failures}</span>}</Button>
      </div>
    </CardHeader>
    <CardContent className="p-0!">
      <div className="max-h-[680px] overflow-y-auto">
        {visible.map(x=><button key={x.hostname} onClick={()=>setSelected(x.hostname)} className={"flex w-full items-center gap-4 border-b px-5 py-3.5 text-left transition-colors last:border-b-0 hover:bg-muted/40 "+(current?.hostname===x.hostname?"bg-muted/30":"")}>
          <span className={"size-1.5 shrink-0 rounded-full "+stateClass[x.level]}/>
          <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium">{x.method} {x.path}</span><span className="mt-0.5 block text-[11px] text-muted-foreground">{x.label} · {x.http_code?"HTTP "+x.http_code+" · ":""}{stateText[x.level]}</span></span>
          <div className="hidden min-w-[100px] flex-1 justify-end gap-[3px] md:flex">{(x.history.length?x.history:Array.from({length:24},()=>({level:"pending" as StatusLevel}))).slice(-24).map((h,i)=><span title={h.level} key={i} className={"h-5 flex-1 max-w-[4px] rounded-[2px] "+(h.level==="down"?"bg-rose-500/80":h.level==="warning"?"bg-amber-500/80":h.level==="pending"?"bg-muted":"bg-emerald-500/60")}/>)}</div>
          <span className="w-[63px] text-right font-mono text-xs tabular-nums text-muted-foreground">{x.latency_ms===null?"—":x.latency_ms+" ms"}</span>
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/70"/>
        </button>)}
        {visible.length===0&&<p className="py-16 text-center text-sm text-muted-foreground">Keine Treffer</p>}
      </div>
    </CardContent>
   </Card>
   <div className="flex min-w-0 flex-col gap-4">
    <Card className="min-w-0">
      <CardHeader className="gap-1">
        <CardTitle className="truncate font-mono text-xs">{current?current.method+" "+current.path:"Endpunkt"}</CardTitle>
        <CardAction>{current&&<a title="Website öffnen" href={current.url} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground"><ArrowUpRight className="size-4"/></a>}</CardAction>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex items-center gap-2 text-sm"><span className={"size-2 rounded-full "+stateClass[current?.level||"pending"]}/>{current?stateText[current.level]:"Keine Daten"}{current?.detail&&<span className="ml-auto text-xs text-muted-foreground">{current.detail}</span>}</div>
        <Separator/>
        <div className="grid grid-cols-2 gap-4 text-sm">
          <div><div className="text-xs text-muted-foreground">HTTP-Roundtrip</div><div className="mt-1 font-medium tabular-nums">{current?.latency_ms===null||!current?"—":current.latency_ms+" ms"}</div></div>
          <div><div className="text-xs text-muted-foreground">24h Verfügbarkeit</div><div className="mt-1 font-medium tabular-nums">{current?.uptime_24h===null||!current?"—":current.uptime_24h.toLocaleString("de-DE",{maximumFractionDigits:2})+" %"}</div></div>
        </div>
        <div>
         <div className="mb-3 flex items-center justify-between text-xs"><span className="text-muted-foreground">Verlauf</span><span className="text-muted-foreground">Letzte 48 Messungen</span></div>
         <div className="flex h-12 items-end gap-[3px]">{(current?.history||[]).map((h,i)=><div key={i} title={stamp(h.at)+" · "+h.level+" · "+(h.ms||"—")+" ms"} className={"min-w-0 flex-1 rounded-[3px] "+(h.level==="down"?"bg-rose-400/80":h.level==="warning"?"bg-amber-400/80":h.level==="protected"?"bg-slate-400/70":"bg-emerald-400/70")} style={{height:"100%"}}/>)}{!current?.history.length&&<div className="h-full w-full rounded-md bg-muted"/>}</div>
        </div>
        <Separator/>
        <div className="flex items-center justify-between text-xs"><span className="text-muted-foreground">Letzte Prüfung</span><span className="tabular-nums">{stamp(current?.checked||null)}</span></div>
      </CardContent>
    </Card>
    {Boolean(data?.incidents.length)&&<Card className="gap-3"><CardHeader><CardTitle className="text-sm">Incidents</CardTitle><CardAction className="text-xs text-muted-foreground">14 Tage</CardAction></CardHeader><CardContent className="space-y-4">
      {data?.incidents.length?data.incidents.slice(0,7).map((incident,i)=><div key={i} className="flex gap-3">
        <span className={"mt-1 size-2 shrink-0 rounded-full "+(incident.ended?"bg-muted-foreground":"bg-rose-400")}/>
        <div className="min-w-0 flex-1"><div className="truncate text-xs font-medium">{services.find(x=>x.hostname===incident.hostname)?.label||incident.hostname}</div><div className="mt-1 text-[11px] text-muted-foreground">{stamp(incident.started)} · {incident.ended?"Behoben":"Aktiv"}</div></div>
      </div>):null}
    </CardContent></Card>}
   </div>
  </div>
 </div>
}
