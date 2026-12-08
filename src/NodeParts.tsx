import React,{useEffect,useMemo,useState} from 'react';
import {createPortal} from 'react-dom';
import {X,SlidersHorizontal,Dices,RotateCcw,Search} from 'lucide-react';
import {NumberInput} from './GenerationControls';
import {activeStatuses} from './canvas.mjs';

/** Runs of one node, newest first. */
export function nodeRuns(ctx:any,id:string){
  return ctx.runs.filter((r:any)=>r.node_id===id).sort((a:any,b:any)=>b.created_at-a.created_at);
}
export const isActive=(run:any)=>!!run&&activeStatuses.includes(run.status);

/** Registry fields use `group`; older entries used `advanced: true`. */
export const groupOf=(f:any)=>f.group||(f.advanced?'advanced':'basic');
export const MEDIA_TYPES=['text','image','audio','video'];

export function visibleField(f:any,values:any,fields:any[]){
  if(!f.show_when)return true;
  return Object.entries(f.show_when).every(([k,v])=>(values?.[k]??fields.find((x:any)=>x.key===k)?.default)===v);
}

/** One scalar parameter. Defaults show as placeholders; an empty box falls back to the default. */
export function FieldInput({field:f,value,onChange,listId}:any){
  const current=value??f.default;
  if(f.type==='seed')return <SeedInput value={value??f.default??-1} onChange={onChange}/>;
  if(f.type==='boolean')return <label className="toggle"><input type="checkbox" aria-label={f.label} checked={current===true||current==='true'} onChange={e=>onChange(e.target.checked)}/><span/></label>;
  if(f.type==='select')return <select aria-label={f.label} value={current} onChange={e=>onChange(e.target.value)}>{f.options.map((o:string)=><option key={o} value={o}>{f.option_labels?.[o]||o}</option>)}</select>;
  if(f.type==='integer'||f.type==='number')return <NumberInput aria-label={f.label} value={current} min={f.min??-1e12} max={f.max??1e12} step={f.step??(f.type==='integer'?1:0.01)} onValueChange={onChange}/>;
  const suggestions=Array.isArray(f.suggestions)?f.suggestions:f.suggestions?Object.keys(f.suggestions):null;
  return <><input aria-label={f.label} list={suggestions?listId:undefined} value={value??''} placeholder={String(f.default??'')} onChange={e=>onChange(e.target.value===''&&f.default!==undefined&&!f.optional?undefined:e.target.value)}/>{suggestions&&<datalist id={listId}>{suggestions.map((s:string)=><option key={s} value={s}>{!Array.isArray(f.suggestions)?f.suggestions[s]:undefined}</option>)}</datalist>}</>;
}

export function SeedInput({value,onChange}:any){
  const random=Number(value)<0;
  return <span className="seed-input"><input aria-label="Seed" inputMode="numeric" value={random?'':String(value)} placeholder="隨機" onChange={e=>{const t=e.target.value.trim();if(t==='')onChange(-1);else if(/^[0-9]{1,18}$/.test(t))onChange(Number(t));}}/><button type="button" title={random?'固定為新的隨機值':'改回每次隨機'} onClick={()=>onChange(random?Math.floor(Math.random()*2**31):-1)}><Dices size={14}/></button></span>;
}

/** A compact two-column grid of labelled parameters. */
export function FieldGrid({fields,values,onChange,idPrefix,allFields}:any){
  return <div className="field-grid">{fields.filter((f:any)=>visibleField(f,values,allFields||fields)).map((f:any)=>{
    const changed=values?.[f.key]!==undefined&&values[f.key]!==f.default;
    return <label key={f.key} className={'field'+(f.type==='boolean'?' field-toggle':'')+(changed?' changed':'')} title={f.label}><span>{f.label}</span><FieldInput field={f} value={values?.[f.key]} listId={idPrefix+'-'+f.key} onChange={(v:any)=>onChange(f.key,v)}/></label>;
  })}</div>;
}

/** Every remaining template input, searchable and grouped by node. */
export function ExpertFields({fields,values,onChange,idPrefix}:any){
  const [query,setQuery]=useState('');
  const q=query.trim().toLowerCase();
  const shown=fields.filter((f:any)=>!q||(f.label+' '+(f.node_label||'')).toLowerCase().includes(q));
  const groups=useMemo(()=>{const map=new Map<string,any[]>();for(const f of shown){const k=f.node_label||'其他';map.set(k,[...(map.get(k)||[]),f]);}return [...map.entries()];},[shown]);
  if(!fields.length)return <p className="empty-note">沒有其他參數。</p>;
  return <div className="expert-fields">
    <label className="search-field"><Search size={14}/><input placeholder="搜尋參數或節點" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    {groups.map(([name,items])=>{const changed=items.filter(f=>values?.[f.key]!==undefined).length;
      return <details key={name} open={!!q||changed>0}><summary>{name}{changed>0&&<em>{changed}</em>}</summary>
        <FieldGrid fields={items} values={values} idPrefix={idPrefix} onChange={onChange}/></details>;})}
  </div>;
}

/** Right-side parameter panel, rendered outside the zoomed canvas so nodes never grow. */
export function ParamDrawer({open,title,subtitle,onClose,tabs,tab,onTab,onReset,children}:any){
  useEffect(()=>{if(!open)return;const key=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[open,onClose]);
  if(!open)return null;
  return createPortal(<aside className="param-drawer nodrag nowheel" role="dialog" aria-label={title+' 參數'} onWheel={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()}>
    <header><div><h3>{title}</h3>{subtitle&&<small>{subtitle}</small>}</div>{onReset&&<button title="還原預設" aria-label="還原預設" onClick={onReset}><RotateCcw size={15}/></button>}<button title="關閉" aria-label="關閉參數" onClick={onClose}><X size={16}/></button></header>
    {tabs&&tabs.length>1&&<nav>{tabs.map((t:any)=><button key={t.id} className={tab===t.id?'active':''} onClick={()=>onTab(t.id)}>{t.label}{t.count?<em>{t.count}</em>:null}</button>)}</nav>}
    <div className="param-drawer-body">{children}</div>
  </aside>,document.body);
}

export function ParamsButton({onClick,count}:any){
  return <button className="params-button" onClick={onClick} title="參數"><SlidersHorizontal size={14}/>參數{count?<em>{count}</em>:null}</button>;
}

/** Latest run status line. */
export function RunStatus({run,Usage,extra}:any){
  if(!run)return null;
  return <div className={'run-line '+run.status}><span>{run.stage}{run.progress!=null?' · '+run.progress+'%':''}{extra}</span><Usage run={run}/>{run.error&&<p className="error-message">{run.error}</p>}</div>;
}

/** Collapsible run history with the same actions on every node. */
export function RunHistory({runs,ctx,id,renderOutput,onApply,applyLabel='套用參數'}:any){
  if(!runs.length)return null;
  return <details className="run-history"><summary>歷史（{runs.length}）</summary>{runs.map((r:any)=><div className="audio-history" key={r.id}>
    <p>{new Date(r.created_at*1000).toLocaleString('zh-TW')} · {r.stage}</p>
    {r.outputs.map((a:any)=><div className="history-output" key={a.id}>{renderOutput(a)}<div className="history-actions"><button onClick={()=>ctx.preview(a)}>查看</button><button onClick={()=>ctx.audioOutput(id,a.id)}>顯示</button><a href={a.url} download={a.name}>下載</a></div></div>)}
    {r.error&&<p className="error-message">{r.error}</p>}
    {onApply&&<button onClick={()=>onApply(r)}>{applyLabel}</button>}
  </div>)}</details>;
}

const KIND_LABELS:any={comfyui:'ComfyUI',runninghub:'RunningHub',colab:'Colab',tela:'tela'};
/** Source picker that only lists sources able to run this node. */
export function SourceSelect({config,spec,family,workflow,onChange}:any){
  const caps=config?.source_capabilities||{};
  const list=(config?.provider_profiles||[]).filter((p:any)=>{const c=caps[p.provider];if(!c)return true;if(!c.families.includes(family))return false;return !(family==='image'&&c.image_workflows&&!c.image_workflows.includes(workflow));});
  const value=spec.provider_profile_id||'default:'+spec.provider;
  return <select aria-label="生成來源" value={value} onChange={e=>{const p=list.find((p:any)=>p.id===e.target.value);if(p)onChange({provider:p.provider,provider_profile_id:p.id});}}>
    {!list.some((p:any)=>p.id===value)&&<option value={value}>不支援或已移除</option>}
    {list.map((p:any)=><option key={p.id} value={p.id}>{p.name}{p.name.includes(KIND_LABELS[p.provider])?'':' · '+KIND_LABELS[p.provider]}</option>)}
  </select>;
}

/** The source a new node starts with: the video default when it can run this family, else local ComfyUI. */
export function defaultSource(config:any,family:string,workflow?:string){
  const preferred=config?.video_defaults||{};
  const caps=config?.source_capabilities?.[preferred.provider];
  const ok=preferred.provider&&(!caps||(caps.families.includes(family)&&!(family==='image'&&caps.image_workflows&&!caps.image_workflows.includes(workflow))));
  return ok?{provider:preferred.provider,provider_profile_id:preferred.provider_profile_id||null}:{provider:'comfyui',provider_profile_id:null};
}

/** tela options. Video adds acceleration and Spark; images use the tela image defaults. */
export function TelaFields({value={},onChange,config,kind}:any){
  const tela=config?.tela||{};
  const set=(patch:any)=>onChange({...value,...patch});
  const models=kind==='image'?tela.image_models||[]:tela.video_models||[];
  return <div className="field-grid">
    <label className="field wide"><span>tela 模型</span><input list={'tela-models-'+kind} value={value.model||''} placeholder={kind==='image'?tela.default_models?.image:'依模式自動（INT4）'} onChange={e=>set({model:e.target.value})}/><datalist id={'tela-models-'+kind}>{models.map((m:string)=><option key={m} value={m}/>)}</datalist></label>
    {kind==='video'&&<label className="field"><span>加速</span><select value={value.accel||'auto'} onChange={e=>set({accel:e.target.value})}>{(tela.accel||[]).map((a:any)=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
    {kind==='video'&&<label className="field"><span>加速強度</span><NumberInput min={-20} max={20} step={0.05} value={value.accel_strength??1} onValueChange={(n:number)=>set({accel_strength:n})}/></label>}
    <label className="field"><span>Steps</span><input inputMode="numeric" value={value.steps??''} placeholder="自動" onChange={e=>{const t=e.target.value.trim();if(t===''||/^[0-9]{1,3}$/.test(t))set({steps:t===''?null:Number(t)});}}/></label>
    <label className="field"><span>CFG</span><input inputMode="decimal" value={value.cfg??''} placeholder="自動" onChange={e=>{const t=e.target.value.trim();if(t===''||/^[0-9]*\.?[0-9]*$/.test(t))set({cfg:t===''?null:Number(t)});}}/></label>
    <label className="field"><span>Sampler</span><input value={value.sampler||''} placeholder="自動" onChange={e=>set({sampler:e.target.value.trim().toLowerCase()})}/></label>
    {kind==='video'&&<label className="field"><span>Shift</span><input value={value.shift||''} placeholder="自動" onChange={e=>set({shift:e.target.value.trim()})}/></label>}
    {kind==='video'&&<label className="field"><span>聲音</span><select value={value.audio||'auto'} onChange={e=>set({audio:e.target.value})}><option value="auto">自動</option><option value="generate">生成</option><option value="forced">沿用來源</option><option value="none">無</option></select></label>}
    {kind==='video'&&<label className="field field-toggle"><span>Spark 稀疏注意力</span><label className="toggle"><input type="checkbox" checked={value.spark!==false} onChange={e=>set({spark:e.target.checked})}/><span/></label></label>}
  </div>;
}

/** LoRA rows shared by image and video nodes. */
export function LoraRows({value=[],onChange,placeholder='LoRA 檔名'}:any){
  return <div className="lora-rows">{value.map((l:any,i:number)=><div className="image-lora-row" key={i}>
    <input type="checkbox" aria-label="啟用" checked={l.enabled!==false} onChange={e=>onChange(value.map((v:any,j:number)=>i===j?{...v,enabled:e.target.checked}:v))}/>
    <input aria-label="LoRA 檔名" placeholder={placeholder} value={l.name} onChange={e=>onChange(value.map((v:any,j:number)=>i===j?{...v,name:e.target.value}:v))}/>
    <NumberInput aria-label="強度" min={-20} max={20} step={0.05} value={l.strength} onValueChange={(n:number)=>onChange(value.map((v:any,j:number)=>i===j?{...v,strength:n}:v))}/>
    <button aria-label="移除" onClick={()=>onChange(value.filter((_:any,j:number)=>j!==i))}><X size={13}/></button></div>)}
    <button className="add-row" onClick={()=>onChange([...value,{name:'',strength:1,enabled:true}])}>新增 LoRA</button></div>;
}
