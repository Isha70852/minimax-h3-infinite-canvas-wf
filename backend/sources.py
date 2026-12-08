"""Generation source kinds: one table for connection fields, secrets and what each kind can run."""
from typing import Literal

Provider = Literal['comfyui', 'runninghub', 'colab', 'tela']
KINDS = ('comfyui', 'runninghub', 'colab', 'tela')
LABELS = {'comfyui': '本機 ComfyUI', 'runninghub': 'RunningHub', 'colab': 'Colab', 'tela': 'tela'}

# Connection fields stored on a source profile, per kind. The first field is the service URL.
FIELDS = {
    'comfyui': ('comfy_url',),
    'colab': ('colab_url', 'colab_token'),
    'tela': ('tela_url', 'tela_token'),
    'runninghub': ('runninghub_url', 'runninghub_key', 'workflow_id', 'instance_type',
                   'image_workflow_ids', 'audio_workflow_ids', 'motion_workflow_ids'),
}
ALL_FIELDS = tuple(dict.fromkeys(f for fields in FIELDS.values() for f in fields))
SECRETS = ('runninghub_key', 'colab_token', 'tela_token')
URL_FIELD = {kind: fields[0] for kind, fields in FIELDS.items()}
RUNNINGHUB_URLS = ('https://www.runninghub.ai', 'https://www.runninghub.cn')

# What each kind accepts. ComfyUI-based kinds run every compiled graph; tela runs MiniMax H3 only.
GRAPH_KINDS = ('comfyui', 'runninghub', 'colab')
TELA_IMAGE_WORKFLOWS = ('h3_t2i', 'h3_edit')


def supports(provider, family, workflow=None):
    """Return None when supported, else a short reason shown to the user."""
    if provider in GRAPH_KINDS:
        return None
    if provider == 'tela':
        if family == 'video' or (family == 'image' and workflow in TELA_IMAGE_WORKFLOWS):
            return None
        return 'tela 只支援 MiniMax H3 影片與 H3 Image。'
    return '不支援的生成來源。'


def capabilities():
    families = ('video', 'image', 'audio', 'motion', 'custom')
    return {kind: {'families': [f for f in families if f in ('video', 'image') or kind in GRAPH_KINDS],
                   'image_workflows': list(TELA_IMAGE_WORKFLOWS) if kind == 'tela' else None,
                   'two_pass': kind in GRAPH_KINDS, 'progress': kind in ('comfyui', 'colab', 'tela'),
                   'usage': kind == 'runninghub', 'graph': kind in GRAPH_KINDS} for kind in KINDS}
