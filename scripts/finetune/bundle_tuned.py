"""Put a fine-tuned text model into Google's Gemma 4 E2B or E4B file, keeping Google's photo and audio parts.

Only the text weights change in a LoRA run, so the new file takes our three text sections (embedder, per-layer embedder,
decoder) and Google's own everything else: LlmMetadata (chat template, sampler), the SentencePiece tokenizer, and the
vision and audio encoders/adapters with their end markers, byte for byte, with Google's section keys. Our sections must
come from the same export: the per-layer embedding scale (x16) sits in our per_layer_embedder but inside Google's decoder,
so mixing our decoder with Google's per_layer_embedder (or the reverse) is wrong.
The speculative drafter (mtp_drafter) was trained against Google's decoder; it is left out unless --drafter is given.

Run with LearnGemma's export venv (litert_lm_builder):
  .venv-export/bin/python -I bundle_tuned.py <google gemma-4-E2B-it.litertlm> <work dir> <out.litertlm> <scratch dir> [--drafter]
<work dir> holds model_quantized.tflite (decoder), embedder_quantized.tflite, per_layer_embedder_quantized.tflite.
LoRA does not touch the embedding tables, so the embedders may instead come from an unpacked self-export of the same base
(litertlm_builder_cli unpack), already split into graph + weights: --emb <graph> <weights> --ple <graph> <weights>.
That skips export_hf's float per-layer table (about 9 GB on disk). Google's sections stay inline; our models' weights go
into TFLiteWeights sections (the builder's own externaliser, as LearnGemma's bundle_mixed.py), built with
weights_in_model_graph=True so nothing else moves.
"""
import argparse, hashlib, os, pathlib
from litert_lm_builder import litertlm_builder as B
from litert_lm_builder import externalize_tflite_flatbuffer as X

ap = argparse.ArgumentParser()
ap.add_argument("google"); ap.add_argument("work"); ap.add_argument("out"); ap.add_argument("scratch")
ap.add_argument("--drafter", action="store_true")
ap.add_argument("--emb", nargs=2); ap.add_argument("--ple", nargs=2)
x = ap.parse_args()
# Section layouts read with litert-lm-peek, keyed by the exact size of Google's file (offsets are byte positions in it).
# name: (begin, end, model_type, backend_constraint, prefer_activation_type)
LAYOUTS = {
    2588147712: {  # gemma-4-E2B-it.litertlm (the app's E2B download)
        "llm_metadata.pb": (16384, 28576, None, None, None),
        "sp.model": (32768, 4721781, None, None, None),
        "audio_encoder_hw.tflite": (1393082368, 1487134648, "audio_encoder_hw", "cpu", None),
        "audio_adapter.tflite": (1487142912, 1496584156, "audio_adapter", "cpu", None),
        "end_of_audio.tflite": (1496596480, 1496603252, "end_of_audio", None, None),
        "vision_encoder.tflite": (1496612864, 1720750800, "vision_encoder", None, "fp16"),
        "vision_adapter.tflite": (1720762368, 1725505296, "vision_adapter", "cpu", None),
        "end_of_vision.tflite": (1725513728, 1725520500, "end_of_vision", None, None),
        "mtp_drafter.tflite": (2543812608, 2588138320, "mtp_drafter", None, None)},
    3310938740: {  # gemma-4-E4B-it-gpu.litertlm (LearnGemma's copy; NOT the app's 3.7 GB E4B download). Its text model
                   # is one fused GPU decoder (Section 2, tf_lite_artisan_text_decoder) that we replace; no drafter.
        "llm_metadata.pb": (16384, 24803, None, None, None),
        "sp.model": (32768, 4721781, None, None, None),
        "vision_encoder.tflite": (2969059328, 3193197264, "vision_encoder", "gpu,cpu", "fp16"),
        "vision_adapter.tflite": (3193208832, 3201097488, "vision_adapter", "cpu", None),
        "end_of_vision.tflite": (3201105920, 3201116788, "end_of_vision", None, None),
        "audio_encoder_hw.tflite": (3201122304, 3295174584, "audio_encoder_hw", None, None),
        "audio_adapter.tflite": (3295182848, 3310915548, "audio_adapter", "cpu", None),
        "end_of_audio.tflite": (3310927872, 3310938740, "end_of_audio", None, None)},
}
G = LAYOUTS.get(os.path.getsize(x.google))
if G is None:
    raise SystemExit(f"{x.google}: no section layout for a file of this size; read it with litert-lm-peek and add it")
if x.drafter and "mtp_drafter.tflite" not in G:
    raise SystemExit("this Google file has no drafter")
sc = pathlib.Path(x.scratch); sc.mkdir(parents=True, exist_ok=True)
with open(x.google, "rb") as f:
    for name, (a, e, *_) in G.items():
        f.seek(a); n = e - a
        with open(sc / name, "wb") as o:
            while n:
                c = f.read(min(n, 1 << 24)); o.write(c); n -= len(c)
w = lambda n: os.path.join(x.work, n)
need = ["model_quantized.tflite"] + ([] if x.emb else ["embedder_quantized.tflite"]) + ([] if x.ple else ["per_layer_embedder_quantized.tflite"])
for n in need:
    if not os.path.exists(w(n)): raise SystemExit(f"missing {w(n)}")
weights = []
def ours(path, mt, pre=None):  # pre = (graph, weights) already split
    if pre:
        b.add_tflite_model(pre[0], mt); weights.append((pre[1], mt)); return
    d = sc / ("ext-" + mt)
    X.externalize(input_model=pathlib.Path(path), output_dir=d, group_name="tflite_weights", num_elements_threshold=256)
    b.add_tflite_model(str(d / "model.tflite"), mt); weights.append((str(d / "tflite_weights"), mt))
b = B.LitertLmFileBuilder()
b.add_system_metadata(B.Metadata(key="author", value="The ODML Authors", dtype=B.DType.STRING))
b.add_llm_metadata(str(sc / "llm_metadata.pb"))
b.add_sentencepiece_tokenizer(str(sc / "sp.model"))
ours(w("embedder_quantized.tflite"), "embedder", x.emb)
ours(w("per_layer_embedder_quantized.tflite"), "per_layer_embedder", x.ple)
for name in ("audio_encoder_hw", "audio_adapter", "end_of_audio", "vision_encoder", "vision_adapter", "end_of_vision"):
    _, _, mt, bc, pat = G[name + ".tflite"]
    b.add_tflite_model(str(sc / (name + ".tflite")), mt, backend_constraint=bc, prefer_activation_type=pat)
ours(w("model_quantized.tflite"), "prefill_decode")  # activation type left to the engine (the app asks f32)
if x.drafter:
    b.add_tflite_model(str(sc / "mtp_drafter.tflite"), "mtp_drafter")
for p, mt in weights:
    b.add_tflite_weights(p, mt)
with open(x.out, "wb") as f:
    b.build(f, weights_in_model_graph=True)
h = hashlib.sha256()
with open(x.out, "rb") as f:
    for c in iter(lambda: f.read(1 << 24), b""): h.update(c)
print(x.out, os.path.getsize(x.out), h.hexdigest())
