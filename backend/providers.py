"""Generation source adapters. Submission is deliberately never retried automatically.

Every adapter takes the compiled job (see families.compile) and implements:
preflight(compiled) -> upload(asset) -> submit(compiled, client_id) -> query(task_id) -> cancel(task_id).
`download_headers` and `follow_redirects` apply to every file the runner fetches from the source,
outputs and latents alike.
"""
import asyncio
import json
from urllib.parse import urlencode, urlparse

import httpx
import websockets

from .storage import MEDIA


class ProviderRejected(ValueError):
    """The source explicitly rejected the request, so submission is not uncertain."""


def checked(response):
    response.raise_for_status()
    return response.json()


def rh_checked(response):
    body = checked(response)
    if body.get('code', 0) != 0:
        raise ProviderRejected(f"RunningHub {body.get('code')}: {body.get('msg', 'API error')}")
    return body.get('data', body)


def collect_outputs(history, base, output_nodes):
    """Split ComfyUI history outputs into media files and H3 latents."""
    outputs, latents = [], []
    for node_id, node in history.get('outputs', {}).items():
        if output_nodes and node_id not in output_nodes:
            continue
        for key in ('gifs', 'videos', 'images', 'audio', 'latents', 'meshes', 'models', 'files'):
            for item in node.get(key, []):
                if item.get('filename'):
                    url = base + '/view?' + urlencode({k: item[k] for k in ('filename', 'subfolder', 'type') if k in item})
                    (latents if key == 'latents' else outputs).append({'url': url, 'filename': item['filename'], 'node_id': str(node_id)})
    return outputs, latents


class Engine:
    kind = ''
    progress = False      # has a live progress channel (watch)
    download_headers = {}
    follow_redirects = True

    def __init__(self, settings):
        self.settings = settings
        self.output_nodes = settings.get('output_nodes', [])

    async def close(self):
        await self.client.aclose()

    async def watch(self, client_id, task_id, update):
        return None


class ComfyUI(Engine):
    kind = 'comfyui'
    progress = True

    def __init__(self, settings, base=None, headers=None):
        super().__init__(settings)
        self.base = (base or settings['comfy_url']).rstrip('/')
        self.download_headers = headers or {}
        self.client = httpx.AsyncClient(base_url=self.base, headers=self.download_headers, timeout=120, trust_env=False)

    async def cancel(self, task_id):
        queue = checked(await self.client.get('/queue'))
        (await self.client.post('/queue', json={'delete': [task_id]})).raise_for_status()
        if any(str(item[1]) == task_id for item in queue.get('queue_running', [])):
            (await self.client.post('/interrupt', json={'prompt_id': task_id})).raise_for_status()

    async def upload(self, asset):
        with (MEDIA / asset['filename']).open('rb') as file:
            body = checked(await self.client.post('/upload/image', files={'image': (asset['filename'], file)}, data={'type': 'input', 'overwrite': 'false'}))
        return '/'.join(x for x in (body.get('subfolder'), body['name']) if x)

    async def object_info(self):
        return checked(await self.client.get('/object_info'))

    async def preflight(self, compiled):
        graph = compiled['workflow']
        info = await self.object_info()
        missing = sorted({n['class_type'] for n in graph.values()} - info.keys())
        if missing:
            raise ProviderRejected(f'{self.label()}缺少節點：' + ', '.join(missing))
        # Server versions and model paths differ. Report mismatch before submitting.
        for node in graph.values():
            schema = info[node['class_type']].get('input', {})
            fields = {**schema.get('required', {}), **schema.get('optional', {})}
            for name in ('unet_name', 'lora_name', 'vae_name', 'clip_name', 'aspect_ratio'):
                value = node['inputs'].get(name)
                definition = fields.get(name)
                if value is not None and definition and isinstance(definition[0], list) and value not in definition[0]:
                    raise ProviderRejected(f'{self.label()} {name} 找不到 {value}；請確認模型檔案及節點版本。')

    def label(self):
        return 'ComfyUI'

    def rejected(self, body):
        return ProviderRejected(f'{self.label()}工作流驗證失敗：' + json.dumps(body, ensure_ascii=False)[:6000])

    async def submit(self, compiled, client_id):
        response = await self.client.post('/prompt', json={'prompt': compiled['workflow'], 'client_id': client_id})
        if response.status_code in (400, 422):
            try:
                body = response.json()
            except ValueError:
                body = response.text
            raise self.rejected(body)
        body = checked(response)
        if body.get('error') or body.get('node_errors'):
            raise self.rejected(body)
        return str(body['prompt_id'])

    async def watch(self, client_id, task_id, update):
        url = self.base.replace('http://', 'ws://', 1).replace('https://', 'wss://', 1) + '/ws?' + urlencode({'clientId': client_id})
        try:
            async with websockets.connect(url, max_size=4 * 1024 * 1024, proxy=None) as ws:
                async for raw in ws:
                    if not isinstance(raw, str):
                        continue
                    event = json.loads(raw)
                    data = event.get('data', {})
                    if data.get('prompt_id') not in (None, task_id):
                        continue
                    if event['type'] == 'progress' and data.get('max'):
                        update(status='running', progress=round(data['value'] / data['max'] * 100), stage='取樣進度')
                    elif event['type'] == 'executing' and data.get('node'):
                        update(status='running', progress=None, stage='執行節點 ' + str(data['node']))
        except (OSError, websockets.WebSocketException):
            pass  # HTTP history remains the source of truth.

    async def history(self, task_id):
        return checked(await self.client.get('/history/' + task_id)).get(task_id)

    async def query(self, task_id):
        history = await self.history(task_id)
        if not history:
            return {'status': 'pending'}
        status = history.get('status', {})
        if status.get('status_str') == 'error':
            raise ValueError(json.dumps(status.get('messages', []), ensure_ascii=False))
        if not status.get('completed') and status.get('status_str') != 'success':
            return {'status': 'pending'}
        outputs, latents = collect_outputs(history, self.base, self.output_nodes)
        return {'status': 'success', 'outputs': outputs, 'latents': latents}


class Colab(ComfyUI):
    """Authenticated native-ComfyUI bridge in colab/Yukine_Palette_Colab.ipynb (Cell 5)."""
    kind = 'colab'
    follow_redirects = False  # never forward the bearer token to another host

    def __init__(self, settings):
        if not settings.get('colab_url') or not settings.get('colab_token'):
            raise ValueError('請先設定 Colab H3_API_URL 及 API token。')
        super().__init__(settings, settings['colab_url'], {'Authorization': 'Bearer ' + settings['colab_token']})
        self.routes = None

    def label(self):
        return 'Colab '

    async def openapi_routes(self):
        if self.routes is None:
            try:
                self.routes = checked(await self.client.get('/openapi.json')).get('paths', {})
            except httpx.HTTPStatusError:
                self.routes = {}
        return self.routes

    async def cancel(self, task_id):
        response = await self.client.post('/canvas/cancel/' + task_id)
        if response.status_code == 404:
            raise ValueError('Colab 尚未支援取消，請更新並重跑橋接儲存格。遠端任務仍會繼續。')
        response.raise_for_status()

    async def upload(self, asset):
        endpoint, field = {'image': ('/upload/image', 'image'), 'video': ('/canvas/upload/video', 'video'), 'audio': ('/upload/audio', 'audio')}[asset['kind']]
        with (MEDIA / asset['filename']).open('rb') as file:
            body = checked(await self.client.post(endpoint, files={field: (asset['filename'], file)}))
        return '/'.join(x for x in (body.get('subfolder'), body['name']) if x)

    async def preflight(self, compiled):
        try:
            await super().preflight(compiled)
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code != 404:
                raise
            # Original 20261102 bridge exposes native submission but no object_info.
            health = checked(await self.client.get('/health'))
            if not health.get('ready'):
                raise ValueError('Colab 尚未就緒。')
            routes = await self.openapi_routes()
            required = ['/prompt', '/history/{prompt_id}', '/upload/image', '/canvas/upload/video', '/canvas/result/{prompt_id}/{pass_name}']
            if any(path not in routes for path in required):
                raise ValueError('Colab 缺少完整工作流提交／輸出端點，請執行畫布 API 格。')
            if any(n['class_type'] == 'LoadAudio' for n in compiled['workflow'].values()) and '/upload/audio' not in routes:
                raise ValueError('此 Colab 版本未提供聲音上傳；使用聲音參考時請更新畫布 API 格。')

    async def watch(self, client_id, task_id, update):
        # The bridge exposes progress over HTTP; older bridges have no progress route.
        while True:
            try:
                response = await self.client.get('/canvas/progress/' + task_id)
                if response.status_code == 404:
                    return
                data = checked(response)
                if data.get('max'):
                    update(status='running', progress=round(data['value'] / data['max'] * 100), stage='取樣進度')
                elif data.get('node'):
                    update(status='running', progress=None, stage='執行節點 ' + str(data['node']))
            except (httpx.HTTPError, ValueError):
                pass
            await asyncio.sleep(2)

    async def query(self, task_id):
        result = await super().query(task_id)
        if result['status'] == 'success' and '/view' not in await self.openapi_routes() and self.routes:
            # Legacy 20261102 bridge: only the two H3 video outputs are downloadable.
            from .workflow import VIDEO_REGISTRY
            legacy = {VIDEO_REGISTRY['nodes']['output']: 'first', VIDEO_REGISTRY['nodes']['output2']: 'upscaled'}
            for output in result['outputs']:
                name = legacy.get(output['node_id'])
                if not name:
                    raise ValueError('舊版 Colab 僅提供 H3 影片輸出下載，請更新畫布 API 格。')
                output['url'] = self.base + '/canvas/result/' + task_id + '/' + name
        return result


class RunningHub(Engine):
    kind = 'runninghub'

    def __init__(self, settings):
        super().__init__(settings)
        if not settings.get('runninghub_key'):
            raise ValueError('請先在連線設定輸入 RunningHub API Key。')
        self.key = settings['runninghub_key']
        self.client = httpx.AsyncClient(base_url=settings['runninghub_url'].rstrip('/'), headers={'Authorization': 'Bearer ' + self.key}, timeout=120)

    async def preflight(self, compiled):
        if not str(self.settings.get('workflow_id', '')).strip():
            raise ProviderRejected('請先填入 RunningHub 工作流 ID（必填），可從工作流網址取得。')

    async def upload(self, asset):
        with (MEDIA / asset['filename']).open('rb') as file:
            body = rh_checked(await self.client.post('/task/openapi/upload', data={'apiKey': self.key, 'fileType': 'input'}, files={'file': (asset['filename'], file)}))
        return body['fileName']

    async def submit(self, compiled, client_id):
        await self.preflight(compiled)
        graph = compiled['workflow']
        # The full graph is posted; nodeInfoList repeats the H3 seed so RunningHub never reuses a cached result.
        seed_node = compiled.get('seed_node')
        overrides = [{'nodeId': seed_node, 'fieldName': 'noise_seed', 'fieldValue': str(graph[seed_node]['inputs']['noise_seed'])}] \
            if seed_node and 'noise_seed' in graph.get(seed_node, {}).get('inputs', {}) else []
        payload = {'apiKey': self.key, 'workflow': json.dumps(graph, ensure_ascii=False), 'nodeInfoList': overrides,
                   'instanceType': self.settings['instance_type'], 'workflowId': str(self.settings['workflow_id']).strip()}
        body = rh_checked(await self.client.post('/task/openapi/create', json=payload))
        tips = body.get('promptTips')
        if tips:
            tips = json.loads(tips) if isinstance(tips, str) else tips
            if tips.get('node_errors') or tips.get('error'):
                raise ProviderRejected('RunningHub 工作流驗證失敗：' + json.dumps(tips, ensure_ascii=False)[:6000])
        if body.get('taskStatus') == 'FAILED':
            raise ProviderRejected('RunningHub 任務提交失敗。')
        return str(body['taskId'])

    async def cancel(self, task_id):
        rh_checked(await self.client.post('/task/openapi/cancel', json={'apiKey': self.key, 'taskId': task_id}))

    async def query(self, task_id):
        body = rh_checked(await self.client.post('/openapi/v2/query', json={'taskId': task_id}))
        status = body.get('status', '')
        if status == 'SUCCESS':
            media, latents = [], []
            for r in body.get('results', []):
                if not r.get('url') or (self.output_nodes and str(r.get('nodeId')) not in self.output_nodes):
                    continue
                ext = str(r.get('outputType') or '').lower().lstrip('.')
                item = {'url': r['url'], 'filename': 'result.' + ext, 'node_id': str(r.get('nodeId'))}
                (latents if ext in ('safetensors', 'latent') or (ext == 'zip' and not self.settings.get('custom_workflow')) else media).append(item)
            return {'status': 'success', 'usage': body.get('usage'), 'task_usage_list': body.get('taskUsageList', []), 'outputs': media, 'latents': latents}
        if status in ('FAILED', 'FAILURE', 'CANCELED'):
            raise ValueError(body.get('errorMessage') or body.get('failedReason') or 'RunningHub 生成失敗')
        if body.get('errorCode'):
            raise ValueError(f"RunningHub {body['errorCode']}: {body.get('errorMessage', '')}")
        return {'status': 'running' if status == 'RUNNING' else 'queued'}


class Tela(Engine):
    """tela serve (OpenAI-compatible /v1). Local: the server reads canvas media by absolute path.
    Remote (Colab): the bridge proxies /tela/* behind a bearer token and stores uploads on the Colab disk."""
    kind = 'tela'
    progress = True

    def __init__(self, settings):
        super().__init__(settings)
        url = (settings.get('tela_url') or '').rstrip('/')
        if not url:
            raise ValueError('請先設定 tela 服務網址。')
        token = settings.get('tela_token') or ''
        self.remote = bool(token)
        self.base = url + ('/tela' if self.remote else '')
        self.download_headers = {'Authorization': 'Bearer ' + token} if token else {}
        self.follow_redirects = not self.remote
        self.client = httpx.AsyncClient(base_url=self.base, headers=self.download_headers, timeout=120, trust_env=False)
        self.images = {}

    async def preflight(self, compiled):
        try:
            health = checked(await self.client.get('/health'))
        except httpx.HTTPError as exc:
            raise ProviderRejected('tela 服務無法連線：' + str(exc)[:300]) from exc
        if health.get('status') != 'ok':
            raise ProviderRejected('tela 服務尚未就緒。')
        options = (compiled.get('request') or {}).get('body', {}).get('options') or []
        if not self.remote and any(o.startswith('lora=') for o in options):
            # tela serve 0.5.16+ refuses per-request LoRAs; only the Colab bridge restarts tela with them.
            raise ProviderRejected('本機 tela 不接受每次請求指定 LoRA：請把加速設為「不加速」並移除自訂 LoRA，'
                                   '改在啟動 tela serve 時加 --lora；或改用 Colab 的 tela 來源（會自動切換）。')

    async def upload(self, asset):
        if not self.remote:
            return str((MEDIA / asset['filename']).resolve())
        with (MEDIA / asset['filename']).open('rb') as file:
            body = checked(await self.client.post('/upload', files={'file': (asset['filename'], file)}))
        return body['path']

    async def submit(self, compiled, client_id):
        request = compiled['request']
        # The Colab bridge may restart tela to switch LoRAs before it answers, so allow a long wait there.
        response = await self.client.post(request['endpoint'], json=request['body'], timeout=1800 if request['kind'] == 'image' or self.remote else 120)
        if response.status_code in (400, 404, 422):
            raise ProviderRejected('tela 拒絕請求：' + response.text[:3000])
        body = checked(response)
        if request['kind'] == 'image':
            # Images return synchronously; keep the file so query() can hand it to the runner.
            item = (body.get('data') or [{}])[0]
            ident = 'img_' + client_id
            self.images[ident] = item
            return ident
        return str(body['id'])

    async def query(self, task_id):
        if task_id.startswith('img_'):
            item = self.images.get(task_id)
            if not item:
                raise ValueError('tela 圖片結果已遺失（服務重啟後無法恢復），請重新生成。')
            # tela builds the URL from its own Host header, which is the bridge's upstream on Colab.
            path = urlparse(item.get('url') or '').path
            if not path.startswith('/v1/images/'):
                raise ValueError('tela 未回傳圖片網址；請使用較新的 tela 版本。')
            url = self.base + path
            return {'status': 'success', 'outputs': [{'url': url, 'filename': 'tela.png', 'node_id': 'tela'}], 'latents': []}
        body = checked(await self.client.get('/v1/videos/' + task_id))
        status = body.get('status')
        if status == 'completed':
            return {'status': 'success', 'outputs': [{'url': self.base + '/v1/videos/' + task_id + '/content', 'filename': 'tela.mp4', 'node_id': 'tela'}],
                    'latents': [], 'cleanup': task_id}
        if status == 'failed':
            error = body.get('error')
            raise ValueError('tela 生成失敗：' + (error.get('message') if isinstance(error, dict) else str(error or '')))
        return {'status': 'running' if status == 'in_progress' else 'queued', 'progress': body.get('progress')}

    async def watch(self, client_id, task_id, update):
        if task_id.startswith('img_'):
            return
        while True:
            try:
                body = checked(await self.client.get('/v1/videos/' + task_id))
                if body.get('status') == 'in_progress' and body.get('progress') is not None:
                    update(status='running', progress=round(float(body['progress'])), stage='取樣進度')
                if body.get('status') in ('completed', 'failed'):
                    return
            except (httpx.HTTPError, ValueError):
                pass
            await asyncio.sleep(2)

    async def finished(self, task_id):
        """Delete the server-side job after its MP4 was saved locally."""
        try:
            await self.client.delete('/v1/videos/' + task_id)
        except httpx.HTTPError:
            pass

    async def cancel(self, task_id):
        if task_id.startswith('img_'):
            return
        (await self.client.delete('/v1/videos/' + task_id)).raise_for_status()


ADAPTERS = {'comfyui': ComfyUI, 'runninghub': RunningHub, 'colab': Colab, 'tela': Tela}


def provider(name, settings):
    if name not in ADAPTERS:
        raise ValueError('不支援的運算服務：' + name)
    return ADAPTERS[name](settings)
