"""Named generation sources. Each profile stores only its own kind's fields; public views never include secrets.

Older settings kept the default sources as flat top-level keys. Those keys are read only as a fallback for a
default source that has not been saved as a profile yet; the next save stores every source as a profile and
drops the flat keys.
"""
from urllib.parse import urlparse
from . import storage as db
from .sources import KINDS, FIELDS, ALL_FIELDS, SECRETS, URL_FIELD, LABELS, RUNNINGHUB_URLS

WORKFLOW_ID_MAPS = ('image_workflow_ids', 'audio_workflow_ids', 'motion_workflow_ids')


def blank(field):
    return {} if field in WORKFLOW_ID_MAPS else 'default' if field == 'instance_type' else ''


def default_profile(kind, settings):
    legacy = {f: settings.get(f, db.DEFAULT_SETTINGS.get(f, blank(f))) for f in FIELDS[kind]}
    name = settings.get('provider_default_names', {}).get('default:' + kind, LABELS[kind] + '（預設）')
    return {'id': 'default:' + kind, 'provider': kind, 'name': name, **legacy}


def profiles(settings):
    saved = [p for p in settings.get('provider_profiles', []) if p.get('provider') in KINDS]
    ids = {p['id'] for p in saved}
    defaults = [default_profile(kind, settings) for kind in KINDS if 'default:' + kind not in ids]
    ordered = defaults + saved
    # Defaults first, in kind order, then user-added sources in saved order.
    return sorted(ordered, key=lambda p: (not p['id'].startswith('default:'), KINDS.index(p['provider']) if p['id'].startswith('default:') else 0))


def public(settings, catalog=False):
    items = []
    for p in profiles(settings):
        if catalog:
            items.append({k: p[k] for k in ('id', 'provider', 'name')})
        else:
            items.append({**{k: v for k, v in p.items() if k not in SECRETS},
                          **{k + '_saved': bool(p.get(k)) for k in SECRETS if k in FIELDS[p['provider']]}})
    return items


def find(settings, ident):
    return next((p for p in profiles(settings) if p['id'] == ident), None)


def resolve(settings, spec):
    ident = spec.get('provider_profile_id') or 'default:' + spec['provider']
    p = find(settings, ident)
    if not p or p['provider'] != spec['provider']:
        raise ValueError('生成來源不存在或類型不相符，請重新選擇來源。')
    base = {k: v for k, v in settings.items() if k not in ALL_FIELDS and k != 'provider_profiles'}
    return {**base, **{f: p.get(f, blank(f)) for f in FIELDS[p['provider']]}, 'provider_profile_id': ident}


def validate(entry):
    kind = entry['provider']
    url = entry.get(URL_FIELD[kind], '')
    parsed = urlparse(url)
    if url and (parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password):
        raise ValueError('來源網址必須為 HTTP/HTTPS，且不可含帳密。')
    if kind == 'runninghub':
        if url.rstrip('/') not in RUNNINGHUB_URLS:
            raise ValueError('RunningHub 僅支援官方網址。')
        if entry['instance_type'] not in ('default', 'plus', 'ultra'):
            raise ValueError('不支援的 RunningHub 機型。')
        for value in [entry['workflow_id'], *(v for f in WORKFLOW_ID_MAPS for v in entry[f].values())]:
            if value and not str(value).strip().isdigit():
                raise ValueError('工作流 ID 必須為數字。')


def busy(ident):
    return any(r.get('status') in db.ACTIVE and (r.get('spec', {}).get('provider_profile_id') or 'default:' + r.get('spec', {}).get('provider', '')) == ident
               for r in db.all_records('runs'))


def merge(items, settings):
    old = {p['id']: p for p in profiles(settings)}
    result, ids = [], set()
    for p in items:
        ident, kind, name = p.get('id', ''), p.get('provider'), str(p.get('name', '')).strip()
        if not ident or ident in ids or kind not in KINDS or not name:
            raise ValueError('來源 ID、名稱或類型不正確。')
        ids.add(ident)
        if ident.startswith('default:') and ident != 'default:' + kind:
            raise ValueError('預設來源類型不可變更。')
        previous = old.get(ident, {})
        if previous and previous['provider'] != kind:
            raise ValueError('既有來源類型不可變更。')
        entry = {'id': ident, 'provider': kind, 'name': name}
        for f in FIELDS[kind]:
            if f in SECRETS:
                entry[f] = '' if p.get('clear_' + f) else p.get(f) or previous.get(f, '')
            else:
                value = p.get(f, previous.get(f, blank(f)))
                entry[f] = {k: str(v).strip() for k, v in value.items()} if f in WORKFLOW_ID_MAPS else str(value).strip()
        validate(entry)
        connection = (*SECRETS, *URL_FIELD.values())
        if previous and busy(ident) and any(entry.get(k) != previous.get(k) for k in connection if k in FIELDS[kind]):
            raise ValueError('此來源仍有執行中任務，請完成或取消後再變更連線與金鑰。')
        result.append(entry)
    for kind in KINDS:  # a default source can be renamed but never removed
        if 'default:' + kind not in ids:
            result.insert(0, old['default:' + kind])
    removed = set(old) - {p['id'] for p in result}
    if any(busy(ident) for ident in removed):
        raise ValueError('來源仍有執行中任務，請先等待完成或取消。')
    return result


def store(items):
    """Persist every source as a profile and drop the legacy flat keys."""
    current = db.settings()
    merged = merge(items, current)
    saved = {k: v for k, v in (db.get('settings', 'default') or {}).items() if k not in ALL_FIELDS and k != 'provider_default_names'}
    db.put('settings', 'default', {**saved, 'provider_profiles': merged})
    return merged


def secrets_in_use(settings):
    return [p[f] for p in profiles(settings) for f in SECRETS if p.get(f)]
