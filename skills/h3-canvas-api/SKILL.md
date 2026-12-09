---
name: h3-canvas-api
description: Operate a locally running Yukine Palette (H3 Infinite Canvas) through its opt-in automation API to upload media, write prompts, place nodes and generate MiniMax H3 video, H3 Image and other images, music/TTS, SCAIL-2 motion transfer / character replacement, and video/image upscales on local ComfyUI, RunningHub, a Colab bridge or a tela server. Use when the user wants an AI coding tool to operate this canvas project.
---

# 雪音畫布 Yukine Palette · Canvas API

Base URL: normally `http://127.0.0.1:8766/api/automation/v1` (the app shows the exact URL). The user enables **設定 → 外部 AI 操作 API** and gives you the token. Send `Authorization: Bearer TOKEN` on every request. Keep the token in memory or an environment variable; never write it into prompts, files, screenshots or logs, and never read the app database for credentials. Source credentials and RunningHub workflow IDs stay in the app.

**Every submission spends the user's credits or GPU time. Submit only what the user asked for.**

## 1. Discover before you build

- `GET /catalog` — everything in one call: `workflows` (index below), `config` (field definitions, defaults, sources, tela catalog), `capabilities`, JSON `schemas`, `node_templates`, `prompt_templates`.
- `GET /workflows` — every built-in generator with its `node_kind`, `node_spec_key`, `request_schema` and field keys. Built-in image, motion, music and TTS workflows are **not** in `config.custom_workflows` (that list only holds packages the user imported), and they need no template.
- `GET /schema` — exact HTTP request schemas.

Never guess fields or substitute another model because you did not find one; check `/workflows` first and report a real gap to the user.

| Task | node `kind` | spec key | spec |
|---|---|---|---|
| MiniMax H3 video (T2VA/I2VA/L2VA/FL2VA/Ref2VA) | `generation` | `spec` | `kind:"video"` (may be omitted) |
| H3 Image text-to-image / edit (1–6 refs) | `imagegen` | `image_spec` | `kind:"image"`, `workflow:"h3_t2i"` / `"h3_edit"` |
| Other images (Moss, Z-Image, Anima, FLUX.2 klein), image AI upscale | `imagegen` | `image_spec` | `kind:"image"`, catalog key (`upscale_model` for upscale) |
| Motion transfer / character replacement | `motiongen` | `motion_spec` | `kind:"motion"`, `workflow:"scail2"`, `values.mode:"animate"` / `"replace"` |
| Video upscale (RelayVSR ×2/×4) | `motiongen` | `motion_spec` | `kind:"motion"`, `workflow:"relayvsr"` |
| Music / TTS | `music` / `tts` | `audio_spec` | `kind:"audio"`, catalog key |
| Imported package | `custom` | `custom_spec` | `kind:"custom"`, `package_id` + `version` |

## 2. Generation sources

`config.provider_profiles` lists named sources (`id`, `name`, `provider`). Every spec carries `provider` and optional `provider_profile_id` (must match `provider`; omitted = that kind's default source).

| `provider` | Runs | Notes |
|---|---|---|
| `comfyui` | every family | The canvas compiles a full ComfyUI API graph. Preflight checks nodes and model names. |
| `runninghub` | every family | Same graph, run in the environment of the user's uploaded example workflow; needs that feature's workflow ID in the source. Reports `usage`. |
| `colab` | every family | Same graph through `colab/Yukine_Palette_Colab.ipynb`'s authenticated bridge. |
| `tela` | H3 video and H3 Image (`h3_t2i`, `h3_edit`) only | tela serve engine, locally or through the Colab bridge. No second pass, no HyperFlow, no Motion Context. |

`config.source_capabilities` states this per kind (`families`, `image_workflows`, `two_pass`, `progress`, `usage`). A spec sent to a source that cannot run it is rejected before any upload.

## 3. Procedure

1. `GET /projects` or `POST /projects {"name":"..."}`; `GET /projects/{id}` for the canvas. Prefer a dedicated project; avoid editing the same project in the browser at the same time.
2. Upload files as multipart field `file` to `POST /assets?scope=project&project_id=ID` (image, video or audio, 512 MB each). Import a shared asset with `POST /projects/{project_id}/import/{asset_id}` before using it.
3. Write nodes/edges with `PUT /projects/{id}` sending `name`, `nodes`, `edges`, `viewport` and header `If-Match: <updated_at from your latest GET>`. On 409 re-read and merge; never drop unrelated nodes. This replaces the arrays you send.
4. Validate with `POST /workflow/preview` (compiles locally; does not prove the source has the nodes/models). Resolve text-node bindings yourself for preview.
5. `POST /runs` with `project_id`, `node_id`, a new UUID `request_id`, and `spec`. Poll `GET /runs/{request_id}` every 5–10 s until `success`, `failed`, `attention` or `cancelled`. On an uncertain response query the same ID; never create another paid request automatically. Re-posting the same `request_id` returns the existing run.
6. Outputs are project assets (`outputs[]`). Set the node's `data.output_id` to the chosen one when saving. Download `outputs[].url` relative to the service origin.
7. `POST /runs/{id}/cancel` asks to cancel: `cancel_requested` = pending, `cancelled` = done, `cancel_error` = failed (monitoring continues).

Nodes: `{"id","type":"card","position":{"x","y"},"data":{...}}` with `data.kind` from the table, e.g. text `{"kind":"text","label":"Scene","text":"..."}`, asset `{"kind":"asset","label":"Hero","asset_id":"ID"}`.
Edges: `{"id","source","target","targetHandle","data":{"asset_id":"ID","role":"reference"}}`. **Edges only draw the canvas; a submission must also carry its bindings in the spec** (`references`, `image_assets`, `audio_assets`, `media_assets`, `text_sources`, `prompt_source`, `drive_audio_asset_id`).

## 4. Parameters, seeds and templates

Field definitions in the catalog carry `group`: `basic` (on the node), `advanced` (parameter drawer), `expert` (every other template input, shown under 全部參數). Expert keys look like `@<node>.<input>` (for example `@8.denoise`) and keep the template value unless you set them; unknown keys are rejected. Read types, ranges and defaults from the catalog.

Seeds: image, music/TTS and motion specs use `values.seed` = `-1` for a fresh seed per run, or a fixed integer. The run records the seed used (`run.seed`, `compiled.seed`). Video uses `noise_seed` as a decimal **string** (`0..18446744073709551615`) with `seed_mode:"fixed"`, or `seed_mode:"randomize"`; keep 64-bit seeds as strings. Custom packages report `compiled.seed_values` keyed `NODE_ID:INPUT_NAME`; replay them with `seed_overrides`.

Node parameter templates (`GET/POST /node-templates`, `PUT/DELETE /node-templates/{id}`, body `{category,name,tags,is_default,spec}`; categories `video`, `image`, `motion`, `music`, `tts`) store parameters only — never prompts, media or chained context. `POST /runs` accepts top-level `template_id`, `template_tag` or `use_default_template` (default true): explicit spec fields win, `values` merge by key, LoRA lists replace. Preview does not apply templates. Delete a template only when asked.

## 5. MiniMax H3 video (`generation`)

Minimal spec: `{"provider":"comfyui","prompt":"A quiet forest at dawn.","mode":"T2VA","duration":5,"megapixels":0.7}`.

- Modes: `T2VA` no references; `I2VA` one image `role:"first"`; `L2VA` one `role:"last"`; `FL2VA` both; `Ref2VA` images/videos/audio with `role:"reference"`. `<Picture N>` / `<Video N>` / `<Audio N>` number each kind independently in compiler order (role, then kind); `@圖片1` style aliases are translated. Check preview `mapping` instead of guessing.
- `audio_mode`: `native` (default), `reference_only`, `lock_source`, `remix_source` (the last two need `drive_audio_asset_id`; canvas handle `drive_audio`).
- ComfyUI-based sources: `model`, `lora`, `lora_strength`, `lora_enabled`, `extra_loras:[{name,strength,enabled}]`, `shift_enabled/shift_video/shift_audio`, `steps`, `sampler`, `scheduler`, `sigma_mode:"scheduler"|"manual"` with `manual_sigmas`, `low_vram_enabled` + `head_chunks`/`chunks`, `clip_name`/`video_vae_name`/`audio_vae_name` (blank = graph default), RunningHub `instance_type`.
- `engine:"hyperflow"` uses the HyperFlow H3 Flash checkpoint (`hyperflow_model`, `hyperflow_steps` 4/6/8); the main acceleration LoRA is off unless `accel_lora_enabled:true`.
- Second pass: `two_pass:true`, `save_first_pass`, `two_pass_parameters` (groups `plan`, `upscale`, `reconcile`, `mixer` from `config.video_two_pass_parameters`). Outputs carry `generation_pass:"first"|"second"`.
- Continuation: generate the next segment only after the previous succeeds, with `motion_context:true, context_run_id:PREVIOUS_REQUEST_ID` (optionally `context_video_asset_id`). This updates a director node in the project; GET the project again before your next PUT. Independent clips keep `motion_context:false`. Never call two independent generations a verified continuation.

### tela (`provider:"tela"`)

The node keeps the same prompt, mode, references, aspect ratio, megapixels and duration (mapped to 22, 39, 56, 73 … frames at 24 fps). tela options live in `spec.tela`:

`{"model":"","accel":"auto","accel_strength":1,"steps":null,"cfg":null,"sampler":"","shift":"","spark":true,"audio":"auto"}`

- `model` empty = INT4 default for the mode (`minimax-h3-ref2va-int4.safetensors` for Ref2VA, `minimax-h3-fl2va-int4.safetensors` otherwise). See `config.tela.video_models` / `image_models`. The ComfyUI FL2VA INT8 convrot checkpoint does not load in tela; `minimax_h3_image_pruned_int8_convrot.safetensors` does.
- `accel`: `auto` (Pika 6-step for Ref2VA, official 8-step LoRA otherwise), `none`, `pika`, `turbo8`, `lightx2v` (4-step v1.2), `t8` (4-step). LoRAs run as a branch on INT4 and fold on INT8 automatically. `lightx2v` and `t8` on tela are untested. tela 0.5.16+ takes LoRAs only at startup: through Colab the bridge restarts tela when the LoRA set changes (minutes); a local tela source rejects nodes that carry LoRAs (use `accel:"none"`).
- `steps`/`cfg`/`sampler`/`shift` override the preset; `audio`: `auto` (`lock_source` → forced, otherwise generate), `generate`, `forced`, `none`.
- `extra_loras` still apply. `two_pass`, `engine:"hyperflow"` and `motion_context` are rejected.

## 6. Images (`imagegen`)

`{"kind":"image","provider":"comfyui","workflow":"h3_t2i","values":{"prompt":"...","aspect_ratio":"2:3 (Portrait Photo)","megapixels":4,"seed":-1},"loras":[]}`

- `h3_edit` takes `image_assets` keys `image`, `image2` … `image6`, filled in order without gaps; the prompt refers to `<Picture 1>` …; `aspect_ratio:"match_input"` follows reference 1 (size = `ref_megapixels`).
- `loras:[{name,strength,enabled}]` where the catalog says `supports_lora`.
- With `provider:"tela"` only `prompt`, image inputs, `aspect_ratio`, `megapixels`, `seed`, `loras` and `spec.tela` (`model`, `steps`, `cfg`, `sampler`) apply; default model `minimax-h3-image-int4.safetensors`.
- Image upscale: workflow `upscale_model`, `image_assets:{"image":ID}`, `values.model` (see the field's `suggestions`), `scale_by` 0.1–1, `resample`.

## 7. Music and TTS (`music` / `tts`)

`{"kind":"audio","provider":"comfyui","workflow":"qwen_clone","values":{"text":"...","language":"Chinese","seed":-1},"audio_assets":{"audio":SPEAKER_ID}}`

Text fields bind through `text_sources:{FIELD:TEXT_NODE_ID}`. IndexTTS 2.5 also takes `audio_assets.emotion_audio` (omit to reuse the speaker). Breeze TTS 2 `download_if_missing` is a boolean. Advanced fields (temperature, top-p/k, steps, max duration, output format …) and expert fields are listed per workflow in the catalog.

## 8. Motion transfer and video upscale (`motiongen`)

SCAIL-2: `{"kind":"motion","provider":"comfyui","workflow":"scail2","values":{"mode":"animate","length_mode":"single","prompt":"..."},"media_assets":{"reference_image":IMG,"drive_video":VID}}`.
- `mode`: `animate` keeps the reference background; `replace` keeps the video background.
- `length_mode`: `single` (`frames` 17–81, 4n+1) or `extend` (81-frame chunks, `max_segments` 2–6, audio kept; `run.compiled.segments` reports the plan).
- `reference_fit` `pad_white` (default) / `pad_black` / `crop`; `video_mask_prompt` describes the person in the video, `max_objects:1` for one character; `width`/`height` multiples of 32; `seed` -1 = random.

RelayVSR: `{"kind":"motion","workflow":"relayvsr","values":{"scale":"x2","keep_audio":true},"media_assets":{"video":VID}}`; `x4` picks the ×4 model pair; `detail` 0–1.

## 9. Imported packages (`custom`)

Read `/custom-workflows` and `/custom-workflows/{id}/versions/{version}` first. SPEC: `kind:"custom"`, `package_id`, `version`, `provider`, `provider_profile_id`, `mode`, `values`, `media_assets:{KEY:[ASSET_ID,...]}`, `text_sources`. Seeds are `"random"` or decimal strings. Presets: `/custom-workflows/presets`. A successful compile does not prove the source has the custom nodes or models.

## 10. Prompt drafting with the app's AI assistant (optional)

`POST /prompt-drafts` (`DraftRequest`: `request_id`, `project_id`, `node_id`, `target_type` `text`/`video`, `requirement`, `spec`, `template_mode`, `template_id`, …), `GET /prompt-drafts?project_id=&node_id=` for results, `GET /context-options?project_id=` for history IDs. Template IDs are file names from `/catalog.prompt_templates`. Drafting never generates media; apply the draft to the node yourself.

## 11. Canvas extras

- Compare viewer: `{"kind":"compare"}` with edges on handles `a`/`b`; not a generation.
- Groups: `{"kind":"group","label":"...","collapsed":false,"group_color":"#25303b"}`, `dragHandle:".canvas-group-header"`, `zIndex:-1`, placed before children; children use `parentId` and relative positions. No nesting; do not submit groups.
- Rename a node by changing `data.label` through the project PUT.

## Errors and limits

401 token missing/invalid · 403 API disabled · 409 refresh and merge / inspect the existing run · 422 fix inputs from the message and schema. Diagnose `failed` / `attention` runs before any new paid submission. The API never exposes credentials, settings, deletion of projects or arbitrary commands. Math resize, silent-video export, cropping and audio extraction are browser-only tools; ask the user to run them.
