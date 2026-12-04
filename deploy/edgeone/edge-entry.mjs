// EdgeOne Makers Cloud Function entry for IP.NodeCloak.
// EdgeOne exposes a Web `Request` per invocation; the upstream project is an
// Express app that expects Node req/res. To avoid an error-prone shim, the
// Express app is bound to a loopback port once per cold start and every
// invocation is proxied to it. Real Node req/res everywhere, so cookies,
// streaming, headers and rate limiting all behave as on a normal server.

process.env.NODE_ENV = process.env.NODE_ENV || 'production';
// No persistent disk in a serverless runtime: never try to download datasets.
process.env.DATASET_AUTO_UPDATE = process.env.DATASET_AUTO_UPDATE || 'false';
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'warn';
// pino-pretty is a runtime require that cannot resolve inside the bundle: JSON
// logs are the only safe format in a serverless runtime.
process.env.LOG_FORMAT = 'json';

let serverPromise = null;

// The EdgeOne builder compiles against node14 and rejects top-level await, so
// the app is imported lazily on the first invocation instead. Env vars are set
// above, before this import, because the app reads them at module load.
function getServer() {
    if (!serverPromise) {
        serverPromise = (async () => {
            const { default: app } = await import('./app.edge.mjs');
            return await new Promise((resolve, reject) => {
                const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
                srv.on('error', reject);
            });
        })();
    }
    return serverPromise;
}

// Headers an edge/CDN uses to carry the real visitor address.
const CLIENT_IP_HEADERS = ['eo-connecting-ip', 'x-real-ip', 'x-forwarded-for', 'true-client-ip'];

// The upstream app gates every /api/* route on the Referer host being listed in
// ALLOWED_DOMAINS. The list is assembled at runtime from the host headers the
// platform passes, so the deployed domain never has to be hard-coded.
const SITE_DOMAINS = (process.env.SITE_DOMAINS || 'ipnodecloak.edgeone.dev').split(',');
process.env.ALLOWED_DOMAINS = process.env.ALLOWED_DOMAINS || SITE_DOMAINS.join(',');

function pullHost(value) {
    if (!value) return null;
    const first = String(value).split(',')[0].trim();
    if (!first) return null;
    try {
        return new URL(first.includes('://') ? first : `http://${first}`).hostname;
    } catch {
        return first.replace(/^[^/]*\/\//, '').split('/')[0].split(':')[0] || null;
    }
}

function allowHosts(headers, url) {
    const candidates = [
        headers.get('eo-pages-host'),
        headers.get('x-forwarded-host'),
        headers.get('host'),
        url.hostname,
    ];
    const list = (process.env.ALLOWED_DOMAINS || '').split(',').map((d) => d.trim()).filter(Boolean);
    let changed = false;
    for (const candidate of candidates) {
        const host = pullHost(candidate);
        if (host && !list.includes(host) && !host.startsWith('127.0.0.1') && !host.startsWith('localhost')) {
            list.push(host);
            changed = true;
        }
    }
    if (changed) process.env.ALLOWED_DOMAINS = list.join(',');
}

// Exported both as a named and as the default export: the EdgeOne builder
// detects a function by the exported name it parses (`onRequest`), while the
// runtime accepts either.
export async function onRequest(context) {
    const request = context.request;
    try {
        const server = await getServer();
        const { port } = server.address();
        const url = new URL(request.url);

        const headers = new Headers(request.headers);
        allowHosts(headers, url);
        let clientIp = null;
        for (const name of CLIENT_IP_HEADERS) {
            const value = headers.get(name);
            if (value) { clientIp = value.split(',')[0].trim(); break; }
        }
        if (clientIp) headers.set('x-forwarded-for', clientIp);
        headers.set('x-forwarded-proto', url.protocol.replace(':', ''));
        headers.set('host', `127.0.0.1:${port}`);

        const withBody = request.method !== 'GET' && request.method !== 'HEAD';
        const upstream = await fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, {
            method: request.method,
            headers,
            body: withBody ? Buffer.from(await request.arrayBuffer()) : undefined,
            redirect: 'manual',
        });

        // fetch() already decoded the body; those three headers would
        // double-decode it.
        const DROP = new Set(['content-encoding', 'content-length', 'transfer-encoding']);
        const outHeaders = {};
        upstream.headers.forEach((value, key) => { if (!DROP.has(key)) outHeaders[key] = value; });

        return new Response(Buffer.from(await upstream.arrayBuffer()), {
            status: upstream.status,
            headers: outHeaders,
        });
    } catch (error) {
        return new Response(JSON.stringify({
            error: 'Edge function failure',
            detail: String((error && error.message) || error),
        }), { status: 500, headers: { 'content-type': 'application/json; charset=utf-8' } });
    }
}

export default onRequest;
