"""
ClipForge's fix for Kick VODs, as a yt-dlp plugin.

In 2026 Kick changed how VOD ids are made, and yt-dlp's kick:vod extractor
still calls https://kick.com/api/v1/video/{id}, which now answers 404
(yt-dlp issues #17284 and #17428). This overrides kick:vod with what Kick's
own player does, following yt-dlp PR #17322 (Unlicense, like yt-dlp):

  1. POST https://web.kick.com/api/v1/stream/{id}/playback  -> the HLS address
  2. else GET https://kick.com/api/v2/channels/{slug}/videos -> the VOD's entry,
     which carries its address too
  3. else yt-dlp's own extractor, unchanged.

Every request goes through yt-dlp with browser impersonation, so it passes
Kick's bot protection wherever yt-dlp itself does. ClipForge loads this with
--plugin-dirs, only for kick.com links; once yt-dlp ships its own fix this
falls back to it.
"""
import json
import os
import re

from yt_dlp.extractor.kick import KickVODIE
from yt_dlp.utils import ExtractorError, int_or_none, parse_iso8601, unified_timestamp, url_or_none


def _walk(value, depth=0):
    if depth > 6:
        return
    if isinstance(value, dict):
        for key, child in value.items():
            yield key, child
            yield from _walk(child, depth + 1)
    elif isinstance(value, list):
        for child in value:
            yield from _walk(child, depth + 1)


def _find_m3u8(value):
    preferred = ('vod', 'source', 'playback_url', 'hls', 'src', 'url')
    found = [(k, v) for k, v in _walk(value)
             if isinstance(v, str) and re.match(r'^https?://\S+\.m3u8(?:[?#]\S*)?$', v)]
    found.sort(key=lambda kv: preferred.index(kv[0]) if kv[0] in preferred else 99)
    return found[0][1] if found else None


def _find_id(value, keys):
    for wanted in keys:
        for k, v in _walk(value):
            if k == wanted and (isinstance(v, int) or (isinstance(v, str) and v.isdigit())):
                return str(v)
    return None


# Tests point these at a stand-in Kick; nothing else should set them.
_API = os.environ.get('CLIPFORGE_KICK_API_BASE', 'https://web.kick.com').rstrip('/')
_SITE = os.environ.get('CLIPFORGE_KICK_SITE_BASE', 'https://kick.com').rstrip('/')


class ClipForgeKickVODIE(KickVODIE, plugin_name='clipforge'):
    _SLUG_RE = r'https?://(?:www\.)?kick\.com/(?P<slug>[\w-]+)/videos/'

    def _cf_json(self, url, video_id, note, **kwargs):
        headers = {**(getattr(self, '_api_headers', None) or {}), **kwargs.pop('headers', {})}
        return self._download_json(url, video_id, note=note, headers=headers, impersonate=True,
                                   fatal=False, **kwargs)

    def _cf_entry(self, listing, video_id):
        items = listing.get('data') if isinstance(listing, dict) else listing
        for item in items if isinstance(items, list) else []:
            if not isinstance(item, dict):
                continue
            ids = {str(item.get('id')), str(item.get('uuid')), str((item.get('video') or {}).get('uuid'))}
            if video_id in ids:
                return item
        return None

    def _real_extract(self, url):
        video_id = self._match_id(url)
        slug_match = re.match(self._SLUG_RE, url)
        slug = slug_match.group('slug') if slug_match else None

        playback = self._cf_json(
            f'{_API}/api/v1/stream/{video_id}/playback', video_id,
            'Downloading playback info', headers={'Content-Type': 'application/json'},
            data=json.dumps({
                'video_player': {'player': {}},
                'video_session': {},
                'user_session': {'non_personalised_ads': True},
            }).encode(), expected_status=(401, 403, 404)) or {}
        m3u8_url = _find_m3u8(playback)
        creator_id = _find_id(playback, ('creator_id', 'channel_id'))

        entry = None
        if slug:
            listing = self._cf_json(f'{_SITE}/api/v2/channels/{slug}/videos', video_id,
                                    'Downloading channel video list')
            entry = self._cf_entry(listing, video_id) if listing else None
            if entry:
                m3u8_url = m3u8_url or _find_m3u8(entry)
                creator_id = creator_id or _find_id(entry, ('channel_id', 'creator_id'))

        if not m3u8_url:
            self.report_warning('Kick gave no playback address through its current API; trying the original extractor')
            return super()._real_extract(url)

        meta = None
        if creator_id:
            videos = self._cf_json(f'{_API}/api/v1/channels/{creator_id}/videos', video_id,
                                   'Downloading video metadata')
            meta = self._cf_entry(videos, video_id) if videos else None

        info = {
            'id': video_id,
            'formats': self._extract_m3u8_formats(m3u8_url, video_id, 'mp4'),
            'channel_id': creator_id,
            'channel': slug,
            'uploader': slug,
            'webpage_url': url,
        }
        if meta:
            info.update({
                'title': meta.get('title'),
                'duration': int_or_none(meta.get('duration')),
                'timestamp': parse_iso8601(meta.get('start_time')),
                'categories': [c for c in [(meta.get('category') or {}).get('name')] if c],
                'channel': (meta.get('channel') or {}).get('slug') or slug,
                'uploader': (meta.get('channel') or {}).get('username') or slug,
                'is_live': meta.get('is_live') if isinstance(meta.get('is_live'), bool) else None,
            })
        elif entry:
            duration_ms = int_or_none(entry.get('duration'))
            info.update({
                'title': entry.get('session_title') or entry.get('title'),
                'duration': duration_ms / 1000 if duration_ms else None,
                'timestamp': unified_timestamp(entry.get('start_time') or entry.get('created_at')),
                'categories': [c.get('name') for c in entry.get('categories') or [] if isinstance(c, dict) and c.get('name')],
                'thumbnail': url_or_none((entry.get('thumbnail') or {}).get('src')) if isinstance(entry.get('thumbnail'), dict) else None,
                'is_live': entry.get('is_live') if isinstance(entry.get('is_live'), bool) else None,
            })
        if not info.get('title'):
            info['title'] = f'Kick VOD {video_id}'
        return info
