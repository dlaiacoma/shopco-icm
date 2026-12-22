"""CR-0008: both agents must ask Ollama for the same setup, and embeddings must stay off the GPU.
Run: python -m rag.tests.test_settings   (no services or GPU needed)"""
import re
from types import SimpleNamespace as NS

from rag import config
from rag.session import _Usage, make_model

ts = (config.ROOT / "agent" / "src" / "llm.ts").read_text(encoding="utf-8")
icm_ctx = int(re.search(r"LOCAL_NUM_CTX \?\? (\d+)", ts).group(1))
rag_ctx = int(re.search(r'"LOCAL_NUM_CTX", "(\d+)"', (config.RAG_DIR / "config.py").read_text(encoding="utf-8")).group(1))
assert icm_ctx == rag_ctx, f"ICM defaults to {icm_ctx}, RAG to {rag_ctx}: Ollama would reload the model on every switch"
if config.PROVIDER == "local":
    assert make_model().num_ctx == config.NUM_CTX
assert config.make_embeddings().num_gpu == config.EMBED_NUM_GPU
print("ok 1  same context size in both agents")

for f in ("tools/tool_map.json", "icm/shared/api/tools.json", "rag/config.py", "services/order_mgmt_service.py"):
    assert "//localhost" not in (config.ROOT / f).read_text(encoding="utf-8"), f"{f} uses localhost (slow on Windows)"
print("ok 2  service calls use 127.0.0.1")

logged = []
u = _Usage(NS(log=lambda t, **d: logged.append(d["usage"])))


def call(chars, read, wrote):
    u.on_chat_model_start({}, [[NS(content="x" * chars)]], run_id=1)
    msg = NS(usage_metadata={"input_tokens": read, "output_tokens": wrote}, response_metadata={"load_duration": 7_000_000})
    u.on_llm_end(NS(generations=[[NS(message=msg)]]), run_id=1)
    return logged[-1]


assert "truncated" not in call(8000, 2200, 100) and logged[-1]["load_ms"] == 7
assert call(15000, 2050, 195)["truncated"]
if config.PROVIDER == "local":
    assert call(100, config.NUM_CTX - 5, 51)["truncated"]
print("ok 3  cut-off prompts are flagged")
print("RAG SETTINGS TEST PASSED")
