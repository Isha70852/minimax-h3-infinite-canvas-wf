import React,{createContext,useContext,useState} from 'react';
import {X,Bookmark,RotateCcw} from 'lucide-react';
import {VideoDefaults} from './GenerationControls';
import {FieldGrid,SourceSelect,LoraRows,MEDIA_TYPES,defaultSource} from './NodeParts';

export const TemplateContext=createContext<any>({items:[],refresh:()=>{},api:()=>{},notify:()=>{},baseDefaults:()=>({})});
const names:any={video:'影片',image:'圖片',motion:'動作遷移',music:'音樂',tts:'語音'};
export const FACTORY='__factory__',PREFERRED='__default__';
// What a template never changes on a node: its text, media and chained context.
const VIDEO_KEEP=['prompt','prompt_source','drive_audio_asset_id','motion_context','context_run_id','context_video_asset_id'];
const MEDIA_KEYS=['image_assets','audio_assets','media_assets','audio_asset_id','text_sources'];
const MARKERS=['_template_id','_template_name'];

function textKeys(spec:any,definitions:any[]){
  const d=definitions?.find((x:any)=>x.id===spec.workflow);
  return (d?.fields||[]).filter((f:any)=>MEDIA_TYPES.includes(f.type)).map((f:any)=>f.key);
}

/** Rebuild a node spec: factory defaults, then the template's parameters, keeping the node's own text and media. */
export function applyTemplate(category:string,current:any,preset:any,factory:any,definitions:any[]=[]){
  const base={...factory,...(preset||{})};
  if(category==='video'){
    const kept=Object.fromEntries(VIDEO_KEEP.filter(k=>current[k]!==undefined).map(k=>[k,current[k]]));
    return {...base,...kept};
  }
  if(current.workflow!==base.workflow)return base;
  const keepText=Object.fromEntries(textKeys(current,definitions).filter((k:string)=>current.values?.[k]!==undefined).map((k:string)=>[k,current.values[k]]));
  const kept=Object.fromEntries(MEDIA_KEYS.filter(k=>current[k]!==undefined).map(k=>[k,current[k]]));
  return {...base,...kept,values:{...factory.values,...(preset?.values||{}),...keepText}};
}

/** Stable text of a value with empty entries dropped, so missing and null compare equal. */
function stable(value:any):string{
  if(Array.isArray(value))return '['+value.map(stable).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.keys(value).filter(k=>value[k]!==null&&value[k]!==undefined&&value[k]!=='').sort().map(k=>JSON.stringify(k)+':'+stable(value[k])).join(',')+'}';
  return JSON.stringify(value);
}

/** Parameters only, for comparing a node against the template it came from. */
function parameters(category:string,spec:any,definitions:any[]){
  const skip=new Set([...MARKERS,...MEDIA_KEYS,...(category==='video'?VIDEO_KEEP:[])]);
  const out:any=Object.fromEntries(Object.entries(spec).filter(([k])=>!skip.has(k)));
  if(out.values){const t=new Set(textKeys(spec,definitions));out.values=Object.fromEntries(Object.entries(out.values).filter(([k])=>!t.has(k)));}
  return stable(out);
}

/** Spec for a brand-new node: the starred template on top of the factory defaults. */
export function defaultTemplate(config:any,category:string,spec:any){
  const t=config?.node_templates?.find((t:any)=>t.category===category&&t.is_default&&(!t.spec.workflow||!spec.workflow||t.spec.workflow===spec.workflow));
  const defs=category==='image'?config?.image_workflows:category==='motion'?config?.motion_workflows:config?.audio_workflows;
  return {...(t?applyTemplate(category,spec,t.spec,spec,defs):spec),_template_id:PREFERRED,_template_name:t?.name||''};
}

export function TemplateBar({category,spec,onApply}:any){
  const {items,api,refresh,notify,baseDefaults,definitions}=useContext(TemplateContext);
  const [saving,setSaving]=useState(false),[name,setName]=useState(''),[tags,setTags]=useState(''),[isDefault,setDefault]=useState(false);
  const list=items.filter((t:any)=>t.category===category);
  const starred=list.find((t:any)=>t.is_default);
  const defs=definitions?.(category)||[];
  const factory=()=>baseDefaults(category,spec,true);
  function resolve(choice:string){
    if(choice===FACTORY)return {preset:null,label:'出廠預設'};
    if(choice===PREFERRED)return starred?{preset:starred.spec,label:starred.name}:{preset:category==='video'?baseDefaults(category,spec,false):null,label:'預設'};
    const t=list.find((t:any)=>t.id===choice);return t?{preset:t.spec,label:t.name}:null;
  }
  function apply(choice:string){
    const r=resolve(choice);if(!r)return;
    onApply({...applyTemplate(category,spec,r.preset,factory(),defs),_template_id:choice,_template_name:r.label});
  }
  const choice=spec._template_id||'';
  const known=choice===FACTORY||choice===PREFERRED||list.some((t:any)=>t.id===choice);
  const applied=known?resolve(choice):null;
  const modified=!!applied&&parameters(category,applyTemplate(category,spec,applied.preset,factory(),defs),defs)!==parameters(category,spec,defs);
  async function save(){
    try{const saved=await api('/node-templates',{method:'POST',body:JSON.stringify({category,name,tags:tags.split(/[,，]/).map(t=>t.trim()).filter(Boolean),spec,is_default:isDefault})});
      await refresh();onApply({...spec,_template_id:saved.id,_template_name:saved.name});setName('');setTags('');setSaving(false);notify('已存成模板');}catch(e:any){notify(e.message);}
  }
  return <div className="template-bar">
    <label><span>模板</span><select aria-label="模板" value={known?choice:''} onChange={e=>apply(e.target.value)}>
      {!known&&<option value="" disabled>{spec._template_name?spec._template_name+'（已移除）':'選擇模板'}</option>}
      <option value={FACTORY}>出廠預設</option>
      <option value={PREFERRED}>預設{starred?'：'+starred.name:''}</option>
      {list.map((t:any)=><option key={t.id} value={t.id}>{t.name}{t.tags.length?' #'+t.tags.join(' #'):''}</option>)}
    </select></label>
    {modified&&<em className="modified" title="參數與模板不同">已修改</em>}
    <button title="重新套用模板" aria-label="重新套用模板" disabled={!known} onClick={()=>apply(choice)}><RotateCcw size={14}/></button>
    <button title="存成模板" aria-label="存成模板" onClick={()=>setSaving(!saving)}><Bookmark size={14}/></button>
    {saving&&<div className="template-save"><input aria-label="模板名稱" placeholder="模板名稱" value={name} onChange={e=>setName(e.target.value)}/><input aria-label="標籤" placeholder="標籤（逗號分隔）" value={tags} onChange={e=>setTags(e.target.value)}/><label className="check-row"><input type="checkbox" checked={isDefault} onChange={e=>setDefault(e.target.checked)}/>設為預設</label><button className="primary" disabled={!name.trim()} onClick={save}>儲存</button></div>}
  </div>;
}

export function LoraList(props:any){return <LoraRows {...props}/>;}

export function TemplateManager({config,videoDefault,onClose}:any){
  const {items,api,refresh,notify}=useContext(TemplateContext);
  const [category,setCategory]=useState('video'),[draft,setDraft]=useState<any>(null);
  const catalog=category==='image'?config.image_workflows:category==='motion'?config.motion_workflows:config.audio_workflows?.filter((d:any)=>d.category===category);
  const family=category==='music'||category==='tts'?'audio':category;
  function fresh(workflow?:string){
    if(category==='video')return videoDefault;
    const d=catalog?.find((d:any)=>d.id===workflow)||catalog?.[0];
    const source=defaultSource(config,family,d.id);
    return {kind:family,...source,workflow:d.id,values:Object.fromEntries(d.fields.filter((f:any)=>!MEDIA_TYPES.includes(f.type)&&!f.key.startsWith('@')).map((f:any)=>[f.key,f.default])),...(category==='image'?{loras:[]}:{})};
  }
  function patch(spec:any){setDraft({...draft,spec:{...draft.spec,...spec}});}
  async function save(){try{await api('/node-templates'+(draft.id?'/'+draft.id:''),{method:draft.id?'PUT':'POST',body:JSON.stringify(draft)});await refresh();setDraft(null);notify('模板已儲存');}catch(e:any){notify(e.message);}}
  const definition=catalog?.find((d:any)=>d.id===draft?.spec.workflow);
  const params=(definition?.fields||[]).filter((f:any)=>!MEDIA_TYPES.includes(f.type)&&!f.key.startsWith('@'));
  return <div className="modal-overlay" onClick={onClose}><div className="dialog template-manager" role="dialog" aria-modal="true" aria-label="節點模板" onClick={e=>e.stopPropagation()}>
    <header><h2><Bookmark/>節點模板</h2><button onClick={onClose} aria-label="關閉"><X/></button></header>
    <nav className="segmented">{Object.entries(names).map(([k,v]:any)=><button className={category===k?'active':''} key={k} onClick={()=>{setCategory(k);setDraft(null);}}>{v}</button>)}</nav>
    <div className="template-list">{items.filter((t:any)=>t.category===category).map((t:any)=><div className="template-item" key={t.id}>
      <strong>{t.name}</strong>{t.is_default&&<em>預設</em>}<span>{t.tags.map((v:string)=>'#'+v).join(' ')}</span>
      <button onClick={()=>setDraft(structuredClone(t))}>編輯</button>
      <button onClick={async()=>{try{await api('/node-templates/'+t.id,{method:'PUT',body:JSON.stringify({...t,is_default:!t.is_default})});await refresh();}catch(e:any){notify(e.message);}}}>{t.is_default?'取消預設':'設為預設'}</button>
      <button onClick={async()=>{if(!confirm('刪除模板「'+t.name+'」？'))return;try{await api('/node-templates/'+t.id,{method:'DELETE'});await refresh();if(draft?.id===t.id)setDraft(null);}catch(e:any){notify(e.message);}}}>刪除</button>
    </div>)}<button className="add-row" onClick={()=>setDraft({category,name:'',tags:[],is_default:false,spec:fresh()})}>新增模板</button></div>
    {draft&&<section className="template-editor">
      <div className="field-grid"><label className="field"><span>名稱</span><input value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label><label className="field"><span>標籤</span><input value={draft.tags.join(',')} placeholder="逗號分隔" onChange={e=>setDraft({...draft,tags:e.target.value.split(/[,，]/)})}/></label><label className="field field-toggle"><span>設為預設</span><label className="toggle"><input type="checkbox" checked={draft.is_default} onChange={e=>setDraft({...draft,is_default:e.target.checked})}/><span/></label></label></div>
      {category==='video'?<VideoDefaults config={config} value={draft.spec} onChange={(spec:any)=>setDraft({...draft,spec})}/>:<>
        <div className="field-grid"><label className="field"><span>功能</span><select value={draft.spec.workflow} onChange={e=>setDraft({...draft,spec:fresh(e.target.value)})}>{catalog.map((d:any)=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label><label className="field"><span>來源</span><SourceSelect config={config} spec={draft.spec} family={family} workflow={draft.spec.workflow} onChange={patch}/></label></div>
        <FieldGrid fields={params} values={draft.spec.values} idPrefix="template" onChange={(k:string,v:any)=>patch({values:{...draft.spec.values,[k]:v}})}/>
        {definition?.supports_lora&&<LoraRows value={draft.spec.loras} onChange={(loras:any)=>patch({loras})}/>}
      </>}
      <div className="dialog-actions"><button onClick={()=>setDraft(null)}>取消</button><button className="primary" disabled={!draft.name.trim()} onClick={save}>儲存</button></div>
    </section>}
  </div></div>;
}
