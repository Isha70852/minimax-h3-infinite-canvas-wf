"""Shared registry-field handling for image, audio and motion workflows.

A registry field is {key, label, type, node, input, default, ...}. Optional keys:
  group: 'basic' (default) | 'advanced' | 'expert'  — where the UI shows it
  targets: [[node, input], ...]  — extra inputs that receive the same value
  multiple: n                   — integers must be a multiple of n
  seed_max: n                   — seed fields wrap the task seed into 0..n
Seed fields (type 'seed') hold -1 for a fresh random seed per run or a fixed value.

Every other scalar input of a template is exposed automatically as an expert field
keyed '@<node>.<input>', unless the registry lists it in `hidden_inputs` or it is
an output/upload/preview widget. Those keys keep template values unless set.
"""
import json
import math
from functools import lru_cache

from .workflow import ROOT

TYPES = ('text', 'string', 'select', 'boolean', 'integer', 'number', 'seed', 'image', 'audio', 'video')
MEDIA_TYPES = ('image', 'audio', 'video')
SEED_MAX = 2 ** 63 - 1
# Widgets that only name outputs, show previews or hold upload placeholders.
SKIP_INPUTS = {'filename_prefix', 'preview', 'audioUI', 'upload', 'save_output', 'save_metadata', 'pingpong',
               'loop_count', 'fw_video_preview', 'batch_size', 'images', 'image', 'audio', 'video', 'file', 'text'}
INTEGER_SUFFIXES = ('steps', '_k', 'count', 'frames', 'length', 'width', 'height', 'tokens', 'beams', 'runs', 'interval',
                    'layers', 'multiple', 'window', 'chunks', 'index', 'objects', 'seed', 'size', 'rate', 'resolution_steps')
INTEGER_NAMES = {'top_k', 'max_duration', 'crf', 'penalty_window'}
SKIP_CLASSES = {'PreviewAny', 'PreviewImage', 'PreviewAudio', 'Note', 'MarkdownNote'}


@lru_cache(maxsize=64)
def _template(name, mtime):
    return json.loads((ROOT / 'workflows' / name).read_text(encoding='utf-8-sig'))


def template(name):
    """Fresh copy of a runtime graph."""
    path = ROOT / 'workflows' / name
    return json.loads(json.dumps(_template(name, path.stat().st_mtime)))


def targets(f):
    main = [[f['node'], f['input']]] if f.get('node') and f.get('input') else []
    return main + [list(t) for t in f.get('targets', [])]


def validate(f, value):
    """Normalize one value for field f or raise a ValueError naming the field."""
    label, kind = f.get('label', f['key']), f['type']
    if kind in ('text', 'string', 'select'):
        if not isinstance(value, str) or len(value) > 100000 or (not value.strip() and not f.get('optional') and kind != 'text'):
            raise ValueError(f'請填寫 {label}。')
        if kind == 'text' and not value.strip() and not f.get('optional'):
            raise ValueError(f'請填寫 {label}。')
        if kind == 'select' and value not in f['options']:
            raise ValueError(f'{label} 不支援這個選項。')
        return value
    if kind == 'boolean':
        if value in ('true', 'false'):  # older audio specs stored booleans as strings
            value = value == 'true'
        if not isinstance(value, bool):
            raise ValueError(f'{label} 必須為 true 或 false。')
        return value
    if kind == 'seed':
        if isinstance(value, str) and value.strip().lstrip('-').isdigit():
            value = int(value)
        if isinstance(value, bool) or not isinstance(value, int) or not -1 <= value <= f.get('seed_max', SEED_MAX):
            raise ValueError(f'{label} 請填 -1（隨機）或非負整數。')
        return value
    if kind in ('integer', 'number'):
        if isinstance(value, str):
            try:
                value = float(value)
            except ValueError:
                raise ValueError(f'{label} 必須為數字。') from None
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            raise ValueError(f'{label} 必須為數字。')
        if not f.get('min', -math.inf) <= value <= f.get('max', math.inf):
            raise ValueError(f'{label} 超出範圍。')
        if kind == 'integer':
            if value != int(value):
                raise ValueError(f'{label} 必須為整數。')
            value = int(value)
            if f.get('multiple') and value % f['multiple']:
                raise ValueError(f"{label} 需為 {f['multiple']} 的倍數。")
        return value
    raise ValueError(f'未知的欄位類型：{kind}')


def seed_value(f, value, task_seed):
    """A fixed seed wins; -1 uses the task seed, wrapped to the node's range."""
    if value is not None and int(value) >= 0:
        return int(value)
    return task_seed % (f.get('seed_max', SEED_MAX) + 1)


def resolve_text(spec, fields, project, message):
    values = dict(spec.values)
    for key, node_id in spec.text_sources.items():
        node = next((n for n in project.get('nodes', []) if n['id'] == node_id), None)
        if key not in fields or fields[key]['type'] != 'text' or not node or node.get('data', {}).get('kind') != 'text':
            raise ValueError(message)
        values[key] = node['data'].get('text', '')
    return spec.model_copy(update={'values': values, 'text_sources': {}})


def auto_fields(entry, graph):
    """Expert fields for every scalar template input the registry does not already bind."""
    bound = {tuple(t) for f in entry['fields'] for t in targets(f)}
    hidden = {tuple(x.split('.', 1)) for x in entry.get('hidden_inputs', [])}
    active = set(entry.get('active_nodes') or graph)
    # The LoRA placeholder is replaced by the compiler, and unreachable nodes never run.
    hidden_nodes = {*entry.get('hidden_nodes', []), entry.get('lora', {}).get('placeholder')} | (set(graph) - reachable(graph, entry))
    result = []
    for node_id, node in graph.items():
        if node_id not in active or node['class_type'] in SKIP_CLASSES or node_id in hidden_nodes:
            continue
        for name, value in node['inputs'].items():
            if isinstance(value, list) or (node_id, name) in bound or (node_id, name) in hidden or name in SKIP_INPUTS:
                continue
            if name.endswith('_name') or name in ('ckpt_name',):
                kind = 'string'
            elif isinstance(value, bool):
                kind = 'boolean'
            elif isinstance(value, int):
                # Templates store 1 for floats such as denoise or cfg; only count-like names are integers.
                kind = 'integer' if name.endswith(INTEGER_SUFFIXES) or name in INTEGER_NAMES else 'number'
            elif isinstance(value, float):
                kind = 'number'
            elif isinstance(value, str):
                kind = 'string'
            else:
                continue
            title = node.get('_meta', {}).get('title') or node['class_type']
            result.append({'key': f'@{node_id}.{name}', 'label': name, 'node_label': f'{title} #{node_id}', 'type': kind,
                           'node': node_id, 'input': name, 'default': value, 'group': 'expert', 'optional': True})
    return result


def reachable(graph, entry):
    """Nodes feeding the declared output(s); everything else is an unused example node."""
    outputs = entry.get('output')
    roots = [outputs] if isinstance(outputs, str) else list(outputs or [])
    if not roots:
        return set(graph)
    seen, stack = set(), [r for r in roots if r in graph]
    while stack:
        node_id = stack.pop()
        if node_id in seen:
            continue
        seen.add(node_id)
        for value in graph[node_id]['inputs'].values():
            if isinstance(value, list) and len(value) == 2 and str(value[0]) in graph:
                stack.append(str(value[0]))
    # Nodes a transform may wire in later (multi-image chains, optional branches) stay visible.
    for key in ('multi_image', 'match_input', 'optional_branch'):
        spec = entry.get(key) or {}
        seen |= {str(v) for v in (spec.get('chain') or [])} | {str(spec[k]) for k in ('node', 'load', 'output', 'remove') if k in spec}
    return seen


def all_fields(entry):
    graph = template(entry['template'])
    return entry['fields'] + auto_fields(entry, graph)


def public(f):
    return {k: v for k, v in f.items() if k not in ('node', 'input', 'targets')}


def apply_values(entry, graph, values, fields, task_seed):
    """Write registry and expert values into graph. Returns normalized values."""
    known = {f['key']: f for f in fields}
    unknown = [k for k in values if k not in known]
    if unknown:
        raise ValueError('此工作流不支援參數：' + '、'.join(unknown) + '（工作流可能已更新，請重設節點參數）。')
    result = {}
    for key, f in known.items():
        if f['type'] in MEDIA_TYPES:
            continue
        if key.startswith('@') and key not in values:
            continue
        value = validate(f, values.get(key, f.get('default')))
        if f['type'] == 'seed':
            value = seed_value(f, value, task_seed)
        result[key] = value
        for node_id, name in targets(f):
            if node_id in graph:
                graph[node_id]['inputs'][name] = value
    return result
