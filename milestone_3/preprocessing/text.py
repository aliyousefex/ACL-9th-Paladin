"""Text helpers shared by entity extraction and both intent classifiers.

Everything that compares user text with a name goes through ``normalize`` first, so "Räikkönen", "raikkonen" and
"RAIKKONEN" are the same string, and "Red-Bull" is the two tokens "red bull".
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

# Letters that NFKD does not split into "base letter + accent".
_SPECIAL = str.maketrans({"ß": "ss", "ø": "o", "Ø": "O", "ł": "l", "Ł": "L", "đ": "d", "æ": "ae", "œ": "oe"})

_TOKEN = re.compile(r"[^\W_]+", re.UNICODE)   # a run of letters or digits (accented letters included)


def strip_accents(text: str) -> str:
    text = unicodedata.normalize("NFKD", text.translate(_SPECIAL))
    return "".join(ch for ch in text if not unicodedata.combining(ch))


def normalize(text: str) -> str:
    """Lower-case, accent-free, punctuation turned into single spaces."""
    return " ".join(tok.group().lower() for tok in _TOKEN.finditer(strip_accents(str(text))))


@dataclass(frozen=True)
class Token:
    norm: str     # lower-case, accent-free
    raw: str      # exactly as the user typed it
    start: int    # character offsets into the original message
    end: int
    index: int    # position in the token list

    @property
    def capitalised(self) -> bool:
        return self.raw[:1].isupper()

    @property
    def is_upper(self) -> bool:
        return self.raw.isupper() and any(ch.isalpha() for ch in self.raw)


def tokenize(text: str) -> list[Token]:
    """Split a message into tokens, keeping where each one sits in the original text.

    Accent stripping never changes the length of the letters used in the F1 data in a way that matters here: offsets
    are taken from the original string, and only the token's ``norm`` form is accent-free.
    """
    return [Token(norm=strip_accents(m.group()).lower(), raw=m.group(), start=m.start(), end=m.end(), index=i)
            for i, m in enumerate(_TOKEN.finditer(text))]


def is_all_caps(text: str) -> bool:
    """True for a message typed entirely in capitals, where upper case carries no information."""
    letters = [ch for ch in text if ch.isalpha()]
    return bool(letters) and all(ch.isupper() for ch in letters)


def human_join(items: list[str], last: str = "or") -> str:
    """['a', 'b', 'c'] -> 'a, b or c'."""
    items = list(items)
    if len(items) <= 1:
        return "".join(items)
    return ", ".join(items[:-1]) + f" {last} " + items[-1]


# Words that carry no intent of their own. A message made only of these and of names and years is a follow-up.
FILLER = frozenset("""
    and what about how in for at the then also same again ok okay so now please instead with of on to season year
    years during but him her them he she they it that this there one ones s did do does was were is are a an from
    between since before after until till through grand prix gp race team driver circuit only just too well yes no i
    meant mean want wanted maybe try check show me give tell question time his their its out if though actually
    make made let lets us sorry oh hmm right not ah nope yeah yep sure thanks thank you
""".split())
