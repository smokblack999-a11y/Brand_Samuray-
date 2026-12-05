"use strict";
const ID = /^[a-z][a-z0-9_-]{1,63}$/;
const ALLOWED = new Set(["search", "extract"]);
function err(code, message) { const e = new Error(message); e.code = code; return e; }

class ProviderRegistry {
  #entries = new Map();
  register(provider, { enabled = false } = {}) {
    if (!provider || typeof provider !== "object" || Array.isArray(provider)) throw err("INVALID_PROVIDER", "Provider must be an object");
    const id = String(provider.id || "");
    if (!ID.test(id)) throw err("INVALID_PROVIDER_ID", "Provider id is invalid");
    if (this.#entries.has(id)) throw err("PROVIDER_EXISTS", "Provider is already registered");
    const capabilities = Array.isArray(provider.capabilities) ? [...new Set(provider.capabilities)] : [];
    if (!capabilities.length || capabilities.some(x => !ALLOWED.has(x))) throw err("INVALID_PROVIDER_CAPABILITIES", "Declare search and/or extract capabilities");
    for (const capability of capabilities) if (typeof provider[capability] !== "function") throw err("PROVIDER_METHOD_MISSING", "Missing " + capability + "()");
    this.#entries.set(id, { provider, capabilities, enabled: enabled === true });
    return this.describe(id);
  }
  enable(id) { const e=this.#entries.get(id); if(!e) throw err("PROVIDER_NOT_FOUND","Provider not found"); e.enabled=true; return this.describe(id); }
  disable(id) { const e=this.#entries.get(id); if(!e) throw err("PROVIDER_NOT_FOUND","Provider not found"); e.enabled=false; return this.describe(id); }
  describe(id) { const e=this.#entries.get(id); return e ? Object.freeze({id,capabilities:[...e.capabilities],enabled:e.enabled}) : null; }
  list() { return [...this.#entries.keys()].map(id=>this.describe(id)); }
  async run(id, operation, input, options = {}) {
    const e=this.#entries.get(id);
    if(!e) throw err("PROVIDER_NOT_FOUND","Provider not found");
    if(!e.enabled) throw err("PROVIDER_DISABLED","Provider is disabled");
    if(!e.capabilities.includes(operation)) throw err("CAPABILITY_UNSUPPORTED","Unsupported provider capability");
    const externalSignal=options.signal;
    if (externalSignal && typeof externalSignal.addEventListener!=="function") throw err("INVALID_ABORT_SIGNAL","signal must be an AbortSignal");
    if (externalSignal?.aborted) throw err("REQUEST_ABORTED","Provider request was aborted before dispatch");
    const timeoutMs=Number.isSafeInteger(options.timeoutMs)&&options.timeoutMs>0?Math.min(options.timeoutMs,120000):20000;
    const controller=new AbortController();
    let timer;
    let rejectAbort;
    const aborted=new Promise((_,reject)=>{ rejectAbort=reject; });
    const onAbort=()=>{
      const failure=err("REQUEST_ABORTED","Provider request was aborted by the caller");
      controller.abort(failure);
      rejectAbort(failure);
    };
    if (externalSignal) externalSignal.addEventListener("abort",onAbort,{once:true});
    try {
      const timedOut=new Promise((_,reject)=>{
        timer=setTimeout(()=>{
          const failure=err("PROVIDER_TIMEOUT","Provider request timed out");
          controller.abort(failure);
          reject(failure);
        },timeoutMs);
      });
      const operationResult=Promise.resolve().then(()=>{
        if (controller.signal.aborted) throw controller.signal.reason || err("REQUEST_ABORTED","Provider request was aborted");
        return e.provider[operation](input,{signal:controller.signal,requestId:options.requestId||null});
      });
      return await Promise.race([operationResult,timedOut,aborted]);
    } finally {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener("abort",onAbort);
    }
  }
}
module.exports={ProviderRegistry};
