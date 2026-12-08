"""Image workflows: declarative field bindings plus reusable graph transforms."""
import json
from typing import Literal
from pydantic import BaseModel, Field
from .sources import Provider
from .tela_options import TelaOptions
from .workflow import ROOT, Reference
from . import fields

REGISTRY = json.loads((ROOT / 'workflows/image_registry.json').read_text(encoding='utf-8'))

class LoRA(BaseModel):
    name: str = Field(default='', max_length=500)
    strength: float = Field(default=1, ge=-20, le=20, allow_inf_nan=False)
    enabled: bool = True

class ImageGeneration(BaseModel):
    provider_profile_id: str | None = None
    kind: Literal['image'] = 'image'
    provider: Provider = 'comfyui'
    tela: TelaOptions | None = None
    workflow: str
    values: dict = Field(default_factory=dict)
    image_assets: dict[str,str] = Field(default_factory=dict)
    text_sources: dict[str,str] = Field(default_factory=dict)
    loras: list[LoRA] = Field(default_factory=list, max_length=30)

    @property
    def references(self):
        return [Reference(asset_id=id) for id in dict.fromkeys(self.image_assets.values()) if id]

def catalog():
    return [{'id':key,'name':d['name'],'version':d['version'],'supports_lora':'lora' in d,
             'fields':[fields.public(f) for f in fields.all_fields(d)]}
            for key,d in REGISTRY.items()]

def definition(spec):
    if spec.workflow not in REGISTRY: raise ValueError('不支援的圖片工作流。')
    return REGISTRY[spec.workflow]

def resolve_text(spec, project):
    known={f['key']:f for f in definition(spec)['fields']}
    return fields.resolve_text(spec,known,project,'圖片提示詞需要連接此專案的文字節點。')

def rewire(graph, replacements):
    for node in graph.values():
        for key,value in list(node['inputs'].items()):
            if isinstance(value,list) and len(value)==2 and value[0] in replacements:
                node['inputs'][key]=replacements[value[0]].copy()

def compile_references(graph, entry, files):
    """One load→resize chain per reference image, wired to images.image_0, image_1, …
    in order, so <Picture N> in the prompt matches the N-th filled slot."""
    chain=entry['chain']; template={id:json.loads(json.dumps(graph[id])) for id in chain}
    for i,filename in enumerate(files):
        if i==0:
            ids={id:id for id in chain}
        else:
            start=max(int(k) for k in graph)+1
            ids={id:str(start+j) for j,id in enumerate(chain)}
            for old,new in ids.items():
                node=json.loads(json.dumps(template[old]))
                for key,value in node['inputs'].items():
                    if isinstance(value,list) and len(value)==2 and value[0] in ids: node['inputs'][key]=[ids[value[0]],value[1]]
                graph[new]=node
        graph[ids[entry['load']]]['inputs']['image']=filename
        graph[entry['node']]['inputs'][entry['input'].format(i=i)]=[ids[entry['output']],0]

def compile_image(spec, assets, filenames=None, seed=0):
    entry=definition(spec)
    if spec.text_sources: raise ValueError('請先解析文字連線。')
    graph=fields.template(entry['template'])
    registry={f['key']:f for f in entry['fields']}
    if set(spec.image_assets)-{k for k,f in registry.items() if f['type']=='image'}: raise ValueError('此功能不接受指定的圖片輸入。')
    for key,f in registry.items():
        node=graph.get(f.get('node'))
        if f['type']!='seed' and (not node or f['input'] not in node['inputs']): raise ValueError(f'工作流欄位映射已失效：{key}，請更新 registry。')
    mapping=[]; multi=[]
    for key,f in registry.items():
        if f['type']!='image': continue
        id=spec.image_assets.get(key)
        if not id and f.get('optional'):
            if f.get('multi'): multi.append(None)
            continue
        asset=assets.get(id)
        if not asset or asset.get('kind')!='image': raise ValueError(f"請選擇 {f['label']}。")
        value=(filenames or {}).get(id,asset['filename'])
        mapping.append({'id':id,'name':asset['name'],'field':key})
        if f.get('multi'): multi.append(value)
        else: graph[f['node']]['inputs'][f['input']]=value
    values=fields.apply_values(entry,graph,spec.values,fields.all_fields(entry),seed)
    if clip:=entry.get('model_clip'):
        graph[clip['node']]['inputs'][clip['input']]=clip['models'][values['model']]
    if multi_image:=entry.get('multi_image'):
        files=[v for v in multi if v]
        if None in multi[:len(files)]: raise ValueError('參考圖請依序填入，不要跳過中間的欄位。')
        compile_references(graph,multi_image,files)
    if match:=entry.get('match_input'):
        if values.get(match['field'])==match['value']:
            id=str(max(int(k) for k in graph)+1)
            graph[id]={'class_type':'GetImageSize','inputs':{'image':list(match['image'])}}
            graph[match['node']]['inputs'].update(width=[id,0],height=[id,1])
            graph.pop(match['remove'],None)
    if branch:=entry.get('optional_branch'):
        if not spec.image_assets.get(branch['field']):
            rewire(graph,branch['rewire'])
            for id in branch['remove']: graph.pop(id,None)
    if spec.loras and 'lora' not in entry: raise ValueError('此工作流沒有開放 LoRA。')
    if chain:=entry.get('lora'):
        previous=chain['source']
        for i,lora in enumerate(spec.loras):
            if not lora.enabled or not lora.name.strip(): continue
            id=str(max(int(k) for k in graph)+1)
            graph[id]={'class_type':'LoraLoaderModelOnly','inputs':{'model':previous,'lora_name':lora.name.strip(),'strength_model':lora.strength}}
            previous=[id,0]
        rewire(graph,{chain['placeholder']:previous})
        graph.pop(chain['placeholder'],None)
    # Without a seed field the sampler still gets the task seed; other inputs keep template values.
    if entry.get('sampler') and 'seed' not in registry: graph[entry['sampler']]['inputs']['seed']=seed
    for node in graph.values():
        for value in node['inputs'].values():
            if isinstance(value,list) and len(value)==2 and str(value[0]) not in graph: raise ValueError('工作流有遺失的節點連線。')
    return {'workflow':graph,'prompt':values.get('prompt',''),'mapping':mapping,'seed':str(values.get('seed',seed)),'output_nodes':[entry['output']],'workflow_version':entry['version']}
