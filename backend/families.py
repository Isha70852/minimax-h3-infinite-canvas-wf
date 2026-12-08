"""One table of spec families: model class, compiler, text resolution and RunningHub workflow IDs."""
from typing import Annotated, Union

from pydantic import Discriminator, Tag

from . import custom_workflows, image_workflows, motion_workflows, tela, audio_workflows
from .audio_workflows import AudioGeneration
from .custom_workflows import CustomGeneration
from .image_workflows import ImageGeneration
from .motion_workflows import MotionGeneration
from .sources import supports
from .workflow import Generation, compile_workflow


def _kind(value):
    if isinstance(value, dict):
        return value.get('kind') or 'video'
    return getattr(value, 'kind', 'video')


Spec = Annotated[Union[
    Annotated[Generation, Tag('video')],
    Annotated[ImageGeneration, Tag('image')],
    Annotated[AudioGeneration, Tag('audio')],
    Annotated[MotionGeneration, Tag('motion')],
    Annotated[CustomGeneration, Tag('custom')],
], Discriminator(_kind)]

MODELS = {'video': Generation, 'image': ImageGeneration, 'audio': AudioGeneration, 'motion': MotionGeneration, 'custom': CustomGeneration}
# Canvas node kinds that may run each family.
NODE_KINDS = {'video': ('generation',), 'image': ('imagegen',), 'audio': ('music', 'tts'), 'motion': ('motiongen',), 'custom': ('custom',)}


def family(spec):
    return spec.kind


def parse(value):
    kind = _kind(value)
    if kind not in MODELS:
        raise ValueError('不支援的生成類型：' + str(kind))
    return MODELS[kind](**value)


def workflow_of(spec):
    return getattr(spec, 'workflow', None)


def check_source(spec):
    reason = supports(spec.provider, family(spec), workflow_of(spec))
    if reason:
        raise ValueError(reason)


def compile(spec, assets, filenames=None, seed=0):
    check_source(spec)
    kind = family(spec)
    if spec.provider == 'tela':
        if kind == 'video':
            return tela.compile_video(spec, assets, filenames, seed)
        return tela.compile_image(spec, image_workflows.definition(spec), assets, filenames, seed)
    if kind == 'video':
        return compile_workflow(spec, assets, filenames, seed)
    if kind == 'image':
        return image_workflows.compile_image(spec, assets, filenames, seed)
    if kind == 'audio':
        return audio_workflows.compile_audio(spec, assets, filenames, seed)
    if kind == 'motion':
        return motion_workflows.compile_motion(spec, assets, filenames, seed)
    return custom_workflows.compile_custom(spec, assets, filenames, seed)


def resolve_text(spec, project):
    kind = family(spec)
    if kind == 'video':
        return spec  # video prompt sources are resolved by the runner (prompt_source)
    module = {'image': image_workflows, 'audio': audio_workflows, 'motion': motion_workflows, 'custom': custom_workflows}[kind]
    return module.resolve_text(spec, project)


def runninghub_workflow_id(spec, settings):
    kind = family(spec)
    if kind == 'video':
        return settings.get('workflow_id', '')
    if kind == 'custom':
        package = custom_workflows.get_version(spec.package_id, spec.version)
        return package.get('runninghub_ids', {}).get(spec.provider_profile_id or 'default:runninghub', '')
    return settings.get(kind + '_workflow_ids', {}).get(spec.workflow, '')


def fixed_seed(spec):
    """The seed requested by the spec, or None for a fresh random seed."""
    if family(spec) == 'video':
        if spec.seed_mode == 'randomize' or spec.noise_seed is None:
            return None
        return int(spec.noise_seed)
    value = getattr(spec, 'values', {}).get('seed')
    try:
        value = int(value)
    except (TypeError, ValueError):
        return None
    return value if value >= 0 else None
