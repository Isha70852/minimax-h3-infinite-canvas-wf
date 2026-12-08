import React,{useState} from 'react';
import {X} from 'lucide-react';

const kinds:any={comfyui:'ComfyUI',runninghub:'RunningHub',colab:'Colab',tela:'tela'};
const NEW_PROFILE:any={
  comfyui:{comfy_url:'http://127.0.0.1:8188'},
  runninghub:{runninghub_url:'https://www.runninghub.cn',workflow_id:'',instance_type:'default',image_workflow_ids:{},audio_workflow_ids:{},motion_workflow_ids:{}},
  colab:{colab_url:''},
  tela:{tela_url:'http://127.0.0.1:8765'},
};
const URL_FIELD:any={comfyui:['comfy_url','ComfyUI 網址','http://127.0.0.1:8188'],colab:['colab_url','H3_API_URL','https://….trycloudflare.com'],tela:['tela_url','tela 網址','http://127.0.0.1:8765']};
const SECRET:any={runninghub:['runninghub_key','API Key'],colab:['colab_token','H3_API_TOKEN'],tela:['tela_token','Colab token（遠端才需要）']};

function WorkflowIds({profile,config,onChange}:any){
  const [split,setSplit]=useState(false);
  const rows=[{key:'video',name:'H3 影片',value:profile.workflow_id||''},...(config.image_workflows||[]).map((d:any)=>({key:'image:'+d.id,name:d.name,value:profile.image_workflow_ids?.[d.id]||''})),...(config.audio_workflows||[]).map((d:any)=>({key:'audio:'+d.id,name:d.name,value:profile.audio_workflow_ids?.[d.id]||''})),...(config.motion_workflows||[]).map((d:any)=>({key:'motion:'+d.id,name:d.name,value:profile.motion_workflow_ids?.[d.id]||''}))];
  const groups:any[]=[];
  rows.forEach(row=>{const group=!split&&row.value?groups.find(g=>g.value===row.value):null;if(group)group.rows.push(row);else groups.push({value:row.value,rows:[row]});});
  function change(group:any,value:string){const next={...profile,image_workflow_ids:{...profile.image_workflow_ids},audio_workflow_ids:{...profile.audio_workflow_ids},motion_workflow_ids:{...profile.motion_workflow_ids}};for(const r of group.rows){const [kind,key]=r.key.split(':');if(kind==='video')next.workflow_id=value;else next[kind+'_workflow_ids'][key]=value;}onChange(next);}
  return <details className="provider-workflows"><summary>工作流 ID（{rows.filter(r=>r.value).length}/{rows.length}）</summary><label className="check-row"><input type="checkbox" checked={split} onChange={e=>setSplit(e.target.checked)}/>分開編輯相同 ID</label>{groups.map(g=><label className="field" key={g.rows.map((r:any)=>r.key).join('|')}><span>{g.rows.map((r:any)=>r.name).join(' / ')}</span><input value={g.value} inputMode="numeric" onChange={e=>change(g,e.target.value.trim())} placeholder="未設定"/></label>)}</details>;
}

function CheckResult({result}:any){
  if(!result)return null;
  if(!result.ok)return <p className="error-message">{result.error}</p>;
  if(result.note)return <p className="help">{result.note}</p>;
  if(result.models)return <p className="help">連線正常{result.gpu?' · '+(result.gpu.name||JSON.stringify(result.gpu)):''} · 模型 {result.models.length} 個</p>;
  const features=result.features||[];
  return <ul className="check-result">{features.map((f:any)=><li key={f.name} className={f.missing.length?'missing':'ready'}><span>{f.name}</span>{f.missing.length?<small>缺少 {f.missing.join(', ')}</small>:<small>可用</small>}</li>)}</ul>;
}

export function ProviderSettings({settings,onChange,config,api,notify}:any){
  const list=settings.provider_profiles||[];
  const [checks,setChecks]=useState<any>({}),[testing,setTesting]=useState('');
  const patch=(id:string,change:any)=>onChange({...settings,provider_profiles:list.map((p:any)=>p.id===id?{...p,...change}:p)});
  async function test(p:any){
    setTesting(p.id);
    try{await api('/settings',{method:'PUT',body:JSON.stringify({provider_profiles:list})});const r=await api('/connections/check?profile_id='+encodeURIComponent(p.id),{method:'POST'});setChecks({...checks,[p.id]:r});}
    catch(e:any){notify(e.message);}finally{setTesting('');}
  }
  return <section className="connection-block provider-settings"><h3>生成來源</h3>
    <div className="provider-add">{Object.keys(kinds).map(kind=><button key={kind} onClick={()=>onChange({...settings,provider_profiles:[...list,{id:crypto.randomUUID(),provider:kind,name:kinds[kind]+' '+(list.filter((p:any)=>p.provider===kind).length+1),...NEW_PROFILE[kind]}]})}>新增 {kinds[kind]}</button>)}</div>
    {list.map((p:any)=>{const url=URL_FIELD[p.provider],secret=SECRET[p.provider];
      return <details className="provider-card" key={p.id}><summary><strong>{p.name}</strong><span>{kinds[p.provider]}</span></summary>
        <div className="field-grid">
          <label className="field"><span>名稱</span><input value={p.name} onChange={e=>patch(p.id,{name:e.target.value})}/></label>
          {p.provider==='runninghub'?<>
            <label className="field"><span>API 網址</span><select value={p.runninghub_url} onChange={e=>patch(p.id,{runninghub_url:e.target.value})}><option>https://www.runninghub.cn</option><option>https://www.runninghub.ai</option></select></label>
            <label className="field"><span>機型</span><select value={p.instance_type||'default'} onChange={e=>patch(p.id,{instance_type:e.target.value})}><option value="default">Standard · 24 GB</option><option value="plus">Plus · 48 GB</option><option value="ultra">Ultra · 96 GB</option></select></label>
          </>:<label className="field wide"><span>{url[1]}</span><input value={p[url[0]]||''} placeholder={url[2]} onChange={e=>patch(p.id,{[url[0]]:e.target.value})}/></label>}
          {secret&&<label className="field wide"><span>{secret[1]}</span><span className="secret-input"><input type="password" autoComplete="off" value={p[secret[0]]||''} placeholder={p[secret[0]+'_saved']&&!p['clear_'+secret[0]]?'已儲存':'未設定'} onChange={e=>patch(p.id,{[secret[0]]:e.target.value,['clear_'+secret[0]]:false})}/>{(p[secret[0]+'_saved']||p[secret[0]])&&<button title="移除" aria-label="移除金鑰" onClick={()=>patch(p.id,{[secret[0]]:'',['clear_'+secret[0]]:true,[secret[0]+'_saved']:false})}><X size={13}/></button>}</span></label>}
        </div>
        {p.provider==='runninghub'&&<WorkflowIds profile={p} config={config} onChange={(next:any)=>patch(p.id,next)}/>}
        {p.provider==='colab'&&<p className="help">colab/Yukine_Palette_Colab.ipynb 最後一格顯示的網址與 token。</p>}
        {p.provider==='tela'&&<p className="help">本機：tela serve 的網址。Colab：填 H3_API_URL 與 token。</p>}
        <CheckResult result={checks[p.id]}/>
        <div className="template-actions">{p.provider!=='runninghub'&&<button disabled={testing===p.id} onClick={()=>test(p)}>{testing===p.id?'測試中…':'儲存並測試'}</button>}{!p.id.startsWith('default:')&&<button onClick={()=>onChange({...settings,provider_profiles:list.filter((x:any)=>x.id!==p.id)})}>移除</button>}</div>
      </details>;})}
  </section>;
}
