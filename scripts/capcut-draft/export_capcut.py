#!/usr/bin/env python3
"""Build a CapCut/Jianying draft from the editor's timeline.json."""
import json
import re
import sys
from pathlib import Path, PurePosixPath, PureWindowsPath

import pyJianYingDraft as draft


def clean_name(value: str) -> str:
    value = re.sub(r'[\\/:*?"<>|]+', '_', value).strip().strip('.')
    return value[:80] or 'Video Draft'


def normalize_client_root(root: str, target_os: str) -> str:
    if target_os == 'linux':
        return PurePosixPath(root.replace('\\', '/')).as_posix()
    if target_os != 'windows':
        raise ValueError('target OS must be linux or windows')
    # A POSIX mount path can be useful when CapCut runs through Wine; keep it POSIX.
    if root.startswith('/') and not re.match(r'^[A-Za-z]:', root):
        return PurePosixPath(root.replace('\\', '/')).as_posix()
    return str(PureWindowsPath(root.replace('/', '\\')))


def client_join(root: str, relative: str, target_os: str) -> str:
    normalized = normalize_client_root(root, target_os)
    suffix = relative.replace('\\', '/').lstrip('/')
    if target_os == 'windows' and re.match(r'^[A-Za-z]:', normalized):
        return str(PureWindowsPath(normalized, *suffix.split('/')))
    return PurePosixPath(normalized, *suffix.split('/')).as_posix()


def remap_json(value, mapping):
    if isinstance(value, dict):
        return {key: remap_json(item, mapping) for key, item in value.items()}
    if isinstance(value, list):
        return [remap_json(item, mapping) for item in value]
    if isinstance(value, str):
        for source, target in mapping.items():
            value = value.replace(source, target)
        return value
    return value


def main():
    if len(sys.argv) != 5:
        raise SystemExit('usage: export_capcut.py TIMELINE_JSON OUTPUT_DIR TARGET_OS CLIENT_ROOT')
    timeline_file = Path(sys.argv[1]).resolve()
    output_root = Path(sys.argv[2]).resolve()
    target_os = sys.argv[3].lower()
    if target_os not in ('linux', 'windows'):
        raise ValueError('target OS must be linux or windows')
    client_root = normalize_client_root(sys.argv[4], target_os)
    project_root = timeline_file.parent.resolve()
    try:
        output_root.relative_to(project_root)
    except ValueError as exc:
        raise ValueError('output directory must stay inside the project folder') from exc
    timeline = json.loads(timeline_file.read_text(encoding='utf-8'))
    fps = float(timeline.get('fps') or 30)
    linux_root = Path(timeline['paths']['linuxRoot']).resolve()
    if not client_root:
        raise ValueError('client root must be configured')
    mapping = {}

    def media_path(src):
        local = (project_root / src).resolve()
        try:
            local.relative_to(project_root)
        except ValueError as exc:
            raise ValueError(f'media path escapes project directory: {src}') from exc
        if not local.is_file():
            raise FileNotFoundError(f'media file not found: {local}')
        try:
            rel = local.relative_to(linux_root).as_posix()
        except ValueError as exc:
            raise ValueError(f'media {local} is outside configured linuxRoot {linux_root}') from exc
        mapped = client_join(client_root, rel, target_os)
        mapping[str(local)] = mapped
        mapping[str(local).replace('\\', '/')] = mapped
        return str(local)

    output_root.mkdir(parents=True, exist_ok=True)
    project_name = str(timeline.get('projectId') or timeline.get('name') or 'Video Draft')
    draft_name = clean_name(f'{project_name}-{target_os}')
    folder = draft.DraftFolder(str(output_root))
    script = folder.create_draft(draft_name, int(timeline['width']), int(timeline['height']), fps=int(round(fps)), allow_replace=True)
    script.append_track(draft.TrackSpec(draft.TrackType.video, 'Main Video'))
    script.append_track(draft.TrackSpec(draft.TrackType.video, 'B-Roll'))
    script.append_track(draft.TrackSpec(draft.TrackType.text, 'Captions'))
    if timeline.get('tracks', {}).get('audio'):
        script.append_track(draft.TrackSpec(draft.TrackType.audio, 'Audio'))

    for clip in timeline['tracks'].get('video', []):
        duration = float(clip['durationInFrames']) / fps
        start = float(clip['startFrame']) / fps
        trim = float(clip.get('trimStartFrame', 0)) / fps
        if duration <= 0:
            continue
        scale = max(1.0, float(clip.get('scale', 1)))
        settings = draft.ClipSettings(scale_x=scale, scale_y=scale)
        segment = draft.VideoSegment(media_path(clip['src']), draft.trange_seconds(start, duration=duration), source_timerange=draft.trange_seconds(trim, duration=duration), clip_settings=settings)
        script.add_segment(segment, 'Main Video')

    for clip in timeline['tracks'].get('broll', []):
        duration = float(clip['durationInFrames']) / fps
        start = float(clip['startFrame']) / fps
        if duration <= 0:
            continue
        alpha = min(1.0, max(0.0, float(clip.get('opacity', 1))))
        segment = draft.VideoSegment(media_path(clip['src']), draft.trange_seconds(start, duration=duration), clip_settings=draft.ClipSettings(alpha=alpha))
        script.add_segment(segment, 'B-Roll')

    for clip in timeline['tracks'].get('captions', []):
        duration = float(clip['durationInFrames']) / fps
        start = float(clip['startFrame']) / fps
        if duration <= 0:
            continue
        color = (1.0, 0.84, 0.05) if clip.get('style') == 'hormozi' else (1.0, 1.0, 1.0)
        segment = draft.TextSegment(str(clip.get('text', '')), draft.trange_seconds(start, duration=duration), style=draft.TextStyle(size=8.0, bold=True, align=1, auto_wrapping=True, max_line_width=0.86, color=color), clip_settings=draft.ClipSettings(transform_y=-0.72))
        script.add_segment(segment, 'Captions')

    for clip in timeline['tracks'].get('audio', []):
        duration = float(clip['durationInFrames']) / fps
        start = float(clip['startFrame']) / fps
        if duration <= 0:
            continue
        segment = draft.AudioSegment(media_path(clip['src']), draft.trange_seconds(start, duration=duration), volume=min(1.0, max(0.0, float(clip.get('volume', 1)))))
        script.add_segment(segment, 'Audio')

    script.save()
    draft_dir = output_root / draft_name
    mapped_draft_dir = client_join(client_root, (output_root.relative_to(project_root) / draft_name).as_posix(), target_os)
    mapping[str(output_root)] = client_join(client_root, output_root.relative_to(project_root).as_posix(), target_os)
    mapping[str(draft_dir)] = mapped_draft_dir
    mapping[str(draft_dir).replace('\\', '/')] = mapped_draft_dir
    for name in ('draft_content.json', 'draft_meta_info.json'):
        file = draft_dir / name
        if file.exists():
            parsed = json.loads(file.read_text(encoding='utf-8'))
            file.write_text(json.dumps(remap_json(parsed, mapping), ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({'ok': True, 'targetOs': target_os, 'clientRoot': client_root, 'draftDir': str(draft_dir), 'draftName': draft_name, 'clientDraftDir': mapped_draft_dir, 'pathMappings': len(mapping)}, ensure_ascii=False))


if __name__ == '__main__':
    main()
