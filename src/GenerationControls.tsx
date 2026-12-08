import {SourceSelect,TelaFields,LoraRows} from './NodeParts';
import {createPortal} from 'react-dom';
import React, {forwardRef, useEffect, useImperativeHandle, useRef, useState} from 'react';

// Mirror textarea layout so the popup follows the caret even inside a zoomed canvas.
function caretPosition(el:HTMLTextAreaElement, caret:number){
  const mirror=document.createElement('div'), style=getComputedStyle(el);
  for(const key of Array.from(style))mirror.style.setProperty(key,style.getPropertyValue(key));
  Object.assign(mirror.style,{position:'fixed',left:'-10000px',top:'0',transform:'none',width:el.offsetWidth+'px',height:'auto',minHeight:'0',maxHeight:'none',overflow:'visible',whiteSpace:'pre-wrap',overflowWrap:'break-word',visibility:'hidden'});
  mirror.textContent=el.value.slice(0,caret);const marker=document.createElement('span');marker.textContent=el.value.slice(caret)||'​';mirror.append(marker);document.body.append(mirror);
  const r=el.getBoundingClientRect(),sx=r.width/el.offsetWidth,sy=r.height/el.offsetHeight;
  const point={left:r.left+(marker.offsetLeft-el.scrollLeft)*sx,top:r.top+(marker.offsetTop-el.scrollTop+parseFloat(style.lineHeight||'20'))*sy};
  mirror.remove();return point;
}
export const PromptInput = forwardRef<HTMLTextAreaElement, any>(function PromptInput({value,onValueChange,mentions=[],...props}, forwarded) {
  const ref=useRef<HTMLTextAreaElement>(null),composing=useRef(false);
  const [text,setText]=useState(value||''),[caret,setCaret]=useState(0),[focused,setFocused]=useState(false),[dismissed,setDismissed]=useState(false),[choice,setChoice]=useState(0),[point,setPoint]=useState({left:0,top:0});
  const match=text.slice(0,caret).match(/@([^\s@]*)$/);
  const options=match?mentions.filter((m:any)=>(m.alias+' '+(m.asset?.name||'')).includes(match[1])):[];
  const show=focused&&!dismissed&&!props.readOnly&&!props.disabled&&!!match&&options.length>0;
  useImperativeHandle(forwarded,()=>ref.current!);
  useEffect(()=>{if(props.readOnly||document.activeElement!==ref.current)setText(value||'');},[value,props.readOnly]);
  useEffect(()=>{if(!show)return;const update=()=>{if(ref.current){const p=caretPosition(ref.current,caret);setPoint({left:Math.max(8,Math.min(p.left,window.innerWidth-300)),top:Math.max(8,Math.min(p.top+5,window.innerHeight-240))});}};update();window.addEventListener('scroll',update,true);window.addEventListener('resize',update);return()=>{window.removeEventListener('scroll',update,true);window.removeEventListener('resize',update);};},[show,text,caret]);
  function insert(m:any){if(!match)return;const start=caret-match[0].length,insert='@'+m.alias+' ',next=text.slice(0,start)+insert+text.slice(caret);setText(next);onValueChange(next,start+insert.length);setCaret(start+insert.length);setDismissed(true);requestAnimationFrame(()=>{ref.current?.focus();ref.current?.setSelectionRange(start+insert.length,start+insert.length);});}
  return <><textarea {...props} ref={ref} value={text} onFocus={()=>setFocused(true)} onSelect={e=>setCaret(e.currentTarget.selectionStart)}
    onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={e=>{composing.current=false;onValueChange(e.currentTarget.value,e.currentTarget.selectionStart);}}
    onChange={e=>{setCaret(e.target.selectionStart);setText(e.target.value);setDismissed(false);setChoice(0);if(!composing.current)onValueChange(e.target.value,e.target.selectionStart);}}
    onBlur={e=>{setFocused(false);if(e.currentTarget.value!==value)onValueChange(e.currentTarget.value,e.currentTarget.selectionStart);}}
    onKeyDown={e=>{e.stopPropagation();if(!show||composing.current)return;if(e.key==='Escape'){setDismissed(true);e.preventDefault();}else if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();setChoice(i=>(i+(e.key==='ArrowDown'?1:-1)+options.length)%options.length);}else if(e.key==='Enter'||e.key==='Tab'){e.preventDefault();insert(options[Math.min(choice,options.length-1)]);}}}/>
    {show&&createPortal(<div className="mention-popup nodrag nowheel" role="listbox" aria-label="引用素材" style={{left:point.left,top:point.top}} onWheel={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()}>{options.map((m:any,i:number)=><button type="button" role="option" aria-selected={i===choice} key={m.alias} onMouseDown={e=>e.preventDefault()} onClick={()=>insert(m)}>{m.asset?.kind==='image'?<img src={m.asset.url} alt=""/>:m.asset?.kind==='video'?<video src={m.asset.url} muted preload="metadata"/>:<span className="mention-audio">♫</span>}<span><strong>{m.role==='first'?'首幀 · ':m.role==='last'?'尾幀 · ':''}@{m.alias}</strong><small>{m.asset?.name}</small></span></button>)}</div>,document.body)}</>;
});

export function NumberInput({value,onValueChange,min,max,step=1,...props}:any) {
  const ref=useRef<HTMLInputElement>(null),[text,setText]=useState(String(value??''));
  useEffect(()=>{if(document.activeElement!==ref.current)setText(String(value??''));},[value]);
  const valid=(s:string)=>s.trim()!==''&&Number.isFinite(Number(s))&&Number(s)>=min&&Number(s)<=max;
  return <input {...props} ref={ref} type="number" min={min} max={max} step={step} value={text}
    onFocus={e=>e.target.select()} onKeyDown={e=>e.stopPropagation()}
    onChange={e=>{setText(e.target.value);if(valid(e.target.value))onValueChange(Number(e.target.value));}}
    onBlur={()=>{if(!valid(text))setText(String(value));else {setText(String(Number(text)));onValueChange(Number(text));}}}/>;
}

export const SPECIAL_LORA='minimax_h3_fl2v_turbo_4step_v1.2_768p_comfyui_bf16.safetensors';
export function modelSelection(name:string, config:any) {
  const profile=config.model_profiles?.find((p:any)=>p.name===name);
  // Built-in defaults retain the LoRA's shift policy. Custom models carry their own defaults.
  const builtin=['minimax_h3_fl2va_int8_convrot.safetensors','minimax_h3_hybrid_fl2va_ref2va_b25-49-int8_r.safetensors'].includes(name);
  return {model:name,shift_enabled:builtin?null:!!profile?.shift_enabled,shift_video:profile?.shift_video??6,shift_audio:profile?.shift_audio??3};
}

export const HYPERFLOW_DEFAULT='minimax_h3_ref2va_hyperflow_flash_14b-int8_convrot.safetensors';
export const isHyperflow=(spec:any)=>spec?.engine==='hyperflow';
/** Engine choice. Switching to HyperFlow leaves the main acceleration LoRA off by default; standard keeps its prior behaviour. */
export function EngineSelect({spec,onChange}:any){
  return <select aria-label="採樣引擎" title="採樣引擎" value={spec.engine||'standard'} onChange={e=>onChange({engine:e.target.value})}><option value="standard">標準 H3</option><option value="hyperflow">HyperFlow Flash</option></select>;
}
/** The model picker: standard UNet list, or HyperFlow checkpoints (pick from the list or type another file name). */
export function VideoModelField({spec,config,onChange,ariaLabel='節點模型'}:any){
  if(isHyperflow(spec)){const value=spec.hyperflow_model||HYPERFLOW_DEFAULT;const options=Array.from(new Set([...(config.hyperflow_models||[HYPERFLOW_DEFAULT]),value]));
    return <select aria-label={ariaLabel} title={value} value={value} onChange={e=>onChange({hyperflow_model:e.target.value})}>{options.map(m=><option key={m} value={m}>{m}</option>)}</select>;}
  return <select aria-label={ariaLabel} title={spec.model} value={spec.model} onChange={e=>onChange(modelSelection(e.target.value,config))}>{Array.from(new Set([...config.models,spec.model])).map((m:string)=><option key={m} value={m}>{m}</option>)}</select>;
}

function Toggle({checked,onChange,label}:any){
  return <label className="field field-toggle"><span>{label}</span><label className="toggle"><input type="checkbox" aria-label={label} checked={!!checked} onChange={e=>onChange(e.target.checked)}/><span/></label></label>;
}

/** Video parameters. `inline` renders the sections directly (parameter drawer); otherwise inside a collapsible block. */
export function AdvancedSettings({spec,config,onChange,driveAudio,inline}:any) {
  const enabled=spec.lora_enabled!==false;
  const hyper=isHyperflow(spec);
  const tela=spec.provider==='tela';
  const accel=spec.accel_lora_enabled??!hyper;
  const shift=spec.shift_enabled??(spec.lora===SPECIAL_LORA);
  const loras=Array.from(new Set([...(config.loras||[]),spec.lora].filter(Boolean))) as string[];
  const extra=(spec.extra_loras||[]);
  const setExtra=(next:any)=>onChange({extra_loras:next});
  const seedMode=spec.seed_mode??(spec.noise_seed!=null?'fixed':'randomize');
  const body=<div className="advanced-body">
    <section><h4>聲音與 Seed</h4><div className="field-grid">
      <label className="field"><span>Audio mode</span><select value={spec.audio_mode??'native'} onChange={e=>onChange({audio_mode:e.target.value})}>{['native','reference_only','lock_source','remix_source'].map(x=><option key={x}>{x}</option>)}</select></label>
      <label className="field"><span>Seed</span><span className="seed-input"><input aria-label="Noise seed" inputMode="numeric" placeholder="隨機" value={seedMode==='fixed'?spec.noise_seed??'':''} onChange={e=>{if(/^[0-9]*$/.test(e.target.value))onChange(e.target.value?{noise_seed:e.target.value,seed_mode:'fixed'}:{noise_seed:null,seed_mode:'randomize'});}}/></span></label>
      {driveAudio}
    </div></section>
    {tela?<>
      <section><h4>tela</h4><TelaFields kind="video" config={config} value={spec.tela||{}} onChange={(t:any)=>onChange({tela:t})}/></section>
      <section><h4>LoRA</h4><div className="field-grid"><Toggle label="使用加速與額外 LoRA" checked={enabled} onChange={(v:boolean)=>onChange({lora_enabled:v})}/></div><LoraRows value={extra} onChange={setExtra} placeholder="額外 LoRA 檔名"/></section>
    </>:<>
      {spec.provider==='runninghub'&&<section><div className="field-grid"><label className="field"><span>本次機型</span><select value={spec.instance_type??''} onChange={e=>onChange({instance_type:e.target.value||null})}><option value="">沿用來源設定</option><option value="default">Standard · 24 GB</option><option value="plus">Plus · 48 GB</option><option value="ultra">Ultra · 96 GB</option></select></label></div></section>}
      <section><h4>LoRA 與 Shift</h4><div className="field-grid">
        <Toggle label="啟用 LoRA 與 Shift" checked={enabled} onChange={(v:boolean)=>onChange({lora_enabled:v})}/>
        {hyper&&<Toggle label="接上加速 LoRA" checked={accel} onChange={(v:boolean)=>onChange({accel_lora_enabled:v})}/>}
        <label className="field wide"><span>加速 LoRA</span><select disabled={!enabled||!accel} aria-label="節點 LoRA" value={spec.lora} onChange={e=>onChange({lora:e.target.value,shift_enabled:e.target.value===SPECIAL_LORA,shift_video:6,shift_audio:3})}>{loras.map(m=><option key={m} value={m}>{m}</option>)}</select></label>
        <label className="field"><span>強度</span><NumberInput disabled={!enabled||!accel} min={-20} max={20} step={.05} value={spec.lora_strength??1} onValueChange={(n:number)=>onChange({lora_strength:n})}/></label>
        <Toggle label="Shift" checked={enabled&&shift} onChange={(v:boolean)=>onChange({shift_enabled:v})}/>
        {enabled&&shift&&<><label className="field"><span>Video shift</span><NumberInput value={spec.shift_video??6} min={0} max={100} step={0.1} onValueChange={(n:number)=>onChange({shift_video:n})}/></label><label className="field"><span>Audio shift</span><NumberInput value={spec.shift_audio??3} min={0} max={100} step={0.1} onValueChange={(n:number)=>onChange({shift_audio:n})}/></label></>}
      </div>{enabled&&<LoraRows value={extra} onChange={setExtra} placeholder="額外 LoRA 檔名"/>}</section>
      <section><h4>採樣</h4><div className="field-grid">
        {hyper?<>
          <label className="field"><span>HyperFlow steps</span><select value={spec.hyperflow_steps??8} onChange={e=>onChange({hyperflow_steps:Number(e.target.value)})}><option value={4}>4</option><option value={6}>6</option><option value={8}>8</option></select></label>
          <label className="field"><span>Weights in</span><select value={spec.hyperflow_weights_in||'auto'} onChange={e=>onChange({hyperflow_weights_in:e.target.value})}>{['auto','ram','disk'].map(x=><option key={x}>{x}</option>)}</select></label>
          <label className="field"><span>Sampler</span><input value={spec.sampler??''} placeholder="euler" onChange={e=>onChange({sampler:e.target.value||'euler'})}/></label>
        </>:<>
          <label className="field"><span>Sigma</span><select value={spec.sigma_mode||'scheduler'} onChange={e=>onChange({sigma_mode:e.target.value})}><option value="scheduler">Scheduler</option><option value="manual">手動序列</option></select></label>
          <label className="field"><span>Sampler</span><input value={spec.sampler??''} placeholder="euler" onChange={e=>onChange({sampler:e.target.value||'euler'})}/></label>
          {spec.sigma_mode!=='manual'&&<><label className="field"><span>Steps</span><NumberInput value={spec.steps??8} min={1} max={200} onValueChange={(n:number)=>onChange({steps:n})}/></label><label className="field"><span>Scheduler</span><input value={spec.scheduler??''} placeholder="beta" onChange={e=>onChange({scheduler:e.target.value||'beta'})}/></label></>}
          {spec.sigma_mode==='manual'&&<label className="field wide"><span>Sigmas</span><textarea rows={2} value={spec.manual_sigmas??'1.0, 0.972973, 0.923077, 0.8, 0.571429, 0.333333, 0.0'} onChange={e=>onChange({manual_sigmas:e.target.value})}/></label>}
        </>}
      </div></section>
      <section><h4>模型檔</h4><div className="field-grid">{[['clip_name','CLIP'],['video_vae_name','Video VAE'],['audio_vae_name','Audio VAE']].map(([key,label])=><label className="field" key={key}><span>{label}</span><input value={spec[key]||''} placeholder="沿用工作流" onChange={e=>onChange({[key]:e.target.value})}/></label>)}</div></section>
      <section><h4>顯存</h4><div className="field-grid">
        <Toggle label="降低顯存" checked={spec.low_vram_enabled} onChange={(v:boolean)=>onChange({low_vram_enabled:v})}/>
        {spec.low_vram_enabled&&<><label className="field"><span>Head chunks</span><NumberInput value={spec.head_chunks??(spec.megapixels>=1.5?8:4)} min={1} max={56} onValueChange={(n:number)=>onChange({head_chunks:n})}/></label><label className="field"><span>Chunks</span><NumberInput value={spec.chunks??(spec.megapixels>=1.5?4:2)} min={1} max={64} onValueChange={(n:number)=>onChange({chunks:n})}/></label></>}
      </div></section>
      <section><h4>二採放大</h4><div className="field-grid">
        <Toggle label="二採放大" checked={spec.two_pass} onChange={(v:boolean)=>onChange({two_pass:v})}/>
        {spec.two_pass&&<><label className="field"><span>倍數</span><NumberInput min={1} max={4} step={.01} value={spec.two_pass_parameters?.upscale?.scale_by??2} onValueChange={(n:number)=>onChange({two_pass_parameters:{...spec.two_pass_parameters,upscale:{...spec.two_pass_parameters?.upscale,scale_by:n}}})}/></label>
        <Toggle label="保留一採影片" checked={spec.save_first_pass!==false} onChange={(v:boolean)=>onChange({save_first_pass:v})}/></>}
      </div>
      {spec.two_pass&&<details className="expert-fields"><summary>二採全部參數</summary>{Object.entries(config.video_two_pass_parameters||{}).map(([group,fields]:any)=><div key={group}><h5>{group}</h5><div className="field-grid">{Object.entries(fields).map(([key,initial]:any)=>{const value=spec.two_pass_parameters?.[group]?.[key]??initial;const set=(v:any)=>onChange({two_pass_parameters:{...spec.two_pass_parameters,[group]:{...spec.two_pass_parameters?.[group],[key]:v}}});return typeof initial==='boolean'?<Toggle key={key} label={key} checked={value} onChange={set}/>:<label className="field" key={key}><span>{key}</span>{typeof initial==='number'?<NumberInput min={-1000000} max={1000000} step={Number.isInteger(initial)?1:.001} value={value} onValueChange={set}/>:<input value={value} onChange={e=>set(e.target.value)}/>}</label>;})}</div></div>)}</details>}
      </section>
    </>}
  </div>;
  if(inline)return body;
  return <details className="advanced-settings nodrag nowheel" onDoubleClick={e=>e.stopPropagation()}><summary>進階參數</summary>{body}</details>;
}

export function ModelSettings({settings,onChange}:any) {
  return <div className="connection-block model-settings"><h3>模型與 LoRA 檔名</h3>
    {(settings.models||[]).map((m:any,i:number)=><div className="model-entry" key={i}><label>模型<input aria-label={'模型檔名 '+(i+1)} value={m.name} onChange={e=>onChange({...settings,models:settings.models.map((x:any,j:number)=>j===i?{...x,name:e.target.value}:x)})}/></label><button disabled={settings.models.length<=1} onClick={()=>onChange({...settings,models:settings.models.filter((_:any,j:number)=>j!==i)})}>移除</button>
      <label className="check-row"><input type="checkbox" checked={!!m.shift_enabled} onChange={e=>onChange({...settings,models:settings.models.map((x:any,j:number)=>j===i?{...x,shift_enabled:e.target.checked}:x)})}/>自訂模型預設 Shift</label>
      {m.shift_enabled&&<div className="advanced-grid">{['video','audio'].map(k=><label key={k}>{k} Shift<NumberInput min={0} max={100} step={0.1} value={m['shift_'+k]??(k==='video'?6:3)} onValueChange={(n:number)=>onChange({...settings,models:settings.models.map((x:any,j:number)=>j===i?{...x,['shift_'+k]:n}:x)})}/></label>)}</div>}
    </div>)}
    <button onClick={()=>onChange({...settings,models:[...settings.models,{name:'',shift_enabled:false,shift_video:6,shift_audio:3}]})}>新增模型</button>
    {(settings.loras||[]).map((name:string,i:number)=><div className="model-entry" key={i}><label>LoRA<input aria-label={'LoRA 檔名 '+(i+1)} value={name} onChange={e=>onChange({...settings,loras:settings.loras.map((x:string,j:number)=>j===i?e.target.value:x)})}/></label><button disabled={settings.loras.length<=1} onClick={()=>onChange({...settings,loras:settings.loras.filter((_:string,j:number)=>j!==i)})}>移除</button></div>)}
    <button onClick={()=>onChange({...settings,loras:[...settings.loras,'']})}>新增 LoRA</button>
  </div>;
}

export function VideoDefaults({config,value,onChange}:any){
  const change=(patch:any)=>onChange({...value,...patch});
  return <div className="connection-block"><h3>新影片節點預設</h3><div className="advanced-grid">
    <label>來源<SourceSelect config={config} spec={value} family="video" onChange={change}/></label>
    <label>模式<select value={value.mode} onChange={e=>change({mode:e.target.value})}><option value="T2VA">文生影片</option><option value="Ref2VA">參考生影片</option><option value="I2VA">首幀生影片</option><option value="L2VA">尾幀生影片</option><option value="FL2VA">首尾生影片</option></select></label>
    <label>採樣引擎<EngineSelect spec={value} onChange={change}/></label>
    <label>模型<VideoModelField spec={value} config={config} onChange={change} ariaLabel="預設模型"/></label>
    <label>比例<select value={value.aspect_ratio} onChange={e=>change({aspect_ratio:e.target.value})}>{config.aspects.map((a:string)=><option key={a}>{a}</option>)}</select></label>
    <label>大小 / MP<select value={value.megapixels} onChange={e=>change({megapixels:Number(e.target.value)})}>{Array.from({length:19},(_,i)=>(i+2)/10).map(n=><option key={n} value={n}>{n.toFixed(1)}</option>)}</select></label>
    <label>時長 / 秒<NumberInput min={1} max={15} value={value.duration} onValueChange={(n:number)=>change({duration:n})}/></label>
  </div><AdvancedSettings spec={value} config={config} onChange={change}/></div>;
}

export function NodeName({value,onChange}:any){
 const ref=useRef<HTMLInputElement>(null),composing=useRef(false);
 useEffect(()=>{if(ref.current&&document.activeElement!==ref.current)ref.current.value=value||'';},[value]);
 return <input ref={ref} className="node-name nodrag nowheel" aria-label="節點名稱" title="編輯節點名稱（Enter 或離開欄位儲存）" defaultValue={value} onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;}} onBlur={e=>{const name=e.currentTarget.value.trim();if(name&&name!==value)onChange(name);else e.currentTarget.value=value;}} onKeyDown={e=>{e.stopPropagation();if(e.key==='Enter'&&!composing.current&&!e.nativeEvent.isComposing)e.currentTarget.blur();if(e.key==='Escape'){e.currentTarget.value=value;e.currentTarget.blur();}}} onPointerDown={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}/>;
}
