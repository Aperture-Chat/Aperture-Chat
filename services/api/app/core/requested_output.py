"""What a message asks to be produced, as opposed to what it merely mentions.

"Write a brief on standing" asks for a brief; "What is a legal brief?", "Is my
draft brief complete?", and an attachment named "5 page report.pdf" do not. So
nothing here looks for a word alone: a thing counts when a sentence asks for
it, as the object of a verb that produces something ("write a ... memo", "add
footnotes") or as the form of the answer ("in a table", "with citations").
Reading too little is the safe mistake: a missed request costs a hint to the
model, an invented one marks a good answer as failing.
"""

from __future__ import annotations

import re
from collections.abc import Iterator

# The browser lists attachments under the message this way (apps/web
# lib/chatStore.ts wireMessageOf). File names are not the person's words.
_ATTACHED_FILES = re.compile(r"^\[Attached files: .*\]$", re.MULTILINE)
_FILE_TYPES = r"\.(?:pdf|docx?|xlsx?|pptx?|txt|md|csv|rtf|html?|eml|msg|zip|png|jpe?g|gif|webp|tiff?)\b"
# A typed file name: with its leading number and spaces ("5 page report.pdf"),
# or as one word.
_TYPED_FILE_NAME = re.compile(
    rf"\b\d[\w()-]{{0,60}}(?: [\w()-]{{1,60}}){{0,3}}{_FILE_TYPES}|(?<![\w().-])[\w().-]{{1,120}}?{_FILE_TYPES}", re.IGNORECASE
)
# What is asked stands at the start or the end of a message. The middle of a
# very long one is material pasted into it, a contract or a transcript.
_ASKED_WITHIN = 3_000


def own_words(prompt: str) -> str:
    """The message without the names of its files and the bulk of what was pasted."""
    text = _ATTACHED_FILES.sub("", prompt)
    if len(text) > 2 * _ASKED_WITHIN:
        text = f"{text[:_ASKED_WITHIN]}\n{text[-_ASKED_WITHIN:]}"
    return _TYPED_FILE_NAME.sub("it", text)


# --- sentences ---------------------------------------------------------------

_SENTENCE_END = re.compile(r"(?<=[.!?;])\s+|\n+")
_PRONOUN_OR_ARTICLE = r"(?=\s+(?:you|i|we|he|she|they|it|the|this|these|that|those|any|all|my|our)\b)"
# "Can you ..." is a request; "Can I ..." and "Does the ..." are questions.
_QUESTION = re.compile(
    r"\W*(?:(?:and|so|but|also)\s+)?(?:what|why|who|whom|whose|when|where|which|how|is|are|was|were|does|did|has|had|"
    rf"should|shall|may|might|am|if|(?:do|have){_PRONOUN_OR_ARTICLE}|(?:can|could|would|will)\s+(?!you\b|we\b))\b",
    re.IGNORECASE,
)


def _sentences(text: str) -> Iterator[tuple[str, bool]]:
    """Each sentence, and whether it asks something rather than for something."""
    for sentence in _SENTENCE_END.split(text):
        if sentence.strip():
            yield sentence, bool(_QUESTION.match(sentence))


def _requests(text: str) -> Iterator[str]:
    return (sentence for sentence, is_question in _sentences(text) if not is_question)


def _pattern(*parts: str) -> re.Pattern[str]:
    return re.compile("".join(parts), re.IGNORECASE)


# --- the pieces of a request --------------------------------------------------

# Where an instruction can begin: "write", "please write", "review it and write",
# "can you write", "I'd like you to write". Not "how to write" or "don't write".
_INSTRUCTION = (
    r"(?:^\W*|[,:]\s*|\b(?:please|kindly|now|then|also|and|just|let's|help\s+me|"
    r"(?:can|could|would|will)\s+(?:you|we)|(?:want|like|need)\s+you\s+to)\s+)"
    r"(?:(?:please|kindly|also|just|then|help\s+me)\s+)*"
)
_WRITE = r"(?:write|draft|prepare|compose|produce|create|generate|author|put\s+together|expand|finish|complete)\s+"
# "Give me a ...", "I need a ...": only something new, never "give me the ...".
_WANT = (
    r"(?:(?:give|get|make|do|send)(?:\s+(?:me|us))?|(?:(?:i|we)(?:'d|\s+would)?\s+)?(?:need|want|like))\s+"
    r"(?=an?\s|\d|at\s+least\s|about\s)"
)
_INTO = r"(?:turn|convert|rework|rewrite|expand|develop)\b[^.]{0,80}?\b(?:into|as)\s+"
_ASKS_TO_WRITE = rf"{_INSTRUCTION}(?:{_WRITE}|{_WANT}|{_INTO})"

# A phrase ends its object here: "a summary | of the report" is a summary.
_OBJECT_ENDS = (
    r"about|on|of|for|from|in|into|to|with|without|that|which|who|by|at|as|and|or|regarding|using|this|these|those|"
    r"attached|uploaded"
)
_SHORT = r"short|quick|concise|simple|small|mini|tiny|(?:one|single|half|two|three|\d)[- ](?:page|paragraph|sentence|line)"


def _words_before(limit: int, *ended_by: str) -> str:
    """Up to `limit` words that still belong to the object of the verb."""
    return rf"(?:(?!(?:{'|'.join(ended_by)})\b)[\w'’-]+,?\s+){{0,{limit}}}?"


# --- how much ----------------------------------------------------------------

_LONG_PIECE = (
    r"(?:white\s*papers?|papers?|reports?|memos?|memorand(?:um|a)|"
    # "a brief" is a filing; "a brief summary" is not.
    r"briefs?(?=\s*(?:$|[^\w\s]|(?:on|in|for|about|to|that|which|arguing|opposing|supporting|and|by|of|with|under|"
    r"regarding|addressing|using|covering|explaining|asking|seeking|against)\b)))\b"
    # "the report summary" is a summary.
    r"(?!\s+(?:summary|titles?|outline|headings?|captions?|names?|abstract|templates?|covers?|intro(?:duction)?|"
    r"conclusion|paragraphs?|sections?|sentences?|cards?|checklist|forms?|trail|cop(?:y|ies)|clips?)\b)"
)
_FULL_PIECE = (
    r"(?:comprehensive|complete|full|in[- ]depth|full[- ]length)\s+(?:[\w-]+\s+){0,2}"
    r"(?:agreement|contract|lease|motion|complaint|guide|policy|plan|analysis|study|handbook|manual)\b"
)
_LONG_OBJECT = _words_before(7, _OBJECT_ENDS, _SHORT)
_LONG_FORM = _pattern(
    _ASKS_TO_WRITE,
    rf"(?:{_LONG_OBJECT}draft\s+of\s+)?{_LONG_OBJECT}(?:{_LONG_PIECE}|{_FULL_PIECE}|long[- ]form\b)",
)

_COUNT = r"(?P<count>\d{1,3},\d{3}|\d{1,6}|twenty[- ]five)"
_ABOUT = r"(?:(?:at\s+least|about|around|approximately|roughly|a\s+minimum\s+of|no\s+(?:fewer|less)\s+than|not\s+less\s+than)\s+)?"
# An answer of a stated length need not be a document: "explain it in 200 words".
_SAY = r"(?:summarize|explain|describe|discuss|answer|argue|analyze|outline|tell\s+me)\s+"


def _length_patterns(unit: str) -> tuple[re.Pattern[str], ...]:
    amount = rf"{_ABOUT}{_COUNT}[- ]?{unit}\b"
    not_of_a_source = r"(?!\s+(?:of|from|limit)\b)"
    return (
        # "Expand the 10 page memo to 20 pages": the length it is to have.
        _pattern(rf"{_INSTRUCTION}(?:expand|extend|lengthen|bring)\b[^.]{{0,80}}?\bto\s+{amount}"),
        # "Write a 10-page report", "a report as a 500-word article".
        _pattern(rf"{_ASKS_TO_WRITE}{_words_before(6, _OBJECT_ENDS)}{amount}"),
        # "Write a report on Rome in at least 12 pages", "... , 12 pages long".
        _pattern(
            rf"{_INSTRUCTION}(?:{_WRITE}|{_WANT}|{_INTO}|{_SAY})[^.]{{0,160}}?"
            rf"(?:\b(?:in|be|running|totaling)\s+|[,(]\s*|(?=\bat\s+least\s)|(?=\bminimum\s)){amount}{not_of_a_source}"
        ),
        # "It should be about 8 pages."
        _pattern(
            r"\b(?:make\s+it|it\s+(?:should|must|needs?\s+to|has\s+to)\s+be|aim\s+for|length\s*:?|target\s*:?)\s+",
            amount,
        ),
        # "A 6 page memo on estoppel, please."
        _pattern(rf"^\W*(?:an?\s+)?{amount}\s+(?!(?:of|from|limit)\b)\w"),
    )


_PAGES = _length_patterns("pages?")
_WORDS = _length_patterns("words?")


def _requested_length(text: str, patterns: tuple[re.Pattern[str], ...]) -> int | None:
    for sentence in _requests(text):
        for pattern in patterns:
            match = pattern.search(sentence)
            if match:
                count = match.group("count").replace(",", "")
                return int(count) if count.isdigit() else 25
    return None


def page_count(text: str) -> int | None:
    pages = _requested_length(text, _PAGES)
    return pages if pages and pages < 1000 else None


def word_floor(text: str) -> int | None:
    words = _requested_length(text, _WORDS)
    return words if words and words >= 50 else None


def long_piece(text: str) -> bool:
    return any(_LONG_FORM.search(sentence) for sentence in _requests(text))


# "under 50 words", "50 words or less": the count is a ceiling. "No fewer than"
# and "not less than" set a floor, so they are ruled out before the ceiling
# phrases they contain.
_WORD_FLOOR_PHRASE = _pattern(r"\b(?:no|not)\s+(?:fewer|less)\s+than\s+\d")
_WORD_CEILING_BEFORE = _pattern(
    r"\b(?:under|below|fewer\s+than|less\s+than|no\s+more\s+than|not\s+more\s+than|at\s+most|"
    r"max(?:imum)?(?:\s+of)?|up\s+to|within|limit(?:ed)?[^.\n\d]{0,30}?\bto|keep[^.\n\d]{0,30}?\bto)\s+"
    r"(\d{2,6})\s*[- ]?\s*words?\b"
)
_WORD_CEILING_AFTER = _pattern(
    r"\b(\d{2,6})\s*[- ]?\s*words?\s+(?:or\s+(?:less|fewer|under)|max(?:imum)?|at\s+most|tops)\b"
)


def word_ceiling(text: str) -> int | None:
    if _WORD_FLOOR_PHRASE.search(text):
        return None
    match = _WORD_CEILING_BEFORE.search(text) or _WORD_CEILING_AFTER.search(text)
    return int(match.group(1)) if match else None


_ITEM = (
    r"(?:examples?|ideas?|options?|bullets?|items?|points?|reasons?|steps?|questions?|recommendations?|strategies|"
    r"strategy|ways?)\b"
)
_ITEM_COUNT = _pattern(
    rf"(?:{_INSTRUCTION}(?:give|list|suggest|provide|name|write|offer|propose|generate|show|identify|brainstorm|recommend|"
    r"share|outline|find|create|draft|come\s+up\s+with|include|add)\s+(?:(?:me|us|at\s+least|exactly|up\s+to|my|your|"
    r"some|another|the\s+(?:top|best|main))\s+)*|^\W*(?:what\s+are\s+)?|\b(?:as|in|into|with|include|including)\s+(?:exactly\s+)?)"
    rf"(?P<count>\d{{1,2}})\s+(?:[a-z-]+\s+)?{_ITEM}"
)


def item_count(text: str) -> int | None:
    for sentence, _is_question in _sentences(text):
        match = _ITEM_COUNT.search(sentence)
        if match and 2 <= int(match.group("count")) <= 50:
            return int(match.group("count"))
    return None


# --- what form ---------------------------------------------------------------

# "Add the footnotes" asks for them; "with the footnotes" speaks of them.
_PRODUCES = (
    r"\b(?:include|including|add|insert|write|give|provide|create|draw|generate|produce|build|design|make|sketch)\s+"
)
_TAKES_THE_FORM = r"\b(?:with|as|into|using|use|show|list|plus|need|want|get|return|in(?=\s+(?:an?|bullet\w*|numbered|code)\b))\s+"
_NOT_NEW = r"the|this|that|these|those|each|every|my|our|his|her|their|its|attached|uploaded"
_FORM_ENDS = r"about|on|of|for|from|in|to|with|by|at|and|or"


def _form(things: str) -> tuple[re.Pattern[str], re.Pattern[str]]:
    """The two ways to ask for `things`: as something to make, and as the shape
    of the answer. A question ("..., with citations?") can only do the second."""
    produced = _words_before(5, _FORM_ENDS, "this|that|these|those|attached|uploaded")
    shaped = _words_before(4, _FORM_ENDS, _NOT_NEW)
    # "tables and charts", "a chart and a table".
    also = r"(?:[\w-]+(?:,|\s+and|\s+or)\s+(?:an?\s+|some\s+)?){0,2}"
    return _pattern(_PRODUCES, produced, also, things), _pattern(_TAKES_THE_FORM, shaped, also, things)


def _asks_for_form(text: str, form: tuple[re.Pattern[str], re.Pattern[str]], bare: re.Pattern[str] | None = None) -> bool:
    produced, shaped = form
    for sentence, is_question in _sentences(text):
        if shaped.search(sentence):
            return True
        if not is_question and (produced.search(sentence) or (bare and bare.search(sentence))):
            return True
    return False


_IMAGES = _form(r"(?<!big )(?<!bigger )(?:images?|pictures?|photos?|graphics?|visuals?|charts?|diagrams?)\b")
_TABLE = _form(r"(?:tables?(?!\s+of\s+contents)|tabular|matrix)\b")
_SIDE_BY_SIDE = _pattern(r"\bside[-\s]by[-\s]side\b")
_LANGUAGE = r"(?:python|javascript|typescript|java|sql|bash|shell|powershell|excel|vba|html|css|c\+\+|c#|ruby|go|rust|r)"
_CODE = _form(
    # Statutes and buildings have codes too.
    r"(?:(?<!building )(?<!tax )(?<!zoning )(?<!penal )(?<!civil )(?<!criminal )(?<!commercial )(?<!revenue )"
    r"(?<!bankruptcy )(?<!dress )(?<!health )(?<!fire )(?<!probate )(?<!ethics )(?<!family )(?<!labor )"
    r"code(?!\s+(?:of|sections?|compliance|violations?|enforcement|provisions?|requirements?)\b)|snippets?|"
    rf"pseudo[-\s]?code|{_LANGUAGE}\s+(?:function|script|query|macro|program|formula)s?|"
    r"(?:function|script)\s+(?:that|which|to|called|named))\b"
)
_CITATIONS = _form(r"(?:citations?|sources(?!\s+of\b)|references|footnotes?)\b")
_CITE = _pattern(_INSTRUCTION, r"cite\b|\byour\s+(?:sources|references|citations)\b")
_INVENT = _pattern(r"\b(?:do not|don't|never)\s+(?:invent|fabricate|make up)\s+(?:citations?|sources?|references?)\b")
_JSON_ONLY = _pattern(r"\b(?:json\s+only|only\s+json|as\s+raw\s+json|valid\s+json)\b")
_BULLETS = _form(r"(?:bullets?|bulleted)\b")
_NUMBERED = _form(r"numbered\b")
_ENUMERATE = _pattern(_INSTRUCTION, r"enumerate\b")
_TERSE_BULLETS = _pattern(r"^\W*bullet(?:s|ed|\s+points?)?\b|\bbullet(?:s|\s+points)\W*(?:please\W*)?$")
_TERSE_NUMBERED = _pattern(r"^\W*(?:an?\s+)?numbered\s+(?:list|steps?)\b|", _ENUMERATE.pattern)


def images(text: str) -> bool:
    return _asks_for_form(text, _IMAGES)


def table(text: str) -> bool:
    return _asks_for_form(text, _TABLE, _SIDE_BY_SIDE)


def code(text: str) -> bool:
    return _asks_for_form(text, _CODE)


def citations(text: str) -> bool:
    return _asks_for_form(_INVENT.sub("", text), _CITATIONS, _CITE)


def json_only(text: str) -> bool:
    return bool(_JSON_ONLY.search(text))


def bullets(text: str) -> bool:
    return _asks_for_form(text, _BULLETS, _TERSE_BULLETS)


def numbered(text: str) -> bool:
    return _asks_for_form(text, _NUMBERED, _TERSE_NUMBERED)
