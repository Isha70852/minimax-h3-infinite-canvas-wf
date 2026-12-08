import React,{useEffect,useState} from 'react';
import {Handle,Position,NodeResizer,useUpdateNodeInternals} from '@xyflow/react';
import {Maximize2,Copy,Trash2,Image as ImageIcon,Music2,PersonStanding,ZoomIn,Play} from 'lucide-react';
import {CancelRun} from './CancelRun';
import {NodeName,PromptInput} from './GenerationControls';
import {TemplateBar} from './NodeTemplates';
import {AudioPlayer} from './AudioPlayer';
import {SyncedVideo} from './mute';
import {FieldGrid,ExpertFields,ParamDrawer,ParamsButton,RunStatus,RunHistory,SourceSelect,TelaFields,LoraRows,nodeRuns,isActive,groupOf,MEDIA_TYPES,visibleField} from './NodeParts';

type Family='image'|'audio'|'motion';
const FAMILY:any={
  image:{spec:'image_spec',catalog:'image_workflows',edit:'editImage',reset:'resetImage',assets:'image_assets',Icon:ImageIcon,tag:'IMAGE',action:'生成圖片',output:'圖片輸出'},
  audio:{spec:'audio_spec',catalog:'audio_workflows',edit:'editAudio',reset:'resetAudio',assets:'audio_assets',Icon:Music2,tag:'AUDIO',action:'生成聲音',output:'聲音輸出'},
  motion:{spec:'motion_spec',catalog:'motion_workflows',edit:'editMotion',reset:'resetMotion',assets:'media_assets',Icon:PersonStanding,tag:'MOTION',action:'生成影片',output:'影片輸出'},
};
// tela runs H3 Image with its own sampler; only these registry fields still apply.
const TELA_IMAGE_KEYS=['prompt','aspect_ratio','megapixels','seed'];

/** Initial spec for a workflow: every registry parameter at its default; expert inputs stay unset. */
export function specDefaults(family:Family,definition:any,source:any){
  const values=Object.fromEntries(definition.fields.filter((f:any)=>!['image','audio','video'].includes(f.type)&&!f.key.startsWith('@')).map((f:any)=>[f.key,f.default??'']));
  const base:any={kind:family,provider:source.provider,provider_profile_id:source.provider_profile_id??null,workflow:definition.id,values,[FAMILY[family].assets]:{}};
  if(family==='image')base.loras=[];
  return base;
}
export const imageDefaults=(definition:any,source:any)=>specDefaults('image',definition,typeof source==='string'?{provider:source}:source);
export const motionDefaults=(definition:any,source:any)=>specDefaults('motion',definition,typeof source==='string'?{provider:source}:source);

function assetOf(spec:any,family:Family,key:string,field:any){
  const map=spec[FAMILY[family].assets]||{};
  return map[key]||(family==='audio'&&key==='audio'?spec.audio_asset_id:null)||(field?.fallback?map[field.fallback]:null)||'';
}

export function WorkflowNode({family,id,data,selected,ctx,Media,Usage}:{family:Family}&any){
  const F=FAMILY[family],updateInternals=useUpdateNodeInternals(),spec=data[F.spec];
  const all=ctx.config[F.catalog]||[],definition=all.find((d:any)=>d.id===spec.workflow);
  const group=definition?.group||'motion',upscale=family==='motion'&&group==='upscale';
  const catalog=family==='audio'?all.filter((d:any)=>d.category===data.kind):family==='motion'?all.filter((d:any)=>(d.group||'motion')===group):all;
  const runs=nodeRuns(ctx,id),active=runs.some(isActive),output=ctx.assets.find((a:any)=>a.id===data.output_id);
  const [drawer,setDrawer]=useState(false),[tab,setTab]=useState('advanced');
  const update=(change:any)=>ctx[F.edit](id,{...spec,...change});
  const setValue=(key:string,value:any)=>{const values={...spec.values};if(value===undefined)delete values[key];else values[key]=value;update({values});};
  const tela=spec.provider==='tela';
  const fields:any[]=definition?.fields||[];
  const inputs=fields.filter(f=>MEDIA_TYPES.includes(f.type));
  // Multi-reference slots appear one at a time, after the previous slot is filled.
  const multi=inputs.filter(f=>f.multi).map(f=>f.key);
  const filled=(key:string)=>!!(ctx.edges.find((e:any)=>e.target===id&&e.targetHandle===key)?.data?.asset_id||assetOf(spec,family,key,null));
  const slotVisible=(f:any)=>{const i=multi.indexOf(f.key);return i<=0||filled(f.key)||filled(multi[i-1]);};
  const shownInputs=inputs.filter(f=>slotVisible(f)&&visibleField(f,spec.values,fields)&&(!tela||f.type!=='text'||f.key==='prompt'));
  const params=fields.filter(f=>!MEDIA_TYPES.includes(f.type)&&(!tela||TELA_IMAGE_KEYS.includes(f.key)));
  const basic=params.filter(f=>groupOf(f)==='basic'),advanced=params.filter(f=>groupOf(f)==='advanced'),expert=tela?[]:params.filter(f=>groupOf(f)==='expert');
  const changedCount=(list:any[])=>list.filter(f=>spec.values?.[f.key]!==undefined&&spec.values[f.key]!==f.default).length;
  const supportsLora=family==='image'&&definition?.supports_lora;
  const advancedCount=changedCount(advanced)+(supportsLora?(spec.loras||[]).filter((l:any)=>l.name).length:0)+(tela&&spec.tela?Object.values(spec.tela).filter(v=>v!==null&&v!==''&&v!=='auto'&&v!==true&&v!==1).length:0);
  const hasDrawer=advanced.length>0||expert.length>0||supportsLora||tela;
  useEffect(()=>{updateInternals(id);},[id,selected,spec.workflow,shownInputs.length,updateInternals]);

  function chooseWorkflow(next:string){
    const d=catalog.find((x:any)=>x.id===next);if(!d)return;
    const source=family==='image'&&tela&&!ctx.config.source_capabilities?.tela?.image_workflows?.includes(next)?{provider:'comfyui',provider_profile_id:null}:spec;
    ctx[F.reset](id,specDefaults(family,d,source));
  }
  function bindAsset(f:any,value:string){
    ctx.bindAudio(id,f.key,'');
    const map={...(spec[F.assets]||{})};if(value)map[f.key]=value;else delete map[f.key];
    update({[F.assets]:map,...(family==='audio'&&f.key==='audio'?{audio_asset_id:value||null}:{})});
  }
  function inputField(f:any){
    const edge=ctx.edges.find((e:any)=>e.target===id&&e.targetHandle===f.key),source=ctx.nodes.find((n:any)=>n.id===edge?.source);
    const assetId=edge?.data?.asset_id||assetOf(spec,family,f.key,null),asset=ctx.assets.find((a:any)=>a.id===assetId);
    return <div className="audio-field" key={f.key}>
      <Handle type="target" id={f.key} position={Position.Left} aria-label={f.label+'輸入'}/>
      <label>{f.label}</label>
      {f.type==='text'?<div className="text-input">
        <select aria-label={f.label+'來源'} value={source?.id||''} onChange={e=>ctx.bindAudio(id,f.key,e.target.value)}><option value="">直接輸入</option>{ctx.nodes.filter((n:any)=>n.data.kind==='text').map((n:any)=><option key={n.id} value={n.id}>{n.data.label} · {(n.data.text||'').slice(0,30)}</option>)}</select>
        <PromptInput aria-label={f.label} key={source?.id||'direct'} rows={f.key==='lyrics'?6:3} value={source?source.data.text:spec.values?.[f.key]??''} disabled={!!source} placeholder={f.default||''} onValueChange={(v:string)=>setValue(f.key,v)}/>
      </div>:<div className="media-input">
        <select aria-label={f.label} value={assetId} onChange={e=>bindAsset(f,e.target.value)}><option value="">{f.fallback?'同參考聲音':f.optional?'不使用':'選擇素材或連接節點'}</option>{ctx.assets.filter((a:any)=>a.kind===f.type&&!a.deleted).map((a:any)=><option key={a.id} value={a.id}>{a.name}</option>)}</select>
        {asset&&(f.type==='image'?<img className="image-input-preview" src={asset.url} alt={asset.name}/>:f.type==='video'?<SyncedVideo muteKey={asset.id} className="image-input-preview" src={asset.url} controls preload="metadata"/>:<AudioPlayer src={asset.url}/>)}
      </div>}
    </div>;
  }
  const tabs=[{id:'advanced',label:'進階',count:advancedCount},...(expert.length?[{id:'expert',label:'全部參數',count:changedCount(expert)}]:[])];
  const reset=()=>{const keep=Object.fromEntries(Object.entries(spec.values||{}).filter(([k])=>fields.find(f=>f.key===k&&(MEDIA_TYPES.includes(f.type)||groupOf(f)==='basic'))));update({values:{...Object.fromEntries(advanced.map(f=>[f.key,f.default])),...keep},...(supportsLora?{loras:[]}:{}),...(tela?{tela:null}:{})});};
  const Icon=upscale?ZoomIn:F.Icon,compact=family==='audio';
  const actionLabel=upscale?'放大影片':F.action;
  return <article className={'canvas-card workflow-node '+family+'-generation '+(compact?'compact-audio ':'')+(selected?'is-selected':'')}>
    <NodeResizer isVisible={selected} minWidth={320} minHeight={compact?136:220} maxHeight={compact?136:undefined}/>
    {!selected&&shownInputs.map((f:any,i:number)=><Handle key={f.key} type="target" id={f.key} position={Position.Left} style={{top:(compact?45:65)+i*(compact?18:32)}} title={f.label}/>)}
    <header><span className="node-icon"><Icon size={15}/></span><NodeName value={data.label} onChange={(name:string)=>ctx.rename(id,name)}/><small>{upscale?'UPSCALE':family==='audio'?(data.kind==='music'?'MUSIC':'TTS'):F.tag}</small></header>
    <div className="card-media" onDoubleClick={e=>{e.stopPropagation();if(output)ctx.preview(output);}}>{output?<><Media asset={output} hover={output.kind==='video'} controls={output.kind!=='image'}/><button className={'expand nodrag'+(output.kind==='video'?' video-expand':'')} title="放大" onClick={()=>ctx.preview(output)}><Maximize2 size={16}/></button></>:<div className="generation-placeholder"><strong>{definition?.name}</strong><span>{active?'生成中…':'選取節點後設定'}</span></div>}</div>
    {selected&&definition&&<div className="node-composer workflow-composer nodrag nowheel" onDoubleClick={e=>e.stopPropagation()}>
      <div className="composer-head">
        <label><span>功能</span><select aria-label="功能" value={spec.workflow} onChange={e=>chooseWorkflow(e.target.value)}>{catalog.map((d:any)=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <label><span>來源</span><SourceSelect config={ctx.config} spec={spec} family={family} workflow={spec.workflow} onChange={update}/></label>
        <TemplateBar category={family==='audio'?data.kind:family} spec={spec} onApply={(next:any)=>next.workflow!==spec.workflow?ctx[F.reset](id,next):ctx[F.edit](id,next)}/>
      </div>
      {shownInputs.map(inputField)}
      {basic.length>0&&<FieldGrid fields={basic} allFields={fields} values={spec.values} idPrefix={id} onChange={setValue}/>}
      <div className="composer-actions"><CancelRun id={id} ctx={ctx}/><span/>{hasDrawer&&<ParamsButton count={advancedCount+changedCount(expert)} onClick={()=>setDrawer(!drawer)}/>}<button className="primary" disabled={active} onClick={()=>ctx.generate(id)}><Play size={14}/>{active?'生成中…':actionLabel}</button></div>
      <RunStatus run={runs[0]} Usage={Usage} extra={runs[0]?.compiled?.segments?' · '+runs[0].compiled.segments.length+' 段':''}/>
      <RunHistory runs={runs} ctx={ctx} id={id} onApply={(r:any)=>ctx[F.reset](id,r.spec)} renderOutput={(a:any)=>a.kind==='image'?<img className="image-input-preview" src={a.url} alt={a.name}/>:a.kind==='audio'?<AudioPlayer src={a.url}/>:<SyncedVideo muteKey={a.id} className="image-input-preview" src={a.url} controls preload="metadata"/>}/>
      <ParamDrawer open={drawer} title={data.label} subtitle={definition.name} onClose={()=>setDrawer(false)} tabs={tabs} tab={tab} onTab={setTab} onReset={reset}>
        {tab==='advanced'&&<>
          {tela&&<section><h4>tela</h4><TelaFields kind="image" config={ctx.config} value={spec.tela||{}} onChange={(t:any)=>update({tela:t})}/></section>}
          {advanced.length>0&&<section><FieldGrid fields={advanced} allFields={fields} values={spec.values} idPrefix={id+'-adv'} onChange={setValue}/></section>}
          {supportsLora&&<section><h4>LoRA</h4><LoraRows value={spec.loras||[]} onChange={(loras:any)=>update({loras})}/></section>}
        </>}
        {tab==='expert'&&<ExpertFields fields={expert} values={spec.values} idPrefix={id+'-exp'} onChange={setValue}/>}
      </ParamDrawer>
    </div>}
    <footer className={'nodrag '+(!selected?'node-details-hidden':'')}><button title="複製節點" onClick={()=>ctx.duplicate(id)}><Copy size={14}/></button><button title="移除節點" onClick={()=>ctx.remove(id)}><Trash2 size={14}/></button><span/><small>{active?'生成中…':definition?.node_label||definition?.name||''}</small></footer>
    <Handle type="source" position={Position.Right} isConnectable={!!output} aria-label={F.output}/>
  </article>;
}

export const ImageNode=(props:any)=><WorkflowNode family="image" {...props}/>;
export const AudioNode=(props:any)=><WorkflowNode family="audio" {...props}/>;
export const MotionNode=(props:any)=><WorkflowNode family="motion" {...props}/>;
