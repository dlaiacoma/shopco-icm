"""ScriptedChatModel: a deterministic stand-in for the LLM, so the LangGraph wiring (routing, retrieval,
tools, interrupt/resume) can be tested without a GPU. Each step gets the messages and returns an AIMessage."""
from typing import Any, Callable

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_core.runnables import RunnableLambda
from pydantic import ConfigDict, Field


class ScriptedChatModel(BaseChatModel):
    model_config = ConfigDict(arbitrary_types_allowed=True)
    steps: list[Callable[[list[BaseMessage]], AIMessage]] = Field(default_factory=list)
    calls: list[list[BaseMessage]] = Field(default_factory=list)

    @property
    def _llm_type(self) -> str:
        return "scripted"

    def bind_tools(self, tools: Any, **kwargs: Any):  # tools are ignored; the script decides
        return self

    def with_structured_output(self, schema, *, include_raw: bool = False, **kwargs: Any):
        """Like ChatOllama's json_schema mode: parse the message content into the schema."""
        def run(msgs):
            raw = self.invoke(msgs)
            try:
                parsed, err = schema.model_validate_json(raw.content), None
            except Exception as e:  # noqa: BLE001
                parsed, err = None, e
            return {"raw": raw, "parsed": parsed, "parsing_error": err} if include_raw else parsed
        return RunnableLambda(run)

    def _generate(self, messages: list[BaseMessage], stop=None, run_manager=None, **kwargs: Any) -> ChatResult:
        self.calls.append(messages)
        if not self.steps:
            raise AssertionError("script exhausted")
        msg = self.steps.pop(0)(messages)
        msg.usage_metadata = {"input_tokens": sum(len(str(m.content)) for m in messages) // 4,
                              "output_tokens": len(str(msg.content)) // 4, "total_tokens": 0}
        return ChatResult(generations=[ChatGeneration(message=msg)])


def call(name: str, args: dict, i: int = 0) -> AIMessage:
    return AIMessage("", tool_calls=[{"name": name, "args": args, "id": f"c_{name}_{i}", "type": "tool_call"}])


def route(next_: str, reply: str | None = None) -> AIMessage:
    """A supervisor decision as the structured-output JSON the router expects."""
    import json
    return AIMessage(json.dumps({"next": next_, "reply": reply}))
