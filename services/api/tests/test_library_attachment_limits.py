"""Attached prompts and skills reach the model whole up to 65,000 characters."""

from __future__ import annotations

from app.models.schemas import ModelConfig
from app.routes.chat import _runtime_prompt


def _model() -> ModelConfig:
    return ModelConfig(
        id="agent-limits",
        tenant_id="tenant-example",
        provider_id="provider-openrouter",
        provider_name="OpenRouter",
        name="Limits Agent",
        upstream_model_id="openai/gpt-4o-mini",
    )


def test_long_skill_file_reaches_the_prompt_whole() -> None:
    skill = "Rule " + "a" * 59_990 + " END-OF-SKILL"
    prompt = _runtime_prompt(_model(), {"skill_files": [{"name": "Long skill", "content": skill}]})
    assert f"- Long skill: {skill}" in prompt


def test_long_prompt_template_reaches_the_prompt_whole() -> None:
    template = "Draft " + "b" * 59_990 + " END-OF-PROMPT"
    prompt = _runtime_prompt(
        _model(), {"prompt_templates": [{"name": "Long prompt", "content": template}]}
    )
    assert f"- Long prompt: {template}" in prompt


def test_skill_beyond_65000_characters_is_cut_with_an_ellipsis() -> None:
    prompt = _runtime_prompt(_model(), {"skill_files": [{"name": "Huge", "content": "c" * 70_000}]})
    assert "- Huge: " + "c" * 64_997 + "..." in prompt
    assert "c" * 64_998 not in prompt


# --- Line structure ----------------------------------------------------------

SKILL_AS_WRITTEN = "\n".join(
    [
        "# Filing checklist",
        "1. Confirm the court and the case number.",
        "2. Check each exhibit:",
        "    - it is  paginated",
        "    - it is cited in the brief",
        "",
        "```python",
        "for exhibit in exhibits:",
        "    check(exhibit)",
        "```",
    ]
)


def test_a_skill_file_keeps_its_lines_indents_and_code_block() -> None:
    skill = f"\n\n  {SKILL_AS_WRITTEN}   \n\n\n\n"
    prompt = _runtime_prompt(
        _model(), {"skill_files": [{"name": "Filing", "version": "1.2", "content": skill}]}
    )
    assert f"Skill file instructions:\n- Filing v1.2: {SKILL_AS_WRITTEN}" in prompt
    # The spaces and blank lines after the last line are gone.
    assert f"{SKILL_AS_WRITTEN} " not in prompt
    assert f"{SKILL_AS_WRITTEN}\n\n\n" not in prompt


def test_a_prompt_template_keeps_its_paragraphs_with_one_blank_line_between() -> None:
    template = (
        "Write to {{client}} about {{matter}}.   \n"
        "\n"
        "Open with the deadline.\t\n"
        "\n\n \n\n"
        "Close with next steps.\n"
        "Sign as {{author}}."
    )
    prompt = _runtime_prompt(
        _model(), {"prompt_templates": [{"name": "Client update", "content": template}]}
    )
    assert (
        "Prompt template content:\n"
        "- Client update: Write to {{client}} about {{matter}}.\n"
        "\n"
        "Open with the deadline.\n"
        "\n"
        "Close with next steps.\n"
        "Sign as {{author}}."
    ) in prompt


def test_windows_and_old_mac_line_endings_become_plain_line_feeds() -> None:
    prompt = _runtime_prompt(
        _model(),
        {"skill_files": [{"name": "Steps", "content": "First\r\n  second\r\rthird\r\n"}]},
    )
    assert "- Steps: First\n  second\n\nthird" in prompt
    assert "\r" not in prompt


def test_the_limit_counts_the_tidied_text_and_leaves_no_space_before_the_ellipsis() -> None:
    at_limit = "\n".join(["d" * 32_499, "e" * 32_500])
    assert len(at_limit) == 65_000
    whole = _runtime_prompt(
        _model(), {"skill_files": [{"name": "At limit", "content": f"{at_limit}   \n\n"}]}
    )
    assert f"- At limit: {at_limit}" in whole
    assert f"{at_limit}..." not in whole
    # One character more is cut, and the cut does not end on the line break.
    over = "\n".join(["f" * 64_996, "g" * 10])
    cut = _runtime_prompt(_model(), {"skill_files": [{"name": "Over", "content": over}]})
    assert "- Over: " + "f" * 64_996 + "..." in cut
    assert "g" not in cut.split("- Over: ")[1]


def test_everything_else_in_the_prompt_stays_on_one_line() -> None:
    prompt = _runtime_prompt(
        _model(),
        {
            "knowledge_hits": [
                {"source_name": "Playbook", "text": "First line\n\n    second line", "k_index": 1}
            ],
            "web_results": [
                {"title": "Court rules", "url": "https://example.com/rules", "snippet": "Rule 1\nRule 2"}
            ],
            "hermes_memories": [{"content": "Prefers\n  short replies"}],
        },
    )
    assert "First line second line" in prompt
    assert "Rule 1 Rule 2" in prompt
    assert "- Prefers short replies" in prompt
