"use client"

import * as React from "react"
import { Database, Download, ShieldCheck, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle, CardAction } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Bar, BarChart, Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"

export type DatasetSummary={samples:number;encrypted_bytes:number;retention_days:number|null;retention_policy?:string;automatic_cleanup?:boolean;encrypted:boolean;opt_in_only:boolean;by_key:{key_id:number;samples:number}[];by_model?:{model_alias:string;samples:number}[];timeline?:{step_ms:number;first_bucket:number;last_bucket:number;rows:{bucket:number;key_id:number;samples:number}[]}}
export type DatasetKey={id:number;label:string;dataset_optin:boolean|number;dataset_capture_mode?:"request"|"automatic";active:boolean}
type Quality={total:number;eligible_steps:number;unique_candidates:number;today_candidates:number;today_samples:number;average_daily:number|null;average_daily_samples:number|null;average_days:number;days:{date:string;candidates:number;samples:number}[];updated_at:string}
type Props={data:DatasetSummary|null;keys:DatasetKey[];onRefresh:()=>Promise<void>;notice:(text:string)=>void}
export function DatasetPanel({data,keys,onRefresh,notice}:Props){
 const [enableKey,setEnableKey]=React.useState<DatasetKey|null>(null)
 const [autoKey,setAutoKey]=React.useState<DatasetKey|null>(null)
 const [deleteAll,setDeleteAll]=React.useState(false)
 const [working,setWorking]=React.useState(false)
 const [quality,setQuality]=React.useState<Quality|null>(null)
 const [qualityError,setQualityError]=React.useState(false)
 React.useEffect(()=>{
  let alive=true
  let busy=false
  const controller=new AbortController()
  const load=async()=>{
   if(busy||document.visibilityState==="hidden")return
   busy=true
   try{
    const response=await fetch("/admin-api/dataset/quality",{credentials:"same-origin",signal:controller.signal,cache:"no-store"})
    if(!response.ok)throw Error("Statistik nicht verfügbar")
    const result:Quality=await response.json()
    if(alive){setQuality(result);setQualityError(false)}
   }catch{if(alive)setQualityError(true)}
   finally{busy=false}
  }
  void load()
  const timer=setInterval(load,60000)
  return ()=>{alive=false;controller.abort();clearInterval(timer)}
 },[])
 const average=(n:number|null|undefined)=>n==null?"—":n.toLocaleString("de-DE",{maximumFractionDigits:1})
 const downloadCandidates=()=>{
  const link=document.createElement("a")
  link.href="/admin-api/dataset/export-candidates"
  link.download="training-candidates.jsonl"
  document.body.appendChild(link);link.click();link.remove()
  notice("Trainingskandidaten-Export gestartet")
 }
 const count=(n:number)=>new Intl.NumberFormat("de-DE").format(n||0)
 const seriesKeys=React.useMemo(()=>data?.by_key.filter(k=>k.samples>0)||[],[data])
 const colors=["#E4B65C","#D477A5","#7E9AD2","#74B89D","#B29ADE","#B1A17B"]
 const chartData=React.useMemo(()=>{
  if(!data?.timeline)return []
  const {first_bucket,last_bucket,step_ms,rows}=data.timeline
  const lookup=new Map<number,Record<string,number>>()
  for(const r of rows){
   if(!lookup.has(r.bucket))lookup.set(r.bucket,{})
   lookup.get(r.bucket)!["k"+r.key_id]=r.samples
  }
  const running=new Map<number,number>()
  return Array.from({length:Math.max(0,Math.min(120,last_bucket-first_bucket+1))},(_,i)=>{
   const bucket=first_bucket+i
   const current=lookup.get(bucket)||{}
   const point:Record<string,number>={time:bucket*step_ms}
   for(const key of data.by_key){
    const name="k"+key.key_id
    const next=(running.get(key.key_id)||0)+(current[name]||0)
    running.set(key.key_id,next)
    point[name]=next
   }
   return point
  })
 },[data])
 const byteCount=(v:number)=>v>=1048576?(v/1048576).toLocaleString("de-DE",{maximumFractionDigits:1})+" MB"
  :v>=1024?(v/1024).toLocaleString("de-DE",{maximumFractionDigits:1})+" KB":count(v)+" B"
 const keyLabel=(id:number)=>keys.find(k=>k.id===id)?.label||"Key #"+id
 const dateLabel=(ms:number)=>new Date(ms).toLocaleDateString("de-DE",{day:"2-digit",month:"2-digit"})
 const timeLabel=(ms:number)=>data?.timeline?.step_ms&&data.timeline.step_ms<86400000
  ?new Date(ms).toLocaleString("de-DE",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"})
  :dateLabel(ms)
 const update=async(key:DatasetKey,enable:boolean)=>{
  setWorking(true)
  try{
   const response=await fetch("/admin-api/keys/"+key.id,{
    method:"PATCH",credentials:"same-origin",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({dataset_optin:enable,dataset_consent_confirmed:enable})
   })
   if(!response.ok)throw Error("Nicht gespeichert")
   await onRefresh()
   notice(enable?"Freigabe aktiviert":"Freigabe deaktiviert")
  }catch(e){notice(e instanceof Error?e.message:"Fehler")}
  finally{setWorking(false);setEnableKey(null)}
 }
 const setAutomatic=async(key:DatasetKey,enable:boolean)=>{
  setWorking(true)
  try{
   const response=await fetch("/admin-api/keys/"+key.id,{
    method:"PATCH",credentials:"same-origin",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({dataset_capture_mode:enable?"automatic":"request",dataset_consent_confirmed:enable})
   })
   const result=await response.json().catch(()=>({}))
   if(!response.ok)throw Error(result?.error?.message||"Nicht gespeichert")
   await onRefresh()
   notice(enable?"Automatische Erfassung aktiviert":"Nur Erfassung mit Request-Header")
  }catch(e){notice(e instanceof Error?e.message:"Fehler")}
  finally{setWorking(false);setAutoKey(null)}
 }
 const download=()=>{
  const link=document.createElement("a")
  link.href="/admin-api/dataset/export"
  link.download="glm-dataset-"+new Date().toISOString().slice(0,10)+".jsonl"
  document.body.appendChild(link);link.click();link.remove()
  notice("Export gestartet")
 }
 const purge=async()=>{
  setWorking(true)
  try{
   const response=await fetch("/admin-api/dataset",{method:"DELETE",credentials:"same-origin"})
   if(!response.ok)throw Error("Löschen fehlgeschlagen")
   await onRefresh();notice("Datensatz gelöscht")
  }catch(e){notice(e instanceof Error?e.message:"Fehler")}
  finally{setWorking(false);setDeleteAll(false)}
 }
 return <div className="flex min-w-0 flex-col gap-4 lg:gap-5">
  <div className="grid min-w-0 gap-3 sm:grid-cols-3">
   <Card size="sm" className="min-h-[128px] justify-between">
    <CardHeader><CardTitle className="text-xs font-normal text-muted-foreground">Samples</CardTitle><CardAction><Database className="size-4 text-muted-foreground"/></CardAction></CardHeader>
    <CardContent className="font-heading text-[30px] font-semibold tracking-tight tabular-nums">{count(data?.samples||0)}</CardContent>
   </Card>
   <Card size="sm" className="min-h-[128px] justify-between">
    <CardHeader><CardTitle className="text-xs font-normal text-muted-foreground">Gespeicherte Daten</CardTitle><CardAction><ShieldCheck className="size-4 text-muted-foreground"/></CardAction></CardHeader>
    <CardContent className="font-heading text-[30px] font-semibold tracking-tight tabular-nums">{byteCount(data?.encrypted_bytes||0)}</CardContent>
   </Card>
   <Card size="sm" className="min-h-[128px] justify-between">
    <CardHeader><CardTitle className="text-xs font-normal text-muted-foreground">Aufbewahrung</CardTitle></CardHeader>
    <CardContent className="font-heading text-xl font-semibold tracking-tight">{data?.retention_days==null?"Unbegrenzt":String(data.retention_days)+" Tage"}</CardContent>
   </Card>
  </div>

  <div className="grid min-w-0 items-stretch gap-3 xl:grid-cols-[minmax(0,1.6fr)_minmax(360px,1fr)]">
   <Card className="min-w-0 gap-3">
    <CardHeader className="flex flex-row items-center justify-between gap-3">
     <CardTitle className="text-sm">Datensatz-Wachstum</CardTitle>
     <CardAction>
      <Button size="sm" variant="outline" disabled={!data?.samples||working} onClick={download}>
       <Download className="size-3.5"/> <span className="hidden sm:inline">JSONL exportieren</span><span className="sm:hidden">Export</span>
      </Button>
     </CardAction>
    </CardHeader>
    <CardContent className="min-w-0">
     {chartData.length>0&&data?.samples?<>
      <div className="h-[265px] w-full min-w-0 sm:h-[315px] 2xl:h-[345px]">
       <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={chartData} margin={{left:-12,right:10,top:10,bottom:0}}>
         <CartesianGrid vertical={false} stroke="var(--border)" opacity={0.35} strokeDasharray="2 7"/>
         <XAxis dataKey="time" type="number" scale="time" domain={["dataMin","dataMax"]} tickLine={false} axisLine={false} tickMargin={12} minTickGap={28} tick={{fontSize:10}} tickFormatter={v=>data?.timeline?.step_ms&&data.timeline.step_ms<86400000?new Date(v).toLocaleTimeString("de-DE",{hour:"2-digit",minute:"2-digit"}):dateLabel(v)}/>
         <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={36} tick={{fontSize:10}}/>
         <Tooltip cursor={{stroke:"rgba(255,255,255,0.16)",strokeDasharray:"3 4"}}
          content={({active,payload})=>active&&payload?.length?<div className="rounded-lg border border-border bg-[#1d1d1d] px-3 py-2 text-xs shadow-xl">
           <div className="mb-2 text-muted-foreground">{timeLabel(Number(payload[0].payload.time))}</div>
           {payload.filter(p=>Number(p.value)>0).map((entry,i)=><div key={i} className="flex items-center justify-between gap-5 py-0.5">
            <span className="text-muted-foreground">{keyLabel(Number(String(entry.dataKey).slice(1)))}</span>
            <span className="font-mono tabular-nums">{count(Number(entry.value))}</span>
           </div>)}
          </div>:null}/>
         {seriesKeys.map((key,i)=><Area key={key.key_id} type="stepAfter" dataKey={"k"+key.key_id}
          name={keyLabel(key.key_id)} stackId="samples" stroke={colors[i%colors.length]} fill={colors[i%colors.length]}
          fillOpacity={0.13} strokeWidth={1.7} dot={false} activeDot={{r:3}} isAnimationActive={false}/>)}
        </AreaChart>
       </ResponsiveContainer>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-2 border-t border-border/50 pt-3">
       {seriesKeys.map((key,i)=><div key={key.key_id} className="flex items-center gap-2 text-[11px] text-muted-foreground">
        <span className="size-2 rounded-[3px]" style={{backgroundColor:colors[i%colors.length]}}/>
        <span>{keyLabel(key.key_id)}</span><span className="font-mono tabular-nums text-foreground">{count(key.samples)}</span>
       </div>)}
      </div>
     </>:<div className="flex h-[300px] items-center justify-center text-sm text-muted-foreground">Keine Samples</div>}
    </CardContent>
   </Card>

   <Card className="min-w-0 gap-3">
    <CardHeader><CardTitle className="text-sm">Erfassung nach API-Key</CardTitle></CardHeader>
    <CardContent className="flex flex-col gap-2">
     {keys.map((key,i)=>{
      const samples=data?.by_key.find(x=>x.key_id===key.id)?.samples||0
      const share=data?.samples?Math.min(100,samples/data.samples*100):0
      return <div key={key.id} className="min-w-0 rounded-xl border border-border/55 bg-background/30 p-3.5">
       <div className="flex items-center justify-between gap-3">
        <span className="truncate text-[13px] font-medium">{key.label}</span>
        <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{count(samples)} Samples</span>
       </div>
       <div className="my-3 h-[4px] overflow-hidden rounded-full bg-white/6">
        <div className="h-full rounded-full" style={{width:share+"%",backgroundColor:colors[Math.max(0,seriesKeys.findIndex(k=>k.key_id===key.id))%colors.length]}}/>
       </div>
       <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex items-center gap-2"><span className="text-[11px] text-muted-foreground">Freigabe</span><Switch aria-label={"Datensatz-Freigabe für "+key.label} checked={Boolean(key.dataset_optin)} disabled={working||!key.active}
         onCheckedChange={checked=>checked?setEnableKey(key):void update(key,false)}/></div>
        <div className="flex items-center gap-2"><span className="text-[11px] text-muted-foreground">Automatisch</span><Switch aria-label={"Automatische Datensatzerfassung für "+key.label}
         checked={key.dataset_capture_mode==="automatic"} disabled={working||!key.active||!key.dataset_optin}
         onCheckedChange={checked=>checked?setAutoKey(key):void setAutomatic(key,false)}/></div>
       </div>
      </div>
     })}
     {!keys.length&&<div className="py-10 text-center text-xs text-muted-foreground">Keine API-Keys</div>}
    </CardContent>
   </Card>
  </div>

  <div className="grid min-w-0 items-stretch gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(320px,1fr)]">
   <Card className="min-w-0 gap-3">
    <CardHeader><CardTitle className="text-sm">Modelle im Datensatz</CardTitle></CardHeader>
    <CardContent className="space-y-4">
     {(data?.by_model||[]).slice(0,5).map((model,i)=><div key={model.model_alias} className="space-y-2">
      <div className="flex items-center justify-between gap-3 text-xs">
       <span className="truncate font-mono">{model.model_alias}</span>
       <span className="shrink-0 tabular-nums text-muted-foreground">{count(model.samples)}</span>
      </div>
      <div className="h-[5px] overflow-hidden rounded-full bg-white/6">
       <div className="h-full rounded-full bg-white/45" style={{width:(data?.samples?model.samples/data.samples*100:0)+"%"}}/>
      </div>
     </div>)}
     {!data?.by_model?.length&&<div className="py-4 text-sm text-muted-foreground">Keine Samples</div>}
    </CardContent>
   </Card>

   <Card className="min-w-0 justify-between gap-3">
    <CardHeader><CardTitle className="text-sm">Speicherung</CardTitle></CardHeader>
    <CardContent className="flex flex-col gap-4">
     <div className="flex items-center justify-between gap-3 text-xs">
      <span className="text-muted-foreground">Verschlüsselung</span><span>AES-256-GCM</span>
     </div>
     <div className="flex items-center justify-between gap-3 text-xs">
      <span className="text-muted-foreground">Automatische Löschung</span><span>Deaktiviert</span>
     </div>
     <p className="text-[11px] leading-relaxed text-muted-foreground">Die langfristige Aufbewahrung setzt die Zustimmung der betroffenen Nutzer voraus. Löschanforderungen bleiben möglich.</p>
     <div className="border-t border-border/60 pt-3">
      <Button variant="ghost" size="sm" className="px-0 text-muted-foreground hover:text-destructive" disabled={!data?.samples||working} onClick={()=>setDeleteAll(true)}>
       <Trash2 className="size-4"/> Datensatz löschen
      </Button>
     </div>
    </CardContent>
   </Card>
  </div>
  <Card className="min-w-0 gap-4">
   <CardHeader className="flex flex-row items-center justify-between gap-3">
    <CardTitle className="text-sm">Trainingsdaten</CardTitle>
    <CardAction><Button size="sm" variant="outline" disabled={!quality?.unique_candidates} onClick={downloadCandidates}><Download className="size-3.5"/> Kandidaten JSONL</Button></CardAction>
   </CardHeader>
   <CardContent className="space-y-5">
    {quality?<><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
     {[
      ["Neue Kandidaten / Tag",average(quality.average_daily),"Ø letzte "+quality.average_days+" volle Tage"],
      ["Neue Kandidaten heute",count(quality.today_candidates),"Seit 00:00 Uhr"],
      ["Unterschiedliche Kandidaten",count(quality.unique_candidates),"Gesamt, dedupliziert"],
      ["Roh-Samples / Tag",average(quality.average_daily_samples),"Ø letzte "+quality.average_days+" volle Tage"],
     ].map(([label,value,detail])=><div key={label} className="rounded-xl border border-border/55 p-3.5"><div className="text-xs text-muted-foreground">{label}</div><div className="mt-2 text-2xl font-semibold tabular-nums tracking-tight">{value}</div><div className="mt-1 text-[11px] text-muted-foreground">{detail}</div></div>)}
    </div>
    <div className="h-[210px] w-full min-w-0">
     <ResponsiveContainer width="100%" height="100%"><BarChart data={quality.days} margin={{left:-12,right:8,top:8,bottom:0}}>
      <CartesianGrid vertical={false} stroke="var(--border)" opacity={0.35} strokeDasharray="2 7"/>
      <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{fontSize:10}} minTickGap={22} tickFormatter={v=>String(v).slice(8,10)+"."+String(v).slice(5,7)}/>
      <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={36} tick={{fontSize:10}}/>
      <Tooltip cursor={{fill:"rgba(255,255,255,0.04)"}} content={({active,payload})=>active&&payload?.length?<div className="rounded-lg border border-border bg-[#1d1d1d] px-3 py-2 text-xs"><div className="mb-1 text-muted-foreground">{payload[0].payload.date}</div><div>{count(Number(payload[0].value))} neue Kandidaten</div><div className="text-muted-foreground">{count(payload[0].payload.samples)} Roh-Samples</div></div>:null}/>
      <Bar dataKey="candidates" fill="#74B89D" radius={[4,4,0,0]} isAnimationActive={false}/>
     </BarChart></ResponsiveContainer>
    </div>
    <p className="text-[11px] leading-relaxed text-muted-foreground">Ein Kandidat pro unterschiedlichem letzten Nutzer-Prompt mit strukturell gültiger Antwort oder Tool-Aufruf. Noch keine Prüfung des tatsächlichen Erfolgs oder vollständige Anonymisierung. Der Download enthält Gesprächskontext, Tools und markiertes Trainingsziel. Vor Training prüfen. Tagesgrenzen: Europe/Berlin; heute nicht im Durchschnitt. Stand: {new Date(quality.updated_at).toLocaleTimeString("de-DE",{hour:"2-digit",minute:"2-digit"})}.{qualityError?" Aktualisierung fehlgeschlagen.":""}</p>
    </>:<div className="py-6 text-sm text-muted-foreground">{qualityError?"Trainingsstatistik derzeit nicht verfügbar.":"Trainingsstatistik wird berechnet …"}</div>}
   </CardContent>
  </Card>
  <AlertDialog open={Boolean(enableKey)} onOpenChange={open=>{if(!open)setEnableKey(null)}}>
   <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Datenerfassung aktivieren?</AlertDialogTitle>
    <AlertDialogDescription>Die Freigabe allein speichert noch keine Gespräche: Dafür muss zusätzlich jede Anfrage den Header X-Dataset-Consent: true enthalten. Alternativ kannst du anschließend ausdrücklich die automatische Erfassung aktivieren. Alle tatsächlichen Nutzer müssen vorher informiert sein und zustimmen. Speicherung: verschlüsselt, ohne automatische Löschung oder festes Zeitlimit. Alle betroffenen Nutzer müssen ausdrücklich auch dieser längeren Aufbewahrung zustimmen. Einwilligungen können widerrufen werden.</AlertDialogDescription>
   </AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Abbrechen</AlertDialogCancel>
    <AlertDialogAction disabled={working} onClick={()=>{if(enableKey)void update(enableKey,true)}}>Freigabe bestätigen</AlertDialogAction>
   </AlertDialogFooter></AlertDialogContent>
  </AlertDialog>
  <AlertDialog open={Boolean(autoKey)} onOpenChange={open=>{if(!open)setAutoKey(null)}}>
   <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Alle Anfragen dieses API-Keys erfassen?</AlertDialogTitle>
    <AlertDialogDescription>Für „{autoKey?.label}“ werden künftig alle erfolgreichen API-Anfragen inklusive Nachrichten und Antworten aufgezeichnet, auch ohne X-Dataset-Consent-Header. Nur aktivieren, wenn alle Nutzer dieses Schlüssels informiert wurden und ausdrücklich zugestimmt haben. Die Daten werden verschlüsselt und ohne automatische Frist gespeichert. Dafür müssen alle Nutzer ausdrücklich auch dieser unbegrenzten Aufbewahrungsdauer zustimmen. Eine Löschung auf Anfrage bleibt möglich. Bereits vergangene Anfragen können nicht nachträglich erfasst werden.</AlertDialogDescription>
   </AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Abbrechen</AlertDialogCancel>
    <AlertDialogAction disabled={working} onClick={()=>{if(autoKey)void setAutomatic(autoKey,true)}}>Einwilligung bestätigt – aktivieren</AlertDialogAction>
   </AlertDialogFooter></AlertDialogContent>
  </AlertDialog>
  <AlertDialog open={deleteAll} onOpenChange={setDeleteAll}>
   <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Alle Samples löschen?</AlertDialogTitle>
    <AlertDialogDescription>Die verschlüsselten Datensätze werden dauerhaft aus der aktiven Datenbank gelöscht.</AlertDialogDescription>
   </AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Abbrechen</AlertDialogCancel><AlertDialogAction disabled={working} onClick={purge}>Löschen</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
  </AlertDialog>
 </div>
}
