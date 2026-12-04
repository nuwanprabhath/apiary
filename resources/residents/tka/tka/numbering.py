"""Numbered sections and items, so the user can say "2.2" for a ticket.

A listing's `## Title` becomes `## 2. Title` and each top-level item (`- x` or `3. x`) becomes
`**2.1** x`, with its sub-items `**2.1.1**`. The numbers map to ticket numbers, kept in the store's
meta as `refs`: the newest numbered listing replaces them, so "2.2" always means what the user last
saw. An item without a ticket ("… 3 more") stays unnumbered text.
"""

import re

ITEM = re.compile(r'^(?:- |\d+\. )(.*)$')
SUB = re.compile(r'^\s{2,}- (.*)$')
TICKET = re.compile(r'#(\d+)\b')
REF = re.compile(r'^\d+(?:\.\d+){1,2}$')


def number(text):
    """The listing with numbers, and {"2.1": iid} for every numbered item that names a ticket."""
    out, refs = [], {}
    section, item, sub = 0, 0, 0
    for line in text.split('\n'):
        if line.startswith('## '):
            section, item, sub = section + 1, 0, 0
            out.append(f'## {section}. {line[3:]}')
            continue
        m, s = ITEM.match(line), SUB.match(line)
        if section and m and not m.group(1).startswith('…'):
            item, sub = item + 1, 0
            out.append(_numbered(f'{section}.{item}', m.group(1), refs))
        elif section and s and item:
            sub += 1
            out.append(_numbered(f'{section}.{item}.{sub}', s.group(1), refs))
        elif section and m:
            out.append(m.group(1))
        else:
            out.append(line.strip() if section and line.startswith('   ') else line)
    return '\n'.join(out), refs


def _numbered(ref, body, refs):
    t = TICKET.search(body)
    if t:
        refs[ref] = int(t.group(1))
    return f'**{ref}** {body}'


def numbered(store, text):
    """Numbers a listing and remembers what its numbers point at."""
    out, refs = number(text)
    if refs:
        store.meta_set('refs', refs)
    return out


def ticket(store, arg):
    """A ticket number from `2767`, `#2767` or a listing number like `2.2`."""
    arg = str(arg).strip().lstrip('#')
    if REF.match(arg):
        refs = store.meta_get('refs', {}) or {}
        if arg not in refs:
            raise ValueError(f'{arg} is not an item in the last list I showed; give the ticket number instead')
        return refs[arg]
    if arg.isdigit():
        return int(arg)
    raise ValueError(f'{arg!r} is neither a ticket number nor a list number like 2.2')
