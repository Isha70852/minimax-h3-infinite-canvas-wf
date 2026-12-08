"""Compile canvas H3 video / H3 Image specs into tela serve requests (no ComfyUI graph, no second pass)."""
import math
import re

from .tela_options import TelaOptions
from .workflow import ASPECTS, LORAS, ordered_references, translate_prompt

DEFAULT_MODELS = {
    'video_t2v': 'minimax-h3-fl2va-int4.safetensors',
    'video_ref': 'minimax-h3-ref2va-int4.safetensors',
    'image': 'minimax-h3-image-int4.safetensors',
}
# Existing ComfyUI checkpoints tela can load directly from the ComfyUI models folder.
KNOWN_MODELS = [
    'minimax-h3-fl2va-int4.safetensors', 'minimax-h3-ref2va-int4.safetensors',
    'minimax_h3_fl2va_int8_convrot.safetensors', 'minimax_h3_fl2va_pruned_int8_convrot.safetensors',
    'Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors', 'minimax_h3_hybrid_fl2va_ref2va_b25-49-int8_r.safetensors',
]
IMAGE_MODELS = ['minimax-h3-image-int4.safetensors']
PIKA_KNOTS = '1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0'
LIGHTX2V_8_KNOTS = '1.0,0.976744,0.947368,0.909091,0.857143,0.782609,0.666667,0.461538,0.0'
ACCEL = {
    'none': {'name': '不加速', 'lora': ''},
    'pika': {'name': 'Pika 6 步', 'lora': 'pika_h3_flex_ref2va_v1_bf16.safetensors', 'knots': PIKA_KNOTS},
    'lightx2v_8': {'name': 'LightX2V 8 步', 'lora': 'minimax_h3_fl2v_turbo_8step_v1.0_768p_comfyui_bf16.safetensors',
                   'sampler': 'euler', 'cfg': 1.0, 'shift': '6/3', 'knots': LIGHTX2V_8_KNOTS},
    'lightx2v': {'name': 'LightX2V 4 步', 'lora': LORAS[1], 'sampler': 'euler', 'cfg': 1.0, 'shift': '6/3', 'steps': 4},
    't8': {'name': 'T8 4 步', 'lora': LORAS[0], 'sampler': 'euler', 'cfg': 1.0, 'steps': 4},
}


def accel_for(mode, choice):
    if choice == 'auto':
        return 'pika' if mode == 'Ref2VA' else 'lightx2v_8'
    return choice


def lora_spec(name, strength, model):
    # INT4 / NVFP4 checkpoints keep LoRAs as a runtime branch; INT8 / BF16 fold them at load time.
    quantized = bool(re.search(r'int4|nvfp4', model, re.I))
    return f'{name}:{strength:g}' + (':branch' if quantized else '')


def size_for(aspect_ratio, megapixels, multiple=32):
    match = re.match(r'\s*(\d+)\s*:\s*(\d+)', aspect_ratio or '')
    if not match:
        raise ValueError('不支援的畫面比例。')
    rw, rh = int(match[1]), int(match[2])
    pixels = megapixels * 1_000_000
    width = math.sqrt(pixels * rw / rh)
    height = width * rh / rw
    snap = lambda v: max(multiple, int(round(v / multiple)) * multiple)
    return f'{snap(width)}x{snap(height)}'


def frames_for(seconds):
    # MiniMax H3 latents step 17 frames after the first 5 at 24 fps (22, 39, 56, 73 …).
    return 17 * max(1, round((seconds * 24 - 5) / 17)) + 5


def path_of(asset, filenames):
    return (filenames or {}).get(asset['id'], asset['filename'])


def compile_video(spec, assets, filenames=None, seed=0):
    options = spec.tela or TelaOptions()
    if spec.two_pass:
        raise ValueError('tela 不支援二採放大，請關閉二採或改用 ComfyUI 來源。')
    if spec.motion_context:
        raise ValueError('tela 不支援導演台接續（Motion Context），請改用 ComfyUI 來源。')
    if spec.engine == 'hyperflow':
        raise ValueError('tela 不支援 HyperFlow 引擎，請改用標準 H3 或 ComfyUI 來源。')
    if spec.aspect_ratio not in ASPECTS:
        raise ValueError('不支援的畫面比例。')
    refs = ordered_references(spec, assets)
    prompt = translate_prompt(spec.prompt, refs)
    reference = spec.mode == 'Ref2VA'
    model = options.model.strip() or DEFAULT_MODELS['video_ref' if reference else 'video_t2v']
    body = {'model': model, 'prompt': prompt, 'seed': seed, 'size': size_for(spec.aspect_ratio, spec.megapixels),
            'frames': frames_for(spec.duration)}
    request_options = []
    for ref in refs:
        if ref['role'] in ('first', 'last'):
            body[ref['role'] + '_frame'] = path_of(ref, filenames)
    body['refs'] = [path_of(r, filenames) for r in refs if r['role'] == 'reference']
    if spec.drive_audio_asset_id:
        audio = assets[spec.drive_audio_asset_id]
        if audio['kind'] != 'audio':
            raise ValueError('Drive audio 必須是聲音素材。')
        if not reference:
            raise ValueError('tela 的首尾幀模式不接受額外參考聲音，請改用參考生影片。')
        body['refs'].append(path_of(audio, filenames))
    if not body['refs']:
        del body['refs']
    audio_mode = options.audio
    if audio_mode == 'auto':
        audio_mode = 'forced' if spec.audio_mode == 'lock_source' else 'generate'
    body['audio'] = audio_mode
    preset = ACCEL[accel_for(spec.mode, options.accel)]
    loras = []
    if preset['lora'] and spec.lora_enabled:
        loras.append(lora_spec(preset['lora'], options.accel_strength, model))
    if spec.lora_enabled:
        loras += [lora_spec(l.name.strip(), l.strength, model) for l in spec.extra_loras if l.enabled and l.name.strip()]
    request_options += ['lora=' + l for l in loras] or ['lora=none']
    for key in ('knots', 'shift'):
        value = getattr(options, key, '') or (preset.get(key) if not (key == 'knots' and options.steps) else '')
        if value:
            request_options.append(f'{key}={value}')
    steps = options.steps or preset.get('steps')
    if steps:
        body['steps'] = steps
    cfg = options.cfg if options.cfg is not None else preset.get('cfg')
    if cfg is not None:
        body['cfg'] = cfg
    sampler = options.sampler or preset.get('sampler')
    if sampler:
        body['sampler'] = sampler
    request_options.append('spark=' + ('on' if options.spark else 'off'))
    body['options'] = request_options
    return {'request': {'kind': 'video', 'endpoint': '/v1/videos', 'body': body}, 'prompt': prompt,
            'mapping': [{k: r[k] for k in ('id', 'name', 'kind', 'role', 'alias', 'tag')} for r in refs],
            'seed': str(seed), 'output_nodes': [], 'engine': 'tela', 'workflow_version': 1}


def compile_image(spec, entry, assets, filenames=None, seed=0):
    options = spec.tela or TelaOptions()
    values = {f['key']: spec.values.get(f['key'], f.get('default')) for f in entry['fields']}
    prompt = str(values.get('prompt') or '').strip()
    if not prompt:
        raise ValueError('請輸入提示詞。')
    refs = []
    for f in entry['fields']:
        asset_id = spec.image_assets.get(f['key']) if f['type'] == 'image' else None
        if asset_id:
            asset = assets.get(asset_id)
            if not asset or asset['kind'] != 'image':
                raise ValueError('參考圖不存在或不是圖片。')
            refs.append(path_of(asset, filenames))
    if spec.workflow == 'h3_edit' and not refs:
        raise ValueError('圖片編輯至少需要一張參考圖。')
    aspect = values.get('aspect_ratio') or ASPECTS[2]
    body = {'model': options.model.strip() or DEFAULT_MODELS['image'], 'prompt': prompt, 'seed': seed,
            'response_format': 'url', 'image_vae': 'auto'}
    if not str(aspect).startswith('跟隨') and not str(aspect).lower().startswith('match'):
        body['size'] = size_for(aspect, float(values.get('megapixels') or 4))
    if refs:
        body['refs'] = refs
    if options.steps:
        body['steps'] = options.steps
    if options.cfg is not None:
        body['cfg'] = options.cfg
    if options.sampler:
        body['sampler'] = options.sampler
    loras = [lora_spec(l.name.strip(), l.strength, body['model']) for l in spec.loras if l.enabled and l.name.strip()]
    body['options'] = ['lora=' + l for l in loras] or ['lora=none']
    endpoint = '/v1/images/edits' if refs else '/v1/images/generations'
    return {'request': {'kind': 'image', 'endpoint': endpoint, 'body': body}, 'prompt': prompt, 'seed': str(seed),
            'output_nodes': [], 'engine': 'tela', 'workflow_version': 1}


def catalog():
    return {'default_models': DEFAULT_MODELS, 'video_models': KNOWN_MODELS, 'image_models': IMAGE_MODELS,
            'accel': [{'id': 'auto', 'name': '自動'}] + [{'id': k, 'name': v['name'], 'lora': v['lora']} for k, v in ACCEL.items()]}
