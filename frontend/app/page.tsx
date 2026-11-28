"use client"

import * as React from "react"
import {
  Activity, ArrowDownRight, ArrowUpRight, BarChart3, Check, CheckCircle2,
  ChevronDown, Code2, Copy, Cpu, Ellipsis, KeyRound, Layers3, LoaderCircle,
  LogOut, Moon, Plus, RefreshCw, Save, Shield, Sun, Trash2, X, House, Database
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Card, CardHeader, CardTitle, CardContent, CardDescription, CardAction } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table"
import { Sidebar, SidebarProvider, SidebarInset, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarTrigger, useSidebar } from "@/components/ui/sidebar"
import { TooltipProvider, Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip"
import { StatusDashboard, type StatusData } from "@/components/status-dashboard"
import { UsageDashboard } from "@/components/usage-dashboard"
import { HomeDashboard } from "@/components/home-dashboard"
import { DatasetPanel, type DatasetSummary } from "@/components/dataset-panel"

type Profile={id:number;alias:string;upstream:string;prompt:string;enabled:boolean;reasoning:string;updated:number}
type ClientKey={id:number;label:string;prefix:string;active:boolean;dataset_optin:boolean|number;dataset_capture_mode:"request"|"automatic";created:number;last_used:number|null;requests:number;input_tokens:number;output_tokens:number}
type Stats={total:{requests:number;input_tokens:number;output_tokens:number};byDay:{day:number;requests:number;input_tokens:number;output_tokens:number}[];bySecond?:{second:number;requests:number;input_tokens:number;output_tokens:number}[];generated_at?:number;in_flight?:number;active_requests?:{profile:string;started:number;protocol:string}[];performance?:{requests:number;avg_ms:number|null;error_percent:number|null};byModel:{profile:string;requests:number;input_tokens:number;output_tokens:number}[];keys:ClientKey[]}
type Panel="home"|"models"|"keys"|"usage"|"status"|"dataset"
const number=(n:number)=>new Intl.NumberFormat("de-DE").format(n||0)
const date=(t:number|null)=>t?new Date(t).toLocaleDateString("de-DE",{day:"2-digit",month:"short",year:"numeric"}):"—"
const baseOptions=[{value:"glm-5.4",title:"GLM 5.4"},{value:"glm-5.3",title:"GLM 5.3"},{value:"glm-5.3-flash",title:"GLM 5.3 Flash"}]
const emptyStats:Stats={total:{requests:0,input_tokens:0,output_tokens:0},byDay:[],byModel:[],keys:[]}
const initial:Profile={id:0,alias:"glm-5.3-custom",upstream:"glm-5.3",prompt:"",enabled:true,reasoning:"max",updated:0}

async function request<T>(path:string,method="GET",payload?:unknown):Promise<T>{
  const res=await fetch("/admin-api/"+path,{
    method,
    credentials:"same-origin",
    cache:"no-store",
    headers:{"Content-Type":"application/json"},
    body:payload===undefined?undefined:JSON.stringify(payload)
  })
  const result=await res.json().catch(()=>({}))
  if(!res.ok)throw new Error(result?.error?.message||"Request failed")
  return result as T
}
function Metric({title,value,icon}:{title:string;value:string;icon:React.ReactNode}){
 return <Card size="sm" className="gap-4">
   <CardHeader><div className="flex items-center justify-between text-xs text-muted-foreground"><span>{title}</span>{icon}</div></CardHeader>
   <CardContent><div className="font-heading text-[27px] leading-none font-semibold tracking-tight tabular-nums">{value}</div></CardContent>
 </Card>
}
function ModelName({profile}:{profile:Profile}){
 const isFlash=profile.upstream.includes("flash")
 return <div className="flex min-w-0 items-center gap-3">
  <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground">
    {isFlash?<Activity className="size-4"/>:<Cpu className="size-4"/>}
  </div>
  <div className="min-w-0">
    <div className="truncate text-sm font-medium">{profile.alias}</div>
    <div className="truncate text-xs text-muted-foreground">{profile.upstream}</div>
  </div>
 </div>
}
function SidebarNavButton({onNavigate,...props}:Omit<React.ComponentProps<typeof SidebarMenuButton>,"onClick">&{onNavigate:()=>void}){
 const {isMobile,setOpenMobile}=useSidebar()
 return <SidebarMenuButton {...props} onClick={()=>{
  onNavigate()
  if(isMobile)setOpenMobile(false)
 }}/>
}
function App(){
 const [loading,setLoading]=React.useState(true)
 const [authorized,setAuthorized]=React.useState(false)
 const [password,setPassword]=React.useState("")
 const [logging,setLogging]=React.useState(false)
 const [panel,setPanel]=React.useState<Panel>("home")
 const [refreshTick,setRefreshTick]=React.useState(0)
 const [models,setModels]=React.useState<Profile[]>([])
 const [keys,setKeys]=React.useState<ClientKey[]>([])
 const [stats,setStats]=React.useState<Stats>(emptyStats)
 const [status,setStatus]=React.useState<StatusData|null>(null)
 const [dataset,setDataset]=React.useState<DatasetSummary|null>(null)
 const [selected,setSelected]=React.useState<number|null>(null)
 const [draft,setDraft]=React.useState<Profile|null>(null)
 const [creating,setCreating]=React.useState(false)
 const [saving,setSaving]=React.useState(false)
 const [createKey,setCreateKey]=React.useState(false)
 const [keyLabel,setKeyLabel]=React.useState("")
 const [newSecret,setNewSecret]=React.useState("")
 const [deleteModel,setDeleteModel]=React.useState(false)
 const [deleteKey,setDeleteKey]=React.useState<ClientKey|null>(null)
 const [busy,setBusy]=React.useState(false)
 const [notice,setNotice]=React.useState("")
 const noticeRef=React.useRef<ReturnType<typeof setTimeout>|null>(null)
 const toast=React.useCallback((txt:string)=>{
   setNotice(txt)
   if(noticeRef.current)clearTimeout(noticeRef.current)
   noticeRef.current=setTimeout(()=>setNotice(""),3500)
 },[])
 const reload=React.useCallback(async()=>{
   const [m,k,s,health,training]=await Promise.all([request<{profiles:Profile[]}>("profiles"),request<{keys:ClientKey[]}>("keys"),request<Stats>("stats"),request<StatusData>("status").catch(()=>null),request<DatasetSummary>("dataset").catch(()=>null)])
   setModels(m.profiles);setKeys(k.keys);setStats(s);setStatus(health);setDataset(training)
   return m.profiles
 },[])
 React.useEffect(()=>{
  let active=true
  request("session").then(async()=>{if(active){setAuthorized(true);await reload()}}).catch(()=>{if(active)setAuthorized(false)}).finally(()=>{if(active)setLoading(false)})
  return()=>{active=false}
 },[reload])
 React.useEffect(()=>{
  if(!creating){
   const found=models.find(m=>m.id===selected)
   if(found)setDraft({...found})
   else if(models.length){
     setSelected(models[0].id)
     setDraft({...models[0]})
   }
  }
 },[selected,models,creating])
 React.useEffect(()=>{
  if(!authorized)return
  let alive=true
  let usageBusy=false,statusBusy=false
  const usageTimer=setInterval(async()=>{
    if(usageBusy||document.visibilityState==="hidden"||panel==="home"||panel==="usage"||panel==="dataset")return
    usageBusy=true
    try{
      const data=await request<Stats>("stats")
      if(alive){setStats(data);setKeys(data.keys)}
    }catch{}finally{usageBusy=false}
  },1000)
  const statusTimer=setInterval(async()=>{
    if(statusBusy||document.visibilityState==="hidden")return
    statusBusy=true
    try{
      if(panel==="dataset"){const data=await request<DatasetSummary>("dataset");if(alive)setDataset(data)}
      else{const data=await request<StatusData>("status");if(alive)setStatus(data)}
    }catch{}finally{statusBusy=false}
  },5000)
  return()=>{alive=false;clearInterval(usageTimer);clearInterval(statusTimer)}
 },[authorized,panel])
 const refreshStatus=async()=>{
  try{await request("status/refresh","POST",{});const data=await request<StatusData>("status");setStatus(data)}
  catch{toast("Prüfung fehlgeschlagen")}
 }
 const refreshCurrent=()=>{
  if(panel==="status"){void refreshStatus();return}
  setRefreshTick(v=>v+1)
  if(panel==="models"||panel==="keys"||panel==="dataset"){
   void reload().catch(()=>toast("Aktualisierung fehlgeschlagen"))
  }
 }
 const login=async(event:React.FormEvent)=>{
  event.preventDefault();setLogging(true)
  try{await request("login","POST",{password});setPassword("");setAuthorized(true);await reload()}
  catch{toast("Anmeldung fehlgeschlagen")}
  finally{setLogging(false)}
 }
 const logout=async()=>{try{await request("logout","POST",{})}catch{}setAuthorized(false);setPassword("");setModels([]);setKeys([])}
 const select=(p:Profile)=>{setCreating(false);setSelected(p.id);setDraft({...p})}
 const add=()=>{setCreating(true);setSelected(null);setDraft({...initial,alias:"glm-5.3-custom"})}
 const duplicate=()=>{if(!draft)return;setCreating(true);setSelected(null);setDraft({...draft,id:0,alias:draft.alias+"-copy",enabled:true})}
 const save=async()=>{
  if(!draft)return
  setSaving(true)
  try{
   if(creating){
    const obj=await request<{id:number}>("profiles","POST",draft)
    setCreating(false);setSelected(obj.id)
   }else await request("profiles/"+draft.id,"PATCH",draft)
   await reload();toast("Gespeichert")
  }catch(e){toast(e instanceof Error?e.message:"Fehler")}finally{setSaving(false)}
 }
 const removeModel=async()=>{
  if(!draft||creating)return
  setSaving(true)
  try{await request("profiles/"+draft.id,"DELETE");setDeleteModel(false);setSelected(null);setDraft(null);await reload();toast("Profil gelöscht")}
  catch{toast("Löschen fehlgeschlagen")}finally{setSaving(false)}
 }
 const newKey=async()=>{
  if(!keyLabel.trim())return
  setBusy(true)
  try{
    const r=await request<{key:string}>("keys","POST",{label:keyLabel})
    setNewSecret(r.key);setKeyLabel("");await reload()
  }catch(e){toast(e instanceof Error?e.message:"Fehler")}finally{setBusy(false)}
 }
 const toggleKey=async(key:ClientKey)=>{
  try{await request("keys/"+key.id,"PATCH",{active:!key.active});await reload();toast("Aktualisiert")}
  catch{toast("Fehler")}
 }
 const deleteKeyPermanently=async()=>{
  if(!deleteKey)return
  setBusy(true)
  try{await request("keys/"+deleteKey.id,"DELETE");setDeleteKey(null);await reload();toast("API-Key endgültig gelöscht")}
  catch(e){toast(e instanceof Error?e.message:"Löschen fehlgeschlagen")}
  finally{setBusy(false)}
 }
 const copy=async(text:string)=>{
  try{await navigator.clipboard.writeText(text);toast("Kopiert")}catch{toast("Kopieren fehlgeschlagen")}
 }
 const activeCount=keys.filter(k=>k.active).length
 const isDirty=Boolean(draft&&(creating||JSON.stringify(draft)!==JSON.stringify(models.find(m=>m.id===draft.id))))
 const tabs:[Panel,string,React.ReactNode][]=[
  ["usage","Nutzung",<BarChart3 key="u" className="size-[18px]"/>],
  ["models","Modelle",<Layers3 key="m" className="size-[18px]"/>],
  ["keys","API-Keys",<KeyRound key="k" className="size-[18px]"/>],
  ["status","Status",<Activity key="s" className="size-[18px]"/>],
  ["dataset","Datensatz",<Database key="d" className="size-[18px]"/>]
 ]
 if(loading)return <div className="flex min-h-svh items-center justify-center bg-background"><LoaderCircle className="size-5 animate-spin text-muted-foreground"/></div>
 if(!authorized)return (
  <main className="relative flex min-h-svh items-center justify-center bg-background px-4">
   <form onSubmit={login} className="w-full max-w-[380px]">
    <div className="mb-9 text-center"><h1 className="font-heading text-2xl font-medium tracking-tight">GLM API</h1></div>
    <Card className="shadow-sm">
     <CardContent className="space-y-4">
      <div className="space-y-2"><Label htmlFor="password">Passwort</Label><Input id="password" type="password" placeholder="Passwort" autoFocus autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} className="w-full"/></div>
      <Button className="w-full" type="submit" disabled={logging||!password}>{logging?<LoaderCircle className="size-4 animate-spin"/>:"Anmelden"}<ArrowUpRight className="size-4"/></Button>
     </CardContent>
    </Card>
   </form>
   {notice&&<div className="fixed bottom-5 right-5 rounded-xl border bg-card px-4 py-2 text-sm shadow-lg">{notice}</div>}
  </main>
 )
 return <TooltipProvider><SidebarProvider
  defaultOpen={false} open={false} onOpenChange={()=>{}}
  className="bg-[#111111]"
  style={{"--sidebar-width":"3.5rem","--sidebar-width-icon":"3.5rem"} as React.CSSProperties}>
  <Sidebar collapsible="icon" variant="sidebar"
   className="border-r border-white/6 [&_[data-slot=sidebar-inner]]:bg-[#181818] [&_[data-slot=sidebar-container]]:shadow-none">
   <SidebarHeader className="shrink-0 px-2 pb-2 pt-3">
    <SidebarMenu><SidebarMenuItem>
     <SidebarNavButton
      tooltip="Home"
      onNavigate={()=>setPanel("home")}
      aria-label="Home"
      aria-current={panel==="home"?"page":undefined}
      isActive={panel==="home"}
      className="h-10 rounded-xl px-3 text-[13px] font-medium text-[#AAAAAA] transition-colors
       group-data-[collapsible=icon]:size-10! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0!
       group-data-[collapsible=icon]:rounded-full! hover:bg-white/8 hover:text-white
       aria-[current=page]:bg-white aria-[current=page]:text-[#111111] aria-[current=page]:hover:bg-white/90
       focus-visible:ring-2 focus-visible:ring-white/45"
     ><House className="size-[18px]"/><span className="md:hidden">Home</span></SidebarNavButton>
    </SidebarMenuItem></SidebarMenu>
   </SidebarHeader>
   <SidebarContent className="min-h-0 flex-1 px-2 pt-1">
    <SidebarGroup className="p-0"><SidebarGroupContent>
     <SidebarMenu className="gap-1">
      {tabs.map(([id,label,icon])=><SidebarMenuItem key={id}>
       <SidebarNavButton
        tooltip={label}
        onNavigate={()=>setPanel(id)}
        aria-label={label}
        aria-current={panel===id?"page":undefined}
        isActive={panel===id}
        className="h-10 rounded-xl px-3 text-[13px] font-normal text-[#999999] transition-colors
         group-data-[collapsible=icon]:size-10! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0!
         hover:bg-white/8 hover:text-white
         aria-[current=page]:bg-white/12 aria-[current=page]:font-medium aria-[current=page]:text-white
         focus-visible:ring-2 focus-visible:ring-white/45"
       >{icon}<span className="md:hidden">{label}</span></SidebarNavButton>
      </SidebarMenuItem>)}
     </SidebarMenu>
    </SidebarGroupContent></SidebarGroup>
   </SidebarContent>
   <SidebarFooter className="shrink-0 px-2 pb-3 pt-2">
    <div className="mx-1 mb-2 h-px bg-white/10"/>
    <SidebarMenu><SidebarMenuItem>
     <SidebarMenuButton
      onClick={logout}
      tooltip="Abmelden"
      aria-label="Abmelden"
      className="h-10 rounded-xl px-3 text-[13px] text-[#999999] transition-colors
       group-data-[collapsible=icon]:size-10! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0!
       hover:bg-white/8 hover:text-white focus-visible:ring-2 focus-visible:ring-white/45"
     ><LogOut className="size-[18px]"/><span className="md:hidden">Abmelden</span></SidebarMenuButton>
    </SidebarMenuItem></SidebarMenu>
   </SidebarFooter>
  </Sidebar>
  <SidebarInset className="min-h-svh min-w-0 bg-[#111111]">
   <main className="mx-auto flex w-full max-w-[2100px] min-w-0 flex-1 flex-col gap-5 px-5 pb-12 pt-6 sm:px-7 xl:px-10 2xl:px-12 2xl:pt-8">
    <div className="flex min-h-8 items-center gap-3">
     <SidebarTrigger aria-label="Navigation öffnen" className="shrink-0 text-muted-foreground hover:text-foreground md:hidden"/>
     <h1 className="min-w-0 truncate font-heading text-[17px] font-semibold tracking-tight">
      {panel==="models"?"Modelle":panel==="keys"?"API-Keys":panel==="status"?"Status":panel==="dataset"?"Datensatz":panel==="usage"?"Nutzung":"Home"}
     </h1>
     <Button variant="ghost" size="sm" aria-label="Aktualisieren" onClick={refreshCurrent}
       className="ml-auto h-8 gap-2 text-muted-foreground hover:text-foreground">
       <RefreshCw className="size-3.5"/><span className="hidden sm:inline">Aktualisieren</span>
     </Button>
    </div>
    {panel==="home"&&<HomeDashboard status={status} refreshTick={refreshTick}
      activeModels={models.filter(m=>m.enabled).length} activeKeys={keys.filter(k=>k.active).length}
      onUsage={()=>setPanel("usage")} onKeys={()=>setPanel("keys")} onStatus={()=>setPanel("status")}/>}
    {panel==="usage"&&<UsageDashboard stats={stats} models={models} status={status} refreshTick={refreshTick} onStatus={()=>setPanel("status")}/>}
    {panel==="status"&&<StatusDashboard data={status} onRefresh={refreshStatus}/>}
    {panel==="dataset"&&<DatasetPanel data={dataset} keys={keys} onRefresh={async()=>{await reload()}} notice={toast}/>}
    {panel==="models"&&<>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <span className="text-xs text-muted-foreground">{models.length} Profile</span>
        <Button size="sm" onClick={add}><Plus className="size-4"/> Neues Profil</Button>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {models.map(m=><button type="button" key={m.id} onClick={()=>select(m)} className={"group rounded-2xl border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring "+(!creating&&selected===m.id?"border-foreground/30 bg-card ring-1 ring-foreground/10":"border-border bg-card/60 hover:bg-muted/40")}>
          <div className="flex items-start justify-between">
            <span className="flex size-9 items-center justify-center rounded-xl bg-muted text-foreground">{m.upstream.includes("flash")?<Activity className="size-4"/>:<Cpu className="size-4"/>}</span>
            <Badge variant={m.enabled?"secondary":"outline"} className="text-[10px]">{m.enabled?"Aktiv":"Inaktiv"}</Badge>
          </div>
          <div className="mt-5 truncate font-mono text-[12px] font-medium tracking-tight">{m.alias}</div>
          <div className="mt-1.5 text-xs text-muted-foreground">{baseOptions.find(opt=>opt.value===m.upstream)?.title??m.upstream}</div>
        </button>)}
      </div>
      <Card className="min-w-0 flex-1">
        {draft?<><CardHeader className="gap-1 border-b pb-5!">
          <CardTitle className="text-lg">{creating?"Neues Profil":draft.alias}</CardTitle>
          <CardDescription>{creating?"Neues Modell":draft.upstream}</CardDescription>
          <CardAction className="flex items-center gap-2">
           {!creating&&<Button variant="outline" size="sm" onClick={duplicate}><Copy className="size-4"/> <span className="hidden sm:inline">Duplizieren</span></Button>}
           <Button size="sm" onClick={save} disabled={saving||!isDirty}>{saving?<LoaderCircle className="size-4 animate-spin"/>:<Save className="size-4"/>} Speichern</Button>
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-7">
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
            <div className="space-y-2 xl:col-span-2"><Label htmlFor="model-id">Model ID</Label><Input id="model-id" value={draft.alias} onChange={e=>setDraft({...draft,alias:e.target.value})} spellCheck={false} className="font-mono text-xs"/></div>
            <div className="space-y-2"><Label>Basis-Modell</Label>
              <Select value={draft.upstream} onValueChange={v=>{if(v)setDraft({...draft,upstream:String(v)})}}><SelectTrigger className="w-full"><SelectValue/></SelectTrigger><SelectContent>{baseOptions.map(opt=><SelectItem key={opt.value} value={opt.value}>{opt.title}</SelectItem>)}</SelectContent></Select>
            </div>
            <div className="space-y-2"><Label>Reasoning</Label>
              <Select value={draft.reasoning} onValueChange={v=>{if(v)setDraft({...draft,reasoning:String(v)})}}><SelectTrigger className="w-full"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="none">Provider-Default (Max)</SelectItem><SelectItem value="low">Low</SelectItem><SelectItem value="medium">Medium (Legacy → High)</SelectItem><SelectItem value="high">High</SelectItem><SelectItem value="max">Max</SelectItem></SelectContent></Select>
            </div>
          </div>
          <Separator/>
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor="prompt" className="text-sm font-medium">System Prompt</Label>
              <div className="flex items-center gap-3"><span className="text-xs tabular-nums text-muted-foreground">{number(draft.prompt.length)} Zeichen</span><Button size="icon-xs" variant="ghost" title="Prompt leeren" onClick={()=>setDraft({...draft,prompt:""})}><X className="size-3.5"/></Button></div>
            </div>
            <Textarea id="prompt" value={draft.prompt} onChange={e=>setDraft({...draft,prompt:e.target.value})} spellCheck={false} placeholder="System Prompt" className="min-h-[280px] resize-y rounded-xl bg-muted/15 px-4 py-4 font-mono text-[12px] leading-[1.8] md:min-h-[350px]"/>
          </div>
          <div className="flex items-center justify-between border-t pt-5">
             <div className="flex items-center gap-3"><Switch id="active" checked={draft.enabled} onCheckedChange={checked=>setDraft({...draft,enabled:checked})}/><Label htmlFor="active">Aktiv</Label></div>
             {!creating&&<Button variant="ghost" className="text-muted-foreground hover:text-destructive" size="sm" onClick={()=>setDeleteModel(true)}><Trash2 className="size-4"/> Löschen</Button>}
          </div>
        </CardContent></>:<CardContent className="py-16 text-center text-muted-foreground">Profil auswählen</CardContent>}
      </Card>
    </>}
    {panel==="keys"&&<>
      <div className="flex flex-wrap items-center justify-between gap-4"><span className="text-xs text-muted-foreground">{activeCount} aktiv</span><Button size="sm" onClick={()=>{setCreateKey(true);setNewSecret("")}}><Plus className="size-4"/> Neuer Key</Button></div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Metric title="API Keys" value={number(keys.length)} icon={<KeyRound className="size-4"/>}/>
        <Metric title="Aktive Keys" value={number(activeCount)} icon={<CheckCircle2 className="size-4"/>}/>
        <Metric title="Anfragen" value={number(stats.total.requests)} icon={<Activity className="size-4"/>}/>
      </div>
      <Card className="min-w-0">
       <CardHeader><CardTitle>API Keys</CardTitle><CardAction><Badge variant="outline">{keys.length}</Badge></CardAction></CardHeader>
       <CardContent className="overflow-x-auto px-0!">
        <Table className="min-w-[740px]">
          <TableHeader><TableRow><TableHead className="pl-6">Name</TableHead><TableHead>Key</TableHead><TableHead className="text-right">Anfragen</TableHead><TableHead className="text-right">Input</TableHead><TableHead className="text-right">Output</TableHead><TableHead>Zuletzt</TableHead><TableHead>Status</TableHead><TableHead className="pr-6 text-right">Aktion</TableHead></TableRow></TableHeader>
          <TableBody>{keys.map(k=><TableRow key={k.id}>
            <TableCell className="pl-6 font-medium">{k.label}</TableCell>
            <TableCell className="font-mono text-xs text-muted-foreground">{k.prefix}••••••</TableCell>
            <TableCell className="text-right tabular-nums">{number(k.requests)}</TableCell>
            <TableCell className="text-right tabular-nums">{number(k.input_tokens)}</TableCell>
            <TableCell className="text-right tabular-nums">{number(k.output_tokens)}</TableCell>
            <TableCell className="whitespace-nowrap text-muted-foreground">{date(k.last_used)}</TableCell>
            <TableCell><Badge variant={k.active?"secondary":"outline"}>{k.active?"Aktiv":"Gesperrt"}</Badge></TableCell>
            <TableCell className="pr-6 text-right"><div className="flex justify-end gap-1"><Button variant="ghost" size="sm" onClick={()=>toggleKey(k)}>{k.active?"Sperren":"Aktivieren"}</Button><Button variant="ghost" size="icon-sm" title="API-Key vollständig löschen" aria-label={"API-Key "+k.label+" löschen"} onClick={()=>setDeleteKey(k)}><Trash2 className="size-4"/></Button></div></TableCell>
          </TableRow>)}</TableBody>
        </Table>
       </CardContent>
      </Card>
    </>}
   </main>
  </SidebarInset>
 </SidebarProvider>
 <Dialog open={createKey} onOpenChange={open=>{setCreateKey(open);if(!open){setNewSecret("");setKeyLabel("")}}}>
  <DialogContent><DialogHeader><DialogTitle>{newSecret?"API Key":"Neuer API Key"}</DialogTitle></DialogHeader>
    {newSecret?<div className="space-y-4"><div className="break-all rounded-xl border bg-muted/40 p-4 font-mono text-xs leading-6">{newSecret}</div><Button className="w-full" onClick={()=>copy(newSecret)}><Copy className="size-4"/> Kopieren</Button></div>
    :<div className="space-y-2"><Label htmlFor="key-name">Name</Label><Input id="key-name" placeholder="z. B. Laptop" autoFocus value={keyLabel} onChange={e=>setKeyLabel(e.target.value)} onKeyDown={e=>{if(e.key==="Enter")newKey()}}/></div>}
    <DialogFooter>{!newSecret&&<Button onClick={newKey} disabled={busy||!keyLabel.trim()}>{busy?<LoaderCircle className="size-4 animate-spin"/>:<Plus className="size-4"/>} Erstellen</Button>}{newSecret&&<Button variant="outline" onClick={()=>setCreateKey(false)}>Fertig</Button>}</DialogFooter>
  </DialogContent>
 </Dialog>
 <AlertDialog open={deleteModel} onOpenChange={setDeleteModel}>
   <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Profil löschen?</AlertDialogTitle><AlertDialogDescription>{draft?.alias}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Abbrechen</AlertDialogCancel><AlertDialogAction onClick={removeModel}>Löschen</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
 </AlertDialog>
 <AlertDialog open={Boolean(deleteKey)} onOpenChange={open=>{if(!open)setDeleteKey(null)}}>
   <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>API-Key endgültig löschen?</AlertDialogTitle><AlertDialogDescription>„{deleteKey?.label}“ (#{deleteKey?.id}) wird aus der Key-Verwaltung entfernt und funktioniert anschließend nicht mehr. Erfasste Gesprächssamples dieses Keys werden gelöscht; anonymisierte Nutzungsstatistiken bleiben erhalten. Zum vorübergehenden Sperren bitte stattdessen „Sperren“ verwenden.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Abbrechen</AlertDialogCancel><AlertDialogAction disabled={busy} onClick={deleteKeyPermanently}>Endgültig löschen</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
 </AlertDialog>
 {notice&&<div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-xl border bg-card px-4 py-3 text-sm text-foreground shadow-lg"><Check className="size-4"/>{notice}</div>}
 </TooltipProvider>
}
export default App
