"""Synthetic documents and labelled questions for judging knowledge search.

Every name, matter, and figure is invented. The documents go through the same
passage splitting as an upload, so the passages are the ones people search. Each
question names words that appear only in the passage that answers it.
"""

from __future__ import annotations

from dataclasses import dataclass

from app.core.knowledge_ingestion import chunk_segments, extract_segments
from app.models.schemas import KnowledgeChunk, KnowledgeDocument, Role, User

CONFIG_ID = "knowledge-search-quality"
TENANT_ID = "tenant-search-quality"
UPDATED_AT = "2026-12-01T12:00:00+00:00"

_SMALL_TALK = (
    ("the morning meeting", "We met near the front office and went over the plan for the day."),
    ("the safety training", "I attended the training and I signed the sheet when it was over."),
    ("the shift schedule", "The schedule was posted on the board, and people traded days when they needed to."),
    ("the loading dock", "Trucks came to the dock all day, and we did what we could to keep it clear."),
    ("the delivery log", "Whoever was at the desk wrote in the log what came in and when."),
    ("the supervisor", "He told us what he wanted done and then he went to see about something else."),
    ("the lunch break", "We took it when there was time. Nobody wrote down when it was."),
    ("the inspection report", "I saw it later. I do not know who wrote it or what they did with it."),
    ("the warehouse floor", "It was the way it always was. There was paint where people should walk."),
    ("the phone call", "I took the call and I said what I knew, and that was about it."),
    ("the plant manager", "He was there most days. I would see him when I came in."),
    ("the equipment", "Some of it was old. When something broke they would say it was being looked at."),
)
_ASKED = (
    "What did you say about {topic} when they asked you?",
    "And when was it that you first heard about {topic}?",
    "Did anyone tell you what to do about {topic}?",
    "Who else was there, and what did they say about {topic}?",
    "How did you know about {topic}, and where were you at the time?",
)
_TESTIMONY = {
    23: (
        "What did Mr. Peña see from where he was standing?",
        "Peña was on the ladder. He saw the pallet jack roll off the ramp with nobody holding it.",
    ),
    61: (
        "Were there any injuries?",
        "Mr. Alvarez broke his left wrist and missed eleven weeks of work.",
    ),
    88: (
        "And the vehicle?",
        "The forklift reversed without its alarm sounding and struck the scaffold at 10:40.",
    ),
    104: (
        "Were you shown a document marked Exhibit 14?",
        "Yes. Exhibit 14 is the text message I sent my sister that night saying I was scared to go back.",
    ),
    131: (
        "Had the brakes been serviced?",
        "Not since the spring. Coastal Lift Repair wanted to be paid first, so the work was put off.",
    ),
}


def _deposition() -> str:
    turns = []
    for number in range(300):
        topic, answer = _SMALL_TALK[number % len(_SMALL_TALK)]
        question = _ASKED[number % len(_ASKED)].format(topic=topic)
        question, answer = _TESTIMONY.get(number, (question, answer))
        turns.append(f"Q. {question}\n\nA. {answer}")
    return "\n\n".join(turns)


_LEASE = """COMMERCIAL LEASE between Harbor Point Holdings LLC (Landlord) and Tidewater Bakery Inc. (Tenant).

1.1 Premises. Landlord leases to Tenant the ground floor of 210 Wharf Street, about 4,200 square feet.

2.1 Term. The term is five years, beginning 1 March 2025 and ending 28 February 2030.

4.1 Base Rent. Tenant shall pay base rent of $18,400.00 per month, in advance, on the first day of each month.

4.2 Increases. Base rent rises three percent each January, starting in 2026.

4.3 Late Charge. A payment received more than ten days late carries a charge of five percent of the amount due.

5.1 Security Deposit. Tenant has deposited $36,800 with Landlord, to be returned within thirty days after the term ends.

6.2 Use. Tenant may use the premises for a retail bakery and cafe and for no other purpose.

7.1 Repairs by Landlord. Landlord shall maintain the roof, foundation, exterior walls, and structural parts of the building.

7.2 Repairs by Tenant. Tenant shall maintain the interior, including plumbing fixtures, the ovens, and the grease trap.

9.1 Early Termination. Tenant may end this lease early after the third year by giving 180 days' written notice and paying a fee equal to four months of base rent.

9.2 Default. Tenant is in default if rent remains unpaid fifteen days after written notice from Landlord.

11.3 Assignment. Tenant may not assign this lease or sublet any part of the premises without Landlord's written consent, which may not be unreasonably withheld.

12.1 Insurance. Tenant shall carry general liability insurance of at least $2,000,000 per occurrence and name Landlord as an additional insured.

14.1 Renewal. Tenant may renew for one further term of five years by written notice no later than 1 October 2029.

16.4 Signs. Tenant may not hang a sign on the exterior without approval from the Harbor District design board.

18.2 Governing Law. This lease is governed by the laws of the State of Maine. Time is of the essence.
"""

_OLD_LEASE = """WAREHOUSE LEASE between Quarry Road Partners (Landlord) and Tidewater Bakery Inc. (Tenant).

3.1 Term. The term is ten years, beginning 1 July 2016 and ending 30 June 2026.

3.4 Rent. Tenant shall pay rent of $7,250 per month, in advance.

3.5 Increases. Rent rises two percent each July.

5.2 Repairs. Landlord shall maintain the roof and the loading doors. Tenant shall maintain everything else.

8.1 Early Termination. Tenant may not end this lease early for any reason.

8.6 Assignment. Tenant may assign this lease to an affiliate by giving notice.

10.2 Insurance. Tenant shall carry general liability insurance of at least $1,000,000 per occurrence.
"""

_TRAVEL_POLICY = """TRAVEL AND EXPENSE POLICY

Booking. Book flights through the firm's travel desk at least fourteen days ahead. Economy class is required for flights under six hours.

Hotels. The nightly limit for a hotel is $275 in most cities and $395 in New York, Boston, and San Francisco.

Meals. Meals are reimbursed up to $85 a day. Alcohol is not reimbursed unless a client is present.

Receipts. Send receipts for every expense over $25 within thirty days of the trip. Claims sent later than that are not paid.

Mileage. Driving your own car is reimbursed at 67 cents per mile, plus tolls and parking.

Approval. Trips that cost more than $3,000 need written approval from the managing partner before anything is booked.
"""

_REMOTE_POLICY = """REMOTE WORK POLICY

Eligibility. Staff may work from home up to two days a week after ninety days of employment.

Equipment. The firm provides a laptop and a headset. Do not store client files on a personal computer.

Confidentiality. Take client calls in a private room. Do not discuss a matter where family members or smart speakers can hear.

Lost devices. Report a lost or stolen laptop to the help desk within one hour, at any time of day.
"""

_INVOICE = """INVOICE NW-20417

Northwind Forensics, 88 Mill Road, Augusta. Bill to: Tidewater Bakery Inc.

Invoice date: 14 August 2026. Payment terms: net 45 days.

Site inspection of the oven exhaust, two engineers, six hours: $4,380.00

Laboratory analysis of grease samples: $2,115.50

Written report and exhibits: $3,250.00

Total due: $9,745.50. Wire to First Coastal Bank and quote the invoice number.
"""

_MINUTES = """MINUTES OF THE BOARD OF DIRECTORS, Tidewater Bakery Inc., 9 June 2026

Present: Lena Okafor (chair), Tomás Rivera, Judith Blum, Wei Zhang. Absent: Colin Marsh.

The minutes of the March meeting were approved without changes.

Treasurer's report. Judith Blum reported cash of $412,000 and said the credit line with First Coastal Bank is undrawn.

Kitchen fire. The board discussed the fire of 2 May. The insurer has accepted the claim and will pay for the exhaust hood but not for spoiled inventory.

Resolution 2026-07. On a motion by Tomás Rivera, seconded by Wei Zhang, the board approved opening a second location in Bangor, with a budget of $650,000. Judith Blum voted against.

Hiring. Lena Okafor will interview candidates for operations director and report back in September.

The meeting ended at 4:15 p.m. The next meeting is 8 September 2026.
"""

_ORDER = """STATE OF MAINE, SUPERIOR COURT. Alvarez v. Granite Logistics Inc., Case No. 2:26-cv-00318. SCHEDULING ORDER

Expert disclosures are due 14 September 2026. Rebuttal reports are due 12 October 2026.

Discovery closes 30 November 2026. Each side may take no more than eight depositions.

Trial is set for 9 February 2027 before Judge Whitfield, in Courtroom 5.

The parties shall mediate before Harriet Lowell no later than 15 December 2026.
"""

_MATTERS_HEADER = "Matter Number,Client,Description,Responsible Attorney,Opened,Status,Unbilled Hours"
_CLIENTS = ("Granite Logistics", "Bluefin Marine", "Osprey Dairy", "Kestrel Homes", "Maple Transit", "Sable Foods")
_WORK = ("contract dispute", "lease negotiation", "employment claim", "trademark filing", "tax appeal")
_LAWYERS = ("Okonkwo", "Haddad", "Lindqvist", "Moreau")


def _matters_csv() -> str:
    rows = [_MATTERS_HEADER]
    for number in range(120):
        rows.append(
            f"{4100 + number}-{number % 7:02d},{_CLIENTS[number % 6]},{_WORK[number % 5]} {number},"
            f"{_LAWYERS[number % 4]},2025-{number % 12 + 1:02d}-{number % 27 + 1:02d},"
            f"{'Closed' if number % 3 else 'Open'},{number * 1.5:.1f}"
        )
    rows[78] = '4177-00,Juniper Orchards,"water rights, upper creek",Haddad,2025-06-24,Open,212.5'
    return "\n".join(rows)


# Divider pages say almost nothing, and being short must not make them win.
_DIVIDERS = {"Tab 1.txt": "LEASE AND RENT", "Tab 2.txt": "INSURANCE", "Tab 3.txt": "BOARD MEETING", "Tab 4.txt": "TRIAL"}

FILES: dict[str, str] = {
    "Deposition of Karen Holt.txt": _deposition(),
    "Harbor Point lease.txt": _LEASE,
    "Travel and expense policy.txt": _TRAVEL_POLICY,
    "Remote work policy.txt": _REMOTE_POLICY,
    "Northwind invoice.txt": _INVOICE,
    "Board minutes June 2026.txt": _MINUTES,
    "Scheduling order.txt": _ORDER,
    "Matter list.csv": _matters_csv(),
    "Quarry Road warehouse lease.txt": _OLD_LEASE,
    **_DIVIDERS,
}


@dataclass(frozen=True, slots=True)
class LabelledQuestion:
    question: str
    answer: str
    """Words found only in the passage that answers the question."""


ANSWERABLE = tuple(
    LabelledQuestion(question, answer)
    for question, answer in (
        ("What did the witness say about the forklift alarm?", "without its alarm sounding"),
        ("What did they say about when the forklift hit the scaffold?", "without its alarm sounding"),
        ("What did Pena see from the ladder?", "pallet jack roll off"),
        ("What was Mr. Alvarez's injury and how long was he out of work?", "eleven weeks"),
        ("What is Exhibit 14?", "text message I sent my sister"),
        ("Why was the work on the brakes put off?", "Coastal Lift Repair"),
        ("What is the base rent at Harbor Point and when does it go up?", "$18,400.00"),
        ("How much notice does the tenant have to give to terminate the Harbor Point lease early?", "180 days"),
        ("What does clause 9.1 say?", "180 days"),
        ("What was the rent for the Quarry Road warehouse?", "$7,250"),
        ("Can the tenant sublet the space?", "may not assign this lease"),
        ("Who has to repair the roof at Harbor Point?", "maintain the roof, foundation"),
        ("When do we have to tell the landlord we are renewing?", "1 October 2029"),
        ("How much liability insurance is required under the Harbor Point lease?", "$2,000,000"),
        ("Which state's law governs the lease?", "State of Maine. Time is"),
        ('Where does it say "time is of the essence"?', "Time is of the essence"),
        ("What is the most I can spend on a hotel in Boston?", "$395"),
        ("How many cents per mile do I get for driving my own car?", "67 cents"),
        ("Who needs to approve a trip that costs more than $3,000?", "managing partner"),
        ("What should I do if my laptop is stolen?", "within one hour"),
        ("How many days a week can staff work from home?", "two days a week"),
        ("What did the laboratory analysis cost?", "$2,115.50"),
        ("What is the total on invoice NW-20417?", "$9,745.50"),
        ("Who voted against opening the second location?", "Judith Blum voted against"),
        ("What did the insurer say about the kitchen fire?", "spoiled inventory"),
        ("Did Tomas Rivera make a motion?", "On a motion by Tomás Rivera"),
        ("When are the expert disclosures due?", "Expert disclosures are due"),
        ("What did the judge say about when the trial is?", "Trial is set for"),
        ("case 2:26-cv-00318", "2:26-cv-00318"),
        ("Who is the attorney for Juniper Orchards?", "Juniper Orchards"),
        ("What are the unbilled hours on matter 4177-00?", "Juniper Orchards"),
        ("trial date", "Trial is set for"),
        ("security deposit amount", "$36,800"),
    )
)

# Nothing in the files answers these, though several share a common word with them.
UNANSWERABLE = (
    "What did the neurologist say about the seizure?",
    "How do I reset my voicemail password?",
    "What is the capital gains rate for 2031?",
    "Which vaccine does the pediatrician recommend?",
    "What was the score of the hockey game?",
    "How much does the helicopter weigh?",
    "Who painted the ceiling of the chapel?",
    "When does the ferry to Nantucket leave?",
)


def actor(*, group_ids: list[str] | None = None, tenant_id: str = TENANT_ID) -> User:
    return User(
        id="user-search-quality",
        tenant_id=tenant_id,
        email="reader@example.test",
        display_name="Search Reader",
        role=Role.USER,
        group_ids=group_ids or [],
    )


def document_and_passages(
    name: str, text: str, *, document_id: str | None = None, config_id: str = CONFIG_ID, **chunk_fields: object
) -> tuple[KnowledgeDocument, list[KnowledgeChunk]]:
    """One uploaded file, split into passages the way an upload is."""
    pieces = chunk_segments(extract_segments(name, text.encode()))
    document = KnowledgeDocument(
        id=document_id or f"doc-{name}",
        knowledge_config_id=config_id,
        tenant_id=TENANT_ID,
        name=name,
        source_uri=f"upload://{name}",
        source_type="upload",
        chunk_count=len(pieces),
        updated_at=UPDATED_AT,
    )
    passages = [
        KnowledgeChunk(
            id=f"chunk-{document.id}-{ordinal}",
            knowledge_config_id=config_id,
            document_id=document.id,
            tenant_id=TENANT_ID,
            source_name=name,
            source_uri=document.source_uri,
            source_type="upload",
            text=piece.text,
            ordinal=ordinal,
            locator=piece.locator,
            updated_at=UPDATED_AT,
            **chunk_fields,
        )
        for ordinal, piece in enumerate(pieces)
    ]
    return document, passages


def corpus() -> tuple[list[KnowledgeDocument], list[KnowledgeChunk]]:
    pairs = [document_and_passages(name, text) for name, text in FILES.items()]
    return [document for document, _passages in pairs], [
        passage for _document, passages in pairs for passage in passages
    ]
