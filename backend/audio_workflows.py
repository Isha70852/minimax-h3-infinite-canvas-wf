"""Extensible audio registry: only declared fields may override supplied templates."""
import json
from typing import Literal
from pydantic import BaseModel, Field
from .sources import Provider
from .workflow import ROOT, Reference
from . import fields

REGISTRY = json.loads((ROOT/'workflows/audio_registry.json').read_text(encoding='utf-8'))

class AudioGeneration(BaseModel):
    provider_profile_id: str | None = None
    kind: Literal['audio'] = 'audio'
    provider: Provider = 'comfyui'
    workflow: str
    values: dict[str, str | float | bool | int] = Field(default_factory=dict)
    audio_asset_id: str | None = None
    audio_assets: dict[str,str] = Field(default_factory=dict)
    text_sources: dict[str,str] = Field(default_factory=dict)

    @property
    def references(self):
        return [Reference(asset_id=id) for id in dict.fromkeys([*self.audio_assets.values(), *([self.audio_asset_id] if self.audio_asset_id else [])]) if id]

def catalog():
    return [{'id':key, **{k:v for k,v in entry.items() if k not in ('output','fields','active_nodes','template')},
             'fields':[fields.public(f) for f in fields.all_fields(entry)]}
            for key,entry in REGISTRY.items()]

def definition(spec):
    entry = REGISTRY.get(spec.workflow)
    if not entry: raise ValueError('不支援的音樂／TTS 功能。')
    return entry

def resolve_text(spec, project):
    known={f['key']:f for f in definition(spec)['fields']}
    if any(k not in known or known[k]['type']!='text' for k in spec.text_sources): raise ValueError('此欄位不支援文字連線。')
    return fields.resolve_text(spec,known,project,'連接的文字節點不存在。')

def compile_audio(spec, assets, filenames=None, seed=0):
    entry=definition(spec)
    if spec.text_sources: raise ValueError('請先解析專案文字連線。')
    graph=fields.template(entry['template'])
    if entry.get('active_nodes'):
        graph={k:v for k,v in graph.items() if k in entry['active_nodes']}
    registry={f['key']:f for f in entry['fields']}
    audio_fields={k for k,f in registry.items() if f['type']=='audio'}
    if set(spec.audio_assets)-audio_fields: raise ValueError('此功能不支援指定的聲音欄位。')
    if spec.audio_asset_id and not audio_fields: raise ValueError('此功能不接受聲音輸入。')
    def audio_id(key):
        return spec.audio_assets.get(key) or (spec.audio_asset_id if key=='audio' else None)
    mapping=[]
    for key in audio_fields:
        f=registry[key]
        asset=assets.get(audio_id(key) or audio_id(f.get('fallback','')))
        if not asset or asset.get('kind')!='audio': raise ValueError('請選擇或連接一個聲音素材。')
        graph[f['node']]['inputs'][f['input']]=(filenames or {}).get(asset['id'],asset['filename'])
        mapping.append({'id':asset['id'],'name':asset['name'],'field':key})
    values=fields.apply_values(entry,graph,spec.values,fields.all_fields(entry),seed)
    return {'workflow':graph,'prompt':str(values.get('text',values.get('lyrics',''))),'mapping':mapping,
            'seed':str(values['seed']) if 'seed' in values else 'template','output_nodes':[entry['output']],'workflow_version':entry['version']}
