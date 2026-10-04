"""
Vendor MagicUI, SmoothUI and shadcn/ui (v4) components into this project.

Their registries (magicui.design, smoothui.dev, ui.shadcn.com) may not be
reachable from a build machine, but the sources are MIT-licensed and published
on GitHub, so this copies them from a local checkout/download directory and
adapts them:

- imports rewritten to this project's paths;
- Tailwind v4-only syntax translated to the v3.4 this project runs on.

Usage: python3 scripts/vendor/ui-components.py <download-dir>
where <download-dir> holds magic/, smooth/ and shadcn/ with the raw .tsx files.
The keyframes these components need live in tailwind.config.ts.
"""
import re
import sys
from pathlib import Path

SRC = Path(sys.argv[1])
ROOT = Path(__file__).resolve().parents[2]

MAGIC = ['blur-fade', 'number-ticker', 'shimmer-button', 'rainbow-button', 'border-beam', 'magic-card',
         'marquee', 'bento-grid', 'animated-shiny-text', 'word-rotate',
         'text-animate', 'dot-pattern', 'flickering-grid', 'animated-beam',
         'animated-circular-progress-bar', 'animated-list', 'animated-theme-toggler',
         'shine-border', 'interactive-hover-button', 'meteors', 'retro-grid']
SMOOTH = ['ai-core', 'animated-tabs', 'siri-orb', 'notification-badge', 'button-copy', 'contribution-graph']
SHADCN = ['command', 'sheet', 'chart', 'kbd', 'toggle', 'toggle-group', 'radio-group', 'collapsible',
          'scroll-area', 'alert-dialog', 'breadcrumb', 'empty', 'field', 'spinner', 'hover-card']

HEADERS = {
    'magic': '// Vendored from Magic UI (MIT) — https://github.com/magicuidesign/magicui\n'
             '// Adapted: Tailwind v3 syntax, project imports. See src/components/magicui/LICENSE.\n',
    'smooth': '// Vendored from SmoothUI (MIT) — https://github.com/educlopez/smoothui\n'
              '// Adapted: Tailwind v3 syntax, project imports. See src/components/smoothui/LICENSE.\n',
    'shadcn': '// Vendored from shadcn/ui v4 (MIT) — https://github.com/shadcn-ui/ui\n'
              '// Adapted: Tailwind v3 syntax, per-package Radix imports.\n',
}


V3_SCALE = set('0 px 0.5 1 1.5 2 2.5 3 3.5 4 5 6 7 8 9 10 11 12 14 16 20 24 28 32 36 40 44 48 52 56 60 64 72 80 96'.split())
SPACING = re.compile(
    r'(?<![\w\[-])(-?(?:p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|w|h|size|gap|gap-x|gap-y|space-x|space-y|'
    r'top|left|right|bottom|inset|inset-x|inset-y|translate-x|translate-y|min-w|min-h|max-h))-(\d+(?:\.\d+)?)(?![\w.\]%])'
)


def tailwind_v3(s: str) -> str:
    s = re.sub(r'\bbg-linear-to-([trbl]{1,2})\b', r'bg-gradient-to-\1', s)
    # x-(--var) and x-(length:--var)  →  x-[var(--var)] / x-[length:var(--var)]
    s = re.sub(r'\b([a-z][a-z-]*)-\((length:)?--([a-zA-Z0-9-]+)\)', r'\1-[\2var(--\3)]', s)
    s = s.replace('outline-hidden', 'outline-none')
    s = re.sub(r'\bshadow-xs\b', 'shadow-sm', s)
    s = re.sub(r'\brounded-xs\b', 'rounded-sm', s)
    s = s.replace('field-sizing-content', '[field-sizing:content]')
    s = s.replace('@container-[size]', '[container-type:size]')
    s = s.replace('**:', '[&_*]:')
    # v4 shorthands v3 drops without a word (checked by compiling them):
    s = re.sub(r'\bhas-data-\[([^\]]+)\]', r'has-[[data-\1]]', s)
    s = re.sub(r'\baria-invalid:', 'aria-[invalid=true]:', s)
    s = re.sub(r'\bmask-\[(linear-gradient\([^\]]*)\]', lambda m: '[mask-image:' + m.group(1).replace(' ', '_') + ']', s)
    s = s.replace('mask-intersect', '[mask-composite:intersect]')
    s = re.sub(r'\btext-shadow-sm\b', '[text-shadow:0_1px_1px_rgb(0_0_0/0.15)]', s)
    # v4 accepts any multiple of 0.25 on the spacing scale; v3 has a fixed list.
    def spacing(m):
        prefix, value = m.group(1), m.group(2)
        if value in V3_SCALE:
            return m.group(0)
        return f'{prefix}-[{float(value) * 0.25:g}rem]'
    s = SPACING.sub(spacing, s)
    # v4 takes any opacity step (bg-black/3); v3's scale moves in fives.
    s = re.sub(r'\b((?:bg|text|border|ring|from|via|to|fill|stroke|shadow)-[a-z]+(?:-\d{2,3})?)/(\d{1,2})\b',
               lambda m: m.group(0) if int(m.group(2)) % 5 == 0 else f'{m.group(1)}/[{int(m.group(2)) / 100:g}]', s)
    return s


def split_variants(token: str) -> list:
    parts, depth, cur = [], 0, ''
    for ch in token:
        if ch in '[(':
            depth += 1
        elif ch in '])':
            depth -= 1
        if ch == ':' and depth == 0:
            parts.append(cur)
            cur = ''
        else:
            cur += ch
    parts.append(cur)
    return parts


def variant_order(s: str) -> str:
    """
    v4 applies stacked variants left to right; v3 right to left. For most
    pairs (dark:hover:) the order changes nothing, but where one variant moves
    the target — `[&>*]:`, `*:` — it does: `[&>*]:data-[slot=field]:p-4` means
    "> *[data-slot=field]" in v4 and compiled to "[data-slot=field] > *" in v3.
    Reversing the chain keeps v4's meaning.
    """
    def fix(m):
        token = m.group(0)
        parts = split_variants(token)
        variants, utility = parts[:-1], parts[-1]
        if len(variants) < 2:
            return token
        moves = [v.startswith('[&') or v == '*' for v in variants]
        if not any(moves) or all(moves):
            return token
        return ':'.join(list(reversed(variants)) + [utility])
    return re.sub(r'[^\s"\'`]+', fix, s)


def smooth_theme(s: str) -> str:
    # SmoothUI's theme calls its neutral surface `primary` and its accent
    # `brand`; here `primary` *is* the accent. Order matters.
    s = re.sub(r'\bbg-primary\b', 'bg-muted', s)
    s = re.sub(r'\bbg-brand\b', 'bg-primary', s)
    return s


def imports(s: str, kind: str) -> str:
    s = s.replace('@repo/shadcn-ui/lib/utils', '@/lib/utils')
    s = s.replace('from "cn"', 'from "@/lib/utils"')
    # This project keeps Textarea beside Input.
    s = s.replace('from "@/registry/new-york-v4/ui/textarea"', 'from "@/components/ui/input"')
    s = s.replace('@/registry/new-york-v4/ui/', '@/components/ui/')
    s = s.replace('from "../ai-core"', 'from "./ai-core"')
    # This project's DialogContent names the close-button switch `hideClose`.
    s = s.replace('showCloseButton={showCloseButton}', 'hideClose={!showCloseButton}')
    s = s.replace('import { ArrowRightIcon } from "@radix-ui/react-icons"', 'import { ArrowRight as ArrowRightIcon } from "lucide-react"')
    # Our theme provider resolves "system" itself; next-themes' systemTheme is its resolvedTheme.
    s = s.replace('const { theme, systemTheme } = useTheme()', 'const { theme, resolvedTheme: systemTheme } = useTheme()')
    s = s.replace('from "next-themes"', 'from "@/components/theme-provider"')
    # radix-ui metapackage → the per-package imports the rest of the app uses
    def radix(m):
        names = [n.strip() for n in m.group(1).split(',') if n.strip()]
        out = []
        for n in names:
            prim, _, alias = n.partition(' as ')
            pkg = re.sub(r'(?<!^)([A-Z])', r'-\1', prim.strip()).lower()
            out.append(f'import * as {alias.strip() or prim.strip()} from "@radix-ui/react-{pkg}"')
        return '\n'.join(out)
    s = re.sub(r'import \{([^}]*)\} from "radix-ui"', radix, s)
    return s


def vendor(kind: str, names, dest: Path):
    dest.mkdir(parents=True, exist_ok=True)
    for n in names:
        src = SRC / kind / f'{n}.tsx'
        s = src.read_text()
        s = imports(variant_order(tailwind_v3(s)), kind)
        if kind == 'smooth':
            s = smooth_theme(s)
        # keep "use client" first if present
        if s.lstrip().startswith(('"use client"', "'use client'")):
            first, rest = s.lstrip().split('\n', 1)
            s = first + '\n\n' + HEADERS[kind] + rest
        else:
            s = HEADERS[kind] + s
        (dest / f'{n}.tsx').write_text(s)
        print(f'{kind}: {n}')


vendor('magic', MAGIC, ROOT / 'src/components/magicui')
vendor('smooth', SMOOTH, ROOT / 'src/components/smoothui')
vendor('shadcn', SHADCN, ROOT / 'src/components/ui')
