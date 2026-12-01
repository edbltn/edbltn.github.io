#!/usr/bin/env python3
"""Cut the site's Public Sans down to the one weight and the letters this page uses.

The page inlines the result, so it needs no font request. Run from the repo root, only when
the letter set below changes:

    uv run --with fonttools --with brotli python learning/build/make-font.py

Public Sans is under the SIL Open Font License 1.1 (https://github.com/uswds/public-sans).
"""
import io
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

here = Path(__file__).resolve().parent
source = here.parent.parent / 'assets' / 'PublicSans-VariableFont_wght.ttf'
target = here / 'public-sans-400.woff2'

# English, French, and the punctuation the page prints. Any other character falls back to the
# reader's system font, one glyph at a time.
letters = (
    ''.join(chr(code) for code in range(0x20, 0x7F))
    + '\u00a0\u00b7\u2013\u2014\u2018\u2019\u201c\u201d\u2026'  # no-break space, middle dot, dashes, curly quotes, ellipsis
    + 'àâäæçéèêëîïôöœùûüÿÀÂÄÆÇÉÈÊËÎÏÔÖŒÙÛÜŸ«»'
)

font = instancer.instantiateVariableFont(TTFont(source), {'wght': 400})
# The variable font's default style is Thin; this cut is the regular weight, so name it that.
for record in font['name'].names:
    if record.nameID == 1:
        record.string = 'Public Sans'
    elif record.nameID == 2:
        record.string = 'Regular'
options = subset.Options()
options.layout_features = ['kern']
options.name_IDs = [1, 2]
options.notdef_outline = True
options.hinting = False
options.drop_tables += ['DSIG', 'STAT']
cutter = subset.Subsetter(options)
cutter.populate(text=letters)
cutter.subset(font)
font.flavor = 'woff2'
font.recalcTimestamp = False  # keep the source font's date, so the same input always gives the same file
out = io.BytesIO()
font.save(out)
target.write_bytes(out.getvalue())
print(f'Wrote {target.relative_to(here.parent.parent)}: {len(out.getvalue()):,} bytes, {len(font.getGlyphOrder())} glyphs')
