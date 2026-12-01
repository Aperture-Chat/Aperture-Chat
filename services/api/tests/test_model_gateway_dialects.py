"""Provider-dialect parity tests.

Every provider dialect must forward the capabilities a model actually
supports: tools, sampling options, streaming, and reasoning effort. These
tests pin the Anthropic Messages translation (the dialect that historically
dropped capabilities) and the capability-metadata gating captured at model
sync. httpx.MockTransport keeps everything offline.
"""

from __future__ import annotations

import json

import httpx

import pytest

from app.core.model_discovery import ModelDiscoveryError, discover_provider_models
from app.core.model_gateway import (
    DEFAULT_ANTHROPIC_VERSION,
    IMAGES_PROMPT_MAX_CHARS,
    ModelGatewayClient,
    ModelGatewayError,
    ModelGatewayRoute,
    _route_status,
    default_provider_base_url,
    deterministic_sampling,
    provider_dialect,
    supports_image_input,
    supports_reasoning_effort,
)
from app.models.schemas import ModelCapabilities, Provider


def _anthropic_route(supported_parameters: frozenset[str] = frozenset()) -> ModelGatewayRoute:
    return ModelGatewayRoute(
        provider_id="provider-anthropic-test",
        provider_name="Anthropic Test",
        provider_kind="anthropic",
        auth_type="api-key",
        upstream_model="claude-opus-4-8",
        base_url="https://api.anthropic.com",
        configured=True,
        status_message="ready",
        secret_value="sk-ant-test",
        auth_metadata={},
        supported_parameters=supported_parameters,
    )


def _anthropic_response_handler(captured: dict[str, object], body: dict[str, object]):
    def handler(request: httpx.Request) -> httpx.Response:
        captured["path"] = request.url.path
        captured["headers"] = dict(request.headers)
        captured["body"] = json.loads(request.read().decode())
        return httpx.Response(200, json=body)

    return handler


def test_anthropic_dialect_forwards_tools_options_and_agent_messages() -> None:
    captured: dict[str, object] = {}
    upstream_body = {
        "id": "msg-test",
        "content": [
            {"type": "text", "text": "Checking the weather."},
            {"type": "tool_use", "id": "toolu-1", "name": "get_weather", "input": {"city": "Reno"}},
        ],
        "stop_reason": "tool_use",
        "usage": {"input_tokens": 12, "output_tokens": 5},
    }
    gateway = ModelGatewayClient(transport=httpx.MockTransport(_anthropic_response_handler(captured, upstream_body)))

    result = gateway.complete(
        route=_anthropic_route(),
        messages=[
            {"role": "system", "content": "Be terse."},
            {"role": "user", "content": "Weather in Reno?"},
            {
                "role": "assistant",
                "content": "",
                "tool_calls": [
                    {
                        "id": "toolu-0",
                        "type": "function",
                        "function": {"name": "get_weather", "arguments": '{"city": "Reno"}'},
                    }
                ],
            },
            {"role": "tool", "tool_call_id": "toolu-0", "content": "72F sunny"},
        ],
        tools=[
            {
                "type": "function",
                "function": {
                    "name": "get_weather",
                    "description": "Look up weather",
                    "parameters": {"type": "object", "properties": {"city": {"type": "string"}}},
                },
            }
        ],
        tool_choice="auto",
        options={
            "temperature": 0.4,
            "top_p": 0.9,
            "stop": ["END"],
            "seed": 7,
            "response_format": {"type": "json_object"},
        },
    )

    sent = captured["body"]
    assert captured["path"] == "/v1/messages"
    assert captured["headers"]["x-api-key"] == "sk-ant-test"
    # Tools arrive in the Anthropic shape with the schema preserved.
    assert sent["tools"] == [
        {
            "name": "get_weather",
            "description": "Look up weather",
            "input_schema": {"type": "object", "properties": {"city": {"type": "string"}}},
        }
    ]
    assert sent["tool_choice"] == {"type": "auto"}
    # Sampling knobs Anthropic accepts are forwarded; ones it rejects are dropped.
    assert sent["temperature"] == 0.4
    assert sent["top_p"] == 0.9
    assert sent["stop_sequences"] == ["END"]
    assert "seed" not in sent
    assert "response_format" not in sent
    # The agent loop round-trips: assistant tool calls and tool results become blocks.
    assistant_turn = sent["messages"][1]
    assert assistant_turn["content"][0]["type"] == "tool_use"
    assert assistant_turn["content"][0]["input"] == {"city": "Reno"}
    tool_turn = sent["messages"][2]
    assert tool_turn["role"] == "user"
    assert tool_turn["content"][0] == {"type": "tool_result", "tool_use_id": "toolu-0", "content": "72F sunny"}

    # The response comes back in the OpenAI shape, tool calls included.
    message = result["choices"][0]["message"]
    assert message["content"] == "Checking the weather."
    assert message["tool_calls"][0]["function"]["name"] == "get_weather"
    assert json.loads(message["tool_calls"][0]["function"]["arguments"]) == {"city": "Reno"}
    assert result["choices"][0]["finish_reason"] == "tool_calls"
    assert result["usage"] == {"prompt_tokens": 12, "completion_tokens": 5, "total_tokens": 17}


def _anthropic_sse(events: list[dict[str, object]]) -> bytes:
    lines = []
    for event in events:
        lines.append(f"event: {event['type']}")
        lines.append(f"data: {json.dumps(event)}")
        lines.append("")
    return ("\n".join(lines) + "\n").encode()


def test_anthropic_streaming_translates_to_openai_chunks() -> None:
    events = [
        {"type": "message_start", "message": {"usage": {"input_tokens": 9}}},
        {"type": "ping"},
        {"type": "content_block_start", "index": 0, "content_block": {"type": "text"}},
        {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Hel"}},
        {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "lo"}},
        {
            "type": "content_block_start",
            "index": 1,
            "content_block": {"type": "tool_use", "id": "toolu-9", "name": "lookup"},
        },
        {"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": '{"q":'}},
        {"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": '"x"}'}},
        {"type": "message_delta", "delta": {"stop_reason": "tool_use"}, "usage": {"output_tokens": 4}},
        {"type": "message_stop"},
    ]

    def handler(request: httpx.Request) -> httpx.Response:
        assert json.loads(request.read().decode())["stream"] is True
        return httpx.Response(200, content=_anthropic_sse(events))

    gateway = ModelGatewayClient(transport=httpx.MockTransport(handler))

    chunks = list(
        gateway.stream_events(
            route=_anthropic_route(),
            messages=[{"role": "user", "content": "hi"}],
            tools=[{"type": "function", "function": {"name": "lookup", "parameters": {"type": "object"}}}],
        )
    )
    text = "".join(
        (chunk["choices"][0]["delta"].get("content") or "")
        for chunk in chunks
        if chunk.get("choices")
    )
    assert text == "Hello"
    tool_deltas = [
        delta
        for chunk in chunks
        for delta in (chunk["choices"][0]["delta"].get("tool_calls") or [])
    ]
    assert tool_deltas[0]["id"] == "toolu-9"
    assert tool_deltas[0]["function"]["name"] == "lookup"
    assert "".join(delta["function"]["arguments"] for delta in tool_deltas) == '{"q":"x"}'
    final = chunks[-1]
    assert final["choices"][0]["finish_reason"] == "tool_calls"
    assert final["usage"] == {"prompt_tokens": 9, "completion_tokens": 4, "total_tokens": 13}

    # The plain-text stream() wrapper carries deltas, keepalives, and usage.
    usage_sink: dict[str, object] = {}
    def stream_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=_anthropic_sse(events))

    gateway = ModelGatewayClient(transport=httpx.MockTransport(stream_handler))
    pieces = list(
        gateway.stream(
            route=_anthropic_route(),
            messages=[{"role": "user", "content": "hi"}],
            usage_sink=usage_sink,
        )
    )
    assert "".join(pieces) == "Hello"
    assert usage_sink["completion_tokens"] == 4
    assert usage_sink["finish_reason"] == "tool_calls"


def test_supported_parameters_metadata_overrides_family_heuristics() -> None:
    # Catalog data wins in both directions when present.
    assert supports_reasoning_effort("vendor/never-heard-of-it", frozenset({"reasoning_effort", "tools"}))
    assert not supports_reasoning_effort("openai/gpt-5.5", frozenset({"temperature", "tools"}))
    # Without catalog data, the family heuristics still apply.
    assert supports_reasoning_effort("openai/gpt-5.5", frozenset())
    assert not supports_reasoning_effort("vendor/never-heard-of-it", frozenset())


def _catalog_provider(kind: str, **auth_metadata: str) -> Provider:
    return Provider(
        id=f"provider-{kind}-cat",
        name=f"{kind.title()} Catalog",
        kind=kind,
        region="US",
        base_url=None,
        auth_type="bearer",
        auth_metadata=dict(auth_metadata),
        connected=True,
    )


def test_openrouter_discovery_captures_capability_metadata() -> None:
    catalog = {
        "data": [
            {
                "id": "vendor/full-caps",
                "name": "Vendor Full Caps",
                "context_length": 200000,
                "supported_parameters": ["Reasoning_Effort", "tools", "temperature"],
                "architecture": {
                    "input_modalities": ["text", "image", "audio"],
                    "output_modalities": ["text"],
                },
            },
            {"id": "vendor/no-caps", "name": "Vendor No Caps", "context_length": 8000},
        ]
    }

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.params.get("zdr") == "true"
        # OpenRouter lists text-output models only unless asked; picture
        # models are requested by name, and nothing else (speech, embeddings).
        assert request.url.params.get("output_modalities") == "text,image"
        return httpx.Response(200, json=catalog)

    models, source = discover_provider_models(
        _catalog_provider("openrouter"),
        "sk-or-test",
        transport=httpx.MockTransport(handler),
    )
    assert source == "openrouter:/models?zdr=true"
    full = next(model for model in models if model.id == "vendor/full-caps")
    assert full.capabilities is not None
    assert full.capabilities.supported_parameters == ["reasoning_effort", "tools", "temperature"]
    assert full.capabilities.input_modalities == ["text", "image", "audio"]
    bare = next(model for model in models if model.id == "vendor/no-caps")
    assert bare.capabilities is None


def _openrouter_prices(*pricings: object) -> list[float | None]:
    """The output price each catalog entry is recorded with, in order."""
    catalog = {"data": [{"id": f"vendor/model-{index}", "pricing": pricing} for index, pricing in enumerate(pricings)]}
    models, _source = discover_provider_models(
        _catalog_provider("openrouter"),
        "sk-or-test",
        transport=httpx.MockTransport(lambda _request: httpx.Response(200, json=catalog)),
    )
    return [model.capabilities.output_price if model.capabilities else None for model in models]


def test_openrouter_discovery_records_the_output_price_for_a_million_tokens() -> None:
    # The catalog lists dollars for one token, as text.
    assert _openrouter_prices({"prompt": "0.000005", "completion": "0.000025"}, {"completion": 0.0000006}) == [
        25.0,
        0.6,
    ]


@pytest.mark.parametrize(
    "pricing",
    [
        None,
        {},
        "0.000025",
        {"prompt": "0.000005"},
        # A free model, and a router whose price depends on where it routes.
        {"completion": "0"},
        {"completion": "-1"},
        {"completion": "varies"},
        {"completion": None},
        {"completion": True},
        {"completion": "inf"},
        {"completion": "nan"},
    ],
)
def test_a_price_the_catalog_does_not_state_is_left_unrecorded(pricing: object) -> None:
    assert _openrouter_prices(pricing) == [None]


def test_a_model_known_only_by_its_price_still_carries_it() -> None:
    catalog = {"data": [{"id": "vendor/priced", "pricing": {"completion": "0.00001"}}]}
    models, _source = discover_provider_models(
        _catalog_provider("openrouter"),
        "sk-or-test",
        transport=httpx.MockTransport(lambda _request: httpx.Response(200, json=catalog)),
    )

    assert models[0].capabilities == ModelCapabilities(output_price=10.0)


def test_anthropic_discovery_lists_catalog_models() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/models"
        assert request.headers["x-api-key"] == "sk-ant-test"
        assert request.headers["anthropic-version"]
        return httpx.Response(
            200,
            json={
                "data": [
                    {"id": "claude-opus-4-8", "display_name": "Claude Opus 4.8", "type": "model"},
                    {"id": "claude-sonnet-4-6", "display_name": "Claude Sonnet 4.6", "type": "model"},
                ]
            },
        )

    models, source = discover_provider_models(
        _catalog_provider("anthropic"),
        "sk-ant-test",
        transport=httpx.MockTransport(handler),
    )
    assert source == "anthropic:/v1/models"
    assert [model.id for model in models] == ["claude-opus-4-8", "claude-sonnet-4-6"]
    assert models[0].name == "Claude Opus 4.8"


def _openai_shape_response() -> dict[str, object]:
    return {
        "id": "chatcmpl-test",
        "choices": [{"index": 0, "message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": 3, "completion_tokens": 1, "total_tokens": 4},
    }


def _capture_handler(captured: dict[str, object]):
    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["params"] = dict(request.url.params)
        captured["headers"] = dict(request.headers)
        captured["body"] = json.loads(request.read().decode())
        return httpx.Response(200, json=_openai_shape_response())

    return handler


def test_azure_foundry_dialect_targets_inference_endpoint_with_api_key() -> None:
    """Azure AI Foundry: OpenAI payload with the model in the body, api-key
    header, and the api-version query the /models inference endpoint needs."""
    captured: dict[str, object] = {}
    gateway = ModelGatewayClient(transport=httpx.MockTransport(_capture_handler(captured)))
    route = ModelGatewayRoute(
        provider_id="provider-foundry-test",
        provider_name="Azure Foundry Test",
        provider_kind="azure-foundry",
        auth_type="api-key",
        upstream_model="Phi-4",
        base_url="https://myres.services.ai.azure.com/models",
        configured=True,
        status_message="ready",
        secret_value="az-foundry-secret",
        auth_metadata={"api_version": "2025-01-01-preview"},
        supported_parameters=frozenset(),
    )

    result = gateway.complete(route=route, messages=[{"role": "user", "content": "hi"}])

    assert str(captured["url"]).startswith("https://myres.services.ai.azure.com/models/chat/completions?")
    assert captured["params"]["api-version"] == "2025-01-01-preview"
    assert captured["headers"]["api-key"] == "az-foundry-secret"
    assert "authorization" not in captured["headers"]
    # Unlike azure-openai's per-deployment URLs, Foundry takes the model in the body.
    assert captured["body"]["model"] == "Phi-4"
    assert result["choices"][0]["message"]["content"] == "ok"


def _foundry_route(model: str, auth_metadata: dict[str, object] | None = None) -> ModelGatewayRoute:
    return ModelGatewayRoute(
        provider_id="provider-foundry-test",
        provider_name="Azure Foundry Test",
        provider_kind="azure-foundry",
        auth_type="api-key",
        upstream_model=model,
        base_url="https://myres.services.ai.azure.com/models",
        configured=True,
        status_message="ready",
        secret_value="az-foundry-secret",
        auth_metadata=auth_metadata or {},
        supported_parameters=frozenset(),
    )


def test_a_foundry_claude_deployment_speaks_anthropic_messages_on_the_resource() -> None:
    """Foundry answers Claude on /models with 404 api_not_supported; the same
    resource serves it on /anthropic/v1/messages with x-api-key."""
    captured: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["headers"] = dict(request.headers)
        captured["body"] = json.loads(request.read().decode())
        return httpx.Response(
            200,
            json={
                "id": "msg_1",
                "type": "message",
                "role": "assistant",
                "model": "claude-opus-5-5",
                "content": [{"type": "text", "text": "ok"}],
                "stop_reason": "end_turn",
                "usage": {"input_tokens": 3, "output_tokens": 1},
            },
        )

    gateway = ModelGatewayClient(transport=httpx.MockTransport(handler))
    route = _foundry_route(
        "claude-opus-5-5", {"header_name": "api-key", "max_tokens_param": "max_completion_tokens"}
    )

    result = gateway.complete(route=route, messages=[{"role": "user", "content": "hi"}])

    assert captured["url"] == "https://myres.services.ai.azure.com/anthropic/v1/messages"
    assert captured["headers"]["x-api-key"] == "az-foundry-secret"
    assert captured["headers"]["anthropic-version"] == DEFAULT_ANTHROPIC_VERSION
    assert "api-key" not in captured["headers"]
    assert captured["body"]["model"] == "claude-opus-5-5"
    assert captured["body"]["max_tokens"] >= 256
    assert result["choices"][0]["message"]["content"] == "ok"


def test_a_foundry_claude_deployment_signed_in_with_a_token_sends_it_as_bearer() -> None:
    """Foundry accepts an Entra token on its Anthropic endpoint as Authorization: Bearer."""
    captured: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["headers"] = dict(request.headers)
        return httpx.Response(
            200,
            json={"id": "m", "type": "message", "role": "assistant", "content": [{"type": "text", "text": "ok"}],
                  "stop_reason": "end_turn", "usage": {"input_tokens": 1, "output_tokens": 1}},
        )

    route = _foundry_route("claude-sonnet-5-5")
    route = ModelGatewayRoute(**{**route.__dict__, "auth_type": "bearer", "secret_value": "entra-token"})
    ModelGatewayClient(transport=httpx.MockTransport(handler)).complete(route=route, messages=[{"role": "user", "content": "hi"}])

    assert captured["headers"]["authorization"] == "Bearer entra-token"
    assert "x-api-key" not in captured["headers"]
    assert captured["headers"]["anthropic-version"] == DEFAULT_ANTHROPIC_VERSION


def test_claude_haiku_5_takes_effort_and_refuses_temperature() -> None:
    """Live Foundry: Haiku 5.5 answers temperature with "deprecated for this
    model" and accepts output_config.effort."""
    assert supports_reasoning_effort("claude-haiku-5-5")
    assert deterministic_sampling(_foundry_route("claude-haiku-5-5")) == {}


def test_azure_foundry_caps_replies_with_max_completion_tokens() -> None:
    """GPT-5-class deployments reject max_tokens outright, and every model on
    the Foundry inference endpoint accepts max_completion_tokens."""
    captured: dict[str, object] = {}
    gateway = ModelGatewayClient(transport=httpx.MockTransport(_capture_handler(captured)))

    gateway.complete(route=_foundry_route("gpt-5.4-mini"), messages=[{"role": "user", "content": "hi"}])

    assert captured["body"]["max_completion_tokens"] >= 256
    assert "max_tokens" not in captured["body"]


def test_azure_foundry_token_parameter_can_still_be_overridden() -> None:
    captured: dict[str, object] = {}
    gateway = ModelGatewayClient(transport=httpx.MockTransport(_capture_handler(captured)))
    route = _foundry_route("legacy-model", {"max_tokens_param": "max_tokens"})

    gateway.complete(route=route, messages=[{"role": "user", "content": "hi"}])

    assert captured["body"]["max_tokens"] >= 256
    assert "max_completion_tokens" not in captured["body"]


def test_azure_foundry_defaults_api_version_when_unset() -> None:
    captured: dict[str, object] = {}
    gateway = ModelGatewayClient(transport=httpx.MockTransport(_capture_handler(captured)))
    route = ModelGatewayRoute(
        provider_id="provider-foundry-test",
        provider_name="Azure Foundry Test",
        provider_kind="azure-foundry",
        auth_type="api-key",
        upstream_model="Phi-4",
        base_url="https://myres.services.ai.azure.com/models",
        configured=True,
        status_message="ready",
        secret_value="az-foundry-secret",
        auth_metadata={},
        supported_parameters=frozenset(),
    )

    gateway.complete(route=route, messages=[{"role": "user", "content": "hi"}])

    assert captured["params"]["api-version"] == "2024-05-01-preview"


def test_gcp_dialect_routes_through_gemini_openai_surface() -> None:
    """GCP rides Gemini's OpenAI-compatibility endpoint with a Bearer API key."""
    captured: dict[str, object] = {}
    gateway = ModelGatewayClient(transport=httpx.MockTransport(_capture_handler(captured)))
    route = ModelGatewayRoute(
        provider_id="provider-gcp-test",
        provider_name="GCP Test",
        provider_kind="gcp",
        auth_type="bearer",
        upstream_model="gemini-2.5-pro",
        base_url="https://generativelanguage.googleapis.com/v1beta/openai",
        configured=True,
        status_message="ready",
        secret_value="AIza-test-key",
        auth_metadata={},
        supported_parameters=frozenset(),
    )

    result = gateway.complete(
        route=route,
        messages=[{"role": "user", "content": "hi"}],
        options={"temperature": 0.2},
    )

    assert str(captured["url"]) == "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
    assert captured["headers"]["authorization"] == "Bearer AIza-test-key"
    assert captured["body"]["model"] == "gemini-2.5-pro"
    assert captured["body"]["temperature"] == 0.2
    assert result["choices"][0]["message"]["content"] == "ok"


def test_gcp_discovery_lists_gemini_catalog() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1beta/openai/models"
        assert request.headers["authorization"] == "Bearer AIza-test-key"
        return httpx.Response(
            200,
            json={
                "data": [
                    {"id": "models/gemini-2.5-pro", "object": "model"},
                    {"id": "models/gemini-2.5-flash", "object": "model"},
                ]
            },
        )

    provider = Provider(
        id="provider-gcp-test",
        name="GCP Catalog",
        kind="gcp",
        region="US",
        base_url="https://generativelanguage.googleapis.com/v1beta/openai",
        auth_type="bearer",
        auth_metadata={},
        connected=True,
    )
    models, source = discover_provider_models(
        provider,
        "AIza-test-key",
        transport=httpx.MockTransport(handler),
    )
    assert source == "models"
    assert [model.id for model in models] == ["models/gemini-2.5-pro", "models/gemini-2.5-flash"]


def _openai_route(upstream_model: str) -> ModelGatewayRoute:
    return ModelGatewayRoute(
        provider_id="provider-openai-test",
        provider_name="OpenAI Test",
        provider_kind="openai",
        auth_type="api-key",
        upstream_model=upstream_model,
        base_url="https://api.openai.com/v1",
        configured=True,
        status_message="ready",
        secret_value="sk-openai-test",
        auth_metadata={"header_name": "Authorization"},
        supported_parameters=frozenset(),
    )


def test_openai_responses_only_models_route_to_responses_endpoint() -> None:
    """Pro-tier reasoning models 404 on /chat/completions; they must ride
    the Responses API with the translated payload shape."""
    captured: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["headers"] = dict(request.headers)
        captured["body"] = json.loads(request.read().decode())
        return httpx.Response(
            200,
            json={
                "id": "resp-test",
                "status": "completed",
                "output": [
                    {"type": "reasoning", "summary": []},
                    {
                        "type": "message",
                        "role": "assistant",
                        "content": [{"type": "output_text", "text": "Hello there."}],
                    },
                ],
                "usage": {"input_tokens": 8, "output_tokens": 120, "total_tokens": 128},
            },
        )

    gateway = ModelGatewayClient(transport=httpx.MockTransport(handler))
    result = gateway.complete(
        route=_openai_route("gpt-5.5-pro"),
        messages=[
            {"role": "system", "content": "Be helpful."},
            {"role": "user", "content": "hi"},
        ],
        options={"temperature": 0.7, "reasoning_effort": "high"},
    )

    assert captured["url"] == "https://api.openai.com/v1/responses"
    assert captured["headers"]["authorization"] == "Bearer sk-openai-test"
    body = captured["body"]
    assert body["model"] == "gpt-5.5-pro"
    assert body["input"] == [
        {"role": "system", "content": "Be helpful."},
        {"role": "user", "content": "hi"},
    ]
    # Responses defaults to server-side storage; the gateway opts out so
    # provider-side data handling matches the chat-completions dialect.
    assert body["store"] is False
    assert body["reasoning"] == {"effort": "high"}
    # Reasoning-only models reject sampling knobs; they must not be forwarded.
    assert "temperature" not in body
    assert "messages" not in body

    assert result["choices"][0]["message"]["content"] == "Hello there."
    assert result["choices"][0]["finish_reason"] == "stop"
    assert result["usage"] == {"prompt_tokens": 8, "completion_tokens": 120, "total_tokens": 128}


def test_openai_non_responses_models_keep_chat_completions() -> None:
    captured: dict[str, object] = {}
    gateway = ModelGatewayClient(transport=httpx.MockTransport(_capture_handler(captured)))

    gateway.complete(route=_openai_route("gpt-4o-mini"), messages=[{"role": "user", "content": "hi"}])

    assert str(captured["url"]) == "https://api.openai.com/v1/chat/completions"
    assert "messages" in captured["body"]


def _responses_sse(events: list[dict[str, object]]) -> bytes:
    lines = []
    for event in events:
        lines.append(f"event: {event['type']}")
        lines.append(f"data: {json.dumps(event)}")
        lines.append("")
    return ("\n".join(lines) + "\n").encode()


def test_openai_responses_streaming_translates_to_openai_chunks() -> None:
    events = [
        {"type": "response.created", "response": {"id": "resp-1"}},
        {"type": "response.in_progress", "response": {"id": "resp-1"}},
        {"type": "response.output_item.added", "output_index": 0, "item": {"type": "reasoning"}},
        {"type": "response.output_text.delta", "item_id": "msg-1", "delta": "Hel"},
        {"type": "response.output_text.delta", "item_id": "msg-1", "delta": "lo"},
        {
            "type": "response.output_item.added",
            "output_index": 1,
            "item": {"type": "function_call", "id": "fc-1", "call_id": "call-9", "name": "lookup"},
        },
        {"type": "response.function_call_arguments.delta", "item_id": "fc-1", "delta": '{"q":'},
        {"type": "response.function_call_arguments.delta", "item_id": "fc-1", "delta": '"x"}'},
        {
            "type": "response.completed",
            "response": {
                "id": "resp-1",
                "status": "completed",
                "usage": {"input_tokens": 9, "output_tokens": 40, "total_tokens": 49},
            },
        },
    ]

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/responses"
        assert json.loads(request.read().decode())["stream"] is True
        return httpx.Response(200, content=_responses_sse(events))

    gateway = ModelGatewayClient(transport=httpx.MockTransport(handler))
    chunks = list(
        gateway.stream_events(
            route=_openai_route("gpt-5.5-pro"),
            messages=[{"role": "user", "content": "hi"}],
            tools=[{"type": "function", "function": {"name": "lookup", "parameters": {"type": "object"}}}],
        )
    )
    text = "".join(
        (chunk["choices"][0]["delta"].get("content") or "")
        for chunk in chunks
        if chunk.get("choices")
    )
    assert text == "Hello"
    tool_deltas = [
        delta
        for chunk in chunks
        for delta in (chunk["choices"][0]["delta"].get("tool_calls") or [])
    ]
    assert tool_deltas[0]["id"] == "call-9"
    assert tool_deltas[0]["function"]["name"] == "lookup"
    assert "".join(delta["function"]["arguments"] for delta in tool_deltas) == '{"q":"x"}'
    final = chunks[-1]
    assert final["choices"][0]["finish_reason"] == "tool_calls"
    assert final["usage"] == {"prompt_tokens": 9, "completion_tokens": 40, "total_tokens": 49}

    # The plain-text stream() wrapper carries deltas, keepalives, and usage.
    usage_sink: dict[str, object] = {}
    gateway = ModelGatewayClient(
        transport=httpx.MockTransport(lambda request: httpx.Response(200, content=_responses_sse(events)))
    )
    pieces = list(
        gateway.stream(
            route=_openai_route("gpt-5.5-pro"),
            messages=[{"role": "user", "content": "hi"}],
            usage_sink=usage_sink,
        )
    )
    assert "".join(piece for piece in pieces if piece) == "Hello"
    assert usage_sink["completion_tokens"] == 40
    assert usage_sink["finish_reason"] == "tool_calls"


def test_openai_responses_agent_history_round_trips() -> None:
    """Assistant tool calls and tool results translate to function_call and
    function_call_output items so agent loops work on the Responses dialect."""
    captured: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["body"] = json.loads(request.read().decode())
        return httpx.Response(
            200,
            json={
                "id": "resp-2",
                "status": "completed",
                "output": [
                    {
                        "type": "message",
                        "role": "assistant",
                        "content": [{"type": "output_text", "text": "72F and sunny."}],
                    }
                ],
                "usage": {"input_tokens": 20, "output_tokens": 6, "total_tokens": 26},
            },
        )

    gateway = ModelGatewayClient(transport=httpx.MockTransport(handler))
    gateway.complete(
        route=_openai_route("o3-pro"),
        messages=[
            {"role": "user", "content": "Weather in Reno?"},
            {
                "role": "assistant",
                "content": "",
                "tool_calls": [
                    {
                        "id": "call-0",
                        "type": "function",
                        "function": {"name": "get_weather", "arguments": '{"city": "Reno"}'},
                    }
                ],
            },
            {"role": "tool", "tool_call_id": "call-0", "content": "72F sunny"},
        ],
        tools=[
            {
                "type": "function",
                "function": {
                    "name": "get_weather",
                    "description": "Look up weather",
                    "parameters": {"type": "object", "properties": {"city": {"type": "string"}}},
                },
            }
        ],
        tool_choice="auto",
    )

    body = captured["body"]
    assert body["input"][1] == {
        "type": "function_call",
        "call_id": "call-0",
        "name": "get_weather",
        "arguments": '{"city": "Reno"}',
    }
    assert body["input"][2] == {
        "type": "function_call_output",
        "call_id": "call-0",
        "output": "72F sunny",
    }
    # Responses function tools are flattened, not nested under "function".
    assert body["tools"] == [
        {
            "type": "function",
            "name": "get_weather",
            "description": "Look up weather",
            "parameters": {"type": "object", "properties": {"city": {"type": "string"}}},
        }
    ]
    assert body["tool_choice"] == "auto"


def _vendor_route(kind: str, *, base_url: str | None, auth_metadata: dict | None = None) -> ModelGatewayRoute:
    return ModelGatewayRoute(
        provider_id=f"provider-{kind}-test",
        provider_name=f"{kind.title()} Test",
        provider_kind=kind,
        auth_type="bearer",
        upstream_model="vendor-model-1",
        base_url=base_url,
        configured=True,
        status_message="ready",
        secret_value="sk-vendor-test",
        auth_metadata=auth_metadata or {},
        supported_parameters=frozenset(),
    )


def test_known_vendor_kinds_route_openai_dialect_with_bearer() -> None:
    """Any registered vendor kind (xai, mistral, deepseek, ...) must route
    chat/completions with Bearer auth - key-only plug and play."""
    for kind in ("xai", "mistral", "deepseek", "together", "fireworks", "cerebras", "nvidia"):
        captured: dict[str, object] = {}
        gateway = ModelGatewayClient(transport=httpx.MockTransport(_capture_handler(captured)))
        base_url = default_provider_base_url(kind)
        assert base_url, f"{kind} should have a default base URL"
        result = gateway.complete(
            route=_vendor_route(kind, base_url=base_url),
            messages=[{"role": "user", "content": "hi"}],
        )
        assert str(captured["url"]).endswith("/chat/completions"), kind
        assert captured["headers"]["authorization"] == "Bearer sk-vendor-test", kind
        assert captured["body"]["model"] == "vendor-model-1", kind
        assert result["choices"][0]["message"]["content"] == "ok", kind


def test_unknown_provider_kind_defaults_to_openai_dialect() -> None:
    """A kind the platform has never heard of must still route through the
    industry-standard OpenAI dialect instead of failing closed."""
    captured: dict[str, object] = {}
    gateway = ModelGatewayClient(transport=httpx.MockTransport(_capture_handler(captured)))

    result = gateway.complete(
        route=_vendor_route("acme-frontier-labs", base_url="https://api.acme.example/v1"),
        messages=[{"role": "user", "content": "hi"}],
    )

    assert str(captured["url"]) == "https://api.acme.example/v1/chat/completions"
    assert captured["headers"]["authorization"] == "Bearer sk-vendor-test"
    assert result["choices"][0]["message"]["content"] == "ok"


def test_dialect_override_routes_unknown_kind_through_anthropic() -> None:
    """auth_metadata.dialect lets a custom provider declare what it speaks."""
    captured: dict[str, object] = {}
    upstream_body = {
        "id": "msg-1",
        "content": [{"type": "text", "text": "hello"}],
        "stop_reason": "end_turn",
        "usage": {"input_tokens": 2, "output_tokens": 3},
    }
    gateway = ModelGatewayClient(
        transport=httpx.MockTransport(_anthropic_response_handler(captured, upstream_body))
    )

    result = gateway.complete(
        route=_vendor_route(
            "acme-claude-gateway",
            base_url="https://claude-proxy.acme.example",
            auth_metadata={"dialect": "anthropic"},
        ),
        messages=[{"role": "user", "content": "hi"}],
    )

    assert captured["path"] == "/v1/messages"
    assert captured["headers"]["x-api-key"] == "sk-vendor-test"
    assert result["choices"][0]["message"]["content"] == "hello"


def test_provider_dialect_mapping() -> None:
    assert provider_dialect("openai") == "openai"
    assert provider_dialect("anthropic") == "anthropic"
    assert provider_dialect("azure-openai") == "azure-openai"
    assert provider_dialect("mistral") == "openai"
    assert provider_dialect("brand-new-vendor") == "openai"
    assert provider_dialect("brand-new-vendor", {"dialect": "anthropic"}) == "anthropic"
    assert provider_dialect("amazon-bedrock", {"dialect": "openai"}) == "openai"


def _plain_provider(kind: str, *, base_url: str | None = None, auth_metadata: dict | None = None) -> Provider:
    return Provider(
        id=f"provider-{kind}",
        name=kind.title(),
        kind=kind,
        region="US",
        base_url=base_url,
        auth_type="bearer",
        auth_metadata=auth_metadata or {},
        connected=True,
    )


def test_route_status_plug_and_play_rules() -> None:
    # A known vendor kind with only a key is ready once the default base URL
    # is resolved (resolve_model_route passes the resolved URL in).
    assert (
        _route_status(
            _plain_provider("xai"),
            base_url=default_provider_base_url("xai"),
            secret_value="sk-x",
            credential_tenant_id=None,
        )
        == "ready"
    )
    # Unknown kinds are routable, not "unsupported".
    assert (
        _route_status(
            _plain_provider("acme-frontier-labs", base_url="https://api.acme.example/v1"),
            base_url="https://api.acme.example/v1",
            secret_value="sk-x",
            credential_tenant_id=None,
        )
        == "ready"
    )
    # Bedrock's native API fails closed with an actionable message...
    bedrock_status = _route_status(
        _plain_provider("amazon-bedrock", base_url="https://bedrock.us-east-1.amazonaws.com"),
        base_url="https://bedrock.us-east-1.amazonaws.com",
        secret_value="sk-x",
        credential_tenant_id=None,
    )
    assert "SigV4" in bedrock_status
    # ...unless the owner routes it through its OpenAI-compatible endpoint.
    assert (
        _route_status(
            _plain_provider(
                "amazon-bedrock",
                base_url="https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1",
                auth_metadata={"dialect": "openai"},
            ),
            base_url="https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1",
            secret_value="bedrock-api-key",
            credential_tenant_id=None,
        )
        == "ready"
    )
    # A typo'd or unrecognized dialect override must not slip through the
    # SigV4 gate — it would post OpenAI JSON at a signed-request endpoint.
    typo_status = _route_status(
        _plain_provider(
            "amazon-bedrock",
            base_url="https://bedrock.us-east-1.amazonaws.com",
            auth_metadata={"dialect": "native"},
        ),
        base_url="https://bedrock.us-east-1.amazonaws.com",
        secret_value="sk-x",
        credential_tenant_id=None,
    )
    assert "SigV4" in typo_status


def test_responses_stream_without_terminal_event_is_an_error_not_a_reply() -> None:
    """A dropped connection after the 2xx must never surface partial or empty
    text as a successful completion."""
    truncated = [
        {"type": "response.created", "response": {"id": "resp-cut"}},
        {"type": "response.output_text.delta", "item_id": "msg-1", "delta": "Half an ans"},
    ]
    gateway = ModelGatewayClient(
        transport=httpx.MockTransport(
            lambda request: httpx.Response(200, content=_responses_sse(truncated))
        )
    )
    with pytest.raises(ModelGatewayError, match="without completing"):
        list(
            gateway.stream_events(
                route=_openai_route("gpt-5.5-pro"),
                messages=[{"role": "user", "content": "hi"}],
            )
        )


def test_responses_content_filter_incompletion_is_reported_honestly() -> None:
    """Provider-side suppression must surface as content_filter, matching the
    chat-completions dialect, never as a normal stop."""
    events = [
        {"type": "response.output_text.delta", "item_id": "msg-1", "delta": "Part"},
        {
            "type": "response.incomplete",
            "response": {
                "id": "resp-filtered",
                "status": "incomplete",
                "incomplete_details": {"reason": "content_filter"},
                "usage": {"input_tokens": 5, "output_tokens": 2, "total_tokens": 7},
            },
        },
    ]
    gateway = ModelGatewayClient(
        transport=httpx.MockTransport(
            lambda request: httpx.Response(200, content=_responses_sse(events))
        )
    )
    chunks = list(
        gateway.stream_events(
            route=_openai_route("gpt-5.5-pro"),
            messages=[{"role": "user", "content": "hi"}],
        )
    )
    assert chunks[-1]["choices"][0]["finish_reason"] == "content_filter"

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "id": "resp-filtered",
                "status": "incomplete",
                "incomplete_details": {"reason": "content_filter"},
                "output": [
                    {
                        "type": "message",
                        "content": [{"type": "output_text", "text": "Part"}],
                    }
                ],
                "usage": {"input_tokens": 5, "output_tokens": 2, "total_tokens": 7},
            },
        )

    gateway = ModelGatewayClient(transport=httpx.MockTransport(handler))
    payload = gateway.complete(
        route=_openai_route("gpt-5.5-pro"),
        messages=[{"role": "user", "content": "hi"}],
    )
    assert payload["choices"][0]["finish_reason"] == "content_filter"


def test_vision_heuristic_matches_o_series_capabilities() -> None:
    """o1/o3/o4 are multimodal except the text-only o1-mini, o1-preview, and
    o3-mini; provider-reported modalities always win over the heuristic."""
    assert supports_image_input("o1") is True
    assert supports_image_input("o1-pro") is True
    assert supports_image_input("o3") is True
    assert supports_image_input("o3-pro") is True
    assert supports_image_input("o4-mini") is True
    assert supports_image_input("o1-mini") is False
    assert supports_image_input("o1-preview") is False
    assert supports_image_input("o3-mini") is False
    assert supports_image_input("o3-mini-high") is False
    assert supports_image_input("o3-mini", ["text", "image"]) is True
    assert supports_image_input("o3", ["text"]) is False


def test_discovery_works_for_vendor_and_unknown_kinds() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["authorization"] == "Bearer sk-test"
        return httpx.Response(200, json={"data": [{"id": "model-a"}, {"id": "model-b"}]})

    # Known vendor kind: default base URL fills in automatically.
    models, source = discover_provider_models(
        _plain_provider("mistral"),
        "sk-test",
        transport=httpx.MockTransport(handler),
    )
    assert source == "models"
    assert [model.id for model in models] == ["model-a", "model-b"]

    # Unknown kind with an explicit base URL syncs through GET /models too.
    models, _ = discover_provider_models(
        _plain_provider("acme-frontier-labs", base_url="https://api.acme.example/v1"),
        "sk-test",
        transport=httpx.MockTransport(handler),
    )
    assert [model.id for model in models] == ["model-a", "model-b"]

    # Bedrock native stays honestly unsupported for discovery.
    with pytest.raises(ModelDiscoveryError):
        discover_provider_models(
            _plain_provider("amazon-bedrock", base_url="https://bedrock.us-east-1.amazonaws.com"),
            "sk-test",
            transport=httpx.MockTransport(handler),
        )


def test_openrouter_allowed_provider_block_explains_the_real_fix() -> None:
    """A blocked-provider 404 must name the blocker, not dump raw JSON.

    OpenRouter answers 404 "No allowed providers are available for the selected
    model" when the connected account's allowed-provider list excludes every
    upstream serving the model (live: Grok is served only by xai, which the
    account excluded). Raw, it reads like the model does not exist.
    """
    body = json.dumps(
        {
            "error": {
                "message": "No allowed providers are available for the selected model.",
                "code": 404,
                "metadata": {
                    "available_providers": ["xai"],
                    "requested_providers": ["groq", "azure", "cerebras"],
                },
            }
        }
    )
    route = _vendor_route("openrouter", base_url="https://openrouter.ai/api/v1")
    gateway = ModelGatewayClient(
        transport=httpx.MockTransport(lambda request: httpx.Response(404, text=body))
    )

    with pytest.raises(ModelGatewayError) as excinfo:
        gateway.complete(route=route, messages=[{"role": "user", "content": "hi"}])

    message = str(excinfo.value)
    assert "allowed-providers list excludes" in message
    assert "Only xai serves it" in message
    assert "groq, azure, cerebras" in message
    assert "Allowed Providers" in message
    # The unreadable raw payload no longer leads the message.
    assert not message.startswith("Openrouter Test returned HTTP 404")


def test_unrelated_404_still_surfaces_the_raw_upstream_detail() -> None:
    """Only the blocked-provider shape is rewritten; other 404s keep their body."""
    route = _vendor_route("openrouter", base_url="https://openrouter.ai/api/v1")
    gateway = ModelGatewayClient(
        transport=httpx.MockTransport(
            lambda request: httpx.Response(404, text='{"error":{"message":"No endpoints found."}}')
        )
    )

    with pytest.raises(ModelGatewayError) as excinfo:
        gateway.complete(route=route, messages=[{"role": "user", "content": "hi"}])

    assert "No endpoints found." in str(excinfo.value)


# Mistral Large on Azure AI Foundry streams `delta.content` as a list of typed
# parts, with the model's thinking among them, where every other deployment
# sends a string. These are the shapes the live deployment sent.
_MISTRAL_STREAM_CHUNKS: list[dict[str, object]] = [
    {"choices": [{"index": 0, "delta": {"role": "assistant", "content": ""}}]},
    {"choices": [{"index": 0, "delta": {"content": [{"type": "thinking", "thinking": [{"type": "text", "text": "The user wants "}]}]}}]},
    {"choices": [{"index": 0, "delta": {"content": [{"type": "thinking", "thinking": [{"type": "text", "text": "a list."}], "closed": True}]}}]},
    {"choices": [{"index": 0, "delta": {"content": [{"type": "thinking", "thinking": [{"type": "text", "text": ""}], "closed": True}, {"type": "text", "text": "1. Red"}]}}]},
    {"choices": [{"index": 0, "delta": {"content": "\n2. Blue"}}]},
    {"choices": [{"index": 0, "delta": {"content": ""}, "finish_reason": "stop"}]},
    {"choices": [], "usage": {"prompt_tokens": 20, "completion_tokens": 18, "total_tokens": 38}},
]


def _sse_handler(chunks: list[dict[str, object]]):
    def handler(request: httpx.Request) -> httpx.Response:
        body = "".join(f"data: {json.dumps(chunk)}\n\n" for chunk in chunks) + "data: [DONE]\n\n"
        return httpx.Response(200, content=body.encode(), headers={"content-type": "text/event-stream"})

    return handler


def test_a_reply_streamed_as_typed_parts_reads_as_its_answer_text() -> None:
    gateway = ModelGatewayClient(transport=httpx.MockTransport(_sse_handler(_MISTRAL_STREAM_CHUNKS)))
    usage: dict[str, object] = {}

    deltas = list(
        gateway.stream(
            route=_foundry_route("mistral-large-4-latest"),
            messages=[{"role": "user", "content": "List two colors."}],
            usage_sink=usage,
        )
    )

    # Text only, as strings: the thinking is not part of the answer.
    assert deltas == ["1. Red", "\n2. Blue"]
    assert usage["total_tokens"] == 38
    assert usage["finish_reason"] == "stop"


def test_typed_parts_reach_openai_clients_as_text_with_thinking_kept_apart() -> None:
    gateway = ModelGatewayClient(transport=httpx.MockTransport(_sse_handler(_MISTRAL_STREAM_CHUNKS)))

    chunks = list(
        gateway.stream_events(
            route=_foundry_route("mistral-large-4-latest"),
            messages=[{"role": "user", "content": "List two colors."}],
        )
    )

    deltas = [chunk["choices"][0]["delta"] for chunk in chunks if chunk["choices"]]
    assert [delta["content"] for delta in deltas] == ["", "", "", "1. Red", "\n2. Blue", ""]
    assert "".join(delta.get("reasoning_content", "") for delta in deltas) == "The user wants a list."


def test_a_whole_reply_returned_as_typed_parts_reads_as_its_answer_text() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        message = {
            "role": "assistant",
            "content": [
                {"type": "thinking", "thinking": [{"type": "text", "text": "Simple."}], "closed": True},
                {"type": "text", "text": "pong"},
                {"type": "reference", "reference_ids": [1]},
            ],
        }
        return httpx.Response(200, json={"choices": [{"index": 0, "message": message, "finish_reason": "stop"}]})

    gateway = ModelGatewayClient(transport=httpx.MockTransport(handler))

    result = gateway.complete(
        route=_foundry_route("mistral-large-4-latest"), messages=[{"role": "user", "content": "ping"}]
    )

    assert result["choices"][0]["message"]["content"] == "pong"
    assert result["choices"][0]["message"]["reasoning_content"] == "Simple."


def test_reasoning_a_model_already_reports_is_not_replaced() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        message = {
            "role": "assistant",
            "reasoning_content": "Reported by the model.",
            "content": [{"type": "thinking", "thinking": "Inline."}, "po", {"type": "text", "text": "ng"}, 7],
        }
        return httpx.Response(200, json={"choices": [{"index": 0, "message": message}]})

    gateway = ModelGatewayClient(transport=httpx.MockTransport(handler))

    message = gateway.complete(
        route=_foundry_route("mistral-large-4-latest"), messages=[{"role": "user", "content": "ping"}]
    )["choices"][0]["message"]

    assert message["content"] == "pong"
    assert message["reasoning_content"] == "Reported by the model."


def test_a_call_that_should_read_the_same_every_time_uses_what_each_route_accepts() -> None:
    # Reasoning models reject sampling knobs and keep their defaults.
    assert deterministic_sampling(_foundry_route("gpt-5.4-mini")) == {}
    # Foundry serves Mistral with a top_p below 1, and Mistral refuses
    # temperature 0 unless top_p is 1.
    assert deterministic_sampling(_foundry_route("mistral-large-4-latest")) == {"temperature": 0, "top_p": 1}
    # Elsewhere temperature 0 alone is enough, and some models refuse both knobs together.
    assert deterministic_sampling(_anthropic_route()) == {}
    openai = ModelGatewayRoute(
        provider_id="provider-openai-test",
        provider_name="OpenAI Test",
        provider_kind="openai-compatible",
        auth_type="bearer",
        upstream_model="gpt-4o",
        base_url="https://api.openai.invalid/v1",
        configured=True,
        status_message="ready",
        secret_value="test-only-secret",
    )
    assert deterministic_sampling(openai) == {"temperature": 0}


def test_tool_calls_a_text_stream_cannot_carry_are_gathered_for_the_caller() -> None:
    """Mistral on Azure AI Foundry answers a request that declared no tools
    with a tool call and no text. The call arrives whole there; other
    providers send the name first and the arguments in pieces."""
    chunks: list[dict[str, object]] = [
        {"choices": [{"index": 0, "delta": {"role": "assistant", "content": ""}}]},
        {"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "id": "a", "type": "function", "function": {"name": "aperture-steps", "arguments": '{"steps": '}}]}}]},
        {"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "function": {"arguments": '[{"do": "search_web", "query": "Kansas 60-511"}]}'}}]}}]},
        {"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 1, "id": "b", "type": "function", "function": {"name": "calculate", "arguments": '{"expression": "2 + 2"}'}}]}, "finish_reason": "tool_calls"}]},
    ]
    gateway = ModelGatewayClient(transport=httpx.MockTransport(_sse_handler(chunks)))
    sink: dict[str, object] = {}

    deltas = list(
        gateway.stream(
            route=_foundry_route("mistral-large-4-latest"),
            messages=[{"role": "user", "content": "Compare the two periods."}],
            usage_sink=sink,
        )
    )

    assert deltas == []
    assert sink["tool_calls"] == [
        {"name": "aperture-steps", "arguments": '{"steps": [{"do": "search_web", "query": "Kansas 60-511"}]}'},
        {"name": "calculate", "arguments": '{"expression": "2 + 2"}'},
    ]
    assert sink["finish_reason"] == "tool_calls"


def _gathered(deltas: list[dict[str, object]]) -> object:
    chunks = [{"choices": [{"index": 0, "delta": delta}]} for delta in deltas]
    gateway = ModelGatewayClient(transport=httpx.MockTransport(_sse_handler(chunks)))
    sink: dict[str, object] = {}
    list(
        gateway.stream(
            route=_foundry_route("some-deployment"),
            messages=[{"role": "user", "content": "hi"}],
            usage_sink=sink,
        )
    )
    return sink.get("tool_calls")


def test_a_tool_call_whose_name_is_repeated_on_every_piece_keeps_one_name() -> None:
    call = lambda arguments: {"tool_calls": [{"index": 0, "function": {"name": "calculate", "arguments": arguments}}]}  # noqa: E731

    assert _gathered([call('{"expression": '), call('"2 + 2"}')]) == [
        {"name": "calculate", "arguments": '{"expression": "2 + 2"}'}
    ]


def test_tool_call_pieces_without_an_index_continue_the_call_before_them() -> None:
    assert _gathered(
        [
            {"tool_calls": [{"id": "a", "function": {"name": "calculate", "arguments": '{"expression": '}}]},
            {"tool_calls": [{"function": {"arguments": '"2 + 2"}'}}]},
            {"tool_calls": [{"id": "b", "function": {"name": "search_web", "arguments": '{"query": "x"}'}}]},
        ]
    ) == [
        {"name": "calculate", "arguments": '{"expression": "2 + 2"}'},
        {"name": "search_web", "arguments": '{"query": "x"}'},
    ]


def test_a_tool_call_piece_without_an_index_continues_the_latest_of_several_calls() -> None:
    assert _gathered(
        [
            {"tool_calls": [{"id": "a", "function": {"name": "calculate", "arguments": '{"expression": "1 + 1"}'}}]},
            {"tool_calls": [{"id": "b", "function": {"name": "search_web", "arguments": '{"query": '}}]},
            {"tool_calls": [{"function": {"arguments": '"Kansas 60-511"}'}}]},
        ]
    ) == [
        {"name": "calculate", "arguments": '{"expression": "1 + 1"}'},
        {"name": "search_web", "arguments": '{"query": "Kansas 60-511"}'},
    ]


def test_a_tool_call_index_far_past_the_calls_so_far_adds_one_call() -> None:
    assert _gathered(
        [{"tool_calls": [{"index": 5000, "function": {"name": "calculate", "arguments": "{}"}}]}]
    ) == [{"name": "calculate", "arguments": "{}"}]


def test_a_foundry_claude_deployment_streams_from_the_anthropic_endpoint() -> None:
    """Streamed replies take the same Anthropic surface as non-streamed ones."""
    seen: list[str] = []
    events = [
        {"type": "message_start", "message": {"usage": {"input_tokens": 2}}},
        {"type": "content_block_start", "index": 0, "content_block": {"type": "text"}},
        {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Hi there"}},
        {"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 2}},
        {"type": "message_stop"},
    ]

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        return httpx.Response(200, content=_anthropic_sse(events))

    gateway = ModelGatewayClient(transport=httpx.MockTransport(handler))
    pieces = list(gateway.stream(route=_foundry_route("claude-opus-5-5"), messages=[{"role": "user", "content": "hi"}]))

    assert "".join(pieces) == "Hi there"
    assert seen == ["https://myres.services.ai.azure.com/anthropic/v1/messages"]


def test_a_foundry_deployment_that_is_not_claude_keeps_the_models_endpoint() -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": "ok"}}]})

    ModelGatewayClient(transport=httpx.MockTransport(handler)).complete(
        route=_foundry_route("mistral-large-3"), messages=[{"role": "user", "content": "hi"}]
    )

    assert seen[0].startswith("https://myres.services.ai.azure.com/models/chat/completions")


# The composer's Reasoning setting sends "minimal" for Fast, "medium" for
# Balanced, and "high" for Smart. Every native provider must receive exactly
# low, medium, and high for those three positions.
_COMPOSER_LEVELS = [("minimal", "low"), ("medium", "medium"), ("high", "high")]


def _anthropic_ok(captured: dict[str, object]):
    def handler(request: httpx.Request) -> httpx.Response:
        captured["body"] = json.loads(request.read().decode())
        return httpx.Response(
            200,
            json={"id": "m", "type": "message", "role": "assistant", "content": [{"type": "text", "text": "ok"}],
                  "stop_reason": "end_turn", "usage": {"input_tokens": 1, "output_tokens": 1}},
        )

    return handler


@pytest.mark.parametrize("model", ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"])
@pytest.mark.parametrize(("sent", "expected"), _COMPOSER_LEVELS)
def test_foundry_claude_receives_low_medium_high_for_fast_balanced_smart(model, sent, expected) -> None:
    captured: dict[str, object] = {}
    ModelGatewayClient(transport=httpx.MockTransport(_anthropic_ok(captured))).complete(
        route=_foundry_route(model),
        messages=[{"role": "user", "content": "hi"}],
        options={"reasoning_effort": sent},
    )

    assert captured["body"]["output_config"] == {"effort": expected}


@pytest.mark.parametrize("model", ["gpt-5.5", "gpt-5", "gpt-6.1-sol"])
@pytest.mark.parametrize(("sent", "expected"), _COMPOSER_LEVELS)
def test_foundry_gpt_receives_low_medium_high_for_fast_balanced_smart(model, sent, expected) -> None:
    captured: dict[str, object] = {}
    ModelGatewayClient(transport=httpx.MockTransport(_capture_handler(captured))).complete(
        route=_foundry_route(model),
        messages=[{"role": "user", "content": "hi"}],
        options={"reasoning_effort": sent},
    )

    assert captured["body"]["reasoning_effort"] == expected


@pytest.mark.parametrize(("sent", "expected"), _COMPOSER_LEVELS)
def test_responses_models_receive_low_medium_high_for_fast_balanced_smart(sent, expected) -> None:
    captured: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["body"] = json.loads(request.read().decode())
        return httpx.Response(
            200,
            json={"id": "r", "status": "completed", "output": [], "usage": {"input_tokens": 1, "output_tokens": 1}},
        )

    ModelGatewayClient(transport=httpx.MockTransport(handler)).complete(
        route=_openai_route("gpt-5.5-pro"),
        messages=[{"role": "user", "content": "hi"}],
        options={"reasoning_effort": sent},
    )

    assert captured["body"]["reasoning"] == {"effort": expected}


def test_direct_xai_keeps_its_default_for_balanced() -> None:
    """xAI documents only low/high effort, so Balanced sends no effort."""
    captured: dict[str, object] = {}
    route = _vendor_route("xai", base_url="https://api.x.ai/v1")
    route = ModelGatewayRoute(
        **{**route.__dict__, "upstream_model": "grok-3-mini", "supported_parameters": frozenset({"reasoning_effort"})}
    )
    gateway = ModelGatewayClient(transport=httpx.MockTransport(_capture_handler(captured)))

    gateway.complete(route=route, messages=[{"role": "user", "content": "hi"}], options={"reasoning_effort": "medium"})
    assert "reasoning_effort" not in captured["body"]

    gateway.complete(route=route, messages=[{"role": "user", "content": "hi"}], options={"reasoning_effort": "minimal"})
    assert captured["body"]["reasoning_effort"] == "low"


def test_an_empty_reasoning_effort_sends_no_effort() -> None:
    captured: dict[str, object] = {}
    ModelGatewayClient(transport=httpx.MockTransport(_capture_handler(captured))).complete(
        route=_foundry_route("gpt-5.5"),
        messages=[{"role": "user", "content": "hi"}],
        options={"reasoning_effort": ""},
    )

    assert "reasoning_effort" not in captured["body"]


def _openrouter_route(upstream: str) -> ModelGatewayRoute:
    return ModelGatewayRoute(
        provider_id="provider-openrouter",
        provider_name="OpenRouter",
        provider_kind="openrouter",
        auth_type="bearer",
        upstream_model=upstream,
        base_url="https://openrouter.ai/api/v1",
        configured=True,
        status_message="ok",
        secret_value="sk-or-test",
    )


def test_openrouter_user_catalog_falls_back_to_the_same_zdr_listing() -> None:
    seen: list[tuple[str, dict[str, str]]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.url.path, dict(request.url.params)))
        if request.url.path.endswith("/models/user"):
            return httpx.Response(404)
        return httpx.Response(200, json={"data": [{"id": "vendor/draws", "architecture": {"output_modalities": ["image"]}}]})

    models, source = discover_provider_models(
        _catalog_provider("openrouter", catalog_scope="user"), "sk-or-test", transport=httpx.MockTransport(handler)
    )
    assert source == "openrouter:/models?zdr=true"
    assert seen[-1] == ("/api/v1/models", {"zdr": "true", "output_modalities": "text,image"})
    assert [model.capabilities.output_modalities for model in models if model.capabilities] == [["image"]]


def test_a_picture_only_openrouter_model_is_asked_on_the_images_endpoint() -> None:
    captured: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["auth"] = request.headers["authorization"]
        captured["body"] = json.loads(request.content)
        return httpx.Response(
            200,
            json={
                "created": 1,
                "data": [
                    {"b64_json": "QUJD", "media_type": "image/jpeg"},
                    {"b64_json": "REVG"},
                    {"url": "https://example.test/signed.png"},
                    "not an image",
                ],
                "usage": {"prompt_tokens": 0, "completion_tokens": 4175, "total_tokens": 4175, "cost": 0.04},
            },
        )

    reply = ModelGatewayClient(transport=httpx.MockTransport(handler)).generate_images(
        route=_openrouter_route("microsoft/mai-image-2.7"),
        messages=[
            {"role": "system", "content": "House style."},
            {"role": "user", "content": "An earlier request"},
            {"role": "assistant", "content": "Done."},
            {"role": "user", "content": [{"type": "text", "text": "A harbor at dawn"}, {"type": "image_url", "image_url": {"url": "x"}}]},
            {"role": "user", "content": [{"type": "image_url", "image_url": {"url": "y"}}]},
        ],
        image_only=True,
    )

    assert captured["url"] == "https://openrouter.ai/api/v1/images"
    assert captured["auth"] == "Bearer sk-or-test"
    # The words to draw: the person's latest request, with what they asked for
    # before as context. No system text, no reply, and no picture goes along.
    assert captured["body"] == {
        "model": "microsoft/mai-image-2.7",
        "prompt": (
            "Earlier requests in this conversation, for context only:\n"
            "- An earlier request\n"
            "\n"
            "Draw this now:\n"
            "A harbor at dawn"
        ),
        "n": 1,
    }
    # The reply reads like a chat reply with pictures, which is what callers save.
    message = reply["choices"][0]["message"]
    assert [image["image_url"]["url"] for image in message["images"]] == [
        "data:image/jpeg;base64,QUJD",
        "data:image/png;base64,REVG",
    ]
    assert reply["usage"] == {"prompt_tokens": 0, "completion_tokens": 4175, "total_tokens": 4175, "cost": 0.04}


def _images_prompt_for(*requests: object) -> str:
    """The prompt a picture-only model receives for these user messages."""
    captured: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["body"] = json.loads(request.content)
        return httpx.Response(200, json={"data": [{"b64_json": "QUJD"}]})

    ModelGatewayClient(transport=httpx.MockTransport(handler)).generate_images(
        route=_openrouter_route("microsoft/mai-image-2.7"),
        messages=[{"role": "user", "content": words} for words in requests],
        image_only=True,
    )
    return captured["body"]["prompt"]


def test_a_single_request_is_the_whole_prompt_and_is_cut_at_the_limit() -> None:
    assert _images_prompt_for("  A harbor at dawn\nin watercolor  ") == "A harbor at dawn\nin watercolor"
    assert _images_prompt_for("a" * IMAGES_PROMPT_MAX_CHARS) == "a" * IMAGES_PROMPT_MAX_CHARS
    long_prompt = _images_prompt_for("ab" * 10_000)
    assert long_prompt == "ab" * (IMAGES_PROMPT_MAX_CHARS // 2)
    assert IMAGES_PROMPT_MAX_CHARS == 4000


def test_a_follow_up_carries_the_two_requests_before_it() -> None:
    prompt = _images_prompt_for(
        "A red barn", "", "Add snow\n on the roof", [{"type": "text", "text": "At night"}], "Make it blue"
    )
    assert prompt == (
        "Earlier requests in this conversation, for context only:\n"
        "- Add snow on the roof\n"
        "- At night\n"
        "\n"
        "Draw this now:\n"
        "Make it blue"
    )


EARLIER_LEAD_IN = "Earlier requests in this conversation, for context only:"
CURRENT_LABEL = "Draw this now:"
# Everything in a prompt with context that is neither an earlier request nor the latest one.
LABELS_LENGTH = len(f"{EARLIER_LEAD_IN}\n\n\n{CURRENT_LABEL}\n")


def test_earlier_requests_are_cut_to_keep_the_prompt_inside_the_limit() -> None:
    latest = "Make it blue. " + "b" * 3000
    prompt = _images_prompt_for("e" * 3000, "z" * 3000, latest)
    assert len(prompt) == IMAGES_PROMPT_MAX_CHARS
    assert prompt.startswith(f"{EARLIER_LEAD_IN}\n- eee")
    assert prompt.endswith(f"eee\n\n{CURRENT_LABEL}\n{latest}")
    # The first earlier request used all the room, so the second is left out whole.
    assert "z" not in prompt
    # A cut never leaves an earlier request ending in white space.
    room_ending_in_a_space = len("- word word word word word ")
    latest = "x" * (IMAGES_PROMPT_MAX_CHARS - LABELS_LENGTH - room_ending_in_a_space)
    assert _images_prompt_for("word " * 600, latest) == (
        f"{EARLIER_LEAD_IN}\n- word word word word word\n\n{CURRENT_LABEL}\n{latest}"
    )


def test_the_second_earlier_request_gets_the_room_the_first_left() -> None:
    room = len("- A red barn\n- Add s")
    latest = "y" * (IMAGES_PROMPT_MAX_CHARS - LABELS_LENGTH - room)
    prompt = _images_prompt_for("A red barn", "Add snow on the roof", latest)
    assert prompt == f"{EARLIER_LEAD_IN}\n- A red barn\n- Add s\n\n{CURRENT_LABEL}\n{latest}"
    assert len(prompt) == IMAGES_PROMPT_MAX_CHARS


def test_a_request_that_fills_the_limit_goes_alone() -> None:
    full = "c" * IMAGES_PROMPT_MAX_CHARS
    assert _images_prompt_for("A red barn", "Add snow", full) == full
    assert _images_prompt_for("A red barn", full + "overflow") == full
    # Room for the labels and a list mark, but not for one character of an earlier request.
    no_room = "d" * (IMAGES_PROMPT_MAX_CHARS - LABELS_LENGTH - len("- "))
    assert _images_prompt_for("A red barn", no_room) == no_room
    one_character = no_room[:-1]
    assert _images_prompt_for("A red barn", "Add snow", one_character) == (
        f"{EARLIER_LEAD_IN}\n- A\n\n{CURRENT_LABEL}\n{one_character}"
    )


def test_picture_models_that_also_write_keep_the_chat_request() -> None:
    captured: dict[str, object] = {}
    gateway = ModelGatewayClient(transport=httpx.MockTransport(_capture_handler(captured)))
    messages = [{"role": "user", "content": "A harbor at dawn"}]

    gateway.generate_images(route=_openrouter_route("google/gemini-3.1-flash-image"), messages=messages)
    assert str(captured["url"]).endswith("/chat/completions")
    assert captured["body"]["modalities"] == ["image", "text"]
    # Only OpenRouter has the Images endpoint: another provider's picture-only
    # deployment is still asked the way it always was.
    elsewhere = ModelGatewayRoute(
        provider_id="provider-other",
        provider_name="Other",
        provider_kind="openai-compatible",
        auth_type="bearer",
        upstream_model="gpt-image-1",
        base_url="https://example.test/v1",
        configured=True,
        status_message="ok",
        secret_value="sk-test",
    )
    gateway.generate_images(route=elsewhere, messages=messages, image_only=True)
    assert captured["url"] == "https://example.test/v1/chat/completions"


def test_a_picture_only_model_needs_words_to_draw_and_a_missing_usage_stays_missing() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"data": [{"b64_json": "QUJD"}]})

    gateway = ModelGatewayClient(transport=httpx.MockTransport(handler))
    route = _openrouter_route("krea/krea-2-large")
    reply = gateway.generate_images(route=route, messages=[{"role": "user", "content": "A lighthouse"}], image_only=True)
    assert "usage" not in reply
    for empty in ([], [{"role": "user", "content": "   "}], [{"role": "assistant", "content": "A lighthouse"}]):
        with pytest.raises(ModelGatewayError, match="nothing to draw"):
            gateway.generate_images(route=route, messages=empty, image_only=True)
