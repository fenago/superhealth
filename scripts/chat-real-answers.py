"""The phone's Gemma on this Mac, for chat-real-answers.ts: python chat-real-answers.py <model.litertlm> <cache folder>. Local only."""
import json,sys,time
from http.server import BaseHTTPRequestHandler,HTTPServer
import litert_lm
from litert_lm import interfaces as I
e=litert_lm.Engine(sys.argv[1],backend=I.Backend.GPU(),max_num_tokens=8192,cache_dir=sys.argv[2],activation_data_type=litert_lm.engine.ActivationDataType.FLOAT32)  # as ai.ts loads it: half precision gets numbers wrong
print('ready',flush=True)
class H(BaseHTTPRequestHandler):
  def log_message(s,*a): pass
  def do_POST(s):
    d=json.loads(s.rfile.read(int(s.headers['content-length']))); t=time.time()
    try:
      c=e.create_conversation(system_message=d['system'],sampler_config=I.SamplerConfig(top_k=40,top_p=0.95,temperature=0.4),max_output_tokens=1200)
      with c: r=c.send_message(d['prompt'])
      out={'text':''.join(x.get('text','') for x in r['content']) if isinstance(r,dict) else str(r),'s':round(time.time()-t,1)}
    except Exception as x: out={'error':repr(x)}
    b=json.dumps(out).encode(); s.send_response(200); s.send_header('content-length',str(len(b))); s.end_headers(); s.wfile.write(b)
HTTPServer(('127.0.0.1',8765),H).serve_forever()
