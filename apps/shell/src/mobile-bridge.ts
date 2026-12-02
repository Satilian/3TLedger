const bridgeVersion = 1;
const readyEvent = 'ledger:mobile-bridge-ready';
const responseEvent = 'ledger:mobile-bridge-response';
const timeoutMs = 10_000;

interface MobileTransport {
  readonly token: string;
  send(request: { token: string; version: number; id: string; method: 'getCapabilities' }): void;
}

interface MobileCapabilities {
  readonly version: number;
  readonly methods: readonly string[];
}

declare global {
  interface Window {
    LedgerNativeBridge?: { postMessage(message: string): void };
    ledgerMobileBridge?: MobileTransport;
  }
}

let capabilities: Promise<MobileCapabilities | null> | undefined;
let requestId = 0;

export function getMobileCapabilities(): Promise<MobileCapabilities | null> {
  if (typeof window === 'undefined' || !window.LedgerNativeBridge || window !== window.top) {
    return Promise.resolve(null);
  }

  return (capabilities ??= discoverCapabilities().then((result) => {
    if (!result) capabilities = undefined;
    return result;
  }));
}

function discoverCapabilities(): Promise<MobileCapabilities | null> {
  return new Promise((resolve) => {
    const id = String(++requestId);
    const timeout = window.setTimeout(() => finish(null), timeoutMs);

    function finish(result: MobileCapabilities | null) {
      window.clearTimeout(timeout);
      window.removeEventListener(readyEvent, requestCapabilities);
      window.removeEventListener(responseEvent, receiveCapabilities);
      resolve(result);
    }

    function receiveCapabilities(event: Event) {
      if (!(event instanceof CustomEvent)) return;
      const response: unknown = event.detail;
      if (!isRecord(response) || response.id !== id) return;

      const result = response.result;
      if (
        response.version === bridgeVersion &&
        isRecord(result) &&
        Array.isArray(result.methods) &&
        result.methods.every((method: unknown): method is string => typeof method === 'string')
      ) {
        finish({ version: bridgeVersion, methods: [...result.methods] });
      } else {
        finish(null);
      }
    }

    function requestCapabilities() {
      const transport = window.ledgerMobileBridge;
      if (!transport) return;

      try {
        transport.send({ id, version: bridgeVersion, token: transport.token, method: 'getCapabilities' });
      } catch {
        finish(null);
      }
    }

    window.addEventListener(readyEvent, requestCapabilities);
    window.addEventListener(responseEvent, receiveCapabilities);
    requestCapabilities();
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
